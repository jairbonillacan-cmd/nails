'use client';

import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { ArrowRight } from 'lucide-react';
import { StatusTag, SurfaceCard } from '@/components/ui';
import {
  agendaHref,
  cajaHref,
  fidelizacionHref,
  whatsappHref,
} from '@/lib/admin-links';
import type { AcquisitionChannelRow, SpecialistOccupancyRow } from '@/lib/analytics/reports';
import { isPendingDepositStatus } from '@/lib/booking/balance';
import { formatCurrency } from '@/lib/format';
import type {
  Booking,
  ScheduledNotification,
  WaitlistEntry,
} from '@/lib/types';

export interface ConversionRescueSummary {
  waitlistBookedCount: number;
  waitlistActiveCount: number;
  speiRescueSentCount: number;
  pendingDepositBookingsCount: number;
  pendingDepositCents: number;
  returningClientsCount: number;
  retentionPercent: number;
  touchUpBookingsCount: number;
  touchUpRevenueCents: number;
}

export function buildConversionRescueSummary(input: {
  waitlist: readonly WaitlistEntry[];
  bookings: ReadonlyArray<Pick<Booking, 'status' | 'depositAmountCents'>>;
  notifications: readonly ScheduledNotification[];
  speiRescueSentCountOverride?: number | null;
  occupancy: readonly SpecialistOccupancyRow[];
  acquisitionChannels: readonly AcquisitionChannelRow[];
}): ConversionRescueSummary {
  let waitlistBookedCount = 0;
  let waitlistActiveCount = 0;
  for (const entry of input.waitlist) {
    if (entry.status === 'booked') waitlistBookedCount += 1;
    else if (entry.status === 'waiting') waitlistActiveCount += 1;
  }

  let pendingDepositBookingsCount = 0;
  let pendingDepositCents = 0;
  for (const booking of input.bookings) {
    if (isPendingDepositStatus(booking.status)) {
      pendingDepositBookingsCount += 1;
      pendingDepositCents += Math.max(0, booking.depositAmountCents);
    }
  }

  let speiRescueSentCount = 0;
  if (typeof input.speiRescueSentCountOverride === 'number') {
    speiRescueSentCount = Math.max(0, input.speiRescueSentCountOverride);
  } else {
    for (const item of input.notifications) {
      if (item.status !== 'sent') continue;
      const text = `${item.subject} ${item.previewText}`.toLowerCase();
      if (text.includes('vence en') || text.includes('comprobante de anticipo')) {
        speiRescueSentCount += 1;
      }
    }
  }

  let returningClientsCount = 0;
  let totalClientsCount = 0;
  for (const row of input.occupancy) {
    returningClientsCount += row.returningClientsCount;
    totalClientsCount += row.newClientsCount + row.returningClientsCount;
  }
  const retentionPercent =
    totalClientsCount > 0
      ? Math.round((returningClientsCount / totalClientsCount) * 100)
      : 0;

  const touchUpRow = input.acquisitionChannels.find((row) => row.channel === 'retoque');

  return {
    waitlistBookedCount,
    waitlistActiveCount,
    speiRescueSentCount,
    pendingDepositBookingsCount,
    pendingDepositCents,
    returningClientsCount,
    retentionPercent,
    touchUpBookingsCount: touchUpRow?.bookingsCount ?? 0,
    touchUpRevenueCents: touchUpRow?.revenueCents ?? 0,
  };
}

interface ConversionRescuesCardProps {
  summary: ConversionRescueSummary;
  currency: 'MXN' | 'USD';
  canViewCash: boolean;
  canViewLoyalty: boolean;
}

export function ConversionRescuesCard({
  summary,
  currency,
  canViewCash,
  canViewLoyalty,
}: ConversionRescuesCardProps) {
  return (
    <SurfaceCard
      id="reports-rescues-heading"
      title="Rescates y citas recuperadas"
      subtitle="Espacios llenados desde lista de espera, anticipos por confirmar y clientas que regresan"
      badge={
        <StatusTag
          tone={summary.retentionPercent >= 35 ? 'success' : 'accent'}
          label={`${summary.retentionPercent}% regresan`}
          hasTabularNumbers
        />
      }
    >
      <VStack as="ul" className="ad-row-list" gap={0}>
        <HStack
          as="li"
          className="ad-rank-row"
          justify="between"
          align="center"
          gap={3}
          wrap="wrap"
        >
          <VStack gap={0.5} style={{ minWidth: 0, flex: '1 1 14rem' }}>
            <Text weight="semibold" size="sm">
              Lista de espera
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers textWrap="pretty">
              {summary.waitlistBookedCount}{' '}
              {summary.waitlistBookedCount === 1 ? 'lugar recuperado' : 'lugares recuperados'} ·{' '}
              {summary.waitlistActiveCount}{' '}
              {summary.waitlistActiveCount === 1 ? 'clienta esperando ahora' : 'clientas esperando ahora'}
            </Text>
          </VStack>
          <Button
            label="Abrir lista"
            variant="secondary"
            size="sm"
            icon={<ArrowRight size={14} aria-hidden="true" />}
            href={agendaHref({ panel: 'waitlist' })}
          />
        </HStack>

        <HStack
          as="li"
          className="ad-rank-row"
          justify="between"
          align="center"
          gap={3}
          wrap="wrap"
        >
          <VStack gap={0.5} style={{ minWidth: 0, flex: '1 1 14rem' }}>
            <Text weight="semibold" size="sm">
              Anticipos y rescate SPEI
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers textWrap="pretty">
              {summary.pendingDepositBookingsCount > 0
                ? `${summary.pendingDepositBookingsCount} por confirmar (${formatCurrency(summary.pendingDepositCents, currency)})`
                : 'Sin anticipos pendientes por confirmar'}
              {summary.speiRescueSentCount > 0
                ? ` · ${summary.speiRescueSentCount} ${summary.speiRescueSentCount === 1 ? 'aviso enviado' : 'avisos enviados'}`
                : ''}
            </Text>
          </VStack>
          <Button
            label={canViewCash ? 'Revisar anticipos' : 'Ver avisos'}
            variant="secondary"
            size="sm"
            icon={<ArrowRight size={14} aria-hidden="true" />}
            href={
              canViewCash
                ? cajaHref({ tab: 'anticipos' })
                : whatsappHref({ tab: 'recordatorios' })
            }
          />
        </HStack>

        <HStack
          as="li"
          className="ad-rank-row"
          justify="between"
          align="center"
          gap={3}
          wrap="wrap"
        >
          <VStack gap={0.5} style={{ minWidth: 0, flex: '1 1 14rem' }}>
            <Text weight="semibold" size="sm">
              Retoques y clientas repetidas
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers textWrap="pretty">
              {summary.returningClientsCount}{' '}
              {summary.returningClientsCount === 1 ? 'clienta volvió' : 'clientas volvieron'} en el período
              {summary.touchUpBookingsCount > 0
                ? ` · ${summary.touchUpBookingsCount} por enlace de retoque (${formatCurrency(summary.touchUpRevenueCents, currency)})`
                : ''}
            </Text>
          </VStack>
          {canViewLoyalty ? (
            <Button
              label="Ver campañas"
              variant="secondary"
              size="sm"
              icon={<ArrowRight size={14} aria-hidden="true" />}
              href={fidelizacionHref({ tab: 'campanas' })}
            />
          ) : null}
        </HStack>
      </VStack>
    </SurfaceCard>
  );
}
