'use client';

import type React from 'react';
import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Divider } from '@astryxdesign/core/Divider';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import {
  BarChart3,
  Boxes,
  CalendarDays,
  Package,
  SlidersHorizontal,
} from 'lucide-react';
import { UploadDropzone } from '@/components/ui/UploadDropzone';
import { prepareClientImageFile, readFileAsDataUrl } from '@/components/booking/bookingHelpers';
import {
  agendaHref,
  fidelizacionHref,
  inventarioHref,
  reportesHref,
} from '@/lib/admin-links';
import { formatCurrency } from '@/lib/format';
import type { Service } from '@/lib/types';

interface CategoryOption {
  value: string;
  label: string;
}

interface ServiceEditorPanelProps {
  formId: string;
  draft: Partial<Service>;
  categoryOptions: readonly CategoryOption[];
  currency: 'MXN' | 'USD';
  defaultDepositCents: number;
  hasCleanupTime: boolean;
  hasCustomAdvancedValues: boolean;
  saving: boolean;
  menuPosition: number | null;
  menuPositionCount: number;
  canViewReports?: boolean;
  canViewLoyalty?: boolean;
  canViewInventory?: boolean;
  submitDisabledHint?: string | null;
  onChangeMenuPosition: (position: number) => void;
  onChangeDraft: (next: Partial<Service>) => void;
  onToggleCleanupTime: (checked: boolean) => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function ServiceEditorPanel({
  formId,
  draft,
  categoryOptions,
  currency,
  defaultDepositCents,
  hasCleanupTime,
  hasCustomAdvancedValues,
  saving,
  menuPosition,
  menuPositionCount,
  canViewReports = true,
  canViewLoyalty = true,
  canViewInventory = true,
  submitDisabledHint = null,
  onChangeMenuPosition,
  onChangeDraft,
  onToggleCleanupTime,
  onSubmit,
}: ServiceEditorPanelProps) {
  const isDepositRequired = draft.depositRequired ?? true;
  const effectiveDepositCents = draft.depositAmountCents ?? defaultDepositCents;
  const hasCustomDeposit = isDepositRequired && effectiveDepositCents !== defaultDepositCents;
  const [photoError, setPhotoError] = useState<string | null>(null);
  const customPhoto = draft.imageUrl?.trim() || null;
  const serviceNameForLinks = draft.name?.trim() || '';

  const handlePhotoFile = async (file: File | null) => {
    if (!file) return;
    setPhotoError(null);
    const prepared = await prepareClientImageFile(file);
    if (prepared.error) {
      setPhotoError(prepared.error);
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(prepared.file);
      onChangeDraft({ ...draft, imageUrl: dataUrl });
    } catch {
      setPhotoError('No se pudo leer esa foto. Intenta con otra.');
    }
  };

  return (
      <form id={formId} onSubmit={onSubmit}>
        <VStack gap={3}>
          <TextInput
            label="Nombre"
            placeholder="Ejemplo: Uñas acrílicas"
            value={draft.name || ''}
            onChange={(v) => onChangeDraft({ ...draft, name: v })}
            isRequired
          />

          <VStack gap={2}>
            <Grid columns={{ minWidth: 140, max: 2 }} gap={3}>
              <NumberInput
                label={`Precio (${currency})`}
                value={(draft.priceCents ?? 0) / 100}
                min={0}
                onChange={(v) =>
                  onChangeDraft({ ...draft, priceCents: Math.round(v * 100) })
                }
              />
              <NumberInput
                label="Duración (min)"
                value={draft.durationMinutes ?? 60}
                min={15}
                max={480}
                isIntegerOnly
                onChange={(v) => onChangeDraft({ ...draft, durationMinutes: v })}
              />
            </Grid>
            <Switch
              label="Mostrar como «Desde»"
              description="Para precios que cambian según largo o diseño."
              size="sm"
              value={Boolean(draft.isStartingPrice)}
              onChange={(v) => onChangeDraft({ ...draft, isStartingPrice: v })}
            />
          </VStack>

          <Selector
            label="Categoría"
            value={draft.categoryId ?? ''}
            onChange={(v) => onChangeDraft({ ...draft, categoryId: v || null })}
            options={[...categoryOptions]}
          />

          {menuPosition !== null && menuPositionCount > 1 ? (
            <NumberInput
              label="Lugar en el menú"
              description={`1 es el primero que ven tus clientas. Tienes ${menuPositionCount} servicios.`}
              value={menuPosition}
              min={1}
              max={menuPositionCount}
              isIntegerOnly
              onChange={(v) =>
                onChangeMenuPosition(Math.min(menuPositionCount, Math.max(1, Math.round(v))))
              }
            />
          ) : null}

          <UploadDropzone
            label="Foto del servicio"
            helperText={
              customPhoto
                ? 'Esta foto aparece en tu menú y al reservar.'
                : 'Sin foto propia se usa una foto de ejemplo. Sube una de tus trabajos para que se vea tuyo.'
            }
            previewUrl={customPhoto}
            previewAlt={draft.name ? `Foto de ${draft.name}` : 'Foto del servicio'}
            placeholder="Elige una foto de este servicio"
            readyLabel="Foto lista"
            replaceLabel="Cambiar foto"
            clearLabel="Usar foto de ejemplo"
            error={photoError}
            isDisabled={saving}
            isOptional
            onSelectFile={(file) => void handlePhotoFile(file)}
            onClear={() => onChangeDraft({ ...draft, imageUrl: null })}
          />

          <Divider />

          <Collapsible
            className="ad-disclosure"
            defaultIsOpen={false}
            trigger={
              <HStack justify="between" align="center" gap={2} width="100%">
                <HStack gap={2} align="center">
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  <Text weight="semibold" size="sm">
                    Más opciones
                  </Text>
                </HStack>
                <Text type="supporting" color="secondary">
                  {hasCustomAdvancedValues ? 'Personalizado' : 'Limpieza, anticipo, enlace privado'}
                </Text>
              </HStack>
            }
          >
            <VStack gap={3} paddingBlockStart={3}>
              <TextArea
                label="Descripción"
                placeholder="Cuenta qué incluye la técnica para ahorrar preguntas por mensaje."
                value={draft.description || ''}
                onChange={(v) => onChangeDraft({ ...draft, description: v })}
                rows={2}
              />

              <Divider />

              <VStack gap={2}>
                <Switch
                  label="Tiempo de limpieza"
                  description="Minutos libres antes o después de la cita para preparar tu mesa."
                  value={hasCleanupTime}
                  onChange={onToggleCleanupTime}
                />
                {hasCleanupTime ? (
                  <Grid columns={{ minWidth: 140, max: 2 }} gap={2}>
                    <NumberInput
                      label="Antes de la cita (min)"
                      value={draft.bufferBeforeMinutes ?? 0}
                      min={0}
                      max={120}
                      isIntegerOnly
                      onChange={(v) =>
                        onChangeDraft({ ...draft, bufferBeforeMinutes: v })
                      }
                    />
                    <NumberInput
                      label="Después de la cita (min)"
                      value={draft.bufferAfterMinutes ?? 0}
                      min={0}
                      max={120}
                      isIntegerOnly
                      onChange={(v) =>
                        onChangeDraft({ ...draft, bufferAfterMinutes: v })
                      }
                    />
                  </Grid>
                ) : null}
              </VStack>

              <Divider />

              <VStack gap={2}>
                <Switch
                  label="Pedir anticipo en este servicio"
                  description={`Por defecto del salón se piden ${formatCurrency(defaultDepositCents, currency)}. Desactívalo solo si este servicio no requiere anticipo.`}
                  value={isDepositRequired}
                  onChange={(v) =>
                    onChangeDraft({
                      ...draft,
                      depositRequired: v,
                      depositAmountCents: v
                        ? effectiveDepositCents > 0
                          ? effectiveDepositCents
                          : defaultDepositCents
                        : draft.depositAmountCents ?? defaultDepositCents,
                    })
                  }
                />
                {isDepositRequired ? (
                  <VStack gap={2}>
                    <NumberInput
                      label={`Anticipo (${currency})`}
                      description={
                        hasCustomDeposit
                          ? `Monto personalizado (el anticipo general del salón es ${formatCurrency(defaultDepositCents, currency)}).`
                          : 'Usa el mismo monto que el anticipo general del salón.'
                      }
                      value={effectiveDepositCents / 100}
                      min={0}
                      onChange={(v) =>
                        onChangeDraft({
                          ...draft,
                          depositAmountCents: Math.round(v * 100),
                        })
                      }
                    />
                    {hasCustomDeposit ? (
                      <HStack justify="start">
                        <Button
                          type="button"
                          label={`Usar anticipo del salón (${formatCurrency(defaultDepositCents, currency)})`}
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            onChangeDraft({
                              ...draft,
                              depositAmountCents: defaultDepositCents,
                            })
                          }
                        />
                      </HStack>
                    ) : null}
                  </VStack>
                ) : null}
              </VStack>

              <Divider />

              <Switch
                label="Solo con enlace privado"
                description="No aparece en tu página; solo reserva quien tenga el enlace."
                value={Boolean(draft.isPrivate)}
                onChange={(v) => onChangeDraft({ ...draft, isPrivate: v })}
              />

              <Switch
                label="Pedir foto de inspiración"
                description="Tu clienta puede subir una foto del diseño que quiere."
                value={Boolean(draft.allowInspoPhoto)}
                onChange={(v) => onChangeDraft({ ...draft, allowInspoPhoto: v })}
              />

              <Switch
                label="Aprobar cada cita a mano"
                description="La cita queda pendiente hasta que tú la confirmes."
                value={Boolean(draft.requiresConfirmation)}
                onChange={(v) =>
                  onChangeDraft({ ...draft, requiresConfirmation: v })
                }
              />
            </VStack>
          </Collapsible>

          {draft.id && serviceNameForLinks ? (
            <>
              <Divider />
              <VStack gap={1.5}>
                <Text type="supporting" color="secondary">
                  Accesos relacionados
                </Text>
                <HStack gap={1.5} align="center" wrap="wrap">
                  <Button
                    label="Ver citas"
                    variant="secondary"
                    size="sm"
                    icon={<CalendarDays size={14} aria-hidden="true" />}
                    href={agendaHref({ q: serviceNameForLinks })}
                  />
                  {canViewReports ? (
                    <Button
                      label="Rentabilidad"
                      variant="secondary"
                      size="sm"
                      icon={<BarChart3 size={14} aria-hidden="true" />}
                      href={reportesHref({ period: '30d' })}
                    />
                  ) : null}
                  {canViewLoyalty ? (
                    <Button
                      label="Paquetes"
                      variant="secondary"
                      size="sm"
                      icon={<Package size={14} aria-hidden="true" />}
                      href={fidelizacionHref({ tab: 'paquetes' })}
                    />
                  ) : null}
                  {canViewInventory ? (
                    <Button
                      label="Insumos"
                      variant="secondary"
                      size="sm"
                      icon={<Boxes size={14} aria-hidden="true" />}
                      href={inventarioHref({ filter: 'cabin' })}
                    />
                  ) : null}
                </HStack>
              </VStack>
            </>
          ) : null}
          {submitDisabledHint ? (
            <Text type="supporting" color="secondary" role="status">
              {submitDisabledHint}
            </Text>
          ) : null}
        </VStack>
      </form>
  );
}
