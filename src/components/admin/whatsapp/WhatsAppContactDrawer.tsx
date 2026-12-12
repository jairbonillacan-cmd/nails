'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Divider } from '@astryxdesign/core/Divider';
import { Drawer } from '@astryxdesign/core/Drawer';
import { Token } from '@astryxdesign/core/Token';
import {
  CalendarClock,
  CalendarPlus,
  CreditCard,
  ExternalLink,
  ReceiptText,
  UserRound,
  X,
} from 'lucide-react';
import { agendaHref, clientasHref } from '@/lib/admin-links';
import type {
  WhatsAppThreadBookingContextDTO,
  WhatsAppThreadDetailResponseDTO,
  WhatsAppThreadSummaryDTO,
} from '@/lib/contracts';
import {
  formatCurrency,
  formatDateShortInTimezone,
  formatPhoneDisplay,
  formatTimeInTimezone,
  getDateKeyInTimezone,
} from '@/lib/format';
import {
  BookingStatusTag,
  EmptyStateCard,
  StatusTag,
  type DepositProofReviewItem,
} from '@/components/ui';
import {
  formatNailTechBadges,
  parseNailTechNotes,
} from '@/components/admin/clientas/nailTechProfile';
import {
  formatWhatsAppWindowBadge,
  getWhatsAppAttendanceBadge,
} from './whatsappUiHelpers';

interface WhatsAppContactDrawerProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  thread: WhatsAppThreadSummaryDTO;
  client: WhatsAppThreadDetailResponseDTO['client'];
  nextBooking: WhatsAppThreadBookingContextDTO | null;
  bookings: readonly WhatsAppThreadBookingContextDTO[];
  waMeUrl: string;
  nowMs: number;
  timezone: string;
  currency: 'MXN' | 'USD';
  pendingDepositBooking?: DepositProofReviewItem | null;
  onReviewDeposit?: (deposit: DepositProofReviewItem) => void;
}

