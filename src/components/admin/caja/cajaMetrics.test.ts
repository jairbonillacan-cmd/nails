import { describe, expect, it } from 'vitest';
import type {
  CashRegisterEntry,
  Coupon,
  PaymentSplit,
  StaffMember,
} from '@/lib/types';
import {
  formatCajaDepositsBreakdown,
  resolveInitialCajaRoute,
  type SplitDetailRow,
} from './cajaTypes';
import {
  filterUncollectedBookings,
  buildCommissionPayoutDraft,
  cajaPeriodLabel,
  classifyCouponStatus,
  computeCajaPeriodSummary,
  computeCashReconciliation,
  computeCommissionsByStaff,
  computeEntryCommissionCents,
  computeTodayExpectedCashCents,
  filterCashEntries,
  filterSplitDetails,
  formatCashCloseWhatsAppSummary,
  formatExpiryDateInput,
  getCajaPeriodStartKey,
  isCashEntryEditable,
  isIsoInCajaPeriod,
  validateCouponEditorInput,
} from './cajaMetrics';

const TZ = 'America/Mexico_City';
const TODAY_KEY = '2026-11-27';

function makeEntry(overrides: Partial<CashRegisterEntry>): CashRegisterEntry {
  return {
    id: 'cash-1',
    bookingId: null,
    staffId: 'st-1',
    entryType: 'service_income',
    description: 'Gelish manos',
    amountCents: 45000,
    tipCents: 5000,
    commissionCents: 18000,
    paymentMethod: 'cash',
    occurredAt: '2026-11-27T18:00:00.000Z',
    recordedBy: 'Admin',
    ...overrides,
  };
}

function makeStaff(overrides: Partial<StaffMember>): StaffMember {
  return {
    id: 'st-1',
    name: 'Valeria',
    roleTitle: 'Nail Artist',
    bio: '',
    avatarUrl: null,
    bookingSlug: 'valeria',
    commissionPercent: 40,
    isActive: true,
    displayOrder: 0,
    serviceIds: [],
    ...overrides,
  };
}

function makeCoupon(overrides: Partial<Coupon>): Coupon {
  return {
    id: 'cp-1',
    code: 'BIENVENIDA15',
    kind: 'coupon',
    discountType: 'percent',
    discountValue: 15,
    remainingBalanceCents: null,
    maxUses: 100,
    usedCount: 10,
    minSubtotalCents: 0,
    expiresAt: null,
    recipientName: null,
    isActive: true,
    createdAt: '2026-11-01T12:00:00.000Z',
    ...overrides,
  };
}

