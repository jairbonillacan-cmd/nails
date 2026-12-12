'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Token } from '@astryxdesign/core/Token';
import { Banner } from '@astryxdesign/core/Banner';
import {
  Award,
  CalendarPlus,
  Camera,
  Check,
  Copy,
  MessageCircle,
  PackageCheck,
  Repeat,
} from 'lucide-react';
import { DisclosureCard, StatusTag, SurfaceCard } from '@/components/ui';
import {
  buildCheckoutReceiptText,
  buildCheckoutReceiptWhatsAppUrl,
} from '@/lib/booking/receipt';
import {
  DEFAULT_RETOUCH_SERIES_COUNT,
  DEFAULT_TOUCH_UP_DAYS,
  resolveRetouchIntervalWeeks,
} from '@/lib/booking/recurrence';
import { useCopyToClipboard } from '@/lib/hooks/useCopyToClipboard';
import type { BookingPaymentSummary } from '@/lib/payments/splits';
import type {
  BookingWithRelations,
  LoyaltyStamp,
  PaymentSplit,
  SalonSettings,
} from '@/lib/types';
import { formatCurrency, formatPaymentSplitMethodLabel } from '@/lib/format';
import { BookingResultPhotoSection } from './BookingResultPhotoSection';

export interface CompletedCheckoutState {
  summary: BookingPaymentSummary;
  splitsCount: number;
  stampAwarded: LoyaltyStamp | null;
  redeemedReward: boolean;
  redeemedPackageName: string | null;
  redeemedPackageRemainingSessions?: number | null;
}

interface CheckoutBalanceCardProps {
  heroRemainingCents: number;
  effectiveTotalCents: number;
  priorPaidCents: number;
  depositPaidCents?: number;
  draftTipCents: number;
  payButtonTotalLabel: string;
  selectedPackageName: string | null;
  hasExtraItem: boolean;
  existingSplits: PaymentSplit[];
  isSplitMode: boolean;
  combinedSummary: BookingPaymentSummary;
  currency: 'MXN' | 'USD';
}

export function CheckoutBalanceCard({
  heroRemainingCents,
  effectiveTotalCents,
  priorPaidCents,
  depositPaidCents = 0,
  draftTipCents,
  payButtonTotalLabel,
  selectedPackageName,
  hasExtraItem,
  existingSplits,
  isSplitMode,
  combinedSummary,
  currency,
}: CheckoutBalanceCardProps) {
  return (
    <SurfaceCard tone={heroRemainingCents > 0 ? 'accent' : 'subtle'} padded>
      <VStack gap={1.5}>
        <Text className="lk-serif" size="2xl" weight="bold" hasTabularNumbers>
          Falta cobrar: {formatCurrency(heroRemainingCents, currency)}
        </Text>
        <Text type="supporting" color="secondary" hasTabularNumbers>
          {selectedPackageName
            ? `Servicio cubierto con "${selectedPackageName}" (-1 sesión)`
            : priorPaidCents > 0
              ? depositPaidCents > 0 && priorPaidCents === depositPaidCents
                ? `Total ${formatCurrency(effectiveTotalCents, currency)} − Anticipo pagado ${formatCurrency(depositPaidCents, currency)}`
                : `Total ${formatCurrency(effectiveTotalCents, currency)} − Pagado ${formatCurrency(priorPaidCents, currency)}`
              : `Total del servicio${hasExtraItem ? ' + producto' : ''}: ${formatCurrency(effectiveTotalCents, currency)}`}
        </Text>
        {draftTipCents > 0 ? (
          <Text size="sm" weight="semibold" hasTabularNumbers>
            + Propina {formatCurrency(draftTipCents, currency)} · Total a recibir:{' '}
            {payButtonTotalLabel}
          </Text>
        ) : null}
        {existingSplits.length > 0 ? (
          <HStack gap={1.5} wrap="wrap" paddingBlockStart={1}>
            {existingSplits.map((split) => (
              <Token
                key={split.id}
                size="sm"
                color="green"
                label={`${formatPaymentSplitMethodLabel(split.method)} ${formatCurrency(split.amountCents, currency)}`}
              />
            ))}
          </HStack>
        ) : priorPaidCents > 0 ? (
          <HStack gap={1.5} wrap="wrap" paddingBlockStart={1}>
            <Token
              size="sm"
              color="green"
              label={`Anticipo pagado ${formatCurrency(priorPaidCents, currency)}`}
            />
          </HStack>
        ) : null}
        {isSplitMode && !selectedPackageName ? (
          <HStack justify="between" align="center" paddingBlockStart={1}>
            <Text type="supporting" color="secondary">
              Suma de métodos
            </Text>
            <StatusTag
              label={
                combinedSummary.isFullyPaid
                  ? combinedSummary.changeCents > 0
                    ? `Cambio ${formatCurrency(combinedSummary.changeCents, currency)}`
                    : 'Cuenta cubierta'
                  : `Faltan ${formatCurrency(combinedSummary.remainingCents, currency)}`
              }
              tone={combinedSummary.isFullyPaid ? 'success' : 'warning'}
              hasTabularNumbers
            />
          </HStack>
        ) : null}
      </VStack>
    </SurfaceCard>
  );
}

