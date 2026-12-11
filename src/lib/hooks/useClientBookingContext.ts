'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  NAIL_ALERTS,
  formatNailTechBadges,
  parseNailTechNotes,
  type NailAlert,
  type NailTechBadge,
  type ParsedNailTechNotes,
} from '@/components/admin/clientas/nailTechProfile';
import type { ClientPackageSummaryRow } from '@/components/admin/citas/CheckoutLoyaltySection';
import { normalizeSearchText } from '@/lib/format';
import {
  computeClientLoyaltySummary,
  type ClientLoyaltySummary,
} from '@/lib/loyalty/stamps';
import type {
  BookingWithRelations,
  ClientProfile,
  LoyaltyProgram,
  LoyaltyStamp,
} from '@/lib/types';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  useAdminCachedQuery,
} from './useAdminCache';

const normalizeAlertText = normalizeSearchText;

function detectSafetyAlerts(
  structuredAlerts: readonly NailAlert[],
  freeNotes: string,
  clientNotes: string,
  internalNotes: string,
): NailAlert[] {
  const matched = new Set<NailAlert>(structuredAlerts);
  const combined = normalizeAlertText(`${freeNotes} ${clientNotes} ${internalNotes}`);
  if (combined.trim()) {
    for (const alert of NAIL_ALERTS) {
      if (combined.includes(normalizeAlertText(alert))) {
        matched.add(alert);
      }
    }
  }
  return NAIL_ALERTS.filter((alert) => matched.has(alert));
}

function selectActivePackagesForService(
  rows: readonly ClientPackageSummaryRow[],
  serviceId: string,
): ClientPackageSummaryRow[] {
  return rows
    .filter((pkg) => pkg.status === 'active' && !pkg.isExpired && pkg.remainingSessions > 0)
    .toSorted((a, b) => {
      const aMatch = a.serviceId === serviceId ? 0 : 1;
      const bMatch = b.serviceId === serviceId ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return b.remainingSessions - a.remainingSessions;
    });
}

interface UseClientBookingContextParams {
  booking: BookingWithRelations | null;
  clients?: readonly ClientProfile[];
  allBookings?: readonly BookingWithRelations[];
  loyaltyProgram?: LoyaltyProgram | null;
  loyaltyStamps?: readonly LoyaltyStamp[];
  syncScope: 'popover' | 'checkout';
  onPackagesCleared?: () => void;
}

interface ClientBookingContextResult {
  fullClientProfile: ClientProfile | null;
  loyaltySummary: ClientLoyaltySummary | null;
  clientPackages: ClientPackageSummaryRow[];
  parsedClientNotes: ParsedNailTechNotes;
  techBadges: NailTechBadge[];
  safetyAlerts: NailAlert[];
  lastCompletedBooking: BookingWithRelations | null;
}

export function useClientBookingContext({
  booking,
  clients = [],
  allBookings = [],
  loyaltyProgram = null,
  loyaltyStamps = [],
  onPackagesCleared,
}: UseClientBookingContextParams): ClientBookingContextResult {
  const clientId = booking?.clientId ?? null;
  const packagesKey = clientId
    ? `${ADMIN_CACHE_KEYS.packages}?clientId=${encodeURIComponent(clientId)}`
    : null;
  const fetchClientPackages = useCallback(
    (signal: AbortSignal) =>
      fetchAdminJson<{ clientPackages?: ClientPackageSummaryRow[] }>(
        packagesKey ?? ADMIN_CACHE_KEYS.packages,
        signal,
      ),
    [packagesKey],
  );
  const packagesQuery = useAdminCachedQuery<{ clientPackages?: ClientPackageSummaryRow[] }>(
    packagesKey,
    fetchClientPackages,
    { enabled: Boolean(packagesKey), staleTimeMs: 15_000 },
  );

  const onPackagesClearedRef = useRef(onPackagesCleared);
  useEffect(() => {
    onPackagesClearedRef.current = onPackagesCleared;
  }, [onPackagesCleared]);

  const hadBookingRef = useRef(Boolean(booking));
  useEffect(() => {
    if (!booking && hadBookingRef.current) {
      onPackagesClearedRef.current?.();
    }
    hadBookingRef.current = Boolean(booking);
  }, [booking]);

  const serviceId = booking?.serviceId ?? '';
  const clientPackages = useMemo(
    () =>
      booking && packagesQuery.data?.clientPackages
        ? selectActivePackagesForService(packagesQuery.data.clientPackages, serviceId)
        : [],
    [booking, packagesQuery.data, serviceId],
  );

  const fullClientProfile = useMemo(() => {
    if (!booking) return null;
    return clients.find((c) => c.id === booking.clientId) ?? booking.client;
  }, [booking, clients]);

  const parsedClientNotes = useMemo(
    () => parseNailTechNotes(fullClientProfile?.notes ?? ''),
    [fullClientProfile?.notes],
  );

  const techBadges = useMemo(
    () => formatNailTechBadges(parsedClientNotes.profile),
    [parsedClientNotes.profile],
  );

  const safetyAlerts = useMemo(
    () =>
      booking
        ? detectSafetyAlerts(
            parsedClientNotes.profile.alerts,
            parsedClientNotes.freeNotes,
            booking.clientNotes,
            booking.internalNotes,
          )
        : [],
    [booking, parsedClientNotes.freeNotes, parsedClientNotes.profile.alerts],
  );

  const loyaltySummary = useMemo(
    () =>
      booking && loyaltyProgram
        ? computeClientLoyaltySummary(loyaltyProgram, loyaltyStamps, booking.clientId)
        : null,
    [booking, loyaltyProgram, loyaltyStamps],
  );

  const lastCompletedBooking = useMemo(() => {
    if (!booking || allBookings.length === 0) return null;
    const pastVisits = allBookings
      .filter(
        (item) =>
          item.clientId === booking.clientId &&
          item.id !== booking.id &&
          item.status === 'completed',
      )
      .toSorted((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));
    return pastVisits[0] ?? null;
  }, [allBookings, booking]);

  return {
    fullClientProfile,
    loyaltySummary,
    clientPackages,
    parsedClientNotes,
    techBadges,
    safetyAlerts,
    lastCompletedBooking,
  };
}