describe('cajaMetrics period filtering & summaries', () => {
  it('computes start keys and period labels accurately across periods', () => {
    expect(getCajaPeriodStartKey(TODAY_KEY, 'today')).toBe('2026-11-27');
    expect(getCajaPeriodStartKey(TODAY_KEY, '7d')).toBe('2026-11-21');
    expect(getCajaPeriodStartKey(TODAY_KEY, 'month')).toBe('2026-11-01');
    expect(getCajaPeriodStartKey(TODAY_KEY, 'all')).toBeNull();

    expect(cajaPeriodLabel('today')).toBe('Hoy');
    expect(cajaPeriodLabel('7d')).toBe('Últimos 7 días');
    expect(cajaPeriodLabel('month')).toBe('Este mes');
    expect(cajaPeriodLabel('all')).toBe('Histórico');
  });

  it('identifies manual vs booking-linked cash entry editability', () => {
    expect(isCashEntryEditable(makeEntry({ bookingId: null }))).toBe(true);
    expect(isCashEntryEditable(makeEntry({ bookingId: 'bk-1001' }))).toBe(false);
  });

  it('filters cash entries by period, payment method, entry type, and search query', () => {
    const entries: CashRegisterEntry[] = [
      makeEntry({
        id: 'today-cash',
        bookingId: 'bk-1',
        description: 'Soft Gel + Diseño',
        paymentMethod: 'cash',
        amountCents: 65000,
        occurredAt: '2026-11-27T17:00:00.000Z',
      }),
      makeEntry({
        id: 'week-card',
        description: 'Aceite de cutícula',
        entryType: 'product_sale',
        paymentMethod: 'card',
        amountCents: 22000,
        tipCents: 0,
        commissionCents: 2200,
        occurredAt: '2026-11-23T17:00:00.000Z',
      }),
      makeEntry({
        id: 'month-transfer-deposit',
        description: 'Anticipo cita',
        entryType: 'deposit',
        paymentMethod: 'transfer',
        amountCents: 20000,
        tipCents: 0,
        commissionCents: 0,
        occurredAt: '2026-11-03T17:00:00.000Z',
      }),
      makeEntry({
        id: 'old-expense',
        description: 'Compra de limas',
        entryType: 'expense',
        paymentMethod: 'cash',
        amountCents: 15000,
        tipCents: 0,
        commissionCents: 0,
        occurredAt: '2026-10-20T17:00:00.000Z',
      }),
    ];

    const bookingLookup = new Map([
      [
        'bk-1',
        {
          bookingCode: 'LKN-4821',
          clientName: 'Sofía Mendoza',
          staffName: 'Valeria',
        },
      ],
    ]);

    expect(
      filterCashEntries(entries, {
        period: 'today',
        method: 'all',
        query: '',
        todayKey: TODAY_KEY,
        tz: TZ,
      }).map((e) => e.id),
    ).toEqual(['today-cash']);

    expect(
      filterCashEntries(entries, {
        period: '7d',
        method: 'all',
        query: '',
        todayKey: TODAY_KEY,
        tz: TZ,
      }).map((e) => e.id),
    ).toEqual(['today-cash', 'week-card']);

    expect(
      filterCashEntries(entries, {
        period: 'month',
        method: 'all',
        query: '',
        todayKey: TODAY_KEY,
        tz: TZ,
      }).map((e) => e.id),
    ).toEqual(['today-cash', 'week-card', 'month-transfer-deposit']);

    expect(
      filterCashEntries(entries, {
        period: 'all',
        method: 'cash',
        entryType: 'expenses',
        query: '',
        todayKey: TODAY_KEY,
        tz: TZ,
      }).map((e) => e.id),
    ).toEqual(['old-expense']);

    expect(
      filterCashEntries(entries, {
        period: 'all',
        method: 'all',
        query: 'sofia',
        todayKey: TODAY_KEY,
        tz: TZ,
        bookingLookup,
      }).map((e) => e.id),
    ).toEqual(['today-cash']);

    expect(
      filterCashEntries(entries, {
        period: 'all',
        method: 'all',
        query: 'LKN-4821',
        todayKey: TODAY_KEY,
        tz: TZ,
        bookingLookup,
      }).map((e) => e.id),
    ).toEqual(['today-cash']);

    expect(isIsoInCajaPeriod('invalid-date', TODAY_KEY, TZ, 'today')).toBe(false);
  });

  it('filters split details by period, method, and query', () => {
    const splits: SplitDetailRow[] = [
      {
        id: 'sp-1',
        createdAt: '2026-11-27T17:00:00.000Z',
        bookingCode: 'LKN-101',
        clientName: 'María López',
        method: 'card',
        amountCents: 30000,
        tipCents: 3000,
        tipStaffName: 'Valeria',
        reference: 'TERM-99',
      },
      {
        id: 'sp-2',
        createdAt: '2026-10-15T17:00:00.000Z',
        bookingCode: 'LKN-080',
        clientName: 'Ana Pérez',
        method: 'cash',
        amountCents: 20000,
        tipCents: 0,
        tipStaffName: null,
        reference: null,
      },
    ];

    expect(
      filterSplitDetails(splits, {
        period: 'month',
        method: 'card',
        query: 'term-99',
        todayKey: TODAY_KEY,
        tz: TZ,
      }).map((s) => s.id),
    ).toEqual(['sp-1']);
  });

  it('aggregates collected, expenses, net, tips, ticket average, and payment methods', () => {
    const summary = computeCajaPeriodSummary([
      makeEntry({ id: '1', paymentMethod: 'cash', amountCents: 50000, tipCents: 5000 }),
      makeEntry({ id: '2', paymentMethod: 'card', amountCents: 70000, tipCents: 7000 }),
      makeEntry({
        id: '3',
        entryType: 'deposit',
        paymentMethod: 'transfer',
        amountCents: 20000,
        tipCents: 0,
      }),
      makeEntry({
        id: '4',
        paymentMethod: 'gift_card',
        amountCents: 10000,
        tipCents: 0,
      }),
      makeEntry({
        id: '5',
        entryType: 'expense',
        paymentMethod: 'cash',
        amountCents: 15000,
        tipCents: 0,
      }),
    ]);

    expect(summary).toEqual({
      hasEntries: true,
      collectedCents: 150000,
      expensesCents: 15000,
      netCents: 135000,
      tipsCents: 12000,
      commissionsCents: 90000,
      ticketCount: 4,
      averageTicketCents: 37500,
      cashCents: 50000,
      cashCount: 1,
      digitalCents: 100000,
      cardCents: 70000,
      cardCount: 1,
      transferCents: 20000,
      transferCount: 1,
      giftCardCents: 10000,
      giftCardCount: 1,
    });
  });
});

