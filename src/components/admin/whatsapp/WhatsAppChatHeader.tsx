'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { Avatar } from '@astryxdesign/core/Avatar';
import { ArrowLeft, CalendarClock, PanelRightOpen } from 'lucide-react';
import type {
  WhatsAppThreadBookingContextDTO,
  WhatsAppThreadDetailResponseDTO,
  WhatsAppThreadSummaryDTO,
} from '@/lib/contracts';
import {
  formatDateShortInTimezone,
  formatPhoneDisplay,
  formatTimeInTimezone,
} from '@/lib/format';
import { StatusTag } from '@/components/ui';
import { formatWhatsAppWindowBadge } from './whatsappUiHelpers';

interface WhatsAppChatHeaderProps {
  thread: WhatsAppThreadSummaryDTO;
  client: WhatsAppThreadDetailResponseDTO['client'];
  nextBooking: WhatsAppThreadBookingContextDTO | null;
  bookingsCount: number;
  nowMs: number;
  timezone: string;
  showBackButton: boolean;
  onBack: () => void;
  onOpenDetails: () => void;
}

export function WhatsAppChatHeader({
  thread,
  client,
  nextBooking,
  bookingsCount,
  nowMs,
  timezone,
  showBackButton,
  onBack,
  onOpenDetails,
}: WhatsAppChatHeaderProps) {
  const windowMeta = formatWhatsAppWindowBadge(thread.serviceWindow, nowMs);
  const bookingHint = nextBooking
    ? `${nextBooking.serviceName} · ${formatDateShortInTimezone(nextBooking.startAt, timezone)} ${formatTimeInTimezone(nextBooking.startAt, timezone)}`
    : null;
  const detailsLabel = bookingsCount > 0 ? `Ficha y citas (${bookingsCount})` : 'Ficha';

  return (
    <HStack
      as="header"
      className="ad-wa-chat-head"
      justify="between"
      align="center"
      gap={2}
      wrap="nowrap"
    >
      <HStack gap={2} align="center" style={{ minWidth: 0, flex: '1 1 0%' }}>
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
          <HStack gap={1.5} align="center" wrap="nowrap">
            <Heading level={3} className="ad-h3" maxLines={1}>
              {thread.contactName}
            </Heading>
            {(client?.noShowCount ?? 0) >= 2 ? (
              <StatusTag
                tone="warning"
                size="sm"
                label={`${client?.noShowCount ?? 0} faltas`}
                hasTabularNumbers
              />
            ) : null}
          </HStack>
          <HStack gap={1.5} align="center" wrap="nowrap" className="ad-wa-contact-meta">
            <Text type="supporting" color="secondary" hasTabularNumbers textWrap="nowrap">
              {formatPhoneDisplay(thread.phoneE164)}
            </Text>
            {bookingHint && !showBackButton ? (
              <HStack gap={1} align="center" style={{ minWidth: 0 }}>
                <CalendarClock size={12} aria-hidden="true" style={{ flexShrink: 0 }} />
                <Text type="supporting" color="secondary" maxLines={1}>
                  {bookingHint}
                </Text>
              </HStack>
            ) : null}
          </HStack>
        </VStack>
      </HStack>

      <HStack gap={1.5} align="center" style={{ flexShrink: 0 }}>
        {!showBackButton ? (
          <StatusTag
            label={windowMeta.label}
            tone={windowMeta.tone}
            size="sm"
            showDot
            hasTabularNumbers
          />
        ) : null}
        {showBackButton ? (
          <IconButton
            type="button"
            label={detailsLabel}
            variant="secondary"
            size="sm"
            icon={<PanelRightOpen size={15} aria-hidden="true" />}
            onClick={onOpenDetails}
          />
        ) : (
          <Button
            type="button"
            label={detailsLabel}
            variant="secondary"
            size="sm"
            icon={<PanelRightOpen size={14} aria-hidden="true" />}
            onClick={onOpenDetails}
          />
        )}
      </HStack>
    </HStack>
  );
}
