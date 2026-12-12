import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type {
  Booking,
  BookingPayment,
  CashRegisterEntry,
  PaymentSplit,
} from '../types';
import {
  MIN_EXPIRE_WINDOW_FOR_RESCUE_MINUTES,
  SPEI_RESCUE_LEAD_MINUTES,
  buildSpeiRescueMessage,
  computeSpeiRescueWindow,
  findBookingsNeedingSpeiRescue,
} from './spei-rescue';

function makeBooking(overrides: Partial<Booking> = {}): Booking {
  return {
    id: 'bk-1',
    bookingCode: 'NL-9001',
    manageToken: 'tok-abc123',
    idempotencyKey: null,
    serviceId: 'srv-rubber',
    staffId: 'staff-1',
    clientId: 'client-1',
    startAt: '2026-12-15T18:00:00.000Z',
    endAt: '2026-12-15T19:30:00.000Z',
    occupiedStartAt: '2026-12-15T18:00:00.000Z',
    occupiedEndAt: '2026-12-15T19:30:00.000Z',
    totalDurationMinutes: 90,
    subtotalCents: 45_000,
    discountCents: 0,
    totalPriceCents: 45_000,
    depositAmountCents: 20_000,
    couponCode: null,
    status: 'pending_payment',
    source: 'web',
    clientNotes: '',
    internalNotes: '',
    inspoPhotoUrl: null,
    paymentProofUrl: null,
    proofDeliveryMethod: 'none',
    googleEventId: null,
    cancellationReason: null,
    rescheduledFromId: null,
    packageRedemptionId: null,
    addons: [],
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:00:00.000Z',
    ...overrides,
  };
}

