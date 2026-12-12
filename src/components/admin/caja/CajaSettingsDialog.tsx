'use client';

import type React from 'react';
import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Check, Plus, RotateCcw, X } from 'lucide-react';
import {
  DEFAULT_CAJA_EXPENSE_CATEGORIES,
  normalizeExpenseCategories,
} from '@/lib/caja/caja-config';
import { CAJA_EXPENSE_CATEGORY_MAX } from '@/lib/contracts/brand';
import type { CajaConfig, CajaDefaultPeriod } from '@/lib/types';
import { formSubmitError, type FormSubmitResult } from '@/lib/forms/form-submit';
import { FilterPillBar, type FilterPillOption } from '@/components/ui';
import { FormDialog } from '@/components/ui/FormDialog';

const SETTINGS_FORM_ID = 'caja-settings-form';

const DEFAULT_PERIOD_OPTIONS: readonly FilterPillOption<CajaDefaultPeriod>[] = [
  { value: 'today', label: 'Hoy' },
  { value: '7d', label: '7 días' },
  { value: 'month', label: 'Este mes' },
  { value: 'all', label: 'Todo' },
];

const RETAIL_PERCENT_PRESETS = [5, 10, 15, 20] as const;

interface CajaSettingsDialogProps {
  config: CajaConfig;
  currency: 'MXN' | 'USD';
  onOpenChange: (open: boolean) => void;
  onSave: (config: CajaConfig) => Promise<FormSubmitResult>;
}

interface CategoryRow {
  readonly id: string;
  readonly value: string;
}

function toCategoryRows(values: readonly string[], prefix: string): CategoryRow[] {
  return values.map((value, idx) => ({ id: `${prefix}-${idx}`, value }));
}

