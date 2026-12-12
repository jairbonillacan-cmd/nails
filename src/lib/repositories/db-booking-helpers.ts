import {
  type AvailabilityContext,
  type AvailableSlot,
} from '../availability/engine';
import {
  canAwardStamp,
} from '../loyalty/stamps';
import {
  type BookingTransitionEffect,
} from '../booking/state-machine';
import {
  computeBookingBalance,
} from '../booking/balance';
import {
  generateId,
} from '../clock';
import {
  getDateKeyInTimezone,
} from '../format';
import {
  buildWaitlistOfferSlotHolds,
  resolveBookableSlotFromContext,
} from './booking-slot-helpers';
import {
  dispatchOutboxEvent,
  type OutboxEventInput,
} from '../use-cases/outbox';
import {
  dispatchSalonBookingAlert as dispatchSharedSalonBookingAlert,
} from './booking-alerts';
import {
  PolicyError,
} from './port';
import {
  withWriteLock,
  ensurePhase3Collections,
} from './demo-store';
import type {
  Booking,
  BookingWithRelations,
  Coupon,
  DemoDatabase,
  LoyaltyStamp,
  PaymentMethod,
  PaymentSplitMethod,
  SalonSettings,
  Service,
  ServiceAddon,
  StaffMember,
} from '../types';

export function resolveExtraServices(
  db: Readonly<DemoDatabase>,
  primaryServiceId: string,
  extraServiceIds?: string[],
): Service[] {
  if (!extraServiceIds || extraServiceIds.length === 0) return [];
  const uniqueIds = Array.from(
    new Set(
      extraServiceIds
        .map((id) => id.trim())
        .filter((id) => id.length > 0 && id !== primaryServiceId),
    ),
  );
  const resolved: Service[] = [];
  for (const id of uniqueIds) {
    const found = db.services.find((s) => s.id === id && s.isActive);
    if (!found) {
      throw new PolicyError(
        'SERVICE_NOT_FOUND',
        'Uno de los servicios adicionales seleccionados no está disponible.',
      );
    }
    resolved.push(found);
  }
  return resolved;
}

export function releaseBookingPackageSessionInLock(
  db: DemoDatabase,
  booking: Booking,
  nowMs = Date.now(),
): void {
  const pkgId = booking.packageRedemptionId;
  if (!pkgId) return;
  const cols = ensurePhase3Collections(db);
  const pkg = cols.clientPackages.find((p) => p.id === pkgId);
  if (pkg && (pkg.redeemedBookingIds ?? []).includes(booking.id)) {
    pkg.usedSessions = Math.max(0, pkg.usedSessions - 1);
    pkg.redeemedBookingIds = (pkg.redeemedBookingIds ?? []).filter(
      (id) => id !== booking.id,
    );
    if (pkg.status === 'exhausted' && pkg.usedSessions < pkg.totalSessions) {
      const expMs = pkg.expiresAt ? new Date(pkg.expiresAt).getTime() : null;
      pkg.status =
        expMs !== null && Number.isFinite(expMs) && expMs <= nowMs
          ? 'expired'
          : 'active';
    }
  }
  booking.packageRedemptionId = null;
}


export function mapSplitMethodToCashMethod(method: PaymentSplitMethod): PaymentMethod {
  if (method === 'giftcard') return 'gift_card';
  if (method === 'online') return 'card';
  return method;
}

function mapCashMethodToSplitMethod(method: PaymentMethod): PaymentSplitMethod {
  if (method === 'gift_card') return 'giftcard';
  return method;
}

export function getEffectiveGiftCardBalance(db: DemoDatabase, coupon: Coupon): number {
  const redemptions = (db.couponRedemptions ?? []).filter(
    (r) => r.couponId === coupon.id,
  );
  if (redemptions.length === 0) {
    return coupon.remainingBalanceCents ?? coupon.discountValue;
  }
  const activeUsed = redemptions
    .filter((r) => r.status === 'active')
    .reduce((sum, r) => sum + r.amountCents, 0);
  return Math.max(0, coupon.discountValue - activeUsed);
}

export function awardLoyaltyStampInLock(db: DemoDatabase, booking: Booking): LoyaltyStamp | null {
  const cols = ensurePhase3Collections(db);
  const activeProgram = cols.loyaltyPrograms.find((p) => p.isActive);
  if (!activeProgram) return null;
  const tz = db.settings.timezone || 'America/Mexico_City';
  const stampedDate = getDateKeyInTimezone(new Date(booking.startAt), tz);
  if (
    !canAwardStamp(cols.loyaltyStamps, {
      clientId: booking.clientId,
      programId: activeProgram.id,
      stampedDate,
    })
  ) {
    return null;
  }
  const stamp: LoyaltyStamp = {
    id: generateId('lst'),
    clientId: booking.clientId,
    bookingId: booking.id,
    programId: activeProgram.id,
    stampedDate,
    createdAt: new Date().toISOString(),
  };
  cols.loyaltyStamps.unshift(stamp);
  return stamp;
}

