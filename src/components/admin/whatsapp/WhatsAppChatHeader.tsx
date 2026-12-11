'use client';

import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Token } from '@astryxdesign/core/Token';
import {
  ArrowLeft,
  CalendarClock,
  CalendarPlus,
  ChevronDown,
  ChevronUp,
  CreditCard,
  ExternalLink,
  MoreVertical,
  UserRound,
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
import { BookingStatusTag, StatusTag } from '@/components/ui';
import {
  formatWhatsAppWindowBadge,
  getWhatsAppAttendanceBadge,
} from './whatsappUiHelpers';

interface WhatsAppChatHeaderProps {
  thread: WhatsAppThreadSummaryDTO;
  client: WhatsAppThreadDetailResponseDTO['client'];
  nextBooking: WhatsAppThreadBookingContextDTO | null;
  waMeUrl: string;
  nowMs: number;
  timezone: string;
  currency: 'MXN' | 'USD';
  showBackButton: boolean;
  onBack: () => void;
}

export function WhatsAppChatHeader({
  thread,
  client,
  nextBooking,
  waMeUrl,
  nowMs,
  timezone,
  currency,
  showBackButton,
  onBack,
}: WhatsAppChatHeaderProps) {
  const [contextExpanded, setContextExpanded] = useState(false);
  const windowMeta = formatWhatsAppWindowBadge(thread.serviceWindow, nowMs);
  const instagramHandle = client?.instagramHandle ?? thread.clientInstagram ?? null;
  const formattedInstagram = instagramHandle
    ? instagramHandle.startsWith('@')
      ? instagramHandle
      : `@${instagramHandle}`
    : null;
  const attendanceBadge = nextBooking
    ? getWhatsAppAttendanceBadge(nextBooking.attendanceStatus)
    : null;
  const clientProfileHref = clientasHref({
    clientId: client?.id ?? thread.clientId ?? undefined,
    q: thread.phoneE164,
  });
  const nextBookingDateKey = nextBooking
    ? getDateKeyInTimezone(new Date(nextBooking.startAt), timezone)
    : undefined;
  const canCollectNextBooking = Boolean(
    nextBooking &&
      nextBooking.status !== 'canceled' &&
      nextBooking.status !== 'completed' &&
      nextBooking.status !== 'no_show',
  );

  return (
    <VStack as="header" gap={0} style={{ flex: '0 0 auto', minWidth: 0 }}>
      <VStack className="ad-wa-chat-head" gap={showBackButton ? 1.5 : 2}>
        <HStack justify="between" align="center" gap={2} wrap={showBackButton ? 'nowrap' : 'wrap'}>
          <HStack gap={2} align="center" style={{ minWidth: 0, flex: '1 1 10rem' }}>
            {showBackButton ? (
              <IconButton
                type="button"
                label="Volver a conversaciones"
                variant="ghost"
                size="sm"
                icon={<ArrowLeft size={17} aria-hidden="true" />}
                onClick={onBack}
              />
            ) : null}
            <Avatar name={thread.contactName} size={showBackButton ? 32 : 36} tooltip={false} />
            <VStack gap={0} style={{ minWidth: 0, flex: '1 1 0%' }}>
              <HStack gap={1.5} align="center" wrap="wrap">
                <Heading level={3} className="ad-h3" maxLines={1}>
                  {thread.contactName}
                </Heading>
                {(client?.noShowCount ?? 0) >= 2 ? (
                  <StatusTag
                    tone="warning"
                    label={`${client?.noShowCount ?? 0} inasistencias`}
                    hasTabularNumbers
                  />
                ) : null}
              </HStack>
              <HStack gap={1.5} align="center" wrap="wrap" className="ad-wa-contact-meta">
                <Text type="supporting" color="secondary" hasTabularNumbers textWrap="nowrap">
                  {formatPhoneDisplay(thread.phoneE164)}
                </Text>
                {formattedInstagram ? (
                  <Text type="supporting" color="secondary" textWrap="nowrap">
                    {formattedInstagram}
                  </Text>
                ) : null}
              </HStack>
            </VStack>
          </HStack>

          {showBackButton ? (
            <HStack gap={1} align="center" style={{ flexShrink: 0 }}>
              <DropdownMenu
                alignment="end"
                placement="below"
                presentation="adaptive"
                menuWidth="14rem"
                hasChevron={false}
                button={{
                  label: 'Más opciones del contacto',
                  variant: 'ghost',
                  size: 'sm',
                  isIconOnly: true,
                  icon: <MoreVertical size={16} aria-hidden="true" />,
                }}
                items={[
                  {
                    id: 'client-profile',
                    label: 'Ver ficha de clienta',
                    icon: <UserRound size={15} aria-hidden="true" />,
                    href: clientProfileHref,
                  },
                  {
                    id: 'open-wame',
                    label: 'Abrir en WhatsApp',
                    icon: <ExternalLink size={15} aria-hidden="true" />,
                    onClick: () => {
                      window.open(waMeUrl, '_blank', 'noopener,noreferrer');
                    },
                  },
                ]}
              />
            </HStack>
          ) : (
            <HStack gap={1.5} align="center" wrap="wrap">
              <StatusTag
                label={windowMeta.label}
                tone={windowMeta.tone}
                showDot
                hasTabularNumbers
              />
              <Button
                label="Ver ficha"
                variant="secondary"
                size="sm"
                icon={<UserRound size={14} aria-hidden="true" />}
                href={clientProfileHref}
              />
              <Button
                label="Abrir en WhatsApp"
                variant="ghost"
                size="sm"
                icon={<ExternalLink size={14} aria-hidden="true" />}
                href={waMeUrl}
                target="_blank"
                rel="noopener noreferrer"
              />
            </HStack>
          )}
        </HStack>

        {showBackButton ? (
          <HStack justify="between" align="center" gap={2}>
            <StatusTag
              label={windowMeta.label}
              tone={windowMeta.tone}
              showDot
              hasTabularNumbers
            />
            {nextBooking ? (
              <Button
                type="button"
                label={contextExpanded ? 'Ocultar cita' : `${nextBooking.serviceName}`}
                variant="ghost"
                size="sm"
                icon={
                  contextExpanded ? (
                    <ChevronUp size={14} aria-hidden="true" />
                  ) : (
                    <ChevronDown size={14} aria-hidden="true" />
                  )
                }
                aria-expanded={contextExpanded}
                onClick={() => setContextExpanded((prev) => !prev)}
              />
            ) : null}
          </HStack>
        ) : null}
      </VStack>

      {!showBackButton || contextExpanded || !nextBooking ? (
        <HStack
          className="ad-wa-context-strip"
          justify="between"
          align="center"
          gap={2}
          wrap="wrap"
        >
          {nextBooking ? (
            <>
              <HStack gap={2} align="center" wrap="wrap" style={{ minWidth: 0, flex: '1 1 14rem' }}>
                <CalendarClock size={15} aria-hidden="true" />
                <Text size="sm" weight="semibold">
                  {nextBooking.serviceName}
                </Text>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {formatDateShortInTimezone(nextBooking.startAt, timezone)} ·{' '}
                  {formatTimeInTimezone(nextBooking.startAt, timezone)} · con {nextBooking.staffName}
                </Text>
                <Token size="sm" label={nextBooking.bookingCode} />
                <BookingStatusTag status={nextBooking.status} />
                {attendanceBadge ? (
                  <StatusTag tone={attendanceBadge.tone} label={attendanceBadge.label} />
                ) : null}
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {formatCurrency(nextBooking.totalPriceCents, currency)}
                </Text>
              </HStack>
              <HStack gap={1.5} align="center" wrap="wrap">
                {canCollectNextBooking ? (
                  <Button
                    label="Cobrar"
                    variant="secondary"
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
                  href={agendaHref({
                    bookingId: nextBooking.bookingId,
                    date: nextBookingDateKey,
                  })}
                />
              </HStack>
            </>
          ) : (
            <>
              <Text type="supporting" color="secondary">
                Sin cita próxima registrada para esta clienta.
              </Text>
              <Button
                label="Agendar cita"
                variant="ghost"
                size="sm"
                icon={<CalendarPlus size={14} aria-hidden="true" />}
                href={agendaHref({
                  new: true,
                  clientName: thread.contactName,
                  clientPhone: thread.phoneE164,
                  clientInstagram: instagramHandle ?? undefined,
                })}
              />
            </>
          )}
        </HStack>
      ) : null}
    </VStack>
  );
}