export function CajaSettingsDialog({
  config,
  currency,
  onOpenChange,
  onSave,
}: CajaSettingsDialogProps) {
  const [openingFloatMxn, setOpeningFloatMxn] = useState<number>(
    Number((config.openingFloatCents / 100).toFixed(2)),
  );
  const [nextRowSeq, setNextRowSeq] = useState(config.expenseCategories.length + 1);
  const [categories, setCategories] = useState<CategoryRow[]>(() =>
    toCategoryRows(config.expenseCategories, 'init'),
  );
  const [newCategory, setNewCategory] = useState('');
  const [retailPercent, setRetailPercent] = useState<number>(config.retailCommissionPercent);
  const [defaultPeriod, setDefaultPeriod] = useState<CajaDefaultPeriod>(config.defaultPeriod);
  const [includeStaffBreakdown, setIncludeStaffBreakdown] = useState(
    config.closeSummary.includeStaffBreakdown,
  );
  const [includeTips, setIncludeTips] = useState(config.closeSummary.includeTips);
  const [includePending, setIncludePending] = useState(config.closeSummary.includePending);

  const canAddCategory =
    newCategory.trim().length >= 2 && categories.length < CAJA_EXPENSE_CATEGORY_MAX;

  const handleAddCategory = () => {
    if (!canAddCategory) return;
    const normalized = normalizeExpenseCategories([
      ...categories.map((row) => row.value),
      newCategory,
    ]);
    const existingByLower = new Map(
      categories.map((row) => [row.value.trim().toLowerCase(), row.id]),
    );
    let seq = nextRowSeq;
    const nextRows = normalized.map((value) => {
      const existingId = existingByLower.get(value.trim().toLowerCase());
      if (existingId) return { id: existingId, value };
      seq += 1;
      return { id: `cat-${seq}`, value };
    });
    setNextRowSeq(seq);
    setCategories(nextRows);
    setNewCategory('');
  };

  return (
    <FormDialog
      isOpen
      onOpenChange={onOpenChange}
      title="Personalizar caja"
      subtitle="Conteo diario de efectivo, gastos rápidos, comisión de productos y resumen del corte"
      width="min(58rem, 94vw)"
      submitFooter={{
        formId: SETTINGS_FORM_ID,
        submitLabel: 'Guardar preferencias',
        submitIcon: <Check size={15} aria-hidden="true" />,
      }}
    >
      {(controls) => (
        <form
          id={SETTINGS_FORM_ID}
          onSubmit={(e: React.FormEvent) => {
            e.preventDefault();
            const cleanPercent = Math.round(retailPercent);
            if (!Number.isFinite(cleanPercent) || cleanPercent < 0 || cleanPercent > 100) {
              controls.submit(async () =>
                formSubmitError('La comisión de productos debe estar entre 0% y 100%.'),
              );
              return;
            }
            controls.submit(() =>
              onSave({
                openingFloatCents: Math.max(0, Math.round((openingFloatMxn || 0) * 100)),
                expenseCategories: normalizeExpenseCategories(categories.map((row) => row.value)),
                retailCommissionPercent: cleanPercent,
                defaultPeriod,
                closeSummary: { includeStaffBreakdown, includeTips, includePending },
              }),
            );
          }}
        >
          <VStack className="ad-popover-split">
            <VStack gap={4} className="ad-dialog-col">
              <VStack gap={2}>
                <Text weight="semibold">Conteo diario de efectivo</Text>
                <NumberInput
                  label={`Fondo inicial de caja (${currency})`}
                  description="Efectivo con el que abres el cajón cada día"
                  value={openingFloatMxn}
                  min={0}
                  onChange={setOpeningFloatMxn}
                />
              </VStack>

              <VStack gap={2}>
                <Text weight="semibold">Comisión por venta de productos</Text>
                <NumberInput
                  label="Porcentaje para la profesional que vende (%)"
                  value={retailPercent}
                  min={0}
                  max={100}
                  isIntegerOnly
                  onChange={setRetailPercent}
                />
                <HStack gap={1.5} wrap="wrap" role="group" aria-label="Porcentajes rápidos">
                  {RETAIL_PERCENT_PRESETS.map((pct) => (
                    <Button
                      key={pct}
                      type="button"
                      label={`${pct}%`}
                      size="sm"
                      variant={retailPercent === pct ? 'primary' : 'secondary'}
                      className="ad-caja-preset-chip"
                      aria-pressed={retailPercent === pct}
                      onClick={() => setRetailPercent(pct)}
                    />
                  ))}
                </HStack>
              </VStack>

              <VStack gap={2}>
                <Text weight="semibold">Periodo al abrir Caja</Text>
                <FilterPillBar
                  ariaLabel="Periodo predeterminado"
                  mode="segmented"
                  size="sm"
                  value={defaultPeriod}
                  options={DEFAULT_PERIOD_OPTIONS}
                  onChange={setDefaultPeriod}
                />
              </VStack>

              <VStack gap={1.5}>
                <Text weight="semibold">Resumen del corte para WhatsApp</Text>
                <Switch
                  label="Incluir desglose por profesional"
                  size="sm"
                  value={includeStaffBreakdown}
                  onChange={setIncludeStaffBreakdown}
                />
                <Switch
                  label="Incluir propinas"
                  size="sm"
                  value={includeTips}
                  onChange={setIncludeTips}
                />
                <Switch
                  label="Incluir pendientes (citas sin cobrar y anticipos)"
                  size="sm"
                  value={includePending}
                  onChange={setIncludePending}
                />
              </VStack>
            </VStack>

            <VStack gap={2} className="ad-dialog-col">
              <HStack justify="between" align="center" gap={2} wrap="wrap">
                <Text weight="semibold">Categorías rápidas de gasto</Text>
                <Button
                  type="button"
                  label="Restablecer"
                  variant="ghost"
                  size="sm"
                  icon={<RotateCcw size={13} aria-hidden="true" />}
                  onClick={() => {
                    const base = nextRowSeq + 1;
                    setNextRowSeq(base + DEFAULT_CAJA_EXPENSE_CATEGORIES.length);
                    setCategories(toCategoryRows(DEFAULT_CAJA_EXPENSE_CATEGORIES, `reset-${base}`));
                  }}
                />
              </HStack>
              {categories.length === 0 ? (
                <Text type="supporting" color="secondary">
                  Sin categorías: al registrar un gasto solo escribirás el concepto
                </Text>
              ) : (
                <VStack as="ul" className="ad-row-list ad-caja-category-list" gap={0}>
                  {categories.map((row, index) => (
                    <HStack
                      as="li"
                      key={row.id}
                      justify="between"
                      align="center"
                      gap={2}
                      className="ad-caja-category-row"
                    >
                      <TextInput
                        label={`Categoría ${index + 1}`}
                        isLabelHidden
                        size="sm"
                        value={row.value}
                        onChange={(next) =>
                          setCategories((current) =>
                            current.map((item) =>
                              item.id === row.id ? { ...item, value: next } : item,
                            ),
                          )
                        }
                        containerClassName="rb-grow"
                      />
                      <IconButton
                        type="button"
                        size="sm"
                        variant="ghost"
                        label={`Quitar ${row.value || `categoría ${index + 1}`}`}
                        icon={<X size={14} aria-hidden="true" />}
                        onClick={() =>
                          setCategories((current) =>
                            current.filter((item) => item.id !== row.id),
                          )
                        }
                      />
                    </HStack>
                  ))}
                </VStack>
              )}
              <HStack gap={2} align="end">
                <TextInput
                  label="Nueva categoría"
                  placeholder="Ej. Acetona"
                  value={newCategory}
                  onChange={setNewCategory}
                  containerClassName="rb-grow"
                  onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCategory();
                    }
                  }}
                />
                <Button
                  type="button"
                  label="Agregar"
                  variant="secondary"
                  icon={<Plus size={14} aria-hidden="true" />}
                  isDisabled={!canAddCategory}
                  onClick={handleAddCategory}
                />
              </HStack>
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {categories.length} de {CAJA_EXPENSE_CATEGORY_MAX} categorías.
              </Text>
            </VStack>
          </VStack>
        </form>
      )}
    </FormDialog>
  );
}
