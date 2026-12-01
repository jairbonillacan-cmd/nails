import type { AvailableSlot } from '@/lib/availability/engine';
import { OptionalEmailSchema } from '@/lib/contracts/primitives';
import { humanizeError } from '@/lib/errors/humanize';
import { formatDateShortInTimezone } from '@/lib/format';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { QuickSlotOption } from './NewBookingSlotStep';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateNewBookingInput(params: {
  serviceId: string;
  selectedSlot: QuickSlotOption | null;
  clientName: string;
  clientPhone: string;
  clientEmail?: string;
}): string | null {
  if (!params.serviceId || !params.selectedSlot) {
    return 'Elige un horario disponible para guardar la cita.';
  }
  if (params.clientName.trim().length < 2) {
    return 'Escribe el nombre completo de la clienta.';
  }
  if (params.clientPhone.replace(/\D/g, '').length < 10) {
    return 'Escribe un WhatsApp válido de al menos 10 dígitos.';
  }
  if (!OptionalEmailSchema.safeParse(params.clientEmail ?? '').success) {
    return 'Revisa el correo de la clienta o déjalo vacío.';
  }
  return null;
}

export async function fetchNewBookingRangeSlots(
  params: {
    serviceId: string;
    extraServiceIds: readonly string[];
    addonIds: readonly string[];
    staffId: string;
    startDate: string;
    days?: number;
    limit?: number;
    manageToken?: string;
  },
  signal: AbortSignal,
): Promise<{ slots: QuickSlotOption[]; error: string | null }> {
  const days = Math.max(1, Math.min(45, Math.round(params.days ?? 14)));
  const limit = Math.max(1, Math.min(48, Math.round(params.limit ?? 16)));
  const qs = new URLSearchParams({
    mode: 'range',
    serviceId: params.serviceId,
    days: String(days),
  });
  if (params.startDate && ISO_DATE_RE.test(params.startDate)) {
    qs.set('startDate', params.startDate);
  }
  const cleanExtras = params.extraServiceIds.filter((id) => id !== params.serviceId);
  if (cleanExtras.length > 0) qs.set('extraServiceIds', cleanExtras.join(','));
  if (params.addonIds.length > 0) qs.set('addonIds', params.addonIds.join(','));
  if (params.staffId && params.staffId !== 'any') qs.set('staffId', params.staffId);
  if (params.manageToken) qs.set('manageToken', params.manageToken);

  const res = await fetchJsonWithTimeout<{
    days?: Array<{ date: string; slots: AvailableSlot[] }>;
  }>(`/api/availability?${qs.toString()}`, {
    signal,
    timeoutMs: 15_000,
  });
  if (signal.aborted || res.aborted) return { slots: [], error: null };
  if (!res.ok) {
    return {
      slots: [],
      error: res.error || 'No se pudieron consultar horarios disponibles.',
    };
  }

  const flattened: QuickSlotOption[] = [];
  for (const day of res.data.days ?? []) {
    for (const slot of day.slots) {
      flattened.push({ ...slot, date: day.date });
      if (flattened.length >= limit) {
        return { slots: flattened, error: null };
      }
    }
  }
  return { slots: flattened, error: null };
}

export type SubmitAdminBookingResult =
  | { ok: true; message: string; description?: string }
  | { ok: false; pinRequired: true; pinError: string | null }
  | { ok: false; pinRequired: false; error: string };

export async function submitAdminBookingRequest(params: {
  serviceId: string;
  extraServiceIds: string[];
  addonIds: string[];
  staffId: string;
  startAt: string;
  clientName: string;
  clientPhone: string;
  clientInstagram: string | null;
  clientEmail: string | null;
  internalNotes?: string;
  useCustomOverride: boolean;
  customDuration: number;
  customPriceCents: number;
  isRecurring: boolean;
  recurrenceIntervalWeeks: 2 | 3 | 4;
  recurrenceCount: number;
  ownerPin?: string;
  notifyEmail: boolean;
  notifyWhatsapp: boolean;
  source: 'manual' | 'walk_in';
  timezone: string;
}): Promise<SubmitAdminBookingResult> {
  const clampedCount = Math.max(2, Math.min(6, Math.round(params.recurrenceCount || 2)));
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.ownerPin) headers['x-owner-pin'] = params.ownerPin;

  const res = await fetchJsonWithTimeout<{
    error?: string;
    code?: string;
    bookings?: Array<{ bookingCode?: string; startAt?: string }>;
    skippedConflicts?: Array<{ startAt?: string; dateKey?: string; reason?: string }>;
  }>('/api/admin/bookings', {
    method: 'POST',
    headers,
    timeoutMs: 20_000,
    body: JSON.stringify({
      serviceId: params.serviceId,
      extraServiceIds: params.extraServiceIds,
      addonIds: params.addonIds,
      staffId: params.staffId,
      startAt: params.startAt,
      clientName: params.clientName,
      clientPhone: params.clientPhone,
      clientInstagram: params.clientInstagram,
      ...(params.clientEmail ? { clientEmail: params.clientEmail } : {}),
      internalNotes: params.internalNotes,
      ...(params.useCustomOverride
        ? {
            customDurationMinutes: Math.max(15, Math.min(480, Math.round(params.customDuration))),
            customPriceCents: params.customPriceCents,
          }
        : {}),
      ...(params.isRecurring
        ? { recurrence: { intervalWeeks: params.recurrenceIntervalWeeks, count: clampedCount } }
        : {}),
      ...(params.ownerPin ? { ownerPin: params.ownerPin } : {}),
      notifyEmail: params.notifyEmail,
      notifyWhatsapp: params.notifyWhatsapp,
      source: params.source,
      forceConfirmed: true,
    }),
  });

  if (!res.ok) {
    if (res.reason === 'timeout') {
      return {
        ok: false,
        pinRequired: false,
        error: 'El registro de la cita tardó demasiado. Intenta de nuevo en unos segundos.',
      };
    }
    if (res.reason === 'network') {
      return {
        ok: false,
        pinRequired: false,
        error: 'Sin conexión. No se pudo guardar la cita.',
      };
    }
    const errJson = res.data;
    if (
      res.status === 403 &&
      (errJson?.code === 'OWNER_PIN_REQUIRED' || errJson?.code === 'OWNER_PIN_INVALID')
    ) {
      return {
        ok: false,
        pinRequired: true,
        pinError:
          errJson.code === 'OWNER_PIN_INVALID'
            ? humanizeError(errJson.error, 'PIN de autorización incorrecto.')
            : null,
      };
    }
    return {
      ok: false,
      pinRequired: false,
      error: res.error || 'No se pudo guardar la cita.',
    };
  }

  const okJson = res.data;

  if (!params.isRecurring) {
    return { ok: true, message: 'Cita agendada correctamente.' };
  }

  const createdCount = okJson.bookings?.length ?? 1;
  const skipped = okJson.skippedConflicts ?? [];
  if (skipped.length > 0) {
    const skippedDates = skipped
      .map((item) =>
        item.startAt
          ? formatDateShortInTimezone(item.startAt, params.timezone)
          : item.dateKey || 'Fecha ocupada',
      )
      .join(', ');
    return {
      ok: true,
      message: `Retoques agendados: ${createdCount} de ${clampedCount} citas (${skipped.length} fecha${skipped.length === 1 ? '' : 's'} ocupada${skipped.length === 1 ? '' : 's'}).`,
      description: `Fechas omitidas por disponibilidad: ${skippedDates}.`,
    };
  }

  return {
    ok: true,
    message: `Retoques agendados: ${createdCount} citas cada ${params.recurrenceIntervalWeeks} semanas.`,
  };
}