describe('cajaMetrics specialist commissions, live rate recalculation & payouts', () => {
  const staff: StaffMember[] = [
    makeStaff({ id: 'st-1', name: 'Valeria', commissionPercent: 40 }),
    makeStaff({ id: 'st-2', name: 'Camila', commissionPercent: 35 }),
  ];

  const entries: CashRegisterEntry[] = [
    makeEntry({
      id: 'c1',
      staffId: 'st-1',
      entryType: 'service_income',
      amountCents: 60000,
      commissionCents: 24000,
      tipCents: 5000,
      occurredAt: '2026-11-27T17:00:00.000Z',
    }),
    makeEntry({
      id: 'c1-retail',
      staffId: 'st-1',
      entryType: 'product_sale',
      amountCents: 20000,
      commissionCents: 2000,
      tipCents: 0,
      occurredAt: '2026-11-27T17:30:00.000Z',
    }),
    makeEntry({
      id: 'c2',
      staffId: 'st-2',
      entryType: 'service_income',
      amountCents: 90000,
      commissionCents: 31500,
      tipCents: 10000,
      occurredAt: '2026-11-25T17:00:00.000Z',
    }),
    makeEntry({
      id: 'c3-expense',
      staffId: 'st-1',
      entryType: 'expense',
      amountCents: 5000,
      commissionCents: 0,
      tipCents: 0,
      occurredAt: '2026-11-27T18:00:00.000Z',
    }),
  ];

  const splits: PaymentSplit[] = [
    {
      id: 'sp-1',
      bookingId: 'bk-2',
      method: 'card',
      amountCents: 90000,
      tipCents: 10000,
      tipStaffId: 'st-2',
      createdAt: '2026-11-25T17:00:00.000Z',
    },
  ];

  it('recalculates live service commission when specialist % changes while preserving retail 10%', () => {
    const updatedStaff: StaffMember[] = [
      makeStaff({ id: 'st-1', name: 'Valeria', commissionPercent: 50 }),
      makeStaff({ id: 'st-2', name: 'Camila', commissionPercent: 35 }),
    ];

    expect(computeEntryCommissionCents(entries[0]!, 50)).toBe(30000);
    expect(computeEntryCommissionCents(entries[1]!, 50)).toBe(2000);
    expect(computeEntryCommissionCents(entries[3]!, 50)).toBe(0);

    const rows = computeCommissionsByStaff({
      staff: updatedStaff,
      cashEntries: entries,
      paymentSplits: splits,
      todayKey: TODAY_KEY,
      tz: TZ,
      period: '7d',
      viewerRole: 'owner',
      viewerStaffId: null,
    });

    const valeria = rows.find((r) => r.id === 'st-1');
    expect(valeria).toMatchObject({
      percent: 50,
      servicesCount: 2,
      sales: 80000,
      commission: 32000,
      tips: 5000,
      totalPayout: 37000,
    });
  });

  it('generates a prefilled expense payout draft for a specialist row', () => {
    const rows = computeCommissionsByStaff({
      staff,
      cashEntries: entries,
      paymentSplits: splits,
      todayKey: TODAY_KEY,
      tz: TZ,
      period: 'month',
      viewerRole: 'owner',
      viewerStaffId: null,
    });
    const camila = rows.find((r) => r.id === 'st-2')!;
    expect(buildCommissionPayoutDraft(camila, 'month')).toEqual({
      entryType: 'expense',
      description: 'Pago de comisiones y propinas · Camila (Este mes)',
      amountMxn: 415,
      method: 'cash',
      staffId: 'st-2',
      staffName: 'Camila',
      periodLabel: 'Este mes',
      serviceCommissionCents: 31500,
      retailCommissionCents: 0,
      otherCommissionCents: 0,
      tipsCents: 10000,
      totalCents: 41500,
    });
  });

  it('restricts specialist viewers to their own commission row only', () => {
    const rows = computeCommissionsByStaff({
      staff,
      cashEntries: entries,
      paymentSplits: splits,
      todayKey: TODAY_KEY,
      tz: TZ,
      period: 'all',
      viewerRole: 'specialist',
      viewerStaffId: 'st-1',
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe('st-1');

    const unlinked = computeCommissionsByStaff({
      staff,
      cashEntries: entries,
      paymentSplits: splits,
      todayKey: TODAY_KEY,
      tz: TZ,
      period: 'all',
      viewerRole: 'specialist',
      viewerStaffId: null,
    });
    expect(unlinked).toEqual([]);
  });
});

describe('cajaMetrics coupon status, editor validation & cash reconciliation', () => {
  it('classifies active, paused, exhausted, and expired coupons accurately', () => {
    const nowMs = Date.parse('2026-11-27T18:00:00.000Z');

    expect(classifyCouponStatus(makeCoupon({}), nowMs)).toEqual({
      status: 'active',
      label: 'Activo',
      tone: 'success',
    });

    expect(classifyCouponStatus(makeCoupon({ isActive: false }), nowMs)).toEqual({
      status: 'paused',
      label: 'Pausado',
      tone: 'neutral',
    });

    expect(
      classifyCouponStatus(
        makeCoupon({ expiresAt: '2026-11-20T00:00:00.000Z' }),
        nowMs,
      ),
    ).toEqual({
      status: 'expired',
      label: 'Vencido',
      tone: 'danger',
    });

    expect(
      classifyCouponStatus(makeCoupon({ maxUses: 5, usedCount: 5 }), nowMs),
    ).toEqual({
      status: 'exhausted',
      label: 'Agotado',
      tone: 'warning',
    });

    expect(
      classifyCouponStatus(
        makeCoupon({
          kind: 'gift_card',
          discountType: 'fixed_cents',
          discountValue: 50000,
          remainingBalanceCents: 0,
          maxUses: 1,
          usedCount: 1,
        }),
        nowMs,
      ),
    ).toEqual({
      status: 'exhausted',
      label: 'Agotado',
      tone: 'warning',
    });
  });

  it('validates and normalizes coupon and gift card edit payloads', () => {
    expect(formatExpiryDateInput('2027-01-01T05:59:59.000Z', TZ)).toBe('2026-12-31');
    expect(formatExpiryDateInput('2026-12-31T23:59:59.000Z', 'UTC')).toBe('2026-12-31');
    expect(formatExpiryDateInput(null)).toBe('');

    expect(
      validateCouponEditorInput({
        code: 'a',
        kind: 'coupon',
        discountType: 'percent',
        value: 20,
        remainingBalanceMxn: 0,
        minSubtotalMxn: 0,
        maxUses: 50,
        expiresDate: '',
        recipientName: '',
        isActive: true,
      }),
    ).toEqual({ ok: false, error: 'Escribe un código de al menos 2 caracteres.' });

    expect(
      validateCouponEditorInput({
        code: 'VIP150',
        kind: 'coupon',
        discountType: 'percent',
        value: 150,
        remainingBalanceMxn: 0,
        minSubtotalMxn: 0,
        maxUses: 50,
        expiresDate: '',
        recipientName: '',
        isActive: true,
      }),
    ).toEqual({
      ok: false,
      error: 'El descuento en porcentaje debe estar entre 1% y 100%.',
    });

    expect(
      validateCouponEditorInput({
        id: 'cp-edit-1',
        code: '  navidad25 ',
        kind: 'coupon',
        discountType: 'percent',
        value: 25,
        remainingBalanceMxn: 0,
        minSubtotalMxn: 500,
        maxUses: 0,
        expiresDate: '2026-12-31',
        recipientName: 'Clientas VIP',
        isActive: false,
      }),
    ).toEqual({
      ok: true,
      data: {
        id: 'cp-edit-1',
        code: 'NAVIDAD25',
        kind: 'coupon',
        discountType: 'percent',
        discountValue: 25,
        remainingBalanceCents: null,
        maxUses: null,
        minSubtotalCents: 50000,
        expiresAt: '2027-01-01T05:59:59.000Z',
        recipientName: 'Clientas VIP',
        isActive: false,
      },
    });

    expect(
      validateCouponEditorInput({
        id: 'gc-1',
        code: 'regalo-ana',
        kind: 'gift_card',
        discountType: 'fixed_cents',
        value: 1000,
        remainingBalanceMxn: 450,
        minSubtotalMxn: 0,
        maxUses: 5,
        expiresDate: '',
        recipientName: 'Ana',
        isActive: true,
      }),
    ).toEqual({
      ok: true,
      data: {
        id: 'gc-1',
        code: 'REGALO-ANA',
        kind: 'gift_card',
        discountType: 'fixed_cents',
        discountValue: 100000,
        remainingBalanceCents: 45000,
        maxUses: 5,
        minSubtotalCents: 0,
        expiresAt: null,
        recipientName: 'Ana',
        isActive: true,
      },
    });

    expect(
      validateCouponEditorInput({
        id: 'gc-over',
        code: 'REGALO-EXCESO',
        kind: 'gift_card',
        discountType: 'fixed_cents',
        value: 100,
        remainingBalanceMxn: 300,
        minSubtotalMxn: 0,
        maxUses: 1,
        expiresDate: '',
        recipientName: '',
        isActive: true,
      }),
    ).toEqual({
      ok: false,
      error: 'El saldo disponible no puede superar el valor inicial de la tarjeta.',
    });

    expect(
      validateCouponEditorInput({
        code: 'regalo-vip',
        kind: 'gift_card',
        discountType: 'fixed_cents',
        value: 800,
        remainingBalanceMxn: 800,
        minSubtotalMxn: 0,
        maxUses: 1,
        expiresDate: '',
        recipientName: 'Sofía',
        isActive: true,
        recordPayment: true,
        paymentMethod: 'transfer',
      }),
    ).toEqual({
      ok: true,
      data: {
        code: 'REGALO-VIP',
        kind: 'gift_card',
        discountType: 'fixed_cents',
        discountValue: 80000,
        remainingBalanceCents: 80000,
        maxUses: 1,
        minSubtotalCents: 0,
        expiresAt: null,
        recipientName: 'Sofía',
        isActive: true,
        recordPayment: true,
        paymentMethod: 'transfer',
      },
    });

    expect(
      validateCouponEditorInput({
        id: 'gc-edit-1',
        code: 'regalo-edit',
        kind: 'gift_card',
        discountType: 'fixed_cents',
        value: 500,
        remainingBalanceMxn: 500,
        minSubtotalMxn: 0,
        maxUses: 1,
        expiresDate: '',
        recipientName: '',
        isActive: true,
        recordPayment: true,
        paymentMethod: 'card',
      }),
    ).toEqual({
      ok: true,
      data: {
        id: 'gc-edit-1',
        code: 'REGALO-EDIT',
        kind: 'gift_card',
        discountType: 'fixed_cents',
        discountValue: 50000,
        remainingBalanceCents: 50000,
        maxUses: 1,
        minSubtotalCents: 0,
        expiresAt: null,
        recipientName: null,
        isActive: true,
      },
    });

    expect(
      validateCouponEditorInput({
        code: 'promo-verano',
        kind: 'coupon',
        discountType: 'percent',
        value: 15,
        remainingBalanceMxn: 0,
        minSubtotalMxn: 0,
        maxUses: 10,
        expiresDate: '',
        recipientName: '',
        isActive: true,
        recordPayment: true,
        paymentMethod: 'cash',
      }),
    ).toEqual({
      ok: true,
      data: {
        code: 'PROMO-VERANO',
        kind: 'coupon',
        discountType: 'percent',
        discountValue: 15,
        remainingBalanceCents: null,
        maxUses: 10,
        minSubtotalCents: 0,
        expiresAt: null,
        recipientName: null,
        isActive: true,
      },
    });
  });

  it('computes today expected cash, reconciliation status, and WhatsApp summary text', () => {
    const todayCash = computeTodayExpectedCashCents(
      [
        makeEntry({
          id: 'in-cash',
          paymentMethod: 'cash',
          amountCents: 80000,
          tipCents: 5000,
          occurredAt: '2026-11-27T17:00:00.000Z',
        }),
        makeEntry({
          id: 'out-cash',
          entryType: 'expense',
          paymentMethod: 'cash',
          amountCents: 15000,
          tipCents: 0,
          occurredAt: '2026-11-27T18:00:00.000Z',
        }),
        makeEntry({
          id: 'in-card',
          paymentMethod: 'card',
          amountCents: 40000,
          tipCents: 0,
          occurredAt: '2026-11-27T18:30:00.000Z',
        }),
        makeEntry({
          id: 'yesterday-cash',
          paymentMethod: 'cash',
          amountCents: 50000,
          tipCents: 0,
          occurredAt: '2026-11-26T17:00:00.000Z',
        }),
      ],
      TODAY_KEY,
      TZ,
    );

    expect(todayCash).toBe(70000);
    expect(computeCashReconciliation(70000, 700)).toMatchObject({
      status: 'balanced',
      diffCents: 0,
      tone: 'success',
    });
    expect(computeCashReconciliation(70000, 750)).toMatchObject({
      status: 'over',
      diffCents: 5000,
      tone: 'warning',
    });
    expect(computeCashReconciliation(70000, 620)).toMatchObject({
      status: 'short',
      diffCents: -8000,
      tone: 'danger',
    });

    const summary = computeCajaPeriodSummary([
      makeEntry({
        id: 'in-cash',
        paymentMethod: 'cash',
        amountCents: 80000,
        tipCents: 5000,
      }),
      makeEntry({
        id: 'out-cash',
        entryType: 'expense',
        paymentMethod: 'cash',
        amountCents: 15000,
        tipCents: 0,
      }),
    ]);

    const text = formatCashCloseWhatsAppSummary({
      salonName: 'Laikona Studio',
      todayKey: TODAY_KEY,
      currency: 'MXN',
      todaySummary: summary,
      expectedCashCents: 70000,
      countedMxn: 750,
      uncollectedCount: 1,
      uncollectedTotalCents: 45000,
      pendingDepositsCount: 2,
      pendingDepositsTotalCents: 40000,
    });

    expect(text).toContain('*Corte de caja — Laikona Studio*');
    expect(text).toContain('Efectivo esperado:');
    expect(text).toContain('Efectivo contado:');
    expect(text).toContain('(Sobrante)');
    expect(text).toContain('Citas sin cobrar: 1');
    expect(text).toContain('Anticipos por confirmar: 2');
  });

  it('resolves Caja route tabs including ?tab=promos and sub-tab aliases', () => {
    expect(resolveInitialCajaRoute('promos')).toEqual({
      tab: 'promos',
      highlightUncollected: false,
      promosView: 'coupons',
    });
    expect(resolveInitialCajaRoute('promos', 'packages')).toEqual({
      tab: 'promos',
      highlightUncollected: false,
      promosView: 'packages',
    });
    expect(resolveInitialCajaRoute('promos', 'paquetes')).toEqual({
      tab: 'promos',
      highlightUncollected: false,
      promosView: 'packages',
    });
    expect(resolveInitialCajaRoute('paquetes')).toEqual({
      tab: 'promos',
      highlightUncollected: false,
      promosView: 'packages',
    });
    expect(resolveInitialCajaRoute('cupones')).toEqual({
      tab: 'promos',
      highlightUncollected: false,
      promosView: 'coupons',
    });
    expect(resolveInitialCajaRoute('anticipos')).toEqual({
      tab: 'deposits',
      highlightUncollected: false,
      promosView: 'coupons',
    });
    expect(resolveInitialCajaRoute('deposits')).toEqual({
      tab: 'deposits',
      highlightUncollected: false,
      promosView: 'coupons',
    });
    expect(resolveInitialCajaRoute('sin-cobrar')).toEqual({
      tab: 'summary',
      highlightUncollected: true,
      promosView: 'coupons',
    });
    expect(resolveInitialCajaRoute('comisiones')).toEqual({
      tab: 'commissions',
      highlightUncollected: false,
      promosView: 'coupons',
    });
    expect(resolveInitialCajaRoute(null)).toEqual({
      tab: 'summary',
      highlightUncollected: false,
      promosView: 'coupons',
    });

    expect(formatCajaDepositsBreakdown(1, 6)).toBe('1 por revisar · 6 sin comprobante');
    expect(formatCajaDepositsBreakdown(1, 0)).toBe('1 comprobante por revisar');
    expect(formatCajaDepositsBreakdown(0, 4)).toBe('4 sin comprobante');
    expect(formatCajaDepositsBreakdown(0, 0)).toBe('Todo revisado');
  });

  it('validates coupon and gift card editor inputs cleanly', () => {
    expect(
      validateCouponEditorInput({
        code: 'A',
        kind: 'coupon',
        discountType: 'percent',
        value: 15,
        remainingBalanceMxn: 0,
        maxUses: 10,
        minSubtotalMxn: 0,
        expiresDate: '',
        recipientName: '',
        isActive: true,
      }),
    ).toEqual({ ok: false, error: 'Escribe un código de al menos 2 caracteres.' });

    expect(
      validateCouponEditorInput({
        code: 'PROMO120',
        kind: 'coupon',
        discountType: 'percent',
        value: 120,
        remainingBalanceMxn: 0,
        maxUses: 10,
        minSubtotalMxn: 0,
        expiresDate: '',
        recipientName: '',
        isActive: true,
      }),
    ).toEqual({ ok: false, error: 'El descuento en porcentaje debe estar entre 1% y 100%.' });

    expect(
      validateCouponEditorInput({
        code: 'VERANO15',
        kind: 'coupon',
        discountType: 'percent',
        value: 15,
        remainingBalanceMxn: 0,
        maxUses: 10,
        minSubtotalMxn: 0,
        expiresDate: '12/31/2026',
        recipientName: '',
        isActive: true,
      }),
    ).toEqual({ ok: false, error: 'Elige una fecha de vencimiento válida.' });

    const validCoupon = validateCouponEditorInput({
      code: ' bienvenida15 ',
      kind: 'coupon',
      discountType: 'percent',
      value: 15,
      remainingBalanceMxn: 0,
      maxUses: 50,
      minSubtotalMxn: 300,
      expiresDate: '2026-12-31',
      recipientName: '',
      isActive: true,
    });
    expect(validCoupon.ok).toBe(true);
    if (validCoupon.ok) {
      expect(validCoupon.data.code).toBe('BIENVENIDA15');
      expect(validCoupon.data.discountValue).toBe(15);
      expect(validCoupon.data.minSubtotalCents).toBe(30000);
      expect(validCoupon.data.expiresAt).toBe('2027-01-01T05:59:59.000Z');
    }

    const validGift = validateCouponEditorInput({
      code: 'GIFT500',
      kind: 'gift_card',
      discountType: 'fixed_cents',
      value: 500,
      remainingBalanceMxn: 500,
      maxUses: 0,
      minSubtotalMxn: 0,
      expiresDate: '',
      recipientName: 'Sofía Ramírez',
      isActive: true,
    });
    expect(validGift.ok).toBe(true);
    if (validGift.ok) {
      expect(validGift.data.discountValue).toBe(50000);
      expect(validGift.data.remainingBalanceCents).toBe(50000);
    }
  });
});

describe('filterUncollectedBookings', () => {
  const rows = [
    { clientName: 'Sofía Ramírez', clientPhone: '+52 222 123 4567', bookingCode: 'LK-101', serviceName: 'Rubber', staffName: 'Karla' },
    { clientName: 'Ana López', clientPhone: '+52 222 765 4321', bookingCode: 'LK-102', serviceName: 'Acrílico', staffName: 'Tere' },
  ];

  it('keeps the whole queue without a search', () => {
    expect(filterUncollectedBookings(rows, '  ')).toHaveLength(2);
  });

  it('matches the same search as the movements list, ignoring accents and case', () => {
    expect(filterUncollectedBookings(rows, 'sofia').map((r) => r.bookingCode)).toEqual(['LK-101']);
    expect(filterUncollectedBookings(rows, 'TERE').map((r) => r.bookingCode)).toEqual(['LK-102']);
    expect(filterUncollectedBookings(rows, 'lk-102').map((r) => r.bookingCode)).toEqual(['LK-102']);
  });

  it('matches phone digits typed with any format', () => {
    expect(filterUncollectedBookings(rows, '765-4321').map((r) => r.bookingCode)).toEqual(['LK-102']);
    expect(filterUncollectedBookings(rows, 'nadie')).toEqual([]);
  });
});
