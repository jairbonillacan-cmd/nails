import { zonedDateTimeToUtc } from '../availability/engine';
import { getDateKeyInTimezone } from '../format';
import type { BookingWithRelations, SalonSettings } from '../types';

export type RecurrenceIntervalWeeks = 2 | 3 | 4;

export interface RecurrenceDateOccurrence {
  index: number;
  startAt: string;
  dateKey: string;
}

function getLocalTime24InTimezone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '10');
  const rawMinute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const hh = String(rawHour === 24 ? 0 : rawHour).padStart(2, '0');
  const mm = String(rawMinute).padStart(2, '0');
  return `${hh}:${mm}`;
}

function shiftCalendarDateKey(dateKey: string, deltaDays: number): string {
  const [y = 2026, m = 1, d = 1] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return dt.toISOString().slice(0, 10);
}

export function generateRecurrenceDates(params: {
  startAt: string;
  intervalWeeks: RecurrenceIntervalWeeks;
  count: number;
  timezone: string;
}): RecurrenceDateOccurrence[] {
  const baseDate = new Date(params.startAt);
  if (Number.isNaN(baseDate.getTime())) {
    throw new Error('Fecha de inicio inválida para serie recurrente.');
  }

  const validIntervals: readonly RecurrenceIntervalWeeks[] = [2, 3, 4];
  if (!validIntervals.includes(params.intervalWeeks)) {
    throw new Error('La frecuencia recurrente debe ser de 2, 3 o 4 semanas.');
  }

  if (!Number.isInteger(params.count) || params.count < 2 || params.count > 6) {
    throw new Error('La serie recurrente debe contener entre 2 y 6 citas.');
  }

  const tz = params.timezone.trim() || 'America/Mexico_City';
  const baseDateKey = getDateKeyInTimezone(baseDate, tz);
  const localTime24 = getLocalTime24InTimezone(baseDate, tz);

  const occurrences: RecurrenceDateOccurrence[] = [];
  for (let i = 0; i < params.count; i += 1) {
    if (i === 0) {
      occurrences.push({
        index: 0,
        startAt: baseDate.toISOString(),
        dateKey: baseDateKey,
      });
      continue;
    }
    const nextDateKey = shiftCalendarDateKey(baseDateKey, i * params.intervalWeeks * 7);
    const utcDate = zonedDateTimeToUtc(nextDateKey, localTime24, tz);
    occurrences.push({
      index: i,
      startAt: utcDate.toISOString(),
      dateKey: nextDateKey,
    });
  }

  return occurrences;
}

export const DEFAULT_TOUCH_UP_DAYS = 21;
export const DEFAULT_RETOUCH_SERIES_COUNT = 3;
export const MIN_TOUCH_UP_DAYS = 7;
export const MAX_TOUCH_UP_DAYS = 60;

export function resolveRetouchIntervalWeeks(touchUpDays?: number | null): RecurrenceIntervalWeeks {
  const days = normalizeTouchUpDays(touchUpDays);
  if (days <= 17) return 2;
  if (days <= 24) return 3;
  return 4;
}

export function normalizeTouchUpDays(value?: number | null): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TOUCH_UP_DAYS;
  }
  return Math.min(MAX_TOUCH_UP_DAYS, Math.max(MIN_TOUCH_UP_DAYS, Math.round(value)));
}

export function computeSuggestedTouchUpDateKey(params: {
  startAt: string;
  touchUpDays?: number | null;
  daysAhead?: number | null;
  timezone: string;
}): string {
  const baseDate = new Date(params.startAt);
  const tz = params.timezone.trim() || 'America/Mexico_City';
  const safeBase = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;
  const effectiveDays = normalizeTouchUpDays(params.touchUpDays ?? params.daysAhead);
  const baseKey = getDateKeyInTimezone(safeBase, tz);
  return shiftCalendarDateKey(baseKey, effectiveDays);
}