export function WhatsAppContactDrawer({
  isOpen,
  onOpenChange,
  thread,
  client,
  nextBooking,
  bookings,
  waMeUrl,
  nowMs,
  timezone,
  currency,
  pendingDepositBooking = null,
  onReviewDeposit,
}: WhatsAppContactDrawerProps) {
  const windowMeta = formatWhatsAppWindowBadge(thread.serviceWindow, nowMs);
  const instagramHandle = client?.instagramHandle ?? thread.clientInstagram ?? null;
  const formattedInstagram = instagramHandle
    ? instagramHandle.startsWith('@')
      ? instagramHandle
      : `@${instagramHandle}`
    : null;
  const clientProfileHref = clientasHref({
    clientId: client?.id ?? thread.clientId ?? undefined,
    q: thread.phoneE164,
  });
  const newBookingHref = agendaHref({
    new: true,
    clientName: thread.contactName,
    clientPhone: thread.phoneE164,
    clientInstagram: instagramHandle ?? undefined,
  });

  const sortedBookings = bookings.toSorted(
    (a, b) => Date.parse(b.startAt) - Date.parse(a.startAt),
  );
  const otherBookings = nextBooking
    ? sortedBookings.filter((bk) => bk.bookingId !== nextBooking.bookingId)
    : sortedBookings;

  const canCollectNext = Boolean(
    nextBooking &&
      nextBooking.status !== 'canceled' &&
      nextBooking.status !== 'completed' &&
      nextBooking.status !== 'no_show',
  );
  const nextBookingDateKey = nextBooking
    ? getDateKeyInTimezone(new Date(nextBooking.startAt), timezone)
    : undefined;
  const parsedClientNotes = parseNailTechNotes(client?.notes ?? '');
  const nailTechBadges = formatNailTechBadges(parsedClientNotes.profile);
  const hasTechOrFreeNotes =
    nailTechBadges.length > 0 || parsedClientNotes.freeNotes.length > 0;
  const nextAttendance = nextBooking
    ? getWhatsAppAttendanceBadge(nextBooking.attendanceStatus)
    : null;

  return (
    <Drawer
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      label={`Detalle de ${thread.contactName}`}
      side="end"
      width={420}
      padding={5}
    >
      <VStack gap={4} style={{ minWidth: 0 }}>
        <HStack justify="between" align="start" gap={2}>
          <HStack gap={3} align="center" style={{ minWidth: 0, flex: '1 1 0%' }}>
            <Avatar name={thread.contactName} size={40} tooltip={false} />
            <VStack gap={0.5} style={{ minWidth: 0, flex: '1 1 0%' }}>
              <Heading level={2} className="ad-h3" maxLines={2}>
                {thread.contactName}
              </Heading>
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {formatPhoneDisplay(thread.phoneE164)}
              </Text>
              {formattedInstagram ? (
                <Text type="supporting" color="secondary">
                  {formattedInstagram}
                </Text>
              ) : null}
            </VStack>
          </HStack>
          <IconButton
            type="button"
            label="Cerrar detalle de clienta"
            variant="ghost"
            size="sm"
            icon={<X size={16} aria-hidden="true" />}
            onClick={() => onOpenChange(false)}
          />
        </HStack>

        <HStack gap={1.5} align="center" wrap="wrap">
          <StatusTag label={windowMeta.label} tone={windowMeta.tone} showDot hasTabularNumbers />
          {(client?.noShowCount ?? 0) >= 2 ? (
            <StatusTag
              tone="warning"
              label={`${client?.noShowCount ?? 0} inasistencias`}
              hasTabularNumbers
            />
          ) : null}
          {client?.email ? <Token size="sm" label={client.email} /> : null}
        </HStack>

        <HStack gap={2} wrap="wrap">
          <Button
            label="Ver ficha"
            variant="secondary"
            size="sm"
            icon={<UserRound size={14} aria-hidden="true" />}
            href={clientProfileHref}
          />
          <Button
            label="Agendar cita"
            variant="secondary"
            size="sm"
            icon={<CalendarPlus size={14} aria-hidden="true" />}
            href={newBookingHref}
          />
          <Button
            label="WhatsApp"
            variant="ghost"
            size="sm"
            icon={<ExternalLink size={14} aria-hidden="true" />}
            href={waMeUrl}
            target="_blank"
            rel="noopener noreferrer"
          />
        </HStack>

        {hasTechOrFreeNotes ? (
          <VStack gap={2} className="ad-subpanel">
            <Text type="supporting" color="secondary" weight="semibold">
              {nailTechBadges.length > 0 ? 'Ficha técnica y notas' : 'Notas de la ficha'}
            </Text>
            {nailTechBadges.length > 0 ? (
              <HStack gap={1.5} wrap="wrap">
                {nailTechBadges.map((badge) =>
                  badge.tone === 'warning' ? (
                    <StatusTag key={`wa-tech-${badge.label}`} tone="warning" label={badge.label} />
                  ) : (
                    <Token key={`wa-tech-${badge.label}`} size="sm" label={badge.label} />
                  ),
                )}
              </HStack>
            ) : null}
            {parsedClientNotes.freeNotes ? (
              <Text size="sm" textWrap="pretty">
                {parsedClientNotes.freeNotes}
              </Text>
            ) : null}
          </VStack>
        ) : null}

        <Divider />

        <VStack gap={2} style={{ minWidth: 0 }}>
          <HStack justify="between" align="center" gap={2}>
            <Heading level={3} className="ad-h3">
              Próxima cita
            </Heading>
            {nextBooking ? <Token size="sm" label={nextBooking.bookingCode} /> : null}
          </HStack>

          {pendingDepositBooking &&
          pendingDepositBooking.bookingId !== nextBooking?.bookingId &&
          onReviewDeposit ? (
            <VStack gap={2} className="ad-subpanel">
              <HStack justify="between" align="center" gap={2} wrap="wrap">
                <Text size="sm" weight="semibold">
                  Comprobante pendiente ({pendingDepositBooking.bookingCode})
                </Text>
                <StatusTag tone="warning" label="Por revisar" />
              </HStack>
              <Button
                type="button"
                label="Revisar comprobante"
                variant="primary"
                size="sm"
                icon={<ReceiptText size={14} aria-hidden="true" />}
                onClick={() => onReviewDeposit(pendingDepositBooking)}
              />
            </VStack>
          ) : null}

          {nextBooking ? (
            <VStack gap={2} className="ad-subpanel">
              <VStack gap={1}>
                <HStack justify="between" align="center" gap={2} wrap="wrap">
                  <Text size="sm" weight="semibold">
                    {nextBooking.serviceName}
                  </Text>
                  <Text size="sm" weight="semibold" hasTabularNumbers>
                    {formatCurrency(nextBooking.totalPriceCents, currency)}
                  </Text>
                </HStack>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {formatDateShortInTimezone(nextBooking.startAt, timezone)} ·{' '}
                  {formatTimeInTimezone(nextBooking.startAt, timezone)} · con {nextBooking.staffName}
                </Text>
              </VStack>

              <HStack gap={1.5} align="center" wrap="wrap">
                <BookingStatusTag status={nextBooking.status} />
                {nextAttendance ? (
                  <StatusTag tone={nextAttendance.tone} label={nextAttendance.label} />
                ) : null}
                {nextBooking.depositAmountCents > 0 ? (
                  <Token
                    size="sm"
                    label={`Anticipo ${formatCurrency(nextBooking.depositAmountCents, currency)}`}
                  />
                ) : null}
              </HStack>

              <HStack gap={2} wrap="wrap">
                {pendingDepositBooking &&
                pendingDepositBooking.bookingId === nextBooking.bookingId &&
                onReviewDeposit ? (
                  <Button
                    type="button"
                    label="Revisar comprobante"
                    variant="primary"
                    size="sm"
                    icon={<ReceiptText size={14} aria-hidden="true" />}
                    onClick={() => onReviewDeposit(pendingDepositBooking)}
                  />
                ) : null}
                {canCollectNext ? (
                  <Button
                    label="Cobrar"
                    variant={
                      pendingDepositBooking?.bookingId === nextBooking.bookingId
                        ? 'secondary'
                        : 'primary'
                    }
                    size="sm"
                    icon={<CreditCard size={14} aria-hidden="true" />}
                    href={agendaHref({
                      collect: nextBooking.bookingId,
                      date: nextBookingDateKey,
                    })}
                  />
                ) : null}
                <Button
                  label="Abrir en Agenda"
                  variant="secondary"
                  size="sm"
                  icon={<CalendarClock size={14} aria-hidden="true" />}
                  href={agendaHref({
                    bookingId: nextBooking.bookingId,
                    date: nextBookingDateKey,
                  })}
                />
              </HStack>
            </VStack>
          ) : (
            <EmptyStateCard
              framed={false}
              isCompact
              icon={<CalendarClock size={20} aria-hidden="true" />}
              title="Sin cita próxima"
              description="Agenda una cita para esta clienta desde aquí en un clic."
              actions={
                <Button
                  label="Agendar cita"
                  variant="secondary"
                  size="sm"
                  icon={<CalendarPlus size={14} aria-hidden="true" />}
                  href={newBookingHref}
                />
              }
            />
          )}
        </VStack>

        {otherBookings.length > 0 ? (
          <>
            <Divider />
            <VStack gap={2} style={{ minWidth: 0 }}>
              <HStack justify="between" align="center" gap={2}>
                <Heading level={3} className="ad-h3">
                  Historial de citas
                </Heading>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {otherBookings.length}
                </Text>
              </HStack>
              <VStack gap={2} style={{ minWidth: 0 }}>
                {otherBookings.slice(0, 8).map((bk) => {
                  const bkDateKey = getDateKeyInTimezone(new Date(bk.startAt), timezone);
                  return (
                    <VStack key={bk.bookingId} gap={1.5} className="ad-subpanel">
                      <HStack justify="between" align="center" gap={2} wrap="wrap">
                        <Text size="sm" weight="semibold">
                          {bk.serviceName}
                        </Text>
                        <BookingStatusTag status={bk.status} />
                      </HStack>
                      <HStack justify="between" align="center" gap={2} wrap="wrap">
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {formatDateShortInTimezone(bk.startAt, timezone)} ·{' '}
                          {formatTimeInTimezone(bk.startAt, timezone)} · {bk.staffName}
                        </Text>
                        <Button
                          label="Ver"
                          variant="ghost"
                          size="sm"
                          href={agendaHref({ bookingId: bk.bookingId, date: bkDateKey })}
                        />
                      </HStack>
                    </VStack>
                  );
                })}
              </VStack>
            </VStack>
          </>
        ) : null}
      </VStack>
    </Drawer>
  );
}
