'use client';

import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Banner } from '@astryxdesign/core/Banner';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Button } from '@astryxdesign/core/Button';
import { CreditCard, Wallet } from 'lucide-react';
import { CopyableField, StatusTag, SurfaceCard } from '@/components/ui';
import { cajaHref } from '@/lib/admin-links';
import type { PaymentMode, SalonSettings } from '@/lib/types';
import { validateDepositClabe } from '@/components/admin/marca/brandFormUtils';

interface DepositSettingsSectionProps {
  draft: SalonSettings;
  isDepositEnabled: boolean;
  depositAmountCents: number;
  depositBeneficiary: string;
  mercadoPagoConfigured?: boolean;
  appUrl?: string;
  highlighted?: boolean;
  onUpdateDraft: (patch: Partial<SalonSettings>) => void;
}

export function DepositSettingsSection({
  draft,
  isDepositEnabled,
  depositAmountCents,
  depositBeneficiary,
  mercadoPagoConfigured = false,
  appUrl = '',
  highlighted = false,
  onUpdateDraft,
}: DepositSettingsSectionProps) {
  const [clabeBlurred, setClabeBlurred] = useState(false);
  const webhookUrl = appUrl
    ? `${appUrl.replace(/\/+$/, '')}/api/webhooks/mercadopago`
    : '/api/webhooks/mercadopago';

  const paymentOptions: Array<{ value: PaymentMode; label: string }> = [
    {
      value: 'manual_transfer',
      label: 'Transferencia ($0 comisión)',
    },
    ...(mercadoPagoConfigured || draft.paymentMode === 'mercadopago'
      ? [
          {
            value: 'mercadopago' as const,
            label: mercadoPagoConfigured
              ? 'Mercado Pago automático'
              : 'Mercado Pago (aún no activado)',
          },
        ]
      : []),
    ...(draft.paymentMode === 'stripe'
      ? [
          {
            value: 'stripe' as const,
            label: 'Cobro con tarjeta (aún no activado)',
          },
        ]
      : []),
    {
      value: 'none',
      label: 'Sin anticipo',
    },
  ];

  const paymentModeHint =
    draft.paymentMode === 'manual_transfer'
      ? 'Tus clientas ven tu CLABE y suben su comprobante sin comisiones'
      : draft.paymentMode === 'mercadopago'
        ? mercadoPagoConfigured
          ? 'Acepta tarjeta, transferencia u OXXO con confirmación automática'
          : 'Aún no está activado. Usa Transferencia o pídelo a soporte'
        : draft.paymentMode === 'stripe'
          ? 'Aún no está activado. Cambia a Transferencia o pídelo a soporte'
          : 'Las clientas apartan su lugar sin pagar anticipo';

  const clabeError = isDepositEnabled ? validateDepositClabe(draft.depositClabe) : null;

  const modeBadgeLabel =
    draft.paymentMode === 'mercadopago'
      ? 'Mercado Pago'
      : draft.paymentMode === 'stripe'
        ? 'Tarjeta en línea'
        : draft.paymentMode === 'manual_transfer'
          ? 'Transferencia'
          : 'Sin anticipo';

  return (
    <SurfaceCard
      id="brand-spei-heading"
      className={highlighted ? 'ad-row-highlight' : undefined}
      icon={<Wallet size={16} aria-hidden="true" />}
      title="Cobro y anticipo"
      subtitle="Método de cobro y datos bancarios para apartar cita"
      badge={
        <StatusTag
          tone={isDepositEnabled ? 'success' : 'neutral'}
          label={modeBadgeLabel}
          showDot
        />
      }
      actions={
        <HStack gap={2} align="center">
          {isDepositEnabled ? (
            <Button
              label="Ver anticipos en Caja"
              variant="ghost"
              size="sm"
              href={cajaHref({ tab: 'anticipos' })}
            />
          ) : null}
          <Switch
            label="Pedir anticipo"
            isLabelHidden
            value={isDepositEnabled}
            onChange={(enabled) =>
              onUpdateDraft({
                paymentMode: enabled ? 'manual_transfer' : 'none',
              })
            }
          />
        </HStack>
      }
    >
      <VStack gap={3} className="ad-card-body" paddingBlockStart={4}>
        <Selector
          label="Cómo apartan sus citas tus clientas"
          value={draft.paymentMode}
          onChange={(v) => {
            if (
              v === 'manual_transfer' ||
              v === 'mercadopago' ||
              v === 'stripe' ||
              v === 'none'
            ) {
              onUpdateDraft({ paymentMode: v });
            }
          }}
          options={paymentOptions}
        />

        <Text type="supporting" color="secondary">
          {paymentModeHint}
        </Text>

        {draft.paymentMode === 'mercadopago' && !mercadoPagoConfigured ? (
          <Banner
            status="warning"
            role="status"
            title="Cobro con tarjeta aún no activado"
            description="Mientras tanto usa Transferencia para que tus clientas reciban tu CLABE y suban su comprobante."
          />
        ) : null}

        {draft.paymentMode === 'stripe' ? (
          <Banner
            status="warning"
            role="status"
            title="Cobro con tarjeta aún no activado"
            description="Cambia a Transferencia para cobrar anticipos sin interrupciones."
          />
        ) : null}

        {isDepositEnabled ? (
          <VStack gap={3}>
            <Grid columns={{ minWidth: 160, max: 2 }} gap={3}>
              <NumberInput
                label={`Monto de anticipo (${draft.currency || 'MXN'})`}
                value={Math.round(depositAmountCents / 100)}
                min={0}
                onChange={(v) =>
                  onUpdateDraft({
                    depositAmountCents: Math.max(0, Math.round(v * 100)),
                  })
                }
              />
              <TextInput
                label="Banco"
                placeholder="Mercado Pago"
                value={draft.depositBankName}
                onChange={(v) => onUpdateDraft({ depositBankName: v })}
              />
            </Grid>
            <TextInput
              label="Titular de la cuenta"
              placeholder="Nombre completo del titular"
              value={depositBeneficiary}
              onChange={(v) =>
                onUpdateDraft({ depositBeneficiary: v, depositAccountHolder: v })
              }
            />
            <TextInput
              label="Cuenta CLABE"
              description="18 dígitos sin guiones (los espacios no afectan)"
              placeholder="0000 0000 0000 000000"
              inputMode="numeric"
              autoCapitalize="none"
              hasAutoCorrect={false}
              hasSpellCheck={false}
              value={draft.depositClabe}
              status={
                clabeError &&
                (clabeBlurred || (draft.depositClabe ?? '').replace(/\s+/g, '').length >= 18)
                  ? { type: 'error', message: clabeError }
                  : undefined
              }
              onBlur={() => setClabeBlurred(true)}
              onChange={(v) => onUpdateDraft({ depositClabe: v })}
            />
            <TextArea
              label="Indicaciones para enviar el comprobante"
              description="Se muestra directamente en la sección de anticipo en su página de cita."
              value={draft.depositInstructions}
              onChange={(v) => onUpdateDraft({ depositInstructions: v })}
              rows={2}
            />
          </VStack>
        ) : (
          <Text type="supporting" color="secondary">
            Sin anticipo: tus clientas agendan directo sin subir comprobante
          </Text>
        )}
        <Collapsible
          defaultIsOpen={false}
          trigger={
            <HStack gap={2} align="center" justify="between" width="100%">
              <HStack gap={2} align="center">
                <CreditCard size={15} aria-hidden="true" />
                <Text size="sm" weight="semibold">
                  Cobro automático con Mercado Pago
                </Text>
              </HStack>
              <StatusTag
                tone={mercadoPagoConfigured ? 'success' : 'neutral'}
                label={mercadoPagoConfigured ? 'Listo para activar' : 'Pendiente de conexión'}
              />
            </HStack>
          }
        >
          <VStack gap={3} paddingBlockStart={3}>
            <Text type="supporting" color="secondary" textWrap="pretty">
              {mercadoPagoConfigured
                ? 'Tu integración con Mercado Pago Checkout Pro está lista. Al activarla, tus clientas pagan su anticipo con tarjeta, transferencia u OXXO y su cita se confirma al instante sin revisar capturas.'
                : 'Cuando quieras automatizar anticipos con tarjeta u OXXO sin revisar capturas SPEI, conecta tu cuenta de Mercado Pago en tu servidor y registra esta dirección de notificaciones:'}
            </Text>
            <CopyableField
              label="URL de notificaciones (webhook)"
              value={webhookUrl}
              copyLabel="Copiar URL de webhook de Mercado Pago"
            />
            {mercadoPagoConfigured && draft.paymentMode !== 'mercadopago' ? (
              <HStack>
                <Button
                  type="button"
                  label="Activar cobro automático"
                  variant="secondary"
                  size="sm"
                  onClick={() => onUpdateDraft({ paymentMode: 'mercadopago' })}
                />
              </HStack>
            ) : null}
          </VStack>
        </Collapsible>
      </VStack>
    </SurfaceCard>
  );
}