export function buildTouchUpBookingUrl(params: {
  serviceSlug: string;
  staffSlug?: string | null;
  suggestedDateKey?: string | null;
  startAt?: string | null;
  timezone?: string | null;
  touchUpDays?: number | null;
  utmSource?: string | null;
  paso?: 'horario';
}): string {
  const cleanService = params.serviceSlug.trim();
  const basePath = cleanService
    ? `/reservar/${encodeURIComponent(cleanService)}`
    : '/reservar';
  const query = new URLSearchParams();
  const cleanStaff = params.staffSlug?.trim();
  const cleanUtmSource = params.utmSource?.trim();
  let cleanDate = params.suggestedDateKey?.trim() ?? '';
  if (!cleanDate && params.startAt) {
    cleanDate = computeSuggestedTouchUpDateKey({
      startAt: params.startAt,
      touchUpDays: params.touchUpDays,
      timezone: params.timezone?.trim() || 'America/Mexico_City',
    });
  }
  if (cleanStaff) {
    query.set('staff', cleanStaff);
  }
  if (cleanDate && /^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    query.set('date', cleanDate);
  }
  if (params.paso) {
    query.set('paso', params.paso);
  }
  if (cleanUtmSource) {
    query.set('utm_source', cleanUtmSource);
  }
  const qs = query.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export type RetouchPrefillBookingInput = Pick<
  BookingWithRelations,
  | 'serviceId'
  | 'extraServiceIds'
  | 'staffId'
  | 'startAt'
  | 'bookingCode'
  | 'clientInstagram'
> & {
  client: Pick<BookingWithRelations['client'], 'fullName' | 'phoneE164' | 'instagramHandle'>;
};

export type RetouchPrefillSettingsInput = {
  timezone?: string | null;
  landingContent?: Pick<SalonSettings['landingContent'], 'touchUpDays'> | null;
};

export interface RetouchBookingPrefill {
  serviceId: string;
  extraServiceIds: string[];
  staffId: string;
  startDate: string;
  touchUpDays: number;
  clientName: string;
  clientPhone: string;
  clientInstagram: string;
  internalNotes: string;
  isRecurring?: boolean;
  recurrenceIntervalWeeks?: RecurrenceIntervalWeeks;
  recurrenceCount?: number;
}

export function buildRetouchPrefill(
  booking: RetouchPrefillBookingInput,
  settings?: RetouchPrefillSettingsInput | null,
  timezone?: string | null,
  options?: { recurring?: boolean; recurrenceCount?: number },
): RetouchBookingPrefill {
  const touchUpDays = normalizeTouchUpDays(settings?.landingContent?.touchUpDays);
  const effectiveTimezone =
    timezone?.trim() || settings?.timezone?.trim() || 'America/Mexico_City';
  const startDate = computeSuggestedTouchUpDateKey({
    startAt: booking.startAt,
    touchUpDays,
    timezone: effectiveTimezone,
  });
  const isRecurring = Boolean(options?.recurring);
  const recurrenceIntervalWeeks = resolveRetouchIntervalWeeks(touchUpDays);
  const recurrenceCount = Math.max(
    2,
    Math.min(6, Math.round(options?.recurrenceCount ?? DEFAULT_RETOUCH_SERIES_COUNT)),
  );

  return {
    serviceId: booking.serviceId,
    extraServiceIds: [...(booking.extraServiceIds ?? [])],
    staffId: booking.staffId,
    startDate,
    touchUpDays,
    clientName: booking.client.fullName,
    clientPhone: booking.client.phoneE164,
    clientInstagram: booking.clientInstagram ?? booking.client.instagramHandle ?? '',
    internalNotes: isRecurring
      ? `Serie de ${recurrenceCount} retoques (cada ${recurrenceIntervalWeeks} sem · ${booking.bookingCode})`
      : `Retoque (+${touchUpDays} días · ${booking.bookingCode})`,
    ...(isRecurring
      ? {
          isRecurring: true,
          recurrenceIntervalWeeks,
          recurrenceCount,
        }
      : {}),
  };
}
