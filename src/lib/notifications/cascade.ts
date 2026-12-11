import type { Booking, WaitlistEntry } from '../types';

export const WAITLIST_OFFER_TTL_MINUTES = 30;

export const CANCELLATION_REASON_OPTIONS = [
  'Cambio de planes',
  'Conflicto de horario',
  'Imprevisto personal',
  'Prefiero otra técnica',
  'Otro',
] as const;

export const RESCHEDULE_REASON_OPTIONS = [
  'Cambio de planes',
  'Conflicto de horario',
  'Imprevisto personal',
  'Prefiero otra técnica',
  'Otro',
] as const;

export function shouldSkipWhatsappCascade(
  booking: Pick<Booking, 'status' | 'confirmedVia' | 'attendanceStatus'>,
  alreadySentEmail: boolean,
): boolean {
  if (
    booking.status === 'canceled' ||
    booking.status === 'completed' ||
    booking.status === 'no_show'
  ) {
    return true;
  }
  if (booking.attendanceStatus === 'confirmed') {
    return true;
  }
  if (
    booking.confirmedVia === 'email' ||
    booking.confirmedVia === 'manual' ||
    booking.confirmedVia === 'payment' ||
    booking.confirmedVia === 'whatsapp'
  ) {
    return true;
  }
  if (alreadySentEmail && booking.status === 'confirmed') {
    return true;
  }
  return false;
}

function extractFractionalMicroseconds(iso: string): number {
  const match = /\.(\d+)/.exec(iso);
  if (!match?.[1]) return 0;
  return Number(match[1].slice(0, 6).padEnd(6, '0'));
}

function compareIsoTimestampsAsc(a: string, b: string): number {
  const msDiff = Date.parse(a) - Date.parse(b);
  if (msDiff !== 0) return msDiff;
  const microDiff = extractFractionalMicroseconds(a) - extractFractionalMicroseconds(b);
  if (microDiff !== 0) return microDiff;
  return a.localeCompare(b);
}

export function selectNextWaitlistCandidate(
  waitlist: readonly WaitlistEntry[],
  params: {
    serviceId: string;
    staffId?: string | null;
    dateKey: string;
    nowMs?: number;
  },
): WaitlistEntry | null {
  const nowMs = params.nowMs ?? Date.now();
  const eligible = waitlist.filter((entry) => {
    if (entry.status !== 'waiting') return false;
    if (entry.serviceId !== params.serviceId) return false;
    if (entry.desiredDate !== params.dateKey) return false;
    if (
      entry.preferredStaffId &&
      params.staffId &&
      entry.preferredStaffId !== params.staffId
    ) {
      return false;
    }
    if (entry.priorityOfferExpiresAt) {
      const expiresMs = new Date(entry.priorityOfferExpiresAt).getTime();
      if (!Number.isNaN(expiresMs) && expiresMs <= nowMs) {
        return false;
      }
    }
    return true;
  });

  const ordered = eligible.toSorted((a, b) => {
    const timeDiff = compareIsoTimestampsAsc(a.createdAt, b.createdAt);
    return timeDiff !== 0 ? timeDiff : a.id.localeCompare(b.id);
  });
  return ordered[0] ?? null;
}
