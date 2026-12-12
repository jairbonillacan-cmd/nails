'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { ArrowRight, CreditCard, SlidersHorizontal } from 'lucide-react';
import {
  SkeletonBlock,
  StatusTag,
  SurfaceCard,
  type StatusTagTone,
  DisclosureCard,
} from '@/components/ui';
import { ajustesHref } from '@/lib/admin-links';
import type {
  NotificationChannel,
  NotificationWorkflow,
  PaymentMode,
  SalonSettings,
  ScheduledNotification,
} from '@/lib/types';

const TechnicalSettingsSection = dynamic(
  () =>
    import('@/components/admin/integraciones/TechnicalSettingsSection').then(
      (mod) => mod.TechnicalSettingsSection,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="18rem" radius={3} />,
  },
);

interface PaymentsAnalyticsSectionProps {
  settings: SalonSettings;
  depositLabel: string;
  canAccessSettings: boolean;
  initialOpenMore?: boolean;
  focusTargetId?: string | null;
  mercadoPagoConfigured: boolean;
  twilioSmsConfigured: boolean;
  timezone: string;
  googleCalendarTechUrl: string;
  workflows: NotificationWorkflow[];
  notifications: ScheduledNotification[];
  savingSettings: boolean;
  onSaveSettingsPatch: (patch: Record<string, unknown>) => Promise<boolean>;
  onToggleSmsChannel: (
    workflowId: string,
    currentChannels: NotificationChannel[],
    enabled: boolean,
  ) => void;
}

function paymentModeChip(mode: PaymentMode): {
  label: string;
  tone: StatusTagTone;
} {
  if (mode === 'manual_transfer') return { label: 'Transferencia SPEI', tone: 'success' };
  if (mode === 'mercadopago') return { label: 'Mercado Pago', tone: 'accent' };
  if (mode === 'stripe') return { label: 'Tarjeta en línea', tone: 'accent' };
  return { label: 'Sin anticipo', tone: 'neutral' };
}

function buildPaymentStatusSummary(
  settings: SalonSettings,
  depositLabel: string,
  mercadoPagoConfigured: boolean,
): string {
  if (settings.paymentMode === 'none') {
    return 'Las citas se apartan sin anticipo en línea';
  }
  if (settings.paymentMode === 'manual_transfer') {
    const cleanClabe = settings.depositClabe.replace(/\s+/g, '');
    const suffix = cleanClabe.length >= 4 ? ` · CLABE terminada en ${cleanClabe.slice(-4)}` : '';
    return `Anticipo ${depositLabel} por ${settings.depositBankName || 'transferencia'}${suffix}`;
  }
  if (settings.paymentMode === 'mercadopago') {
    return mercadoPagoConfigured
      ? `Cobro automático de ${depositLabel} activo con Mercado Pago`
      : `Anticipo de ${depositLabel} pendiente de activar en Mercado Pago`;
  }
  return `Cobro con tarjeta pendiente de activar (${depositLabel})`;
}

export function PaymentsAnalyticsSection({
  settings,
  depositLabel,
  canAccessSettings,
  initialOpenMore = false,
  focusTargetId = null,
  mercadoPagoConfigured,
  twilioSmsConfigured,
  timezone,
  googleCalendarTechUrl,
  workflows,
  notifications,
  savingSettings,
  onSaveSettingsPatch,
  onToggleSmsChannel,
}: PaymentsAnalyticsSectionProps) {
  const [isMoreOpen, setIsMoreOpen] = useState(initialOpenMore);
  const [hasOpenedMore, setHasOpenedMore] = useState(initialOpenMore);
  const payBadge = paymentModeChip(settings.paymentMode);
  const summaryLine = buildPaymentStatusSummary(settings, depositLabel, mercadoPagoConfigured);

  return (
    <VStack gap={5}>
      <SurfaceCard
        id="payments-heading"
        icon={<CreditCard size={18} aria-hidden="true" />}
        title="Cobro en línea"
        subtitle="El método de anticipo, la CLABE y Mercado Pago se editan en Ajustes"
        badge={<StatusTag tone={payBadge.tone} label={payBadge.label} showDot />}
        actions={
          canAccessSettings ? (
            <Button
              label="Configurar en Ajustes"
              variant="secondary"
              size="sm"
              icon={<ArrowRight size={14} aria-hidden="true" />}
              href={ajustesHref({ tab: 'cobro' })}
            />
          ) : undefined
        }
      >
        <VStack gap={2} className="ad-card-body" paddingBlockStart={3}>
          <HStack justify="between" align="center" gap={2} wrap="wrap" className="ad-subpanel">
            <Text size="sm" weight="medium" hasTabularNumbers>
              {summaryLine}
            </Text>
            <StatusTag
              tone={
                settings.paymentMode === 'manual_transfer' ||
                (settings.paymentMode === 'mercadopago' && mercadoPagoConfigured)
                  ? 'success'
                  : settings.paymentMode === 'none'
                    ? 'neutral'
                    : 'warning'
              }
              label={
                settings.paymentMode === 'manual_transfer'
                  ? '$0 comisión'
                  : settings.paymentMode === 'mercadopago'
                    ? mercadoPagoConfigured
                      ? 'Conectado'
                      : 'Por activar'
                    : settings.paymentMode === 'none'
                      ? 'Opcional'
                      : 'Por activar'
              }
            />
          </HStack>
        </VStack>
      </SurfaceCard>

      <DisclosureCard
        isOpen={isMoreOpen}
        onOpenChange={(next) => {
          setIsMoreOpen(next);
          if (next) setHasOpenedMore(true);
        }}
        trigger={
          <HStack justify="between" align="center" gap={2} width="100%" wrap="wrap">
            <HStack gap={2} align="center">
              <SlidersHorizontal size={15} aria-hidden="true" />
              <VStack gap={0}>
                <Text weight="semibold" size="base">
                  Más herramientas
                </Text>
                <Text type="supporting" color="secondary">
                  Anuncios, reseñas, mensajes SMS, envíos recientes y enlace de Google Calendar
                </Text>
              </VStack>
            </HStack>
            <StatusTag label="Opcional" tone="neutral" />
          </HStack>
        }
      >
        {hasOpenedMore ? (
          <TechnicalSettingsSection
            settings={settings}
            focusTargetId={focusTargetId}
            twilioSmsConfigured={twilioSmsConfigured}
            timezone={timezone}
            googleCalendarTechUrl={googleCalendarTechUrl}
            workflows={workflows}
            notifications={notifications}
            savingSettings={savingSettings}
            onSaveSettingsPatch={onSaveSettingsPatch}
            onToggleSmsChannel={onToggleSmsChannel}
          />
        ) : null}
      </DisclosureCard>
    </VStack>
  );
}
