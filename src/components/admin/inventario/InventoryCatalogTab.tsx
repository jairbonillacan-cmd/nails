'use client';

import { useCallback, useDeferredValue, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Package, PackagePlus, Pencil, Search, ShoppingBag } from 'lucide-react';
import type { AdminOverviewPayload } from '@/components/admin/AdminProvider';
import {
  InventoryItemForm,
  inventoryCategoryLabel,
  type NewInventoryItemInput,
  type UpdateInventoryItemInput,
} from '@/components/admin/inventario/InventoryItemForm';
import { InventoryLowStockAlert } from '@/components/admin/inventario/InventoryLowStockAlert';
import {
  adjustInventoryRequest,
  applyDeltaMap,
  createInventoryItemRequest,
  removeKey,
  updateInventoryItemRequest,
} from '@/components/admin/inventario/inventoryActions';
import {
  ActionRow,
  EmptyStateCard,
  FilterPillBar,
  StatusTag,
  SurfaceCard,
  type FilterPillOption,
} from '@/components/ui';
import {
  cajaHref,
  inventarioHref,
  type InventarioFilterParam,
} from '@/lib/admin-links';
import { formatCurrency, formatUnitCount } from '@/lib/format';
import { FORM_SUBMIT_OK, formSubmitError, type FormSubmitResult } from '@/lib/forms/form-submit';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  invalidateAdminDomain,
  useAdminCachedQuery,
} from '@/lib/hooks/useAdminCache';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { roleCanAccess } from '@/lib/rbac';
import type { InventoryItem, InventoryMovement } from '@/lib/types';

const InventoryItemEditDialog = dynamic(
  () =>
    import('@/components/admin/inventario/InventoryItemForm').then(
      (mod) => mod.InventoryItemEditDialog,
    ),
  { ssr: false },
);

interface InventoryCatalogTabProps {
  data: AdminOverviewPayload;
  initialFilter?: InventarioFilterParam;
  initialItemId?: string;
  initialQuery?: string;
  onRefresh: () => Promise<void>;
  onNotice?: (message: string) => void;
}

