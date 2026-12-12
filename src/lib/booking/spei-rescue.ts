import type {
  Booking,
  BookingPayment,
  CashRegisterEntry,
  PaymentSplit,
} from '../types';
import { hasBookingProofSubmitted } from './balance';

export const SPEI_RESCUE_LEAD_MINUTES = 30;
export const MIN_EXPIRE_WINDOW_FOR_RESCUE_MINUTES = 45;

export interface SpeiRescueCandidate {
  bookingId: string;
  minutesRemaining: number;
}

export function computeSpeiRescueWindow(params: {
  expireMinutes: number;
  nowMs: number;
  leadMinutes?: number;
}): { minCreatedAtIso: string; maxCreatedAtIso: string } | null {
  const lead = params.leadMinutes ?? SPEI_RESCUE_LEAD_MINUTES;
  if (
    params.expireMinutes < MIN_EXPIRE_WINDOW_FOR_RESCUE_MINUTES ||
    lead <= 0 ||
    lead >= params.expireMinutes
  ) {
    return null;
  }
  const minCreatedMs = params.nowMs - params.expireMinutes * 60_000;
  const maxCreatedMs = params.nowMs - (params.expireMinutes - lead) * 60_000;
  return {
    minCreatedAtIso: new Date(minCreatedMs).toISOString(),
    maxCreatedAtIso: new Date(maxCreatedMs).toISOString(),
  };
}

export function findBookingsNeedingSpeiRescue(params: {
  bookings: readonly Booking[];
  paymentSplits: readonly PaymentSplit[];
  cashEntries: readonly CashRegisterEntry[];
  bookingPayments: readonly BookingPayment[];
  expireMinutes: number;
  nowMs: number;
  limit?: number;
}): SpeiRescueCandidate[] {
  const window = computeSpeiRescueWindow({
    expireMinutes: params.expireMinutes,
    nowMs: params.nowMs,
  });
  if (!window) return [];

  const minCreatedMs = Date.parse(window.minCreatedAtIso);
  const maxCreatedMs = Date.parse(window.maxCreatedAtIso);

  const paidBookingIds = new Set<string>();
  for (const s of params.paymentSplits) {
    if (s.amountCents > 0) paidBookingIds.add(s.bookingId);
  }
  for (const c of params.cashEntries) {
    if (c.bookingId && c.entryType === 'deposit' && c.amountCents > 0) {
      paidBookingIds.add(c.bookingId);
    }
  }
  for (const p of params.bookingPayments) {
    if (p.status === 'approved') paidBookingIds.add(p.bookingId);
  }

  const candidates: Array<SpeiRescueCandidate & { createdMs: number }> = [];
  for (const booking of params.bookings) {
    if (booking.source !== 'web') continue;
    if (
      booking.status !== 'pending_payment' &&
      booking.status !== 'pending_confirmation'
    ) {
      continue;
    }
    if (booking.depositAmountCents <= 0) continue;
    if (hasBookingProofSubmitted(booking)) continue;
    if (booking.packageRedemptionId) continue;
    if (paidBookingIds.has(booking.id)) continue;

    const createdMs = Date.parse(booking.createdAt);
    const startMs = Date.parse(booking.startAt);
    if (!Number.isFinite(createdMs) || !Number.isFinite(startMs)) continue;
    if (startMs <= params.nowMs) continue;
    if (createdMs <= minCreatedMs || createdMs > maxCreatedMs) continue;

    const expiresAtMs = createdMs + params.expireMinutes * 60_000;
    const minutesRemaining = Math.max(
      1,
      Math.ceil((expiresAtMs - params.nowMs) / 60_000),
    );
    candidates.push({
      bookingId: booking.id,
      minutesRemaining,
      createdMs,
    });
  }

  candidates.sort((a, b) => a.createdMs - b.createdMs);
  const maxItems =
    typeof params.limit === 'number' && params.limit > 0
      ? Math.floor(params.limit)
      : candidates.length;

  return candidates.slice(0, maxItems).map(({ bookingId, minutesRemaining }) => ({
    bookingId,
    minutesRemaining,
  }));
}

export function buildSpeiRescueMessage(params: {
  clientName: string;
  salonName: string;
  serviceName: string;
  bookingCode: string;
  minutesRemaining: number;
  manageUrl: string;
}): { subject: string; bodyText: string } {
  const firstName = params.clientName.trim().split(/\s+/)[0] || 'Hola';
  const minLabel =
    params.minutesRemaining === 1
      ? '1 minuto'
      : `${params.minutesRemaining} minutos`;
  return {
    subject: `Tu lugar de ${params.serviceName} vence en ${minLabel} · ${params.salonName}`,
    bodyText: `Hola ${firstName}, tu cita (${params.bookingCode}) de ${params.serviceName} en ${params.salonName} sigue reservada pero se liberará automáticamente en aprox. ${minLabel} si no registramos tu comprobante de anticipo. Sube tu captura aquí para conservar tu horario: ${params.manageUrl}`,
  };
}
