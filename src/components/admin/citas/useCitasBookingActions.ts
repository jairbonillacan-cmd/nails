'use client';

import { useState } from 'react';
import type { AdminOverviewPayload } from '@/components/admin/AdminProvider';
import {
  findFreedSlotWaitlistMatch,
  type FreedSlotWaitlistMatch,
} from '@/lib/booking/waitlist-match';
import { getBookingStatusLabel } from '@/lib/format';
import {
  ADMIN_CACHE_KEYS,
  applyOptimisticBookingReschedule,
  applyOptimisticBookingRescheduleToList,
  applyOptimisticBookingStatus,
  applyOptimisticBookingStatusToList,
  getAdminCacheSnapshot,
  invalidateAdminDomain,
  mutateAdminCache,
} from '@/lib/hooks/useAdminCache';
import { invalidateAgendaRangeCache } from '@/lib/hooks/useAgendaRangeBookings';
import { useCopyToClipboard } from '@/lib/hooks/useCopyToClipboard';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { humanizeError } from '@/lib/errors/humanize';
import {
  FORM_SUBMIT_OK,
  formSubmitError,
  type FormSubmitResult,
} from '@/lib/forms/form-submit';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { BookingStatus, BookingWithRelations } from '@/lib/types';

const ADMIN_MUTATION_TIMEOUT_MS = 20_000;

export interface CitasFeedbackState {
  status: 'success' | 'error';
  title: string;
  description?: string;
  waMeUrl?: string;
  rescheduleUrl?: string;
  freedSlotMatch?: FreedSlotWaitlistMatch;
}

interface UseCitasBookingActionsParams {
  data: AdminOverviewPayload | null;
  bookings?: readonly BookingWithRelations[];
  hasActiveOwnerPin: boolean;
  refresh: () => Promise<void>;
}

