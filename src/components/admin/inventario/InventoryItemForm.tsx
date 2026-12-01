'use client';

import type React from 'react';
import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { Grid } from '@astryxdesign/core/Grid';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { PackagePlus, Save } from 'lucide-react';
import type { InventoryItem } from '@/lib/types';
import type { FormSubmitResult } from '@/lib/forms/form-submit';
import { FormDialog, type FormDialogControls } from '@/components/ui/FormDialog';
import { FormDialogLauncher } from '@/components/ui/FormDialogLauncher';

export interface NewInventoryItemInput {
  sku: string;
  name: string;
  category: InventoryItem['category'];
  unit: string;
  stockQuantity: number;
  minStockAlert: number;
  costCents: number;
  retailPriceCents: number;
  isForRetail: boolean;
  isActive: true;
}

export interface UpdateInventoryItemInput {
  id: string;
  sku?: string;
  name: string;
  category: InventoryItem['category'];
  unit: string;
  minStockAlert: number;
  costCents: number;
  retailPriceCents: number;
  isForRetail: boolean;
  isActive: boolean;
}

interface InventoryItemFormProps {
  currency: 'MXN' | 'USD';
  onCreateItem: (item: NewInventoryItemInput) => Promise<FormSubmitResult>;
}

interface InventoryItemEditDialogProps {
  item: InventoryItem | null;
  currency: 'MXN' | 'USD';
  onOpenChange: (open: boolean) => void;
  onUpdateItem: (item: UpdateInventoryItemInput) => Promise<FormSubmitResult>;
}

export function InventoryItemForm({ currency, onCreateItem }: InventoryItemFormProps) {
  return (
    <FormDialogLauncher
      triggerLabel="Agregar producto"
      title="Agregar producto"
      icon={<PackagePlus size={16} aria-hidden="true" />}
      submitFooter={{
        formId: CREATE_FORM_ID,
        submitLabel: 'Guardar producto',
        submitIcon: <PackagePlus size={15} aria-hidden="true" />,
      }}
    >
      {(controls) => (
        <InventoryItemFormBody
          formId={CREATE_FORM_ID}
          currency={currency}
          onCreateItem={onCreateItem}
          controls={controls}
        />
      )}
    </FormDialogLauncher>
  );
}

export function InventoryItemEditDialog({
  item,
  currency,
  onOpenChange,
  onUpdateItem,
}: InventoryItemEditDialogProps) {
  return (
    <FormDialog
      isOpen={Boolean(item)}
      onOpenChange={onOpenChange}
      title={item ? `Editar · ${item.name}` : 'Editar producto'}
      submitFooter={{
        formId: EDIT_FORM_ID,
        submitLabel: 'Guardar cambios',
        submitIcon: <Save size={15} aria-hidden="true" />,
      }}
    >
      {(controls) =>
        item ? (
          <InventoryItemFormBody
            key={item.id}
            formId={EDIT_FORM_ID}
            editingItem={item}
            currency={currency}
            onUpdateItem={onUpdateItem}
            controls={controls}
          />
        ) : null
      }
    </FormDialog>
  );
}

const CREATE_FORM_ID = 'inventory-item-create-form';
const EDIT_FORM_ID = 'inventory-item-edit-form';

const CATEGORY_OPTIONS: Array<{ value: InventoryItem['category']; label: string }> = [
  { value: 'Gel / Esmalte', label: 'Gel / Esmalte' },
  { value: 'Acrílico', label: 'Acrílico' },
  { value: 'Insumo', label: 'Material de salón' },
  { value: 'Decoración', label: 'Decoración' },
  { value: 'Reventa', label: 'Para venta al público' },
];

export function inventoryCategoryLabel(category: InventoryItem['category']): string {
  return CATEGORY_OPTIONS.find((opt) => opt.value === category)?.label ?? category;
}

