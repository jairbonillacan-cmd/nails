'use client';

import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { List, ListItem } from '@astryxdesign/core/List';
import { Bell, CalendarCheck, CreditCard, History, PencilLine } from 'lucide-react';
import { StatusTag, SurfaceCard } from '@/components/ui';
import {
  buildBookingActivityTimeline,
  type BookingActivityEntry,
  type BookingActivityKind,
} from '@/lib/booking/activity';
import { formatDateShortInTimezone, formatTimeInTimezone } from '@/lib/format';
import { useBookingActivity } from '@/lib/hooks/useBookingActivity';
import type { BookingWithRelations, CashRegisterEntry, PaymentSplit } from '@/lib/types';

const HISTORY_PREVIEW_COUNT = 5;

const KIND_ICONS: Record<BookingActivityKind, typeof Bell> = {
  booking: CalendarCheck,
  payment: CreditCard,
  message: Bell,
  change: PencilLine,
};

interface BookingActivitySectionProps {
  booking: BookingWithRelations;
  paymentSplits: readonly PaymentSplit[];
  cashEntries: readonly CashRegisterEntry[];
  currency: 'MXN' | 'USD';
  timezone: string;
}

function ActivityRow({
  entry,
  timezone,
}: {
  entry: BookingActivityEntry;
  timezone: string;
}) {
  const Icon = KIND_ICONS[entry.kind];
  const when = `${formatDateShortInTimezone(entry.at, timezone)} · ${formatTimeInTimezone(entry.at, timezone)}`;
  return (
    <ListItem
      align="first-line"
      startContent={<Icon size={15} aria-hidden="true" />}
      label={<Text weight="medium">{entry.title}</Text>}
      description={
        <VStack gap={0.5}>
          {entry.detail ? (
            <Text type="supporting" color="secondary">
              {entry.detail}
            </Text>
          ) : null}
          <Text type="supporting" color="secondary" hasTabularNumbers>
            {when}
          </Text>
        </VStack>
      }
      endContent={
        entry.statusLabel ? <StatusTag label={entry.statusLabel} tone={entry.tone} /> : null
      }
    />
  );
}

export function BookingActivitySection({
  booking,
  paymentSplits,
  cashEntries,
  currency,
  timezone,
}: BookingActivitySectionProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const { data, error, isLoading, revalidate } = useBookingActivity(
    booking.id,
    booking.updatedAt,
  );

  const timeline = buildBookingActivityTimeline({
    booking,
    notifications: data?.notifications ?? [],
    auditLogs: data?.auditLogs ?? [],
    paymentSplits,
    cashEntries,
    currency,
  });
  const visibleHistory = isExpanded
    ? timeline.history
    : timeline.history.slice(0, HISTORY_PREVIEW_COUNT);
  const hiddenCount = timeline.history.length - visibleHistory.length;

  return (
    <SurfaceCard
      title="Actividad y avisos"
      headingLevel={3}
      icon={<History size={14} aria-hidden="true" />}
    >
      <VStack gap={3}>
        {error ? (
          <Banner
            status="warning"
            title="No se pudieron cargar los avisos"
            description={error.message}
            endContent={
              <Button
                label="Reintentar"
                variant="secondary"
                size="sm"
                onClick={() => {
                  void revalidate();
                }}
              />
            }
          />
        ) : null}

        {isLoading && !data ? (
          <Text type="supporting" color="secondary">
            Cargando avisos y movimientos…
          </Text>
        ) : null}

        {timeline.upcoming.length > 0 ? (
          <List
            density="compact"
            hasDividers
            edge="flush"
            header={
              <Text type="supporting" weight="semibold">
                Próximos avisos
              </Text>
            }
          >
            {timeline.upcoming.map((entry) => (
              <ActivityRow key={entry.id} entry={entry} timezone={timezone} />
            ))}
          </List>
        ) : null}

        <List
          density="compact"
          hasDividers
          edge="flush"
          header={
            <Text type="supporting" weight="semibold">
              Historial
            </Text>
          }
        >
          {visibleHistory.map((entry) => (
            <ActivityRow key={entry.id} entry={entry} timezone={timezone} />
          ))}
        </List>

        {hiddenCount > 0 || isExpanded ? (
          <Button
            label={isExpanded ? 'Ver menos' : `Ver todo (${timeline.history.length})`}
            variant="ghost"
            size="sm"
            onClick={() => setIsExpanded((value) => !value)}
          />
        ) : null}
      </VStack>
    </SurfaceCard>
  );
}