export async function dispatchSalonBookingAlert(params: {
  booking: BookingWithRelations;
  settings: SalonSettings;
  kind: 'canceled' | 'rescheduled';
  reason?: string;
}): Promise<void> {
  await dispatchSharedSalonBookingAlert({
    ...params,
    onLogs: async (createdLogs) => {
      await withWriteLock((liveDb) => {
        liveDb.notifications.unshift(...createdLogs);
      });
    },
  });
}


export function buildAvailabilityContext(
  db: DemoDatabase,
  service: Service,
  addons: ServiceAddon[],
  options?: {
    extraServices?: Service[];
    now?: Date;
    callerSessionToken?: string | null;
    ignoreBookingId?: string | null;
    waitlistOfferToken?: string | null;
  },
): AvailabilityContext {
  const nowMs = (options?.now ?? new Date()).getTime();
  return {
    settings: db.settings,
    service,
    extraServices: options?.extraServices,
    addons,
    staffMembers: db.staff,
    schedules: db.schedules,
    dateOverrides: db.dateOverrides,
    recurringBlocks: db.recurringBlocks ?? [],
    bookings: db.bookings,
    slotHolds: [
      ...db.slotHolds,
      ...buildWaitlistOfferSlotHolds(
        db.waitlist,
        db.services,
        nowMs,
        options?.waitlistOfferToken,
      ),
    ],
    calendarConnections: db.calendarConnections,
    now: options?.now,
    callerSessionToken: options?.callerSessionToken,
    ignoreBookingId: options?.ignoreBookingId,
  };
}

export function resolveBookableSlotOrThrow(params: {
  db: DemoDatabase;
  service: Service;
  extraServices?: Service[];
  requiredServiceIds?: readonly string[];
  addons: ServiceAddon[];
  startAt: string;
  staffId?: string | null;
  now: Date;
  ignoreBookingId?: string;
  ignoreHoldSessionToken?: string;
  waitlistOfferToken?: string | null;
  conflictMessage: string;
}): { slot: AvailableSlot; staff: StaffMember } {
  const ctx = buildAvailabilityContext(params.db, params.service, params.addons, {
    extraServices: params.extraServices,
    now: params.now,
    callerSessionToken: params.ignoreHoldSessionToken ?? null,
    ignoreBookingId: params.ignoreBookingId ?? null,
    waitlistOfferToken: params.waitlistOfferToken ?? null,
  });
  return resolveBookableSlotFromContext({
    ctx,
    startAt: params.startAt,
    staffId: params.staffId,
    requiredServiceIds: params.requiredServiceIds,
    now: params.now,
    ignoreBookingId: params.ignoreBookingId,
    ignoreHoldSessionToken: params.ignoreHoldSessionToken,
    conflictMessage: params.conflictMessage,
  });
}

