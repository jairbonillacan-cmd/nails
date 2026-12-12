import { parseNailTechNotes } from '@/components/admin/clientas/nailTechProfile';
import type { BookingWithRelations, ClientProfile } from '@/lib/types';

export interface DayAttendanceSummary {
  activeCount: number;
  confirmedCount: number;
  unconfirmedCount: number;
  pendingDepositCount: number;
  remindedCount: number;
}

const REMOVAL_PATTERN = /\b(retiro|retirar|remoci[oó]n|remover|quitar\s+(gel|acr[ií]lico|polygel|rubber))\b/i;

export function summarizeDayAttendance(
  bookings: readonly BookingWithRelations[],
  nowMs: number,
): DayAttendanceSummary {
  let activeCount = 0;
  let confirmedCount = 0;
  let unconfirmedCount = 0;
  let pendingDepositCount = 0;
  let remindedCount = 0;

  for (const booking of bookings) {
    if (
      booking.status !== 'confirmed' &&
      booking.status !== 'pending_confirmation' &&
      booking.status !== 'pending_payment'
    ) {
      continue;
    }
    const endMs = new Date(booking.endAt).getTime();
    if (Number.isFinite(endMs) && endMs < nowMs) continue;

    activeCount += 1;
    if (booking.status === 'pending_confirmation' || booking.status === 'pending_payment') {
      pendingDepositCount += 1;
    }
    if (booking.attendanceStatus === 'confirmed') {
      confirmedCount += 1;
    } else {
      unconfirmedCount += 1;
      if (booking.reminder24hSentAt) {
        remindedCount += 1;
      }
    }
  }

  return {
    activeCount,
    confirmedCount,
    unconfirmedCount,
    pendingDepositCount,
    remindedCount,
  };
}

export function hasRemovalInBooking(
  booking: Pick<BookingWithRelations, 'service' | 'addons' | 'clientNotes' | 'internalNotes'>,
  extraServiceNames: readonly string[] = [],
): boolean {
  const haystack = [
    booking.service.name,
    ...extraServiceNames,
    ...booking.addons.map((addon) => addon.name),
    booking.clientNotes ?? '',
    booking.internalNotes ?? '',
  ].join(' ');
  return REMOVAL_PATTERN.test(haystack);
}

export interface ChairSideQuickSignals {
  allergyAlert: string | null;
  hasRemoval: boolean;
  extrasCount: number;
  freeNotePreview: string | null;
}

export function buildChairSideQuickSignals(params: {
  booking: BookingWithRelations;
  clientProfile: ClientProfile | null;
  extraServiceNames?: readonly string[];
}): ChairSideQuickSignals {
  const extraNames = params.extraServiceNames ?? [];
  const parsed = parseNailTechNotes(params.clientProfile?.notes ?? '');
  const rawAllergy = parsed.profile.alerts.join(' · ').trim();
  const allergyAlert = rawAllergy.length > 0 ? rawAllergy : null;
  const hasRemoval = hasRemovalInBooking(params.booking, extraNames);
  const extrasCount = extraNames.length + params.booking.addons.length;
  const rawNote = (params.booking.clientNotes || parsed.freeNotes || '').trim();
  const freeNotePreview =
    rawNote.length > 90 ? `${rawNote.slice(0, 87).trimEnd()}…` : rawNote || null;

  return {
    allergyAlert,
    hasRemoval,
    extrasCount,
    freeNotePreview,
  };
}