export function useCitasBookingActions({
  data,
  bookings,
  hasActiveOwnerPin,
  refresh,
}: UseCitasBookingActionsParams) {
  const [feedback, setFeedback] = useState<CitasFeedbackState | null>(null);
  const [busyAction, setBusyAction] = useState<{
    bookingId: string;
    status: BookingStatus;
  } | null>(null);
  const [remindingId, setRemindingId] = useState<string | null>(null);
  const [requestingRescheduleId, setRequestingRescheduleId] = useState<string | null>(null);
  const [pendingCancelBookingId, setPendingCancelBookingId] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSubmitting, setPinSubmitting] = useState(false);
  const [checkingInId, setCheckingInId] = useState<string | null>(null);
  const [notifyingWaitlistId, setNotifyingWaitlistId] = useState<string | null>(null);

  const inlineNotice = useEphemeralMessage(3200);
  const rescheduleCopy = useCopyToClipboard(2500);

  const findWaitlistForFreedBooking = (bookingId: string): FreedSlotWaitlistMatch | null => {
    if (!data || data.waitlist.length === 0) return null;
    const pool = bookings ?? data.bookings;
    const freed = pool.find((b) => b.id === bookingId);
    if (!freed) return null;
    return findFreedSlotWaitlistMatch({
      waitlist: data.waitlist,
      booking: freed,
      services: data.services,
      salonName: data.settings.name,
      timezone: data.settings.timezone,
      nowMs: Date.parse(data.serverNowIso) || undefined,
    });
  };

  const updateStatus = async (
    bookingId: string,
    status: BookingStatus,
    ownerPin?: string,
  ): Promise<boolean> => {
    if (!data || busyAction?.bookingId === bookingId) return false;
    if (status === 'canceled' && !ownerPin && hasActiveOwnerPin) {
      setPendingCancelBookingId(bookingId);
      setPinError(null);
      return false;
    }

    const prevOverview =
      getAdminCacheSnapshot<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview) ?? data;
    const prevBookings =
      getAdminCacheSnapshot<{ bookings: BookingWithRelations[] }>(
        ADMIN_CACHE_KEYS.bookings,
      ) ?? { bookings: data.bookings };

    setBusyAction({ bookingId, status });
    setFeedback(null);
    if (ownerPin) {
      setPinSubmitting(true);
      setPinError(null);
    }

    mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, (current) =>
      applyOptimisticBookingStatus(current ?? prevOverview, bookingId, status),
    );
    mutateAdminCache<{ bookings: BookingWithRelations[] }>(
      ADMIN_CACHE_KEYS.bookings,
      (current) =>
        applyOptimisticBookingStatusToList(current ?? prevBookings, bookingId, status),
    );

    const rollbackOptimisticCaches = () => {
      mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, () => prevOverview);
      mutateAdminCache<{ bookings: BookingWithRelations[] }>(
        ADMIN_CACHE_KEYS.bookings,
        () => prevBookings,
      );
    };

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (ownerPin) headers['x-owner-pin'] = ownerPin;
      const res = await fetchJsonWithTimeout<{ error?: string; code?: string }>(
        '/api/admin/bookings',
        {
          method: 'PATCH',
          headers,
          timeoutMs: ADMIN_MUTATION_TIMEOUT_MS,
          body: JSON.stringify({
            bookingId,
            status,
            ...(ownerPin ? { ownerPin } : {}),
          }),
        },
      );
      if (res.ok) {
        setPendingCancelBookingId(null);
        setPinError(null);
        invalidateAdminDomain('bookings');
        invalidateAgendaRangeCache();
        inlineNotice.show(`Estado: ${getBookingStatusLabel(status)}`);
        if (status === 'canceled') {
          const match = findWaitlistForFreedBooking(bookingId);
          if (match) {
            setFeedback({
              status: 'success',
              title: 'Se liberó un horario · Hay clientas en lista de espera',
              description: `${match.candidate.clientName} espera ${match.serviceName}${
                match.waitingCount > 1
                  ? ` (+${match.waitingCount - 1} más en lista)`
                  : ''
              }.`,
              freedSlotMatch: match,
            });
          }
        }
        void refresh();
        return true;
      }

      rollbackOptimisticCaches();

      if (res.reason === 'timeout') {
        setFeedback({
          status: 'error',
          title: 'La actualización tardó demasiado. Intenta de nuevo en unos segundos.',
        });
        return false;
      }
      if (res.reason === 'network') {
        setFeedback({
          status: 'error',
          title: 'Error de conexión al actualizar la cita.',
        });
        return false;
      }

      const json = res.data;
      if (
        res.status === 403 &&
        (json?.code === 'OWNER_PIN_REQUIRED' || json?.code === 'OWNER_PIN_INVALID')
      ) {
        setPendingCancelBookingId(bookingId);
        setPinError(
          json.code === 'OWNER_PIN_INVALID'
            ? humanizeError(json.error, 'PIN de autorización incorrecto.')
            : null,
        );
        return false;
      }
      setFeedback({
        status: 'error',
        title:
          res.status === 403 && json?.code === 'PAST_BOOKING_LOCKED'
            ? humanizeError(
                json.error,
                'Las citas pasadas están bloqueadas; solo la Dueña puede modificarlas.',
              )
            : res.error || 'No se pudo actualizar el estado de la cita.',
      });
      return false;
    } catch (err) {
      rollbackOptimisticCaches();
      throw err;
    } finally {
      setBusyAction(null);
      if (ownerPin) setPinSubmitting(false);
    }
  };

  const sendReminder = async (bookingId: string): Promise<boolean> => {
    if (remindingId === bookingId) return false;
    setRemindingId(bookingId);
    setFeedback(null);
    try {
      const res = await fetchJsonWithTimeout<{
        error?: string;
        waMeUrl?: string;
        messagePreview?: string;
      }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        timeoutMs: ADMIN_MUTATION_TIMEOUT_MS,
        body: JSON.stringify({
          action: 'send_reminder',
          bookingId,
          channel: 'whatsapp',
        }),
      });
      if (res.ok) {
        setFeedback({
          status: 'success',
          title: 'Recordatorio listo para enviar por WhatsApp.',
          description: res.data.messagePreview,
          waMeUrl: res.data.waMeUrl,
        });
        void refresh();
        return true;
      }
      setFeedback({
        status: 'error',
        title:
          res.reason === 'timeout'
            ? 'El recordatorio tardó demasiado. Intenta de nuevo.'
            : res.reason === 'network'
              ? 'Error de conexión al enviar el recordatorio.'
              : res.error || 'No se pudo enviar el recordatorio.',
      });
      return false;
    } finally {
      setRemindingId(null);
    }
  };

  const requestReschedule = async (bookingId: string) => {
    if (requestingRescheduleId === bookingId) return;
    setRequestingRescheduleId(bookingId);
    setFeedback(null);
    try {
      const res = await fetchJsonWithTimeout<{
        error?: string;
        code?: string;
        waMeUrl?: string;
        rescheduleUrl?: string;
        messagePreview?: string;
      }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        timeoutMs: ADMIN_MUTATION_TIMEOUT_MS,
        body: JSON.stringify({
          action: 'request_reschedule',
          bookingId,
        }),
      });
      if (res.ok) {
        setFeedback({
          status: 'success',
          title: 'Enlace para reagendar listo para enviar a la clienta.',
          description: res.data.messagePreview,
          waMeUrl: res.data.waMeUrl,
          rescheduleUrl: res.data.rescheduleUrl,
        });
        void refresh();
      } else {
        setFeedback({
          status: 'error',
          title:
            res.reason === 'timeout'
              ? 'La solicitud tardó demasiado. Intenta de nuevo.'
              : res.reason === 'network'
                ? 'Error de conexión al generar el enlace para reagendar.'
                : res.status === 403 && res.data?.code === 'PAST_BOOKING_LOCKED'
                  ? humanizeError(
                      res.data.error,
                      'Las citas pasadas están bloqueadas; solo la Dueña puede modificarlas.',
                    )
                  : res.error || 'No se pudo generar el enlace para reagendar.',
        });
      }
    } finally {
      setRequestingRescheduleId(null);
    }
  };

  const [reschedulingId, setReschedulingId] = useState<string | null>(null);
  const [rejectingDepositId, setRejectingDepositId] = useState<string | null>(null);

  const rejectDeposit = async (
    bookingId: string,
    bookingCode: string,
    reason?: string,
  ): Promise<boolean> => {
    if (!data || rejectingDepositId === bookingId) return false;
    setRejectingDepositId(bookingId);
    setFeedback(null);
    try {
      const cleanReason = reason?.trim();
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        timeoutMs: ADMIN_MUTATION_TIMEOUT_MS,
        body: JSON.stringify({
          action: 'reject_deposit',
          bookingId,
          ...(cleanReason ? { reason: cleanReason } : {}),
        }),
      });
      if (!res.ok) {
        setFeedback({
          status: 'error',
          title:
            res.reason === 'timeout'
              ? 'El rechazo del comprobante tardó demasiado. Intenta de nuevo.'
              : res.reason === 'network'
                ? 'Sin conexión. No se pudo rechazar el comprobante.'
                : res.error || 'No se pudo rechazar el comprobante.',
        });
        return false;
      }
      invalidateAdminDomain('bookings');
      invalidateAgendaRangeCache();
      inlineNotice.show(`Comprobante ${bookingCode} rechazado`);
      void refresh();
      return true;
    } finally {
      setRejectingDepositId(null);
    }
  };

  const rescheduleAdmin = async (params: {
    bookingId: string;
    startAt: string;
    staffId: string;
    durationMinutes: number;
    summaryLabel: string;
  }): Promise<FormSubmitResult> => {
    if (!data || reschedulingId === params.bookingId) {
      return formSubmitError('Ya estamos moviendo esta cita. Espera un momento.');
    }

    const prevOverview =
      getAdminCacheSnapshot<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview) ?? data;
    const prevBookings =
      getAdminCacheSnapshot<{ bookings: BookingWithRelations[] }>(
        ADMIN_CACHE_KEYS.bookings,
      ) ?? { bookings: data.bookings };

    const endAtIso = new Date(
      Date.parse(params.startAt) + params.durationMinutes * 60_000,
    ).toISOString();
    const staffName = data.staff.find((s) => s.id === params.staffId)?.name;

    mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, (current) =>
      applyOptimisticBookingReschedule(current ?? prevOverview, {
        bookingId: params.bookingId,
        startAt: params.startAt,
        endAt: endAtIso,
        staffId: params.staffId,
        durationMinutes: params.durationMinutes,
      }),
    );
    mutateAdminCache<{ bookings: BookingWithRelations[] }>(
      ADMIN_CACHE_KEYS.bookings,
      (current) =>
        applyOptimisticBookingRescheduleToList(current ?? prevBookings, {
          bookingId: params.bookingId,
          startAt: params.startAt,
          endAt: endAtIso,
          staffId: params.staffId,
          staffName,
          durationMinutes: params.durationMinutes,
        }),
    );

    setReschedulingId(params.bookingId);
    setFeedback(null);

    const rollback = () => {
      mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, prevOverview);
      mutateAdminCache<{ bookings: BookingWithRelations[] }>(
        ADMIN_CACHE_KEYS.bookings,
        prevBookings,
      );
    };

    try {
      const res = await fetchJsonWithTimeout<{ error?: string; code?: string }>(
        '/api/admin/bookings',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          timeoutMs: ADMIN_MUTATION_TIMEOUT_MS,
          body: JSON.stringify({
            action: 'reschedule_admin',
            bookingId: params.bookingId,
            startAt: params.startAt,
            staffId: params.staffId,
            durationMinutes: params.durationMinutes,
          }),
        },
      );
      if (res.ok) {
        invalidateAdminDomain('bookings');
        invalidateAgendaRangeCache();
        inlineNotice.show(params.summaryLabel);
        const match = findWaitlistForFreedBooking(params.bookingId);
        if (match) {
          setFeedback({
            status: 'success',
            title: `${params.summaryLabel} · Se liberó un horario`,
            description: `${match.candidate.clientName} espera ${match.serviceName}${
              match.waitingCount > 1 ? ` (+${match.waitingCount - 1} más en lista)` : ''
            }.`,
            freedSlotMatch: match,
          });
        }
        void refresh();
        return FORM_SUBMIT_OK;
      }
      rollback();
      const errorMessage =
        res.reason === 'timeout'
          ? 'El cambio de horario tardó demasiado. Intenta de nuevo.'
          : res.reason === 'network'
            ? 'Error de conexión al mover la cita.'
            : res.error || 'No se pudo mover o ajustar la cita.';
      setFeedback({
        status: 'error',
        title: errorMessage,
      });
      return formSubmitError(errorMessage);
    } finally {
      setReschedulingId(null);
    }
  };

  const checkInBooking = async (bookingId: string): Promise<boolean> => {
    if (!data || checkingInId === bookingId) return false;
    setCheckingInId(bookingId);
    setFeedback(null);
    try {
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        timeoutMs: ADMIN_MUTATION_TIMEOUT_MS,
        body: JSON.stringify({ action: 'check_in', bookingId }),
      });
      if (!res.ok) {
        setFeedback({
          status: 'error',
          title:
            res.reason === 'timeout'
              ? 'El registro de llegada tardó demasiado. Intenta de nuevo.'
              : res.reason === 'network'
                ? 'Error de conexión al registrar la llegada.'
                : res.error || 'No se pudo registrar la llegada.',
        });
        return false;
      }
      invalidateAdminDomain('bookings');
      invalidateAgendaRangeCache();
      inlineNotice.show('Llegada registrada');
      void refresh();
      return true;
    } finally {
      setCheckingInId(null);
    }
  };

  const notifyWaitlistCandidate = async (waitlistId: string): Promise<boolean> => {
    if (notifyingWaitlistId === waitlistId) return false;
    setNotifyingWaitlistId(waitlistId);
    try {
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/operations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        timeoutMs: 15_000,
        body: JSON.stringify({ kind: 'waitlist', id: waitlistId, status: 'notified' }),
      });
      if (res.ok) {
        invalidateAdminDomain('bookings');
        inlineNotice.show('Clienta marcada como avisada');
        setFeedback(null);
        void refresh();
        return true;
      }
      setFeedback({
        status: 'error',
        title:
          res.reason === 'timeout'
            ? 'La actualización de lista de espera tardó demasiado. Intenta de nuevo.'
            : res.reason === 'network'
              ? 'Error de conexión al marcar la lista de espera como avisada.'
              : res.error || 'No se pudo marcar a la clienta como avisada en la lista de espera.',
      });
      return false;
    } finally {
      setNotifyingWaitlistId(null);
    }
  };

  return {
    feedback,
    setFeedback,
    busyAction,
    checkingInId,
    notifyingWaitlistId,
    reschedulingId,
    rejectingDepositId,
    remindingId,
    requestingRescheduleId,
    pendingCancelBookingId,
    setPendingCancelBookingId,
    pinError,
    setPinError,
    pinSubmitting,
    inlineNotice,
    rescheduleCopy,
    updateStatus,
    checkInBooking,
    notifyWaitlistCandidate,
    rejectDeposit,
    rescheduleAdmin,
    sendReminder,
    requestReschedule,
  };
}
