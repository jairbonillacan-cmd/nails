'use client';

import { BrandIcon } from '@/components/brand/BrandIcon';
import { memo } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { CalendarClock } from 'lucide-react';
import { formatCurrency } from '@/lib/format';
import type { PublicSettingsDTO } from '@/lib/public-dto';
import { BookingSummaryHoldSection } from './BookingHoldDisplays';
import { formatServicePrice } from './bookingHelpers';

export interface SummaryRow {
  key: string;
  label: string;
  value: string;
  sub: string | null;
  mark: string;
  isDone: boolean;
}

interface BookingSummaryCardProps {
  currency: PublicSettingsDTO['currency'];
  rows: SummaryRow[];
  totalPriceCents: number;
  hasStartingPrice: boolean;
  discountCents: number;
  depositAmountCents: number;
  hasSelectedService?: boolean;
  depositLabel?: string;
  codeBadge?: string | null;
  autoSelectedStaffName?: string | null;
  holdExpiresAt?: number | null;
  holdRemainingSec?: number;
  holdTotalSec: number;
  isHoldExpired?: boolean;
  onChangeSchedule?: (() => void) | null;
  headingId: string;
}

export const BookingSummaryCard = memo(function BookingSummaryCard({
  currency,
  rows,
  totalPriceCents,
  hasStartingPrice,
  discountCents,
  depositAmountCents,
  hasSelectedService = true,
  depositLabel = 'Anticipo para apartar',
  codeBadge = null,
  autoSelectedStaffName = null,
  holdExpiresAt = null,
  holdRemainingSec = 0,
  holdTotalSec,
  isHoldExpired = false,
  onChangeSchedule = null,
  headingId,
}: BookingSummaryCardProps) {
  return (
    <VStack gap={4} className="rb-summary">
      <HStack justify="between" align="center" gap={2} wrap="wrap">
        <Heading level={2} id={headingId} color="inherit" className="lk-serif rb-summary-title">
          Tu cita
        </Heading>
        {codeBadge ? (
          <Text color="inherit" weight="bold" className="ck-summary-code" hasTabularNumbers>
            {codeBadge}
          </Text>
        ) : null}
      </HStack>

      <VStack as="ul" gap={3} className="rb-summary-rows">
        {rows.map((row) => {
          const alreadyShowsAssigned =
            row.value.toLowerCase().includes('te atiende') ||
            (row.sub?.toLowerCase().includes('te atiende') ?? false);
          const resolvedSub =
            row.key === 'staff' && autoSelectedStaffName && !alreadyShowsAssigned
              ? row.sub
                ? `Te atiende ${autoSelectedStaffName} · ${row.sub}`
                : `Te atiende ${autoSelectedStaffName}`
              : row.sub;

          return (
            <HStack as="li" key={row.key} gap={3} align="start">
              <Text color="inherit" weight="bold" className="rb-summary-mark" data-on={row.isDone ? 'true' : 'false'} aria-hidden="true">
                {row.mark === 'clock' ? <BrandIcon name="horario" size={1.25} /> : row.mark}
              </Text>
              <VStack gap={0} className="rb-grow">
                <Text color="inherit" type="supporting" className="rb-summary-label">
                  {row.label}
                </Text>
                <Text color="inherit" weight="semibold" className="rb-first-upper">
                  {row.value}
                </Text>
                {resolvedSub ? (
                  <Text color="inherit" type="supporting" className="rb-summary-sub">
                    {resolvedSub}
                  </Text>
                ) : null}
              </VStack>
            </HStack>
          );
        })}
      </VStack>

      <VStack gap={1} className="rb-summary-total">
        {discountCents > 0 ? (
          <HStack justify="between">
            <Text color="inherit" type="supporting" className="rb-summary-sub">
              Descuento
            </Text>
            <Text color="inherit" type="supporting" className="rb-summary-sub" hasTabularNumbers>
              −{formatCurrency(discountCents, currency)}
            </Text>
          </HStack>
        ) : null}
        <HStack justify="between" align="end" gap={2}>
          <Text color="inherit" weight="semibold">
            {hasSelectedService
              ? totalPriceCents === 0
                ? 'Total cubierto'
                : 'Total aprox.'
              : 'Total'}
          </Text>
          <Text color="inherit" className="lk-serif rb-summary-amount" hasTabularNumbers>
            {hasSelectedService
              ? totalPriceCents === 0
                ? formatCurrency(0, currency)
                : formatServicePrice(totalPriceCents, hasStartingPrice, currency)
              : 'Por definir'}
          </Text>
        </HStack>
        {hasSelectedService && depositAmountCents > 0 ? (
          <HStack justify="between">
            <Text color="inherit" type="supporting" className="rb-summary-sub">
              {depositLabel}
            </Text>
            <Text color="inherit" type="supporting" className="rb-summary-sub" hasTabularNumbers>
              {formatCurrency(depositAmountCents, currency)}
            </Text>
          </HStack>
        ) : !hasSelectedService ? (
          <Text color="inherit" type="supporting" className="rb-summary-sub">
            Elige un servicio para ver el total y el anticipo.
          </Text>
        ) : null}
      </VStack>

      <BookingSummaryHoldSection
        holdExpiresAt={holdExpiresAt}
        holdRemainingSec={holdRemainingSec}
        holdTotalSec={holdTotalSec}
        isHoldExpired={isHoldExpired}
      />

      {onChangeSchedule ? (
        <button
          type="button"
          className="rb-step fx-press"
          style={{ justifyContent: 'center', minHeight: '2.75rem' }}
          onClick={onChangeSchedule}
        >
          <CalendarClock size={16} aria-hidden="true" />
          <Text color="inherit" weight="semibold" size="sm">
            Cambiar horario
          </Text>
        </button>
      ) : null}
    </VStack>
  );
});
