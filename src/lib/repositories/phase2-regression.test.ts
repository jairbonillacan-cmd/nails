import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildExecutiveReport } from '@/lib/analytics/reports';
import { resolveInitialBookingPolicy } from '@/lib/booking/no-show-policy';
import { computeCashPeriodSummary } from '@/lib/metrics/cash';
import { bookingReducer, createInitialBookingFlowState } from '@/components/booking/bookingMachine';
import { filterSplitDetails } from '@/components/admin/caja/cajaMetrics';
import { validateCouponEditorInput } from '@/components/admin/fidelizacion/fidelizacionMetrics';
import {
  assignClientPackage,
  createBookingAtomic,
  expireUnpaidDepositBookings,
  getRepository,
  getSnapshot,
  PolicyError,
  queryAvailability,
  recordBookingCheckoutAtomic,
  updateBookingStatus,
  upsertAdminUser,
} from './db';

const OWNER_ACTOR = {
  id: 'adm-owner',
  email: 'duena@laikonanails.mx',
  role: 'owner' as const,
  fullName: 'Karla Dueña',
};

describe('Phase 2 regression suite (concurrency, finance parity, timezone & state)', () => {
  let tmpDir = '';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nails-phase2-'));
    vi.stubEnv('NAILS_DEMO_DB_PATH', path.join(tmpDir, 'demo-db.json'));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('BUG-05 & BUG-07: blocks coupon + package stacking and rejects idempotency payload mismatch', async () => {
    const db = getSnapshot();
    const service = db.services.find((s) => s.id === 'srv-rubber');
    const pkg = (db.servicePackages ?? [])[0];
    const client = db.clients[0];
    if (!service || !pkg || !client) throw new Error('Expected seed fixtures');

    const assignedPkg = await assignClientPackage({
      clientId: client.id,
      packageId: pkg.id,
    });

    const avail = await queryAvailability({
      serviceId: service.id,
      addonIds: [],
      startDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
      days: 14,
    });
    const slots = avail.days.flatMap((d) => d.slots);
    const slotA = slots[0];
    const slotB = slots[1];
    if (!slotA || !slotB) throw new Error('Expected two open slots');

    await expect(
      createBookingAtomic({
        serviceId: service.id,
        addonIds: [],
        staffId: slotA.staffId,
        startAt: slotA.startAt,
        clientName: client.fullName,
        clientPhone: client.phoneE164,
        couponCode: 'BIENVENIDA10',
        redeemClientPackageId: assignedPkg.id,
        authenticatedClientPhoneE164: client.phoneE164,
        source: 'web',
        privacyConsentAccepted: true,
      }),
    ).rejects.toMatchObject({ code: 'DISCOUNT_STACKING_NOT_ALLOWED' });

    const idemKey = `phase2-idem-${Date.now()}`;
    const created = await createBookingAtomic({
      serviceId: service.id,
      addonIds: [],
      staffId: slotA.staffId,
      startAt: slotA.startAt,
      clientName: client.fullName,
      clientPhone: client.phoneE164,
      source: 'web',
      privacyConsentAccepted: true,
      idempotencyKey: idemKey,
    });

    const replay = await createBookingAtomic({
      serviceId: service.id,
      addonIds: [],
      staffId: slotA.staffId,
      startAt: slotA.startAt,
      clientName: client.fullName,
      clientPhone: client.phoneE164,
      source: 'web',
      privacyConsentAccepted: true,
      idempotencyKey: idemKey,
    });
    expect(replay.id).toBe(created.id);

    await expect(
      createBookingAtomic({
        serviceId: service.id,
        addonIds: [],
        staffId: slotB.staffId,
        startAt: slotB.startAt,
        clientName: 'Otra Clienta',
        clientPhone: '+522229876543',
        source: 'web',
        privacyConsentAccepted: true,
        idempotencyKey: idemKey,
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('BUG-04 & BUG-16: settles deferred deposit commission on checkout and prevents double checkout', async () => {
    const db = getSnapshot();
    const service = db.services.find((s) => s.id === 'srv-rubber');
    const retailItem = db.inventory.find((i) => i.isForRetail && i.isActive);
    if (!service || !retailItem) throw new Error('Expected seed service and retail item');

    const avail = await queryAvailability({
      serviceId: service.id,
      addonIds: [],
      startDate: new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10),
      days: 14,
    });
    const openSlot = avail.days.flatMap((d) => d.slots)[0];
    if (!openSlot) throw new Error('Expected open slot');

    const booking = await createBookingAtomic({
      serviceId: service.id,
      addonIds: [],
      staffId: openSlot.staffId,
      startAt: openSlot.startAt,
      clientName: 'Lucía Comisiones',
      clientPhone: '+522223334455',
      source: 'web',
      privacyConsentAccepted: true,
    });

    await updateBookingStatus({
      bookingId: booking.id,
      status: 'confirmed',
      actor: OWNER_ACTOR,
    });

    const depositEntryBefore = getSnapshot().cashEntries.find(
      (e) => e.bookingId === booking.id && e.entryType === 'deposit',
    );
    expect(depositEntryBefore?.commissionCents).toBe(0);

    const remainingBeforeRetail = Math.max(
      0,
      booking.totalPriceCents - booking.depositAmountCents,
    );
    await recordBookingCheckoutAtomic({
      bookingId: booking.id,
      splits: [
        {
          method: 'card',
          amountCents: remainingBeforeRetail + retailItem.retailPriceCents,
          tipCents: 2000,
          tipStaffId: booking.staffId,
        },
      ],
      extraItem: { inventoryItemId: retailItem.id, quantity: 1 },
      markCompleted: true,
      actor: OWNER_ACTOR,
    });

    const snapAfter = getSnapshot();
    const depositEntryAfter = snapAfter.cashEntries.find(
      (e) => e.bookingId === booking.id && e.entryType === 'deposit',
    );
    const staffMember = snapAfter.staff.find((s) => s.id === booking.staffId);
    const expectedDepositCommission = Math.round(
      ((depositEntryBefore?.amountCents ?? 0) * (staffMember?.commissionPercent ?? 35)) / 100,
    );
    expect(depositEntryAfter?.commissionCents).toBe(expectedDepositCommission);

    const productSaleRows = snapAfter.cashEntries.filter(
      (e) => e.bookingId === booking.id && e.entryType === 'product_sale',
    );
    expect(productSaleRows).toHaveLength(0);
    expect(
      snapAfter.inventoryMovements.some(
        (m) => m.bookingId === booking.id && m.itemId === retailItem.id,
      ),
    ).toBe(true);

    await expect(
      recordBookingCheckoutAtomic({
        bookingId: booking.id,
        splits: [{ method: 'cash', amountCents: 1000, tipCents: 0 }],
        markCompleted: true,
        actor: OWNER_ACTOR,
      }),
    ).rejects.toMatchObject({ code: 'BOOKING_ALREADY_PAID' });
  });

  it('BUG-15 & BUG-17 & BUG-19: specialist WhatsApp isolation, instagram_dm proof preservation, duplicate admin email guard', async () => {
    const repo = getRepository();
    const specSnapshot = await repo.getWhatsAppRemindersSnapshot({
      role: 'specialist',
      staffMemberId: null,
    });
    expect(specSnapshot.metrics.pendingCount).toBe(0);
    expect(specSnapshot.metrics.sentCount).toBe(0);
    expect(specSnapshot.metrics.bookingsWithoutRemindersCount).toBe(0);

    const db = getSnapshot();
    const service = db.services.find((s) => s.id === 'srv-rubber');
    if (!service) throw new Error('Expected seed service');
    const avail = await queryAvailability({
      serviceId: service.id,
      addonIds: [],
      startDate: new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10),
      days: 14,
    });
    const slot = avail.days.flatMap((d) => d.slots)[0];
    if (!slot) throw new Error('Expected open slot');

    const igBooking = await createBookingAtomic({
      serviceId: service.id,
      addonIds: [],
      staffId: slot.staffId,
      startAt: slot.startAt,
      clientName: 'Camila DM',
      clientPhone: '+522227778899',
      proofDeliveryMethod: 'instagram_dm',
      source: 'web',
      privacyConsentAccepted: true,
    });
    const expRes = await expireUnpaidDepositBookings(
      Date.parse(igBooking.createdAt) + 180 * 60_000,
    );
    expect(expRes.bookingIds).not.toContain(igBooking.id);

    const existingAdmin = getSnapshot().adminUsers[0];
    if (!existingAdmin) throw new Error('Expected seed admin user');
    await expect(
      upsertAdminUser({
        email: existingAdmin.email.toUpperCase(),
        fullName: 'Duplicada',
        role: 'admin',
        staffMemberId: null,
        isActive: true,
      }),
    ).rejects.toBeInstanceOf(PolicyError);
  });

  it('BUG-16 & BUG-17 & BUG-19: cash ticket deduplication, report tips parity, online card filter, conflict dismiss, and policy property', () => {
    const summary = computeCashPeriodSummary([
      {
        id: 'c1',
        bookingId: 'bk-multi',
        staffId: 'st-1',
        entryType: 'service_income',
        description: 'Split 1',
        amountCents: 20000,
        tipCents: 0,
        commissionCents: 7000,
        paymentMethod: 'cash',
        occurredAt: '2026-11-27T18:00:00.000Z',
        recordedBy: 'Dueña',
      },
      {
        id: 'c2',
        bookingId: 'bk-multi',
        staffId: 'st-1',
        entryType: 'service_income',
        description: 'Split 2',
        amountCents: 15000,
        tipCents: 0,
        commissionCents: 5250,
        paymentMethod: 'card',
        occurredAt: '2026-11-27T18:00:00.000Z',
        recordedBy: 'Dueña',
      },
      {
        id: 'c3',
        bookingId: 'bk-multi',
        staffId: 'st-2',
        entryType: 'service_income',
        description: 'Propina cruzada',
        amountCents: 0,
        tipCents: 5000,
        commissionCents: 0,
        paymentMethod: 'card',
        occurredAt: '2026-11-27T18:00:00.000Z',
        recordedBy: 'Dueña',
      },
    ]);
    expect(summary.collectedCents).toBe(35000);
    expect(summary.tipsCents).toBe(5000);
    expect(summary.ticketCount).toBe(1);
    expect(summary.averageTicketCents).toBe(35000);
    expect(summary.cardCount).toBe(1);

    const report = buildExecutiveReport({
      bookings: [],
      services: [],
      staff: [],
      schedules: [],
      clients: [],
      reviews: [],
      paymentSplits: [],
      cashEntries: [
        {
          id: 'c-tip',
          bookingId: null,
          staffId: 'st-1',
          entryType: 'service_income',
          description: 'Walk-in',
          amountCents: 30000,
          tipCents: 4500,
          commissionCents: 10500,
          paymentMethod: 'cash',
          occurredAt: '2026-05-15T18:00:00.000Z',
          recordedBy: 'Dueña',
        },
      ],
      period: 'today',
      nowMs: Date.UTC(2026, 4, 15, 20, 0, 0),
      timezone: 'America/Mexico_City',
    });
    expect(report.summary.totalTipsCents).toBe(4500);

    const onlineSplits = filterSplitDetails(
      [
        {
          id: 'sp-online',
          bookingCode: 'NL-1',
          clientName: 'Sofía',
          method: 'online',
          amountCents: 20000,
          tipCents: 0,
          tipStaffName: null,
          reference: 'MP-123',
          createdAt: '2026-11-27T18:00:00.000Z',
        },
      ],
      {
        period: 'today',
        todayKey: '2026-11-27',
        tz: 'America/Mexico_City',
        method: 'card',
        query: '',
      },
    );
    expect(onlineSplits).toHaveLength(1);

    const couponValidation = validateCouponEditorInput(
      {
        code: 'PUEBLA26',
        kind: 'coupon',
        discountType: 'percent',
        value: 10,
        remainingBalanceMxn: 0,
        minSubtotalMxn: 0,
        maxUses: 5,
        expiresDate: '2026-12-31',
        recipientName: '',
        isActive: true,
      },
      'America/Mexico_City',
    );
    expect(couponValidation.ok).toBe(true);
    if (couponValidation.ok) {
      expect(couponValidation.data.expiresAt).toBe('2027-01-01T05:59:59.000Z');
    }

    const baseState = createInitialBookingFlowState('details');
    const conflictState = {
      ...baseState,
      phase: 'conflict' as const,
      step: 'details' as const,
      holdId: null,
      selectedSlot: {
        startAt: '2026-12-01T16:00:00.000Z',
        endAt: '2026-12-01T17:00:00.000Z',
        occupiedStartAt: '2026-12-01T16:00:00.000Z',
        occupiedEndAt: '2026-12-01T17:00:00.000Z',
        staffId: 'staff-karla',
        staffName: 'Karla',
        localTime24: '10:00',
        localTime12: '10:00 a.m.',
        period: 'morning' as const,
        availableStaffIds: ['staff-karla'],
      },
      conflict: {
        kind: 'taken' as const,
        message: 'Horario ocupado',
        suggestions: [],
      },
    };
    const dismissed = bookingReducer(conflictState, { type: 'DISMISS_CONFLICT' });
    expect(dismissed.step).toBe('schedule');
    expect(dismissed.selectedSlot).toBeNull();

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 200_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 0, max: 5 }),
        fc.boolean(),
        (totalPriceCents, serviceDeposit, noShowCount, depositRequired) => {
          const policy = resolveInitialBookingPolicy({
            paymentMode: 'manual_transfer',
            settingsDepositAmountCents: 20_000,
            noShowDepositThreshold: 2,
            service: {
              requiresConfirmation: false,
              depositRequired,
              depositAmountCents: serviceDeposit,
            },
            extraServices: [],
            clientNoShowCount: noShowCount,
            hasRedeemedPackage: false,
            totalPriceCents,
          });
          expect(policy.depositAmountCents).toBeLessThanOrEqual(totalPriceCents);
          if (totalPriceCents === 0) {
            expect(policy.depositAmountCents).toBe(0);
            expect(policy.status).toBe('confirmed');
          }
        },
      ),
    );
  });
});