interface CheckoutReceiptViewProps {
  booking: BookingWithRelations;
  completedState: CompletedCheckoutState;
  salonSettings: Pick<SalonSettings, 'name' | 'currency' | 'timezone'>;
  stampsCount?: number | null;
  stampsRequired?: number | null;
  touchUpDays?: number;
  manageUrl?: string | null;
  canPublishToGallery?: boolean;
  onResultPhotoSaved?: () => Promise<void> | void;
  onScheduleRetouch: (
    booking: BookingWithRelations,
    options?: { recurring?: boolean },
  ) => void;
}

export function CheckoutReceiptView({
  booking,
  completedState,
  salonSettings,
  stampsCount = null,
  stampsRequired = null,
  touchUpDays = DEFAULT_TOUCH_UP_DAYS,
  manageUrl = null,
  canPublishToGallery = false,
  onResultPhotoSaved,
  onScheduleRetouch,
}: CheckoutReceiptViewProps) {
  const currency = salonSettings.currency;
  const recurrenceIntervalWeeks = resolveRetouchIntervalWeeks(touchUpDays);
  const copyFeedback = useCopyToClipboard(2200);
  const receiptInput = {
    settings: salonSettings,
    booking,
    paidCents: completedState.summary.paidCents,
    totalTipsCents: completedState.summary.totalTipsCents,
    stampAwarded: Boolean(completedState.stampAwarded),
    stampsCount,
    stampsRequired,
    redeemedPackageName: completedState.redeemedPackageName,
    packageRemainingSessions: completedState.redeemedPackageRemainingSessions ?? null,
    redeemedReward: completedState.redeemedReward,
    manageUrl,
  };
  const receiptText = buildCheckoutReceiptText(receiptInput);
  const receiptWaUrl = buildCheckoutReceiptWhatsAppUrl(receiptInput);

  const stampTagLabel =
    typeof stampsCount === 'number' && typeof stampsRequired === 'number'
      ? `+1 sello · ${stampsCount}/${stampsRequired}`
      : '+1 sello';

  return (
    <VStack gap={4}>
      <Banner
        status="success"
        role="status"
        title="Cobro registrado"
        description={`Cobrado ${formatCurrency(completedState.summary.paidCents, currency)}${
          completedState.summary.totalTipsCents > 0
            ? ` · Propina ${formatCurrency(completedState.summary.totalTipsCents, currency)}`
            : ''
        }. La cita quedó marcada como completada.`}
      />

      {completedState.stampAwarded ? (
        <SurfaceCard tone="accent" padded>
          <HStack justify="between" align="center" gap={2} wrap="wrap">
            <HStack gap={2} align="center">
              <Award size={15} aria-hidden="true" />
              <Text weight="semibold">Sello sumado a su tarjeta</Text>
            </HStack>
            <StatusTag label={stampTagLabel} tone="success" hasTabularNumbers />
          </HStack>
        </SurfaceCard>
      ) : null}

      {completedState.redeemedPackageName ? (
        <SurfaceCard tone="accent" padded>
          <HStack justify="between" align="center" gap={2} wrap="wrap">
            <HStack gap={2} align="center">
              <PackageCheck size={15} aria-hidden="true" />
              <Text weight="semibold">
                Sesión descontada: {completedState.redeemedPackageName}
              </Text>
            </HStack>
            <StatusTag label="-1 sesión" tone="success" />
          </HStack>
        </SurfaceCard>
      ) : null}

      {completedState.redeemedReward ? (
        <SurfaceCard tone="subtle" padded>
          <HStack justify="between" align="center" gap={2} wrap="wrap">
            <Text weight="semibold">Premio de tarjeta de sellos aplicado</Text>
            <StatusTag label="Canjeado" tone="info" />
          </HStack>
        </SurfaceCard>
      ) : null}

      <SurfaceCard tone="subtle" padded>
        <VStack gap={2}>
          <Text weight="semibold" size="base">
            Recibo digital
          </Text>
          <Text type="supporting" color="secondary">
            Envía o copia el comprobante con total cobrado
            {completedState.stampAwarded ? ', avance de sellos' : ''}
            {completedState.redeemedPackageName ? ', sesiones restantes' : ''} y enlace para reseña a{' '}
            {booking.client.fullName}.
          </Text>
          <HStack gap={2} wrap="wrap">
            {receiptWaUrl ? (
              <Button
                label="Enviar recibo por WhatsApp"
                variant="secondary"
                size="md"
                icon={<MessageCircle size={16} aria-hidden="true" />}
                href={receiptWaUrl}
                target="_blank"
                rel="noopener noreferrer"
              />
            ) : null}
            <Button
              type="button"
              label={copyFeedback.copied ? 'Resumen copiado' : 'Copiar resumen'}
              variant="ghost"
              size="md"
              icon={
                copyFeedback.copied ? (
                  <Check size={16} aria-hidden="true" />
                ) : (
                  <Copy size={16} aria-hidden="true" />
                )
              }
              onClick={() => void copyFeedback.copy(receiptText)}
            />
          </HStack>
        </VStack>
      </SurfaceCard>

      <DisclosureCard
        defaultIsOpen={false}
        trigger={
          <HStack gap={2} align="center" wrap="wrap">
            <Camera size={15} aria-hidden="true" />
            <Text weight="semibold" size="sm">
              Foto del set terminado
            </Text>
            <Text type="supporting" color="secondary">
              {booking.resultPhotoUrl
                ? 'Guardada · toca para ver o reemplazar'
                : canPublishToGallery
                  ? 'Expediente y publicación opcional en galería'
                  : 'Guardar en expediente'}
            </Text>
          </HStack>
        }
      >
        <VStack paddingBlockStart={3}>
          <BookingResultPhotoSection
            bookingId={booking.id}
            bookingCode={booking.bookingCode}
            currentResultPhotoUrl={booking.resultPhotoUrl}
            canPublishToGallery={canPublishToGallery}
            embedded
            onSaved={onResultPhotoSaved ?? (() => undefined)}
          />
        </VStack>
      </DisclosureCard>

      <SurfaceCard tone="accent" padded>
        <VStack gap={3}>
          <Text weight="semibold" size="base">
            ¿Agendamos su próximo retoque?
          </Text>
          <Text type="supporting" color="secondary">
            Deja lista la cita de {booking.client.fullName} con {booking.staff.name} en{' '}
            {touchUpDays} días sin volver a escribir sus datos.
          </Text>
          <VStack gap={2}>
            <Button
              type="button"
              label={`Agendar siguiente retoque (+${touchUpDays} días)`}
              variant="primary"
              size="md"
              width="100%"
              icon={<CalendarPlus size={16} aria-hidden="true" />}
              onClick={() => onScheduleRetouch(booking)}
            />
            <Button
              type="button"
              label={`Serie de ${DEFAULT_RETOUCH_SERIES_COUNT} retoques (cada ${recurrenceIntervalWeeks} sem)`}
              variant="secondary"
              size="sm"
              width="100%"
              icon={<Repeat size={14} aria-hidden="true" />}
              onClick={() => onScheduleRetouch(booking, { recurring: true })}
            />
          </VStack>
        </VStack>
      </SurfaceCard>
    </VStack>
  );
}
