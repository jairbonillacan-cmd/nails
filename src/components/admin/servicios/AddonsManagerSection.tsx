'use client';

import type React from 'react';
import { useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Token } from '@astryxdesign/core/Token';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Divider } from '@astryxdesign/core/Divider';
import { Pencil, Plus, Save, Sparkles } from 'lucide-react';
import {
  ActionRow,
  EmptyStateCard,
  StatusTag,
  SurfaceCard,
} from '@/components/ui';
import { FormDialog } from '@/components/ui/FormDialog';
import { formatCurrency } from '@/lib/format';
import { formSubmitError, formSubmitResultFromFetch, FORM_SUBMIT_OK, type FormSubmitResult } from '@/lib/forms/form-submit';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { Service, ServiceAddon } from '@/lib/types';

const ADDON_EDITOR_FORM_ID = 'addon-editor-form';

interface AddonsManagerSectionProps {
  addons: ServiceAddon[];
  services: Service[];
  currency: 'MXN' | 'USD';
  onRefresh: () => Promise<void>;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}

export function AddonsManagerSection({
  addons,
  services,
  currency,
  onRefresh,
  onError,
  onNotice,
}: AddonsManagerSectionProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingAddonId, setEditingAddonId] = useState<string | null>(null);
  const [addonName, setAddonName] = useState('');
  const [addonDesc, setAddonDesc] = useState('');
  const [addonMin, setAddonMin] = useState(15);
  const [addonPrice, setAddonPrice] = useState(100);
  const [appliesToAll, setAppliesToAll] = useState(true);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [showErrors, setShowErrors] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [optimisticActiveById, setOptimisticActiveById] = useState<Record<string, boolean>>({});

  const selectableServices = useMemo(() => {
    const selectedSet = new Set(serviceIds);
    return services
      .filter((srv) => srv.isActive || selectedSet.has(srv.id))
      .toSorted((a, b) => a.displayOrder - b.displayOrder);
  }, [services, serviceIds]);

  const startNewAddon = () => {
    setEditingAddonId(null);
    setAddonName('');
    setAddonDesc('');
    setAddonMin(15);
    setAddonPrice(100);
    setAppliesToAll(true);
    setServiceIds([]);
    setShowErrors(false);
    setDialogOpen(true);
  };

  const startEditingAddon = (addon: ServiceAddon) => {
    setEditingAddonId(addon.id);
    setAddonName(addon.name);
    setAddonDesc(addon.description);
    setAddonMin(addon.extraMinutes);
    setAddonPrice(Math.round(addon.extraPriceCents / 100));
    setAppliesToAll(addon.appliesToAll);
    setServiceIds([...addon.serviceIds]);
    setShowErrors(false);
    setDialogOpen(true);
  };

  const closeAddonDialog = () => {
    setDialogOpen(false);
    setEditingAddonId(null);
  };

  const toggleTargetService = (serviceId: string, checked: boolean) => {
    setServiceIds((prev) =>
      checked ? Array.from(new Set([...prev, serviceId])) : prev.filter((id) => id !== serviceId),
    );
  };

  const isNameValid = addonName.trim().length >= 2;
  const isScopeValid = appliesToAll || serviceIds.length > 0;
  const nameError =
    showErrors && !isNameValid ? 'Escribe el nombre del extra (mínimo 2 letras).' : null;
  const scopeError =
    showErrors && !isScopeValid
      ? 'Elige al menos un servicio o activa «Aplica a todos los servicios».'
      : null;

  const saveAddon = async (): Promise<FormSubmitResult> => {
    if (!isNameValid) {
      return formSubmitError('Escribe el nombre del extra (mínimo 2 letras).');
    }
    if (!isScopeValid) {
      return formSubmitError(
        'Selecciona al menos un servicio o activa «Aplica a todos los servicios».',
      );
    }
    const existingAddon = editingAddonId
      ? addons.find((item) => item.id === editingAddonId)
      : null;
    const result = await fetchJsonWithTimeout('/api/admin/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'addon',
        data: {
          ...(existingAddon
            ? {
                id: existingAddon.id,
                isActive: existingAddon.isActive,
                displayOrder: existingAddon.displayOrder,
              }
            : { displayOrder: addons.length }),
          name: addonName.trim(),
          description: addonDesc.trim(),
          extraMinutes: addonMin,
          extraPriceCents: Math.round(addonPrice * 100),
          appliesToAll,
          serviceIds: appliesToAll ? [] : serviceIds,
        },
      }),
    });
    if (!result.ok) {
      return formSubmitResultFromFetch(result, 'No se pudo guardar el extra.');
    }
    const wasEditing = Boolean(editingAddonId);
    await onRefresh();
    onNotice(wasEditing ? 'Extra guardado' : 'Extra agregado');
    return FORM_SUBMIT_OK;
  };

  const handleToggleAddonActive = async (addon: ServiceAddon, checked: boolean) => {
    if (togglingId) return;
    setTogglingId(addon.id);
    setOptimisticActiveById((prev) => ({ ...prev, [addon.id]: checked }));
    try {
      const result = await fetchJsonWithTimeout('/api/admin/services', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'addon', data: { ...addon, isActive: checked } }),
      });
      if (result.ok) {
        await onRefresh();
        onNotice(checked ? `${addon.name} activado` : `${addon.name} pausado`);
      } else {
        onError(result.error || 'No se pudo actualizar el estado del extra.');
      }
    } finally {
      setTogglingId(null);
      setOptimisticActiveById((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => key !== addon.id)),
      );
    }
  };

  return (
    <VStack key="tab-addons" gap={4}>
      <SurfaceCard
        id="addons-catalog-heading"
        title="Extras y diseños"
        subtitle="Se suman en tiempo y precio cuando tu clienta los agrega a su cita."
        count={addons.length}
        actions={
          <Button
            type="button"
            label="Nuevo extra"
            variant="primary"
            size="sm"
            icon={<Plus size={14} aria-hidden="true" />}
            onClick={startNewAddon}
          />
        }
      >
        {addons.length === 0 ? (
          <VStack className="ad-empty" gap={2}>
            <EmptyStateCard
              framed={false}
              isCompact
              icon={<Sparkles size={22} aria-hidden="true" />}
              title="Aún no tienes extras"
              description="Agrega opciones como retiro, french, efecto chrome o piedrería."
              actions={
                <Button
                  type="button"
                  label="Agregar primer extra"
                  variant="secondary"
                  size="sm"
                  icon={<Plus size={14} aria-hidden="true" />}
                  onClick={startNewAddon}
                />
              }
            />
          </VStack>
        ) : (
          <VStack as="ul" className="ad-row-list" gap={0}>
            {addons.map((addon) => {
              const isEditingThis = dialogOpen && editingAddonId === addon.id;
              const effectiveIsActive = optimisticActiveById[addon.id] ?? addon.isActive;
              const isRowBusy = togglingId === addon.id;
              const scopeLabel = addon.appliesToAll
                ? 'Todos los servicios'
                : addon.serviceIds.length === 1
                  ? '1 servicio'
                  : `${addon.serviceIds.length} servicios`;

              return (
                <li
                  key={addon.id}
                  className={isRowBusy ? 'fx-busy' : undefined}
                  aria-busy={isRowBusy || undefined}
                >
                  <ActionRow
                    title={addon.name}
                    subtitle={addon.description || undefined}
                    meta={<Token size="sm" label={scopeLabel} />}
                    isSelected={isEditingThis}
                    isMuted={!effectiveIsActive}
                    onClick={() => startEditingAddon(addon)}
                    status={
                      <StatusTag
                        tone="neutral"
                        label={`+${addon.extraMinutes} min · +${formatCurrency(addon.extraPriceCents, currency)}`}
                        hasTabularNumbers
                      />
                    }
                    actions={
                      <HStack gap={2} align="center">
                        <Button
                          type="button"
                          label="Editar"
                          variant="ghost"
                          size="sm"
                          icon={<Pencil size={13} aria-hidden="true" />}
                          onClick={() => startEditingAddon(addon)}
                        />
                        <Switch
                          label={`Activar ${addon.name}`}
                          isLabelHidden
                          size="sm"
                          value={effectiveIsActive}
                          isLoading={isRowBusy}
                          isDisabled={Boolean(togglingId) && !isRowBusy}
                          onChange={(checked) => void handleToggleAddonActive(addon, checked)}
                        />
                      </HStack>
                    }
                  />
                </li>
              );
            })}
          </VStack>
        )}
      </SurfaceCard>

      <FormDialog
        isOpen={dialogOpen}
        onOpenChange={(open) => {
          if (!open) closeAddonDialog();
        }}
        title={editingAddonId ? 'Editar extra' : 'Nuevo extra o diseño'}
        subtitle="Define tiempo, precio adicional y en qué servicios aparece."
        width="min(36rem, 94vw)"
        submitFooter={{
          formId: ADDON_EDITOR_FORM_ID,
          submitLabel: editingAddonId ? 'Guardar cambios' : 'Agregar extra',
          submitIcon: <Save size={15} aria-hidden="true" />,
        }}
      >
        {(controls) => (
          <form
            id={ADDON_EDITOR_FORM_ID}
            onSubmit={(e: React.FormEvent) => {
              e.preventDefault();
              if (!isNameValid || !isScopeValid) {
                setShowErrors(true);
                return;
              }
              controls.submit(saveAddon);
            }}
          >
            <VStack gap={3}>
              <TextInput
                label="Nombre"
                placeholder="Ejemplo: Efecto Aura o Piedrería"
                value={addonName}
                status={nameError ? { type: 'error', message: nameError } : undefined}
                onChange={setAddonName}
                isRequired
              />
              <TextInput
                label="Detalle breve"
                placeholder="Qué incluye o en cuántas uñas aplica"
                value={addonDesc}
                onChange={setAddonDesc}
                isOptional
              />
              <Grid columns={{ minWidth: 140, max: 2 }} gap={3}>
                <NumberInput
                  label="Tiempo extra (min)"
                  value={addonMin}
                  min={0}
                  max={240}
                  isIntegerOnly
                  onChange={setAddonMin}
                />
                <NumberInput
                  label={`Precio extra (${currency})`}
                  value={addonPrice}
                  min={0}
                  onChange={setAddonPrice}
                />
              </Grid>

              <Divider />

              <Switch
                label="Aplica a todos los servicios"
                description="Si lo apagas, podrás elegir exactamente en qué servicios se ofrece."
                value={appliesToAll}
                onChange={(checked) => {
                  setAppliesToAll(checked);
                  if (!checked && serviceIds.length === 0) {
                    setServiceIds(
                      selectableServices.filter((s) => s.isActive).map((s) => s.id),
                    );
                  }
                }}
              />

              {!appliesToAll ? (
                <VStack gap={2}>
                  <Text type="supporting" weight="semibold" color="secondary">
                    Servicios donde aparece este extra
                  </Text>
                  <Grid columns={{ minWidth: 180, max: 2 }} gap={1.5}>
                    {selectableServices.map((srv) => (
                      <CheckboxInput
                        key={srv.id}
                        size="sm"
                        label={srv.name}
                        value={serviceIds.includes(srv.id)}
                        onChange={(checked) => toggleTargetService(srv.id, checked)}
                      />
                    ))}
                  </Grid>
                  {scopeError ? <Banner status="error" role="alert" title={scopeError} /> : null}
                </VStack>
              ) : null}
            </VStack>
          </form>
        )}
      </FormDialog>
    </VStack>
  );
}
