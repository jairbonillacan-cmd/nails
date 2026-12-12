'use client';

import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import {
  useAdminData,
  type AdminOverviewPayload,
} from '@/components/admin/AdminProvider';
import {
  selectPendingDeposits,
  selectReceivablesSummary,
  selectUncollectedBookings,
} from '@/lib/metrics/receivables';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  useAdminCachedQuery,
} from '@/lib/hooks/useAdminCache';
import {
  useAgendaRangeBookings,
} from '@/lib/hooks/useAgendaRangeBookings';
import { useAgendaUrlState } from '@/lib/hooks/useAgendaUrlState';
import { useCurrentClockTick } from '@/lib/hooks/useCurrentClockTick';
import { useExternalSync } from '@/lib/hooks/useExternalSync';
import type {
  BookingWithRelations,
  CashRegisterEntry,
  PaymentSplit,
} from '@/lib/types';
import { getDateKeyInTimezone, phonesMatchE164 } from '@/lib/format';
import {
  filterBookingsForAgendaStatus,
  filterBookingsForListDate,
} from './BookingsListView';
import type { NewBookingPrefill } from './NewBookingDialog';

const EMPTY_BOOKINGS: readonly BookingWithRelations[] = [];
const EMPTY_PAYMENT_SPLITS: readonly PaymentSplit[] = [];
const EMPTY_CASH_ENTRIES: readonly CashRegisterEntry[] = [];

