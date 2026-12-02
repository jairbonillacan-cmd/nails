'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { FunnelEventType } from '../types';
import type { BookingStep } from '@/components/booking/bookingMachine';
import { sendFunnelEvent } from '@/lib/funnel-client';

interface UseBookingFunnelTrackerInput {
  step: BookingStep;
  hasHeldSlot: boolean;
  serviceSlug?: string | null;
  staffSlug?: string | null;
  chosenStaffSlug?: string | null;
  conflictKind?: 'taken' | 'expired' | null;
  holdExpired?: boolean;
}

export function useBookingFunnelTracker({
  step,
  hasHeldSlot,
  serviceSlug = null,
  staffSlug = null,
  chosenStaffSlug = null,
  conflictKind = null,
  holdExpired = false,
}: UseBookingFunnelTrackerInput) {
  const sentEventsRef = useRef<Set<FunnelEventType>>(new Set());

  const track = useCallback(
    (
      eventType: FunnelEventType,
      overrides?: { serviceSlug?: string | null; staffSlug?: string | null },
    ) => {
      if (typeof window === 'undefined') return;
      if (sentEventsRef.current.has(eventType)) return;
      sentEventsRef.current.add(eventType);
      sendFunnelEvent(eventType, {
        serviceSlug: overrides?.serviceSlug ?? serviceSlug ?? null,
        staffSlug: overrides?.staffSlug ?? staffSlug ?? null,
      });
    },
    [serviceSlug, staffSlug],
  );

  useEffect(() => {
    track('page_view');
  }, [track]);

  useEffect(() => {
    if (serviceSlug) {
      track('service_selected');
    }
  }, [serviceSlug, track]);

  useEffect(() => {
    if (chosenStaffSlug) {
      track('staff_selected', { staffSlug: chosenStaffSlug });
    }
  }, [chosenStaffSlug, track]);

  useEffect(() => {
    if (step !== 'service') {
      track('booking_started');
    }
  }, [step, track]);

  useEffect(() => {
    if (hasHeldSlot) {
      track('slot_held');
    }
  }, [hasHeldSlot, track]);

  useEffect(() => {
    if (conflictKind === 'taken') {
      track('slot_conflict');
    }
    if (conflictKind === 'expired' || holdExpired) {
      track('hold_expired');
    }
  }, [conflictKind, holdExpired, track]);

  return { track };
}