function InventoryItemFormBody({
  formId,
  editingItem,
  currency,
  onCreateItem,
  onUpdateItem,
  controls,
}: {
  formId: string;
  editingItem?: InventoryItem;
  currency: 'MXN' | 'USD';
  onCreateItem?: (item: NewInventoryItemInput) => Promise<FormSubmitResult>;
  onUpdateItem?: (item: UpdateInventoryItemInput) => Promise<FormSubmitResult>;
  controls: FormDialogControls;
}) {
  const isEditing = Boolean(editingItem);
  const [name, setName] = useState(editingItem?.name ?? '');
  const [sku, setSku] = useState(editingItem?.sku ?? '');
  const [category, setCategory] = useState<InventoryItem['category']>(
    editingItem?.category ?? 'Gel / Esmalte',
  );
  const [unit, setUnit] = useState(editingItem?.unit ?? 'frasco');
  const [stock, setStock] = useState(editingItem?.stockQuantity ?? 5);
  const [minAlert, setMinAlert] = useState(editingItem?.minStockAlert ?? 2);
  const [costMxn, setCostMxn] = useState(() =>
    editingItem ? Number((editingItem.costCents / 100).toFixed(2)) : 150,
  );
  const [retailMxn, setRetailMxn] = useState(() =>
    editingItem ? Number((editingItem.retailPriceCents / 100).toFixed(2)) : 0,
  );
  const [isForRetail, setIsForRetail] = useState(editingItem?.isForRetail ?? false);
  const [hasTriedSubmit, setHasTriedSubmit] = useState(false);
  const isNameValid = name.trim().length >= 2;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setHasTriedSubmit(true);
    if (!isNameValid) return;
    if (editingItem && onUpdateItem) {
      const normalizedSku = sku.trim() || editingItem.sku.trim();
      controls.submit(() =>
        onUpdateItem({
          id: editingItem.id,
          ...(normalizedSku ? { sku: normalizedSku } : {}),
          name: name.trim(),
          category,
          unit: unit.trim() || 'pieza',
          minStockAlert: minAlert,
          costCents: Math.round(costMxn * 100),
          retailPriceCents: isForRetail ? Math.round(retailMxn * 100) : 0,
          isForRetail,
          isActive: editingItem.isActive,
        }),
      );
      return;
    }
    if (!onCreateItem) return;
    const generatedCode = sku.trim() || `PROD-${String(Date.now()).slice(-4)}`;
    controls.submit(() =>
      onCreateItem({
        sku: generatedCode,
        name: name.trim(),
        category,
        unit: unit.trim() || 'pieza',
        stockQuantity: stock,
        minStockAlert: minAlert,
        costCents: Math.round(costMxn * 100),
        retailPriceCents: isForRetail ? Math.round(retailMxn * 100) : 0,
        isForRetail,
        isActive: true,
      }),
    );
  };

  return (
    <form id={formId} onSubmit={handleSubmit} noValidate>
      <VStack gap={3}>
        <TextInput
          label="Nombre"
          placeholder="Ejemplo: Top coat brillante"
          value={name}
          onChange={setName}
          isRequired
          hasAutoFocus
          status={
            hasTriedSubmit && !isNameValid
              ? { type: 'error', message: 'Escribe el nombre del producto (mínimo 2 letras).' }
              : undefined
          }
        />
        <Grid columns={{ minWidth: 130, max: 2 }} gap={2}>
          <Selector
            label="Categoría"
            value={category}
            onChange={(v) => {
              const next = CATEGORY_OPTIONS.find((option) => option.value === v);
              if (next) setCategory(next.value);
            }}
            options={CATEGORY_OPTIONS}
          />
          <TextInput
            label="Se cuenta por"
            placeholder="Ejemplo: frasco o pieza"
            value={unit}
            onChange={setUnit}
          />
        </Grid>
        {isEditing ? (
          <NumberInput
            label="Avisarme si quedan (existencias mínimas)"
            value={minAlert}
            min={0}
            isIntegerOnly
            onChange={setMinAlert}
          />
        ) : (
          <Grid columns={{ minWidth: 130, max: 2 }} gap={2}>
            <NumberInput
              label="Existencias actuales"
              value={stock}
              min={0}
              isIntegerOnly
              onChange={setStock}
            />
            <NumberInput
              label="Avisarme si quedan"
              value={minAlert}
              min={0}
              isIntegerOnly
              onChange={setMinAlert}
            />
          </Grid>
        )}
        <NumberInput
          label={`Te costó (${currency})`}
          value={costMxn}
          min={0}
          onChange={setCostMxn}
        />
        <Switch
          label="Para venta al público"
          description="Al venderlo se registra directo en Caja."
          value={isForRetail}
          onChange={setIsForRetail}
        />
        {isForRetail ? (
          <NumberInput
            label={`Precio de venta (${currency})`}
            value={retailMxn}
            min={0}
            onChange={setRetailMxn}
          />
        ) : null}
        <TextInput
          label="Código interno"
          description="Si lo dejas vacío lo creamos por ti."
          placeholder="Ejemplo: GEL-01"
          value={sku}
          onChange={setSku}
          isOptional
        />
      </VStack>
    </form>
  );
}