describe('spei-rescue domain logic', () => {
  it('returns null window when expireMinutes is below minimum threshold or <= lead', () => {
    const nowMs = Date.parse('2026-12-12T12:00:00.000Z');
    expect(
      computeSpeiRescueWindow({
        expireMinutes: MIN_EXPIRE_WINDOW_FOR_RESCUE_MINUTES - 1,
        nowMs,
      }),
    ).toBeNull();
    expect(
      computeSpeiRescueWindow({
        expireMinutes: 0,
        nowMs,
      }),
    ).toBeNull();
    expect(
      computeSpeiRescueWindow({
        expireMinutes: 60,
        nowMs,
        leadMinutes: 60,
      }),
    ).toBeNull();
  });

  it('selects unpaid web bookings strictly within the pre-expiry rescue window', () => {
    const nowMs = Date.parse('2026-12-12T12:00:00.000Z');
    const expireMinutes = 120;
    const dueBooking = makeBooking({
      id: 'bk-due',
      createdAt: new Date(nowMs - 100 * 60_000).toISOString(),
    });
    const tooFresh = makeBooking({
      id: 'bk-fresh',
      createdAt: new Date(nowMs - 60 * 60_000).toISOString(),
    });
    const alreadyExpired = makeBooking({
      id: 'bk-expired',
      createdAt: new Date(nowMs - 125 * 60_000).toISOString(),
    });
    const hasProof = makeBooking({
      id: 'bk-proof',
      createdAt: new Date(nowMs - 105 * 60_000).toISOString(),
      paymentProofUrl: '/api/media/proofs/cap.png',
    });
    const sentViaInstagramDm = makeBooking({
      id: 'bk-ig-dm',
      createdAt: new Date(nowMs - 105 * 60_000).toISOString(),
      proofDeliveryMethod: 'instagram_dm',
    });
    const manualSource = makeBooking({
      id: 'bk-manual',
      source: 'manual',
      createdAt: new Date(nowMs - 105 * 60_000).toISOString(),
    });
    const hasPackage = makeBooking({
      id: 'bk-pkg',
      packageRedemptionId: 'red-1',
      createdAt: new Date(nowMs - 105 * 60_000).toISOString(),
    });
    const paidBySplit = makeBooking({
      id: 'bk-split',
      createdAt: new Date(nowMs - 105 * 60_000).toISOString(),
    });
    const paidByCash = makeBooking({
      id: 'bk-cash',
      createdAt: new Date(nowMs - 105 * 60_000).toISOString(),
    });
    const paidByOnline = makeBooking({
      id: 'bk-online',
      createdAt: new Date(nowMs - 105 * 60_000).toISOString(),
    });
    const pastAppointment = makeBooking({
      id: 'bk-past',
      startAt: new Date(nowMs - 10 * 60_000).toISOString(),
      createdAt: new Date(nowMs - 105 * 60_000).toISOString(),
    });

    const splits: PaymentSplit[] = [
      {
        id: 'sp-1',
        bookingId: 'bk-split',
        method: 'transfer',
        amountCents: 20_000,
        tipCents: 0,
        tipStaffId: null,
        reference: 'SPEI',
        createdAt: new Date(nowMs - 50 * 60_000).toISOString(),
      },
    ];
    const cashEntries: CashRegisterEntry[] = [
      {
        id: 'cash-1',
        bookingId: 'bk-cash',
        staffId: 'staff-1',
        entryType: 'deposit',
        paymentMethod: 'transfer',
        amountCents: 20_000,
        tipCents: 0,
        commissionCents: 0,
        description: 'Anticipo',
        occurredAt: new Date(nowMs - 50 * 60_000).toISOString(),
        recordedBy: 'owner',
      },
    ];
    const bookingPayments: BookingPayment[] = [
      {
        id: 'bp-1',
        bookingId: 'bk-online',
        provider: 'mercadopago',
        providerPaymentId: 'mp-1',
        amountCents: 20_000,
        currency: 'MXN',
        status: 'approved',
        checkoutUrl: null,
        createdAt: new Date(nowMs - 50 * 60_000).toISOString(),
        updatedAt: new Date(nowMs - 50 * 60_000).toISOString(),
      },
    ];

    const result = findBookingsNeedingSpeiRescue({
      bookings: [
        dueBooking,
        tooFresh,
        alreadyExpired,
        hasProof,
        sentViaInstagramDm,
        manualSource,
        hasPackage,
        paidBySplit,
        paidByCash,
        paidByOnline,
        pastAppointment,
      ],
      paymentSplits: splits,
      cashEntries,
      bookingPayments,
      expireMinutes,
      nowMs,
    });

    expect(result).toEqual([{ bookingId: 'bk-due', minutesRemaining: 20 }]);
  });

  it('orders oldest candidates first and respects limit', () => {
    const nowMs = Date.parse('2026-12-12T12:00:00.000Z');
    const b1 = makeBooking({
      id: 'bk-older',
      createdAt: new Date(nowMs - 115 * 60_000).toISOString(),
    });
    const b2 = makeBooking({
      id: 'bk-newer',
      createdAt: new Date(nowMs - 95 * 60_000).toISOString(),
    });

    const result = findBookingsNeedingSpeiRescue({
      bookings: [b2, b1],
      paymentSplits: [],
      cashEntries: [],
      bookingPayments: [],
      expireMinutes: 120,
      nowMs,
      limit: 1,
    });

    expect(result).toEqual([{ bookingId: 'bk-older', minutesRemaining: 5 }]);
  });

  it('builds Spanish rescue copy with singular/plural minutes and manageUrl', () => {
    const singular = buildSpeiRescueMessage({
      clientName: 'Sofía Morales',
      salonName: 'LAIKONA NAILS',
      serviceName: 'Rubber',
      bookingCode: 'NL-1042',
      minutesRemaining: 1,
      manageUrl: 'https://laikona.example/cita/tok',
    });
    expect(singular.subject).toContain('1 minuto');
    expect(singular.bodyText).toContain('Hola Sofía');
    expect(singular.bodyText).toContain('NL-1042');
    expect(singular.bodyText).toContain('https://laikona.example/cita/tok');

    const plural = buildSpeiRescueMessage({
      clientName: '   ',
      salonName: 'LAIKONA NAILS',
      serviceName: 'Soft Gel',
      bookingCode: 'NL-1050',
      minutesRemaining: 25,
      manageUrl: 'https://laikona.example/cita/tok2',
    });
    expect(plural.subject).toContain('25 minutos');
    expect(plural.bodyText).toContain('Hola Hola');
  });

  it('property: every candidate has 1 <= minutesRemaining <= SPEI_RESCUE_LEAD_MINUTES', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: MIN_EXPIRE_WINDOW_FOR_RESCUE_MINUTES, max: 1440 }),
        fc.integer({ min: 0, max: 1500 }),
        (expireMinutes, ageMinutes) => {
          const nowMs = Date.parse('2026-12-12T12:00:00.000Z');
          const booking = makeBooking({
            id: 'bk-prop',
            createdAt: new Date(nowMs - ageMinutes * 60_000).toISOString(),
          });
          const res = findBookingsNeedingSpeiRescue({
            bookings: [booking],
            paymentSplits: [],
            cashEntries: [],
            bookingPayments: [],
            expireMinutes,
            nowMs,
          });
          const expectedInWindow =
            ageMinutes >= expireMinutes - SPEI_RESCUE_LEAD_MINUTES &&
            ageMinutes < expireMinutes;
          const first = res[0];
          if (expectedInWindow) {
            expect(res.length).toBe(1);
            expect(first?.minutesRemaining).toBeGreaterThanOrEqual(1);
            expect(first?.minutesRemaining).toBeLessThanOrEqual(SPEI_RESCUE_LEAD_MINUTES);
          } else {
            expect(res.length).toBe(0);
          }
        },
      ),
    );
  });
});
