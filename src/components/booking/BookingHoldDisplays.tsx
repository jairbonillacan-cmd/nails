'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { ChevronUp } from 'lucide-react';
import { BrandIcon } from '@/components/brand/BrandIcon';
import { formatDuration } from '@/lib/format';
import {
  useCountdownTimer,
  useHoldMilestoneAnnouncement,
  useHoldPromptGate,
} from '@/lib/hooks/useCountdownTimer';
import { HOLD_EXTEND_PROMPT_SEC, shouldPromptHoldExtension } from './bookingHelpers';

const HoldExtendDialog = dynamic(
  () => import('./HoldExtendDialog').then((mod) => mod.HoldExtendDialog),
  { ssr: false },
);

export function formatHoldClock(totalSeconds: number): string {
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

export function BookingHoldTimerBadge({
  holdExpiresAt = null,
  holdRemainingSec = 0,
}: {
  holdExpiresAt?: number | null;
  holdRemainingSec?: number;
}) {
  const liveRemaining = useCountdownTimer(holdExpiresAt);
  const remaining = holdExpiresAt ? liveRemaining : holdRemainingSec;
  if (remaining <= 0) return null;
  const clock = formatHoldClock(remaining);
  const isUrgent = remaining <= 60;

  return (
    <p
      className="rb-timer fx-tabular fx-pop"
      role="timer"
      aria-live="off"
      aria-label={
        isUrgent
          ? `Menos de un minuto restante de apartado: ${clock}`
          : `Tiempo restante de apartado: ${clock}`
      }
      data-urgent={isUrgent ? 'true' : 'false'}
    >
      <BrandIcon name="duracion" size={1.125} />
      {clock}
    </p>
  );
}

export function BookingSummaryHoldSection({
  holdExpiresAt = null,
  holdRemainingSec = 0,
  holdTotalSec,
  isHoldExpired,
}: {
  holdExpiresAt?: number | null;
  holdRemainingSec?: number;
  holdTotalSec: number;
  isHoldExpired: boolean;
}) {
  const liveRemaining = useCountdownTimer(holdExpiresAt);
  const remaining = holdExpiresAt ? liveRemaining : holdRemainingSec;
  const holdPercent =
    holdTotalSec > 0 ? Math.min(100, (remaining / holdTotalSec) * 100) : 0;
  const isUrgent = remaining > 0 && remaining <= 60;

  if (remaining > 0) {
    return (
      <VStack
        gap={1.5}
        className="rb-summary-hold fx-fade-up"
        data-urgent={isUrgent ? 'true' : 'false'}
      >
        <HStack justify="between" align="center" gap={2}>
          <HStack gap={1.5} align="center">
            <BrandIcon name="duracion" size={1.125} />
            <Text color="inherit" type="supporting" weight={isUrgent ? 'bold' : 'normal'}>
              {isUrgent ? '¡Último minuto de apartado!' : 'Te guardamos el horario'}
            </Text>
          </HStack>
          <Text color="inherit" weight="bold" hasTabularNumbers>
            {formatHoldClock(remaining)}
          </Text>
        </HStack>
        <progress
          className="rb-hold-bar"
          aria-label="Tiempo restante de apartado"
          max={100}
          value={holdPercent}
        />
      </VStack>
    );
  }

  if (isHoldExpired) {
    return (
      <VStack gap={0.5} className="rb-summary-hold fx-fade-up">
        <Text color="inherit" type="supporting" weight="bold">
          Apartado expirado
        </Text>
        <Text color="inherit" type="supporting" className="rb-summary-sub">
          Reverifica tu horario arriba; tus datos siguen guardados.
        </Text>
      </VStack>
    );
  }

  return null;
}

export function BookingStickyHoldHint({
  holdExpiresAt = null,
  holdRemainingSec = 0,
  hasSelectedService,
  totalDurationMinutes,
}: {
  holdExpiresAt?: number | null;
  holdRemainingSec?: number;
  hasSelectedService: boolean;
  totalDurationMinutes: number;
}) {
  const liveRemaining = useCountdownTimer(holdExpiresAt);
  const remaining = holdExpiresAt ? liveRemaining : holdRemainingSec;

  return (
    <Text
      type="supporting"
      color="accent"
      weight="semibold"
      className="rb-bottom-hint"
      hasTabularNumbers
    >
      {remaining > 0 ? <BrandIcon name="duracion" size={1} label="Tiempo de apartado" /> : null}
      {remaining > 0
        ? `${formatHoldClock(remaining)} · Resumen`
        : hasSelectedService && totalDurationMinutes > 0
          ? `${formatDuration(totalDurationMinutes)} · Ver resumen`
          : 'Toca un servicio para empezar'}
      <ChevronUp size={14} aria-hidden="true" />
    </Text>
  );
}

function HoldExtendActiveDialog({
  holdExpiresAt,
  extraMinutes,
  isSubmitting,
  isExtending,
  dismissedForExpiresAt,
  onExtend,
  onDecline,
}: {
  holdExpiresAt: number;
  extraMinutes: number;
  isSubmitting: boolean;
  isExtending: boolean;
  dismissedForExpiresAt: number | null;
  onExtend: () => void;
  onDecline: () => void;
}) {
  const holdRemainingSec = useCountdownTimer(holdExpiresAt);
  const isOpen = shouldPromptHoldExtension({
    holdRemainingSec,
    holdExpiresAt,
    dismissedForExpiresAt,
    isSubmitting,
  });

  if (!isOpen) return null;
  return (
    <HoldExtendDialog
      isOpen
      holdRemainingSec={holdRemainingSec}
      extraMinutes={extraMinutes}
      isExtending={isExtending}
      onExtend={onExtend}
      onDecline={onDecline}
    />
  );
}

export function BookingHoldExtendHost({
  holdExpiresAt,
  extraMinutes,
  isSubmitting,
  isExtending,
  onExtend,
}: {
  holdExpiresAt: number | null;
  extraMinutes: number;
  isSubmitting: boolean;
  isExtending: boolean;
  onExtend: () => Promise<boolean>;
}) {
  const [dismissedFor, setDismissedFor] = useState<number | null>(null);
  const isWithinWindow = useHoldPromptGate(
    isSubmitting ? null : holdExpiresAt,
    HOLD_EXTEND_PROMPT_SEC,
  );

  if (!holdExpiresAt || !isWithinWindow || dismissedFor === holdExpiresAt || isSubmitting) {
    return null;
  }

  return (
    <HoldExtendActiveDialog
      holdExpiresAt={holdExpiresAt}
      extraMinutes={extraMinutes}
      isSubmitting={isSubmitting}
      isExtending={isExtending}
      dismissedForExpiresAt={dismissedFor}
      onExtend={() => {
        const targetExpires = holdExpiresAt;
        void onExtend().then((extended) => {
          if (!extended) setDismissedFor(targetExpires);
        });
      }}
      onDecline={() => setDismissedFor(holdExpiresAt)}
    />
  );
}

export function BookingHoldLiveAnnouncer({
  holdExpiresAt,
  slotHoldMinutes,
  fallbackAnnouncement,
}: {
  holdExpiresAt: number | null;
  slotHoldMinutes: number;
  fallbackAnnouncement: string;
}) {
  const holdAnnouncement = useHoldMilestoneAnnouncement(holdExpiresAt, slotHoldMinutes);
  return (
    <p role="status" aria-live="polite" aria-atomic="true" className="rb-sr-only">
      {fallbackAnnouncement || holdAnnouncement}
    </p>
  );
}