export function InventoryCatalogTab({
  data,
  initialFilter,
  initialItemId,
  initialQuery,
  onRefresh,
  onNotice,
}: InventoryCatalogTabProps) {
  const urlSignature = `${initialFilter ?? ''}|${initialItemId ?? ''}|${initialQuery ?? ''}`;
  const [appliedUrlSignature, setAppliedUrlSignature] = useState(urlSignature);
  const [filterMode, setFilterMode] = useState<InventarioFilterParam>(
    () => initialFilter ?? 'all',
  );
  const [highlightedItemId, setHighlightedItemId] = useState<string | null>(
    () => initialItemId ?? null,
  );
  const [searchQuery, setSearchQuery] = useState(() => initialQuery ?? '');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [busyByItem, setBusyByItem] = useState<Record<string, string>>({});
  const [optimisticDeltas, setOptimisticDeltas] = useState<Record<string, number>>({});
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [msg, setMsg] = useState<{ status: 'success' | 'error'; text: string } | null>(null);

  const canAccessInventory = roleCanAccess(data.session.user.role, 'inventory');
  const fetchInventoryDomain = useCallback(
    (signal: AbortSignal) =>
      fetchAdminJson<{ inventory: InventoryItem[]; inventoryMovements: InventoryMovement[] }>(
        ADMIN_CACHE_KEYS.inventory,
        signal,
      ),
    [],
  );
  const inventoryDomainQuery = useAdminCachedQuery<{
    inventory: InventoryItem[];
    inventoryMovements: InventoryMovement[];
  }>(canAccessInventory ? ADMIN_CACHE_KEYS.inventory : null, fetchInventoryDomain, {
    enabled: canAccessInventory,
    staleTimeMs: 15_000,
  });

  if (urlSignature !== appliedUrlSignature) {
    setAppliedUrlSignature(urlSignature);
    setFilterMode(initialFilter ?? 'all');
    setHighlightedItemId(initialItemId ?? null);
    const nextUrlQuery = initialQuery ?? '';
    if (nextUrlQuery !== searchQuery.trim()) {
      setSearchQuery(nextUrlQuery);
    }
  }

  const sourceInventory = useMemo(
    () => inventoryDomainQuery.data?.inventory ?? data.inventory,
    [inventoryDomainQuery.data?.inventory, data.inventory],
  );
  const effectiveInventory = useMemo(
    () =>
      sourceInventory.map((item) => {
        const pendingDelta = optimisticDeltas[item.id] ?? 0;
        if (pendingDelta === 0) return item;
        return { ...item, stockQuantity: Math.max(0, item.stockQuantity + pendingDelta) };
      }),
    [sourceInventory, optimisticDeltas],
  );
  const lowStock = useMemo(
    () =>
      effectiveInventory.filter(
        (i) => i.isActive && i.stockQuantity <= i.minStockAlert,
      ),
    [effectiveInventory],
  );
  const retailCount = useMemo(
    () => effectiveInventory.filter((i) => i.isActive && i.isForRetail).length,
    [effectiveInventory],
  );
  const cabinCount = useMemo(
    () => effectiveInventory.filter((i) => i.isActive && !i.isForRetail).length,
    [effectiveInventory],
  );
  const normalizedQuery = deferredSearchQuery.trim().toLowerCase();
  const filteredInventory = useMemo(
    () =>
      effectiveInventory
        .filter((item) => {
          if (
            filterMode === 'low_stock' &&
            !(item.isActive && item.stockQuantity <= item.minStockAlert)
          ) {
            return false;
          }
          if (filterMode === 'retail' && !item.isForRetail) return false;
          if (filterMode === 'cabin' && item.isForRetail) return false;
          if (!normalizedQuery) return true;
          return (
            item.name.toLowerCase().includes(normalizedQuery) ||
            item.sku.toLowerCase().includes(normalizedQuery) ||
            item.category.toLowerCase().includes(normalizedQuery)
          );
        })
        .toSorted(
          (a, b) => Number(b.id === highlightedItemId) - Number(a.id === highlightedItemId),
        ),
    [effectiveInventory, filterMode, normalizedQuery, highlightedItemId],
  );

  const syncInventoryUrl = (nextFilter: InventarioFilterParam, nextQuery = searchQuery) => {
    const cleanQ = nextQuery.trim();
    shallowReplaceUrl(
      inventarioHref({
        ...(nextFilter !== 'all' ? { filter: nextFilter } : {}),
        ...(cleanQ ? { q: cleanQ } : {}),
      }),
    );
  };

  const handleFilterChange = (nextFilter: InventarioFilterParam) => {
    setFilterMode(nextFilter);
    setHighlightedItemId(null);
    syncInventoryUrl(nextFilter);
  };

  const currency = data.settings.currency;
  const canViewCash = roleCanAccess(data.session.user.role, 'cash');

  const filterOptions: FilterPillOption<InventarioFilterParam>[] = [
    { value: 'all', label: 'Todos', count: sourceInventory.length },
    { value: 'low_stock', label: 'Por acabarse', count: lowStock.length },
    { value: 'retail', label: 'Para venta al público', count: retailCount },
    { value: 'cabin', label: 'Uso en salón', count: cabinCount },
  ];

  const adjust = async (
    itemId: string,
    delta: number,
    reason: 'restock' | 'service_usage',
    notes: string,
  ) => {
    if (busyByItem[itemId]) return;
    setBusyByItem((prev) => ({ ...prev, [itemId]: reason }));
    setOptimisticDeltas((prev) => applyDeltaMap(prev, itemId, delta));
    try {
      const result = await adjustInventoryRequest(itemId, delta, reason, notes);
      if (result.status === 'success') {
        if (onNotice) {
          onNotice(result.text);
        } else {
          setMsg(result);
        }
        invalidateAdminDomain('inventory', 'cash');
        await onRefresh();
      } else {
        setMsg(result);
      }
    } finally {
      setOptimisticDeltas((prev) => applyDeltaMap(prev, itemId, -delta));
      setBusyByItem((prev) => removeKey(prev, itemId));
    }
  };

  const handleCreateItem = async (newItem: NewInventoryItemInput): Promise<FormSubmitResult> => {
    const result = await createInventoryItemRequest(newItem);
    if (result.status !== 'success') return formSubmitError(result.text);
    if (onNotice) {
      onNotice(result.text);
    } else {
      setMsg(result);
    }
    invalidateAdminDomain('inventory', 'cash');
    await onRefresh();
    return FORM_SUBMIT_OK;
  };

  const handleUpdateItem = async (
    updatedItem: UpdateInventoryItemInput,
  ): Promise<FormSubmitResult> => {
    const result = await updateInventoryItemRequest(updatedItem);
    if (result.status !== 'success') return formSubmitError(result.text);
    if (onNotice) {
      onNotice(result.text);
    } else {
      setMsg(result);
    }
    invalidateAdminDomain('inventory', 'cash');
    await onRefresh();
    return FORM_SUBMIT_OK;
  };

  return (
    <VStack gap={4}>
      <InventoryLowStockAlert
        lowStock={lowStock}
        isFilteredToLowStock={filterMode === 'low_stock'}
        onToggleLowStockFilter={() =>
          handleFilterChange(filterMode === 'low_stock' ? 'all' : 'low_stock')
        }
      />

      {inventoryDomainQuery.error ? (
        <Banner
          collapsible={false}
          status="error"
          role="alert"
          title="No pudimos actualizar los productos e insumos"
          description={inventoryDomainQuery.error.message}
          endContent={
            <Button
              type="button"
              label="Reintentar"
              variant="secondary"
              size="sm"
              onClick={() => void inventoryDomainQuery.revalidate()}
            />
          }
        />
      ) : null}

      {msg ? (
        <Banner
          status={msg.status}
          role={msg.status === 'error' ? 'alert' : 'status'}
          title={msg.text}
          isDismissable
          onDismiss={() => setMsg(null)}
        />
      ) : null}

      <SurfaceCard
        id="inventory-list-heading"
        title="Material y productos"
        subtitle="Insumos de cabina y productos disponibles para venta en Caja"
        count={filteredInventory.length}
        actions={<InventoryItemForm currency={currency} onCreateItem={handleCreateItem} />}
      >
        <HStack
          className="ad-toolbar"
          justify="between"
          align="center"
          gap={2}
          wrap="wrap"
          paddingInline={4}
          paddingBlock={3}
        >
          <FilterPillBar
            ariaLabel="Filtrar inventario"
            mode="pills"
            size="sm"
            value={filterMode}
            options={filterOptions}
            onChange={handleFilterChange}
          />
          <VStack width="min(14rem, 100%)">
            <TextInput
              label="Buscar producto"
              isLabelHidden
              size="sm"
              placeholder="Buscar producto o categoría…"
              value={searchQuery}
              onChange={(nextValue) => {
                setSearchQuery(nextValue);
                syncInventoryUrl(filterMode, nextValue);
              }}
              startIcon={<Search size={14} aria-hidden="true" />}
            />
          </VStack>
        </HStack>

        {filteredInventory.length === 0 ? (
          <VStack padding={4}>
            <EmptyStateCard
              framed={false}
              isCompact
              icon={<Package size={22} aria-hidden="true" />}
              title="Sin productos en este filtro"
              description='Cambia el filtro o agrega un producto nuevo con el botón "Agregar producto".'
              actions={
                filterMode !== 'all' || searchQuery ? (
                  <Button
                    type="button"
                    label="Ver todo"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setFilterMode('all');
                      setSearchQuery('');
                      setHighlightedItemId(null);
                      syncInventoryUrl('all', '');
                    }}
                  />
                ) : undefined
              }
            />
          </VStack>
        ) : (
          <VStack className="ad-row-list" gap={0}>
            {filteredInventory.map((item) => {
              const isLow = item.stockQuantity <= item.minStockAlert;
              const isHighlighted = highlightedItemId === item.id;
              const activeReason = busyByItem[item.id] ?? null;
              const isRowBusy = activeReason !== null;
              const pendingDelta = optimisticDeltas[item.id] ?? 0;
              const hasMargin =
                item.isForRetail && item.retailPriceCents > 0 && item.costCents > 0;
              const marginCents = hasMargin ? item.retailPriceCents - item.costCents : 0;
              const marginPercent = hasMargin
                ? Math.round((marginCents / item.retailPriceCents) * 100)
                : 0;

              return (
                <ActionRow
                  key={item.id}
                  className={isHighlighted ? 'ad-row-highlight' : undefined}
                  title={
                    <HStack gap={2} align="center" wrap="wrap">
                      <Text weight="semibold">{item.name}</Text>
                      <StatusTag
                        tone={isLow ? 'warning' : 'success'}
                        label={formatUnitCount(item.stockQuantity, item.unit)}
                        hasTabularNumbers
                      />
                      {pendingDelta !== 0 ? (
                        <StatusTag
                          tone={pendingDelta > 0 ? 'success' : 'warning'}
                          label={pendingDelta > 0 ? `+${pendingDelta}` : String(pendingDelta)}
                          className="fx-pop"
                          hasTabularNumbers
                        />
                      ) : null}
                    </HStack>
                  }
                  subtitle={`${inventoryCategoryLabel(item.category)} · Avisar al quedar ${item.minStockAlert} · Cuesta ${formatCurrency(item.costCents, currency)}`}
                  meta={
                    item.isForRetail ? (
                      <HStack gap={1.5} align="center" wrap="wrap" paddingBlockStart={1}>
                        <StatusTag
                          tone="accent"
                          label={`Venta ${formatCurrency(item.retailPriceCents, currency)}`}
                          hasTabularNumbers
                        />
                        {hasMargin ? (
                          <StatusTag
                            tone={marginCents >= 0 ? 'success' : 'danger'}
                            label={`Margen ${marginCents >= 0 ? '+' : '−'}${formatCurrency(Math.abs(marginCents), currency)} (${marginPercent}%)`}
                            hasTabularNumbers
                          />
                        ) : null}
                      </HStack>
                    ) : undefined
                  }
                  actions={
                    <HStack gap={1.5} wrap="wrap" align="center">
                      <Button
                        type="button"
                        label="+1 Compré"
                        size="sm"
                        variant="secondary"
                        isLoading={activeReason === 'restock'}
                        isDisabled={isRowBusy}
                        onClick={() =>
                          void adjust(item.id, 1, 'restock', 'Reposición de material')
                        }
                      />
                      <Button
                        type="button"
                        label="−1 Usé"
                        size="sm"
                        variant="ghost"
                        isLoading={activeReason === 'service_usage'}
                        isDisabled={isRowBusy || item.stockQuantity <= 0}
                        onClick={() =>
                          void adjust(item.id, -1, 'service_usage', 'Consumo interno del salón')
                        }
                      />
                      {item.isForRetail ? (
                        item.stockQuantity > 0 && canViewCash ? (
                          <Button
                            label="Vender"
                            size="sm"
                            variant="secondary"
                            icon={<ShoppingBag size={13} aria-hidden="true" />}
                            href={cajaHref({ tab: 'resumen', quickSaleProductId: item.id })}
                          />
                        ) : (
                          <Button
                            type="button"
                            label={item.stockQuantity <= 0 ? 'Agotado' : 'Vender'}
                            size="sm"
                            variant="secondary"
                            icon={<ShoppingBag size={13} aria-hidden="true" />}
                            isDisabled
                          />
                        )
                      ) : null}
                      <DropdownMenu
                        alignment="end"
                        placement="below"
                        presentation="adaptive"
                        button={{
                          label: 'Más',
                          variant: 'ghost',
                          size: 'sm',
                          isDisabled: isRowBusy,
                        }}
                        items={[
                          {
                            id: 'restock-5',
                            label: '+5 Compré',
                            description: 'Llegó un paquete completo',
                            icon: <PackagePlus size={15} aria-hidden="true" />,
                            onClick: () =>
                              void adjust(item.id, 5, 'restock', 'Reposición rápida (+5)'),
                          },
                          {
                            id: 'edit',
                            label: 'Editar producto',
                            icon: <Pencil size={15} aria-hidden="true" />,
                            onClick: () => setEditingItem(item),
                          },
                        ]}
                      />
                    </HStack>
                  }
                />
              );
            })}
          </VStack>
        )}
      </SurfaceCard>

      {editingItem ? (
        <InventoryItemEditDialog
          item={editingItem}
          currency={currency}
          onOpenChange={(open) => {
            if (!open) setEditingItem(null);
          }}
          onUpdateItem={handleUpdateItem}
        />
      ) : null}
    </VStack>
  );
}