export function applyInLockTransitionEffects(
  db: DemoDatabase,
  booking: Booking,
  hydrated: BookingWithRelations,
  effects: readonly BookingTransitionEffect[],
  options: {
    paymentMethod?: PaymentMethod;
    tipCents?: number;
    recordedBy?: string;
    skipContactEmail?: boolean;
  },
): OutboxEventInput[] {
  const outboxEvents: OutboxEventInput[] = [];
  const bookingId = booking.id;

  for (const effect of effects) {
    if (effect.type === 'SyncCalendar') {
      const conn = db.calendarConnections.find((c) => c.staffId === effect.staffId);
      const settingsSnapshot = { ...db.settings };
      outboxEvents.push({
        type: 'SyncCalendar',
        booking: hydrated,
        connection: conn ? { ...conn } : undefined,
        settings: settingsSnapshot,
        action: effect.action,
        onSynced: async (googleEventId) => {
          hydrated.googleEventId = googleEventId;
          await withWriteLock((liveDb) => {
            const target = liveDb.bookings.find((b) => b.id === bookingId);
            if (target) {
              target.googleEventId = googleEventId;
            }
          });
        },
      });
    } else if (effect.type === 'Notify') {
      if (effect.cancelPending) {
        for (const n of db.notifications) {
          if (n.bookingId === effect.bookingId && n.status === 'pending') {
            n.status = 'canceled';
          }
        }
      }
      const workflowsSnapshot = [...db.workflows];
      const settingsSnapshot = { ...db.settings };
      const adminUsersSnapshot = [...db.adminUsers];
      outboxEvents.push({
        type: 'Notify',
        booking: hydrated,
        workflows: workflowsSnapshot,
        settings: settingsSnapshot,
        trigger: effect.trigger,
        reason: booking.cancellationReason ?? undefined,
        adminUsers: adminUsersSnapshot,
        skipContactEmail: options.skipContactEmail,
        onLogs: async (logs) => {
          await withWriteLock((liveDb) => {
            liveDb.notifications.unshift(...logs);
          });
        },
      });
    } else if (effect.type === 'RecordCash') {
      const cols = ensurePhase3Collections(db);
      const hasServiceIncome = db.cashEntries.some(
        (e) => e.bookingId === effect.bookingId && e.entryType === 'service_income',
      );
      const balance = computeBookingBalance(booking, cols.paymentSplits, db.cashEntries);
      const tipCents = options.tipCents ?? 0;
      const amountToRecord = balance.remainingCents;
      const staff = db.staff.find((s) => s.id === effect.staffId);
      const pct = staff?.commissionPercent ?? db.settings.defaultCommissionPercent;
      for (const entry of db.cashEntries) {
        if (
          entry.bookingId === effect.bookingId &&
          entry.entryType === 'deposit' &&
          entry.amountCents > 0 &&
          entry.commissionCents === 0
        ) {
          entry.commissionCents = Math.round((entry.amountCents * pct) / 100);
          if (!entry.staffId) {
            entry.staffId = effect.staffId;
          }
        }
      }
      if (!hasServiceIncome && (amountToRecord > 0 || tipCents > 0)) {
        const nowIso = new Date().toISOString();
        const paymentMethod = options.paymentMethod ?? 'card';
        const commissionCents = Math.round((amountToRecord * pct) / 100);
        db.cashEntries.unshift({
          id: generateId('cash'),
          bookingId: effect.bookingId,
          staffId: effect.staffId,
          entryType: 'service_income',
          description: `${hydrated.service.name} — ${hydrated.client.fullName}`,
          amountCents: amountToRecord,
          tipCents,
          commissionCents,
          paymentMethod,
          occurredAt: nowIso,
          recordedBy: options.recordedBy ?? 'Admin',
        });
        const existingSplitsPaid = cols.paymentSplits
          .filter((s) => s.bookingId === effect.bookingId && s.amountCents > 0)
          .reduce((sum, s) => sum + s.amountCents, 0);
        const splitAmountNeeded = Math.max(0, booking.totalPriceCents - existingSplitsPaid);
        if (splitAmountNeeded > 0 || tipCents > 0) {
          cols.paymentSplits.push({
            id: generateId('ps'),
            bookingId: effect.bookingId,
            method: mapCashMethodToSplitMethod(paymentMethod),
            amountCents: Math.min(amountToRecord, splitAmountNeeded),
            tipCents,
            tipStaffId: tipCents > 0 ? effect.staffId : null,
            reference: 'Liquidación de cita',
            createdAt: nowIso,
          });
        }
      }
    } else if (effect.type === 'ReleaseCoupon') {
      const cols = ensurePhase3Collections(db);
      const normalizedCode = effect.couponCode.trim().toUpperCase();
      const coupon = db.coupons.find((c) => c.code.toUpperCase() === normalizedCode);
      const releasedAt = new Date().toISOString();
      let releasedRedemptionCount = 0;
      for (const redemption of cols.couponRedemptions) {
        if (
          redemption.bookingId === booking.id &&
          redemption.status === 'active' &&
          (!coupon || redemption.couponId === coupon.id)
        ) {
          redemption.status = 'released';
          redemption.releasedAt = releasedAt;
          releasedRedemptionCount += 1;
        }
      }
      if (coupon) {
        coupon.usedCount = Math.max(0, coupon.usedCount - 1);
        if (coupon.kind === 'gift_card') {
          if (releasedRedemptionCount > 0) {
            coupon.remainingBalanceCents = getEffectiveGiftCardBalance(db, coupon);
          } else {
            const currentBalance = coupon.remainingBalanceCents ?? 0;
            coupon.remainingBalanceCents = Math.min(
              coupon.discountValue,
              currentBalance + effect.discountCents,
            );
          }
        }
      }
    } else if (effect.type === 'IncrementNoShow') {
      const client = db.clients.find((c) => c.id === effect.clientId);
      if (client) {
        client.noShowCount += 1;
      }
    }
  }

  return outboxEvents;
}

export async function dispatchPostCommitOutbox(
  events: readonly OutboxEventInput[],
): Promise<void> {
  for (const event of events) {
    await dispatchOutboxEvent(event);
  }
}