export function useCitasWorkspace() {
  const { data: providerData, bookingEventSeq, refresh } = useAdminData();

  const overviewQuery = useAdminCachedQuery<AdminOverviewPayload>(
    providerData ? ADMIN_CACHE_KEYS.overviewLite : null,
    (signal) => fetchAdminJson<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite, signal),
    {
      enabled: Boolean(providerData),
      initialData: providerData ?? undefined,
      staleTimeMs: 30_000,
    },
  );

  const data = overviewQuery.data ?? providerData;
  const tz = data?.settings.timezone || 'America/Mexico_City';
  const todayKey = data?.serverTodayKey ?? '';
  const isSpecialistOnly = Boolean(data && data.session.user.role === 'specialist');
  const lockedStaffId = isSpecialistOnly ? (data?.session.user.staffMemberId ?? null) : null;
  const isUnlinkedSpecialist = isSpecialistOnly && !lockedStaffId;

  const orderedStaff = useMemo(
    () =>
      (data?.staff ?? [])
        .filter((s) => s.isActive)
        .toSorted((a, b) => a.displayOrder - b.displayOrder),
    [data?.staff],
  );
  const validStaffIds = useMemo(
    () => new Set(orderedStaff.map((s) => s.id)),
    [orderedStaff],
  );
  const allStaffColorIndex = useMemo(() => {
    const map = new Map<string, number>();
    orderedStaff.forEach((st, idx) => map.set(st.id, idx % 4));
    return map;
  }, [orderedStaff]);

  const urlState = useAgendaUrlState({
    todayKey,
    lockedStaffId,
    validStaffIds,
  });

  const {
    bookings: rangeBookings,
    paymentSplits: rangePaymentSplits,
    cashEntries: rangeCashEntries,
    isValidating: isValidatingRange,
    error: rangeError,
    revalidate: revalidateRange,
    retry: retryRange,
  } = useAgendaRangeBookings({
    enabled: Boolean(data) && urlState.resolvedView !== null,
    view: urlState.resolvedView,
    dateKey: urlState.dateKey,
    staffFilter: urlState.staffFilter,
    overviewBookings: data?.bookings ?? EMPTY_BOOKINGS,
    overviewSplits: data?.paymentSplits ?? EMPTY_PAYMENT_SPLITS,
    overviewCashEntries: data?.cashEntries ?? EMPTY_CASH_ENTRIES,
    bookingEventSeq,
  });

  const refreshAgenda = useCallback(async () => {
    await Promise.all([refresh(), revalidateRange()]);
  }, [refresh, revalidateRange]);

  const [searchDraft, setSearchDraft] = useState<{ baseQ: string; value: string } | null>(null);
  const search =
    searchDraft && searchDraft.baseQ === urlState.q ? searchDraft.value : urlState.q;
  const deferredSearch = useDeferredValue(search);

  const handleChangeSearch = (nextValue: string) => {
    setSearchDraft({ baseQ: urlState.q, value: nextValue });
    urlState.setSearch(nextValue);
  };

  const [quickFinderOpen, setQuickFinderOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualInitStaffId, setManualInitStaffId] = useState('any');
  const [manualPrefill, setManualPrefill] = useState<NewBookingPrefill | null>(null);
  const [manualSessionKey, setManualSessionKey] = useState(0);
  const [popoverBookingId, setPopoverBookingId] = useState<string | null>(null);
  const [checkoutBookingId, setCheckoutBookingId] = useState<string | null>(null);
  const [checkoutSessionKey, setCheckoutSessionKey] = useState(0);
  const [rescheduleBookingId, setRescheduleBookingId] = useState<string | null>(null);
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockSessionKey, setBlockSessionKey] = useState(0);
  const [diagnosticOpen, setDiagnosticOpen] = useState(false);
  const [diagnosticServiceId, setDiagnosticServiceId] = useState<string | null>(null);
  const [collectError, setCollectError] = useState<string | null>(null);
  const lastHandledOneShotKeyRef = useRef('');

  const { oneShot } = urlState;
  const targetBookingId = oneShot.collectId || oneShot.bookingId;
  const collectTarget = useMemo(() => {
    if (!data || !targetBookingId) return null;
    return (
      rangeBookings.find((b) => b.id === targetBookingId) ??
      data.bookings.find((b) => b.id === targetBookingId) ??
      null
    );
  }, [data, targetBookingId, rangeBookings]);

  const oneShotSyncKey =
    data && urlState.hasOneShotParams
      ? oneShot.collectId
        ? `oneshot-collect|${oneShot.collectId}|${collectTarget ? 'found' : isValidatingRange ? 'loading' : 'missing'}`
        : oneShot.bookingId
          ? `oneshot-booking|${oneShot.bookingId}|${collectTarget ? 'found' : isValidatingRange ? 'loading' : 'missing'}`
          : oneShot.block
            ? 'oneshot-block'
            : oneShot.diagnostico
              ? `oneshot-diagnostico|${oneShot.serviceId}`
              : `oneshot|${oneShot.isNew ? '1' : '0'}|${oneShot.clientName}|${oneShot.clientPhone}|${oneShot.clientInstagram}|${oneShot.staffId}|${oneShot.serviceId}|${oneShot.recurring ? '1' : '0'}`
      : 'oneshot-idle';

  useExternalSync(oneShotSyncKey, async (signal, key) => {
    if (signal.aborted || key === 'oneshot-idle' || !data) return;

    if (oneShot.collectId) {
      if (!collectTarget && isValidatingRange) return;
      if (lastHandledOneShotKeyRef.current === key) return;
      lastHandledOneShotKeyRef.current = key;
      if (collectTarget) {
        setCollectError(null);
        setPopoverBookingId(null);
        setCheckoutBookingId(collectTarget.id);
        setCheckoutSessionKey((prev) => prev + 1);
      } else {
        setCollectError(
          'No encontramos esa cita para cobrar. Revisa la fecha o búscala por nombre o código en Agenda.',
        );
      }
      urlState.clearOneShotParams();
      return;
    }

    if (oneShot.bookingId) {
      if (!collectTarget && isValidatingRange) return;
      if (lastHandledOneShotKeyRef.current === key) return;
      lastHandledOneShotKeyRef.current = key;
      if (collectTarget) {
        setCollectError(null);
        setCheckoutBookingId(null);
        setPopoverBookingId(collectTarget.id);
        const targetDate = getDateKeyInTimezone(new Date(collectTarget.startAt), tz);
        if (targetDate && targetDate !== urlState.dateKey) {
          urlState.updateFilters({ dateKey: targetDate }, { history: 'replace' });
        } else {
          urlState.clearOneShotParams();
        }
      } else {
        setCollectError(
          'No encontramos esa cita en Agenda. Búscala por nombre o código.',
        );
        urlState.clearOneShotParams();
      }
      return;
    }

    if (lastHandledOneShotKeyRef.current === key) return;
    lastHandledOneShotKeyRef.current = key;

    if (oneShot.block) {
      setBlockSessionKey((prev) => prev + 1);
      setBlockOpen(true);
      urlState.clearOneShotParams();
      return;
    }

    if (oneShot.diagnostico) {
      setDiagnosticServiceId(oneShot.serviceId || null);
      setDiagnosticOpen(true);
      urlState.clearOneShotParams();
      return;
    }

    if (oneShot.isNew) {
      const requestedStaffId = oneShot.staffId || (urlState.staffFilter !== 'all' ? urlState.staffFilter : '');
      const validRequestedStaffId =
        !isSpecialistOnly &&
        requestedStaffId &&
        data.staff.some((s) => s.isActive && s.id === requestedStaffId)
          ? requestedStaffId
          : '';
      const resolvedStaffId = lockedStaffId ?? (validRequestedStaffId || 'any');
      const safeClientName = oneShot.clientName.slice(0, 120);
      const safeClientPhone = oneShot.clientPhone.slice(0, 30);
      const matchedClient = safeClientPhone
        ? data.clients.find((c) => phonesMatchE164(c.phoneE164, safeClientPhone))
        : undefined;
      const resolvedInstagram = (
        oneShot.clientInstagram ||
        matchedClient?.instagramHandle ||
        ''
      ).slice(0, 120);
      const validServiceId =
        oneShot.serviceId && data.services.some((s) => s.isActive && s.id === oneShot.serviceId)
          ? oneShot.serviceId
          : '';
      const explicitStartDate =
        urlState.dateKey && urlState.dateKey !== todayKey ? urlState.dateKey : '';
      const hasPrefillFields = Boolean(
        safeClientName ||
          safeClientPhone ||
          resolvedInstagram ||
          validServiceId ||
          explicitStartDate ||
          resolvedStaffId !== 'any' ||
          oneShot.recurring,
      );
      const nextPrefill: NewBookingPrefill | null = hasPrefillFields
        ? {
            ...(validServiceId ? { serviceId: validServiceId } : {}),
            ...(explicitStartDate ? { startDate: explicitStartDate } : {}),
            ...(safeClientName ? { clientName: safeClientName } : {}),
            ...(safeClientPhone ? { clientPhone: safeClientPhone } : {}),
            ...(resolvedInstagram ? { clientInstagram: resolvedInstagram } : {}),
            ...(resolvedStaffId !== 'any' ? { staffId: resolvedStaffId } : {}),
            ...(oneShot.recurring
              ? {
                  isRecurring: true,
                  ...(oneShot.recurrenceWeeks
                    ? { recurrenceIntervalWeeks: oneShot.recurrenceWeeks }
                    : {}),
                  ...(oneShot.recurrenceCount
                    ? { recurrenceCount: oneShot.recurrenceCount }
                    : {}),
                }
              : {}),
          }
        : null;
      setManualInitStaffId(resolvedStaffId);
      setManualPrefill(nextPrefill);
      setManualSessionKey((prev) => prev + 1);
      setManualOpen(true);
      urlState.clearOneShotParams();
    }
  });

  const nowMs = useCurrentClockTick(data?.serverNowIso ?? '');

  const statusFilteredBookings = useMemo(() => {
    if (!data) return [];
    const filtered = filterBookingsForAgendaStatus({
      bookings: rangeBookings,
      paymentSplits: rangePaymentSplits,
      cashEntries: rangeCashEntries,
      serverNowIso: data.serverNowIso,
      nowMs,
      status: urlState.status,
      search: deferredSearch,
      selectedStaffFilter: urlState.staffFilter,
    });
    if (filtered.length > 0 || !deferredSearch.trim()) {
      return filtered;
    }
    return filterBookingsForAgendaStatus({
      bookings: rangeBookings,
      paymentSplits: rangePaymentSplits,
      cashEntries: rangeCashEntries,
      serverNowIso: data.serverNowIso,
      nowMs,
      status: 'all',
      search: deferredSearch,
      selectedStaffFilter: urlState.staffFilter,
    });
  }, [
    data,
    rangeBookings,
    rangePaymentSplits,
    rangeCashEntries,
    nowMs,
    urlState.status,
    deferredSearch,
    urlState.staffFilter,
  ]);

  const listBookings = useMemo(
    () =>
      data
        ? filterBookingsForListDate({
            filtered: statusFilteredBookings,
            status: urlState.status,
            search: deferredSearch,
            dateKey: urlState.dateKey,
            timezone: tz,
          })
        : [],
    [data, statusFilteredBookings, urlState.status, deferredSearch, urlState.dateKey, tz],
  );

  const chipCounts = useMemo(() => {
    if (!data) {
      return {
        pendingCount: 0,
        uncollectedCount: 0,
        uncollectedTotalCents: 0,
        todayWaitingCount: 0,
        totalWaitingCount: 0,
      };
    }
    const scopedBookings =
      urlState.staffFilter === 'all'
        ? rangeBookings
        : rangeBookings.filter((b) => b.staffId === urlState.staffFilter);

    const receivables = selectReceivablesSummary({
      uncollectedBookings: selectUncollectedBookings({
        bookings: scopedBookings,
        paymentSplits: rangePaymentSplits,
        cashEntries: rangeCashEntries,
        nowMs,
      }),
      pendingDeposits: selectPendingDeposits(scopedBookings),
    });
    const pendingCount = receivables.pendingDepositsCount;
    const uncollectedCount = receivables.uncollectedCount;
    const uncollectedTotalCents = receivables.uncollectedTotalCents;

    const activeWaiting = data.waitlist.filter((w) => w.status === 'waiting');
    const todayWaitingCount = activeWaiting.filter(
      (w) => w.desiredDate === urlState.dateKey || w.desiredDate === todayKey,
    ).length;

    return {
      pendingCount,
      uncollectedCount,
      uncollectedTotalCents,
      todayWaitingCount,
      totalWaitingCount: activeWaiting.length,
    };
  }, [
    data,
    rangeBookings,
    rangePaymentSplits,
    rangeCashEntries,
    urlState.staffFilter,
    urlState.dateKey,
    todayKey,
    nowMs,
  ]);

  const openManualModal = (preferredStaffId = 'any', prefill: NewBookingPrefill | null = null) => {
    const resolvedStaff =
      lockedStaffId ??
      (preferredStaffId !== 'any'
        ? preferredStaffId
        : urlState.staffFilter !== 'all'
          ? urlState.staffFilter
          : 'any');
    setManualInitStaffId(resolvedStaff);
    setManualPrefill(prefill);
    setManualSessionKey((prev) => prev + 1);
    setManualOpen(true);
  };

  const openCheckoutDrawer = (booking: BookingWithRelations) => {
    setPopoverBookingId(null);
    setCheckoutBookingId(booking.id);
    setCheckoutSessionKey((prev) => prev + 1);
  };

  return {
    data,
    bookings: rangeBookings,
    paymentSplits: rangePaymentSplits,
    cashEntries: rangeCashEntries,
    isValidatingRange,
    rangeError,
    retryRange,
    collectError,
    dismissCollectError: () => setCollectError(null),
    tz,
    todayKey,
    isSpecialistOnly,
    isUnlinkedSpecialist,
    lockedStaffId,
    orderedStaff,
    allStaffColorIndex,
    statusFilteredBookings,
    listBookings,
    chipCounts,
    refresh: refreshAgenda,
    explicitView: urlState.explicitView,
    resolvedView: urlState.resolvedView,
    isNarrow: urlState.isNarrow,
    isHydrated: urlState.isHydrated,
    dateKey: urlState.dateKey,
    selectedStaffFilter: urlState.staffFilter,
    status: urlState.status,
    search,
    waitlistOpen: urlState.waitlistOpen,
    setView: urlState.setView,
    setDate: urlState.setDate,
    setStaff: urlState.setStaff,
    setStatus: urlState.setStatus,
    setWaitlistOpen: urlState.setWaitlistOpen,
    setSearch: handleChangeSearch,
    updateFilters: urlState.updateFilters,
    quickFinderOpen,
    setQuickFinderOpen,
    manualOpen,
    setManualOpen,
    manualInitStaffId,
    manualPrefill,
    manualSessionKey,
    popoverBookingId,
    setPopoverBookingId,
    checkoutBookingId,
    setCheckoutBookingId,
    checkoutSessionKey,
    rescheduleBookingId,
    setRescheduleBookingId,
    blockOpen,
    setBlockOpen,
    blockSessionKey,
    diagnosticOpen,
    setDiagnosticOpen,
    diagnosticServiceId,
    openBlockModal: () => {
      setBlockSessionKey((prev) => prev + 1);
      setBlockOpen(true);
    },
    openManualModal,
    openCheckoutDrawer,
  };
}
