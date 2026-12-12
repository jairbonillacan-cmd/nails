import {
  humanizeError,
} from '../errors/humanize';
import {
  computeClientLoyaltySummary,
} from '../loyalty/stamps';
import {
  computeBookingPaymentSummary,
  validatePaymentSplits,
  type BookingPaymentSummary,
  type PaymentSplitInput,
} from '../payments/splits';
import {
  isActiveBookingStatus,
  isTerminalBookingStatus,
  transitionBookingStatus,
} from '../booking/state-machine';
import {
  isManageLinkExpired,
} from '../cita/manage-link';
import {
  computeBookingBalance,
} from '../booking/balance';
import {
  canRedeemPackageSession,
} from '../loyalty/packages';
import {
  checkManagePolicyWindow,
} from '../availability/policy';
import {
  generateId,
} from '../clock';
import {
  getRuntimeIntegrationStatus,
} from '../env';
import {
  buildWhatsAppLink,
  formatDateLongInTimezone,
  phonesMatchE164,
  formatTimeInTimezone,
  getDateKeyInTimezone,
  normalizePhoneE164,
} from '../format';
import {
  dispatchDepositRejectedNotification,
  dispatchEmailNotification,
  dispatchWhatsAppNotification,
} from '../integrations/notifications';
import {
  publishRealtimeEvent,
} from '../realtime';
import {
  dispatchOutboxEvent,
  type OutboxEventInput,
} from '../use-cases/outbox';
import {
  createSupabaseAdminClient,
  isSupabaseEnabled,
} from './supabase-client';
import {
  createSupabaseRepository,
  persistSupabaseScheduledNotifications,
  runPostCommitSideEffects,
} from './supabase-repo';
import {
  fetchSupabaseActiveInventoryItemById,
  fetchSupabaseActiveLoyaltyProgram,
  fetchSupabaseBookingById,
  fetchSupabaseBookingPaymentSplits,
  fetchSupabaseClientIdsByPhone,
  fetchSupabaseClientLoyaltyStamps,
  fetchSupabaseHasOverlappingBooking,
  fetchSupabaseServicesByIds,
  fetchSupabaseStaffCalendarConnection,
  fetchSupabaseStaffMemberById,
} from './supabase-lookups';
import {
  mapCashEntryRow,
  mapWorkflowRow,
  needsSupabaseStaffAdminEmailFallback,
} from './supabase-mappers';
import {
  PolicyError,
  SlotConflictError,
} from './port';
import {
  withWriteLock,
  getSnapshot,
  ensurePhase3Collections,
  appendAuditLog,
  hydrateBooking,
  linkMediaAssetToBookingInLock,
  type AuditActor,
} from './demo-store';
import type {
  BookingPayment,
  BookingWithRelations,
  ClientPackage,
  InventoryItem,
  LoyaltyProgram,
  LoyaltyStamp,
  PaymentSplit,
  SalonSettings,
  ScheduledNotification,
} from '../types';
import {
  persistBookingMediaField,
} from './db-media-ops';
import {
  assignWaitlistPriorityOfferInLock,
  dispatchWaitlistPriorityOffer,
} from './db-waitlist-touchup';
import {
  resolveExtraServices,
  releaseBookingPackageSessionInLock,
  mapSplitMethodToCashMethod,
  awardLoyaltyStampInLock,
  dispatchSalonBookingAlert,
  resolveBookableSlotOrThrow,
  applyInLockTransitionEffects,
  dispatchPostCommitOutbox,
} from './db-booking-helpers';

export async function confirmBookingDepositFromWebhook(params: {
  provider: 'mercadopago' | 'stripe';
  providerPaymentId: string;
  bookingReference: string;
  amountCents: number;
  currency: string;
}): Promise<
  | { status: 'not_found' }
  | { status: 'mismatch'; reason: 'currency_mismatch' | 'amount_mismatch'; bookingId: string }
  | { status: 'ignored_terminal'; reason: 'booking_terminal'; bookingId: string }
  | { status: 'ok'; idempotent: boolean; bookingId: string }
> {
  const trimmedPaymentId = params.providerPaymentId.trim();
  const trimmedRef = params.bookingReference.trim();
  const normalizedRef = trimmedRef.toUpperCase();
  const normalizedCurrency = params.currency.trim().toUpperCase();

  if (isSupabaseEnabled()) {
    const supabase = createSupabaseAdminClient();
    const repo = createSupabaseRepository();
    const existingRes = await supabase
      .from('booking_payments')
      .select('booking_id')
      .eq('provider', params.provider)
      .eq('provider_payment_id', trimmedPaymentId)
      .eq('status', 'paid')
      .maybeSingle();
    if (existingRes.data?.booking_id) {
      return {
        status: 'ok',
        idempotent: true,
        bookingId: existingRes.data.booking_id,
      };
    }

    const [byCodeRes, settings] = await Promise.all([
      supabase
        .from('bookings')
        .select('id, booking_code, status, staff_id, deposit_amount_cents')
        .eq('booking_code', normalizedRef)
        .maybeSingle(),
      repo.getSalonSettings(),
    ]);
    let bookingRow = byCodeRes.data;
    if (!bookingRow && /^[0-9a-f-]{36}$/i.test(trimmedRef)) {
      const byIdRes = await supabase
        .from('bookings')
        .select('id, booking_code, status, staff_id, deposit_amount_cents')
        .eq('id', trimmedRef)
        .maybeSingle();
      bookingRow = byIdRes.data;
    }
    if (!bookingRow) {
      return { status: 'not_found' };
    }
    const booking = {
      id: bookingRow.id,
      bookingCode: bookingRow.booking_code,
      status: bookingRow.status,
      staffId: bookingRow.staff_id,
      depositAmountCents: bookingRow.deposit_amount_cents,
      checkoutUrl: null as string | null,
    };

    const expectedCurrency = settings.currency.trim().toUpperCase();
    if (normalizedCurrency !== expectedCurrency) {
      await repo.writeAuditLog({
        actorId: 'system-mercadopago',
        actorEmail: 'webhook@mercadopago.system',
        actorRole: 'owner',
        action: 'deposit_rejected',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          reason: 'currency_mismatch',
          expectedCurrency,
          receivedCurrency: normalizedCurrency,
          provider: params.provider,
          providerPaymentId: trimmedPaymentId,
          amountCents: params.amountCents,
        },
      });
      return { status: 'mismatch', reason: 'currency_mismatch', bookingId: booking.id };
    }

    if (
      (booking.depositAmountCents > 0 && params.amountCents <= 0) ||
      params.amountCents < booking.depositAmountCents
    ) {
      await repo.writeAuditLog({
        actorId: 'system-mercadopago',
        actorEmail: 'webhook@mercadopago.system',
        actorRole: 'owner',
        action: 'deposit_rejected',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          reason: 'amount_mismatch',
          requiredDepositCents: booking.depositAmountCents,
          receivedAmountCents: params.amountCents,
          provider: params.provider,
          providerPaymentId: trimmedPaymentId,
        },
      });
      return { status: 'mismatch', reason: 'amount_mismatch', bookingId: booking.id };
    }

    if (booking.status === 'canceled' || booking.status === 'no_show') {
      await repo.writeAuditLog({
        actorId: 'system-mercadopago',
        actorEmail: 'webhook@mercadopago.system',
        actorRole: 'owner',
        action: 'deposit_rejected',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          reason: 'manual_refund_required',
          bookingStatus: booking.status,
          provider: params.provider,
          providerPaymentId: trimmedPaymentId,
          amountCents: params.amountCents,
        },
      });
      return {
        status: 'ignored_terminal',
        reason: 'booking_terminal',
        bookingId: booking.id,
      };
    }

    const nowIso = new Date().toISOString();
    const effectiveAmountCents = params.amountCents;

    const { error: paymentInsertError } = await supabase.from('booking_payments').insert({
      booking_id: booking.id,
      provider: params.provider,
      amount_cents: effectiveAmountCents,
      currency: expectedCurrency === 'USD' ? 'USD' : 'MXN',
      status: 'paid',
      paid_at: nowIso,
      provider_payment_id: trimmedPaymentId,
      checkout_url: booking.checkoutUrl ?? null,
    });
    if (paymentInsertError) {
      if (paymentInsertError.code === '23505') {
        return {
          status: 'ok',
          idempotent: true,
          bookingId: booking.id,
        };
      }
      throw new Error(
        humanizeError(paymentInsertError.message, 'No se pudo registrar el pago del anticipo.'),
      );
    }

    if (
      booking.status === 'pending_payment' ||
      booking.status === 'pending_confirmation'
    ) {
      await repo.updateBookingStatus({
        bookingId: booking.id,
        status: 'confirmed',
        recordedBy: 'Mercado Pago Webhook',
        skipDepositEntries: true,
      });
    }
    await supabase
      .from('bookings')
      .update({ confirmed_via: 'payment', updated_at: nowIso })
      .eq('id', booking.id);

    if (effectiveAmountCents > 0) {
      const existingSplits = await fetchSupabaseBookingPaymentSplits(booking.id);
      if (existingSplits.length === 0) {
        await repo.recordPaymentSplits({
          bookingId: booking.id,
          splits: [
            {
              method: 'online',
              amountCents: effectiveAmountCents,
              tipCents: 0,
              tipStaffId: null,
              reference: `${params.provider.toUpperCase()}-${trimmedPaymentId}`,
            },
          ],
        });
      }
      const existingDepositCashRes = await supabase
        .from('cash_register_entries')
        .select('id')
        .eq('booking_id', booking.id)
        .eq('entry_type', 'deposit')
        .limit(1);
      if ((existingDepositCashRes.data ?? []).length === 0) {
        await repo.addCashEntry({
          bookingId: booking.id,
          staffId: booking.staffId,
          entryType: 'deposit',
          description: `Anticipo en línea ${booking.bookingCode} (${params.provider})`,
          amountCents: effectiveAmountCents,
          tipCents: 0,
          commissionCents: 0,
          paymentMethod: 'card',
          recordedBy: 'Mercado Pago Webhook',
        });
      }
    }

    await repo.writeAuditLog({
      actorId: 'system-mercadopago',
      actorEmail: 'webhook@mercadopago.system',
      actorRole: 'owner',
      action: 'deposit_approved',
      entityType: 'booking',
      entityId: booking.id,
      metadata: {
        bookingCode: booking.bookingCode,
        provider: params.provider,
        providerPaymentId: trimmedPaymentId,
        amountCents: effectiveAmountCents,
      },
    });

    return {
      status: 'ok',
      idempotent: false,
      bookingId: booking.id,
    };
  }

  const committed = await withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const existingApproved = cols.bookingPayments.find(
      (p) =>
        p.provider === params.provider &&
        p.providerPaymentId === trimmedPaymentId &&
        p.status === 'approved',
    );
    if (existingApproved) {
      return {
        status: 'ok' as const,
        idempotent: true,
        bookingId: existingApproved.bookingId,
        outboxEvents: [] as OutboxEventInput[],
      };
    }

    const booking = db.bookings.find(
      (b) =>
        b.bookingCode.toUpperCase() === normalizedRef || b.id === trimmedRef,
    );
    if (!booking) {
      return {
        status: 'not_found' as const,
        idempotent: false,
        bookingId: '',
        outboxEvents: [] as OutboxEventInput[],
      };
    }

    const nowIso = new Date().toISOString();
    const expectedCurrency = db.settings.currency.trim().toUpperCase();
    if (normalizedCurrency !== expectedCurrency) {
      appendAuditLog(db, {
        actor: {
          id: 'system-mercadopago',
          email: 'webhook@mercadopago.system',
          role: 'owner',
        },
        action: 'deposit_rejected',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          reason: 'currency_mismatch',
          expectedCurrency,
          receivedCurrency: normalizedCurrency,
          provider: params.provider,
          providerPaymentId: trimmedPaymentId,
          amountCents: params.amountCents,
        },
      });
      return {
        status: 'mismatch' as const,
        reason: 'currency_mismatch' as const,
        idempotent: false,
        bookingId: booking.id,
        outboxEvents: [] as OutboxEventInput[],
      };
    }
    if (
      (booking.depositAmountCents > 0 && params.amountCents <= 0) ||
      params.amountCents < booking.depositAmountCents
    ) {
      appendAuditLog(db, {
        actor: {
          id: 'system-mercadopago',
          email: 'webhook@mercadopago.system',
          role: 'owner',
        },
        action: 'deposit_rejected',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          reason: 'amount_mismatch',
          requiredDepositCents: booking.depositAmountCents,
          receivedAmountCents: params.amountCents,
          provider: params.provider,
          providerPaymentId: trimmedPaymentId,
        },
      });
      return {
        status: 'mismatch' as const,
        reason: 'amount_mismatch' as const,
        idempotent: false,
        bookingId: booking.id,
        outboxEvents: [] as OutboxEventInput[],
      };
    }
    if (booking.status === 'canceled' || booking.status === 'no_show') {
      appendAuditLog(db, {
        actor: {
          id: 'system-mercadopago',
          email: 'webhook@mercadopago.system',
          role: 'owner',
        },
        action: 'deposit_rejected',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          reason: 'manual_refund_required',
          bookingStatus: booking.status,
          provider: params.provider,
          providerPaymentId: trimmedPaymentId,
          amountCents: params.amountCents,
        },
      });
      return {
        status: 'ignored_terminal' as const,
        reason: 'booking_terminal' as const,
        idempotent: false,
        bookingId: booking.id,
        outboxEvents: [] as OutboxEventInput[],
      };
    }

    const effectiveAmountCents = params.amountCents;

    const paymentRecord: BookingPayment = {
      id: generateId('pay'),
      bookingId: booking.id,
      provider: params.provider,
      amountCents: effectiveAmountCents,
      currency: expectedCurrency === 'USD' ? 'USD' : 'MXN',
      status: 'approved',
      providerPaymentId: trimmedPaymentId,
      checkoutUrl: booking.checkoutUrl ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    cols.bookingPayments.unshift(paymentRecord);

    const outboxEvents: OutboxEventInput[] = [];
    if (
      booking.status === 'pending_payment' ||
      booking.status === 'pending_confirmation'
    ) {
      const transition = transitionBookingStatus(booking, 'confirmed');
      if (transition.ok) {
        booking.status = transition.nextStatus;
        booking.confirmedVia = 'payment';
        booking.updatedAt = nowIso;
        const hydrated = hydrateBooking(db, booking);
        outboxEvents.push(
          ...applyInLockTransitionEffects(
            db,
            booking,
            hydrated,
            transition.effects,
            { recordedBy: 'Mercado Pago Webhook' },
          ),
        );
      }
    } else {
      booking.confirmedVia = booking.confirmedVia ?? 'payment';
      booking.updatedAt = nowIso;
    }

    if (effectiveAmountCents > 0) {
      if (!cols.paymentSplits.some((s) => s.bookingId === booking.id)) {
        cols.paymentSplits.push({
          id: generateId('ps'),
          bookingId: booking.id,
          method: 'online',
          amountCents: effectiveAmountCents,
          tipCents: 0,
          tipStaffId: null,
          reference: `${params.provider.toUpperCase()}-${trimmedPaymentId}`,
          createdAt: nowIso,
        });
      }
      if (
        !db.cashEntries.some(
          (e) => e.bookingId === booking.id && e.entryType === 'deposit',
        )
      ) {
        db.cashEntries.unshift({
          id: generateId('cash'),
          bookingId: booking.id,
          staffId: booking.staffId,
          entryType: 'deposit',
          description: `Anticipo en línea ${booking.bookingCode} (${params.provider})`,
          amountCents: effectiveAmountCents,
          tipCents: 0,
          commissionCents: 0,
          paymentMethod: 'card',
          occurredAt: nowIso,
          recordedBy: 'Mercado Pago Webhook',
        });
      }
    }

    appendAuditLog(db, {
      actor: {
        id: 'system-mercadopago',
        email: 'webhook@mercadopago.system',
        role: 'owner',
      },
      action: 'deposit_approved',
      entityType: 'booking',
      entityId: booking.id,
      metadata: {
        bookingCode: booking.bookingCode,
        provider: params.provider,
        providerPaymentId: trimmedPaymentId,
        amountCents: effectiveAmountCents,
      },
    });

    outboxEvents.push({
      type: 'Realtime',
      eventType: 'slot_changed',
      payload: { staffId: booking.staffId, startAt: booking.startAt },
    });

    return {
      status: 'ok' as const,
      idempotent: false,
      bookingId: booking.id,
      outboxEvents,
    };
  });

  if (committed.status === 'not_found') {
    return { status: 'not_found' };
  }
  if (committed.status === 'mismatch') {
    return {
      status: 'mismatch',
      reason: committed.reason,
      bookingId: committed.bookingId,
    };
  }
  if (committed.status === 'ignored_terminal') {
    return {
      status: 'ignored_terminal',
      reason: committed.reason,
      bookingId: committed.bookingId,
    };
  }

  await dispatchPostCommitOutbox(committed.outboxEvents);
  return {
    status: 'ok',
    idempotent: committed.idempotent,
    bookingId: committed.bookingId,
  };
}

export async function recordBookingCheckoutAtomic(params: {
  bookingId: string;
  splits: PaymentSplitInput[];
  extraItem?: { inventoryItemId: string; quantity: number } | null;
  markCompleted?: boolean;
  redeemLoyaltyReward?: boolean;
  redeemClientPackageId?: string | null;
  actor: AuditActor;
}): Promise<{
  booking: BookingWithRelations;
  splits: PaymentSplit[];
  summary: BookingPaymentSummary;
  stampAwarded: LoyaltyStamp | null;
  redeemedPackage?: ClientPackage | null;
}> {
  if (isSupabaseEnabled()) {
    const repo = createSupabaseRepository();
    const supabase = createSupabaseAdminClient();
    const [
      hydratedBeforeCash,
      settings,
      extraInventoryItem,
      activeProgram,
      existingCashRes,
      existingSplitsBefore,
    ] = await Promise.all([
      fetchSupabaseBookingById(params.bookingId),
      repo.getSalonSettings(),
      params.extraItem
        ? fetchSupabaseActiveInventoryItemById(params.extraItem.inventoryItemId)
        : Promise.resolve(null),
      params.redeemLoyaltyReward || params.markCompleted !== false
        ? fetchSupabaseActiveLoyaltyProgram()
        : Promise.resolve(null),
      supabase
        .from('cash_register_entries')
        .select('*')
        .eq('booking_id', params.bookingId),
      fetchSupabaseBookingPaymentSplits(params.bookingId),
    ]);
    const booking = hydratedBeforeCash;
    if (!booking) throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    if (booking.status === 'canceled' || booking.status === 'no_show') {
      throw new PolicyError(
        'INVALID_STATE',
        'No se puede registrar cobro en una cita cancelada o a la que la clienta no llegó.',
      );
    }
    const existingCashEntries = (existingCashRes.data ?? []).map(mapCashEntryRow);
    const existingBalance = computeBookingBalance(
      booking,
      existingSplitsBefore,
      existingCashEntries,
    );
    const alreadyCheckedOut =
      existingCashEntries.some((entry) => entry.entryType === 'service_income') &&
      existingBalance.remainingCents <= 0;
    if (alreadyCheckedOut) {
      throw new PolicyError(
        'BOOKING_ALREADY_PAID',
        'Esta cita ya fue cobrada anteriormente.',
      );
    }

    const isPast = new Date(booking.endAt).getTime() < Date.now();
    const pastLockActive = settings.lockPastBookings !== false;
    if (pastLockActive && isPast && params.actor.role !== 'owner') {
      throw new PolicyError(
        'PAST_BOOKING_LOCKED',
        'Las citas pasadas están bloqueadas; solo la Dueña puede cobrarlas o modificarlas.',
      );
    }

    let extraRetailTotalCents = 0;
    if (params.extraItem) {
      if (!extraInventoryItem) {
        throw new PolicyError('ITEM_NOT_FOUND', 'Producto de reventa no encontrado.');
      }
      extraRetailTotalCents = Math.round(
        extraInventoryItem.retailPriceCents * params.extraItem.quantity,
      );
    }

    const effectiveTotalCents = params.redeemClientPackageId
      ? extraRetailTotalCents
      : booking.totalPriceCents + extraRetailTotalCents;
    const validation = validatePaymentSplits(params.splits, effectiveTotalCents);
    if (!validation.ok) {
      throw new PolicyError(validation.code, validation.message);
    }

    let redeemedPackage: ClientPackage | null = null;
    if (params.redeemClientPackageId) {
      const clientPkgs = await repo.listClientPackages(booking.clientId);
      const candidatePkg = clientPkgs.find((p) => p.id === params.redeemClientPackageId);
      if (!candidatePkg) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'Paquete de sesiones no encontrado para esta clienta.',
        );
      }
      if ((candidatePkg.redeemedBookingIds ?? []).includes(booking.id)) {
        throw new PolicyError(
          'PACKAGE_ALREADY_REDEEMED',
          'Esta cita ya descontó una sesión de este paquete.',
        );
      }
      if (!canRedeemPackageSession(candidatePkg)) {
        throw new PolicyError(
          'PACKAGE_NOT_REDEEMABLE',
          'Este paquete no tiene sesiones disponibles o ya expiró.',
        );
      }
    }

    let loyaltyProgramForRedemption: LoyaltyProgram | null = null;
    let clientLoyaltyStamps: LoyaltyStamp[] = [];
    if (params.redeemLoyaltyReward) {
      if (!activeProgram) {
        throw new PolicyError(
          'LOYALTY_NOT_READY',
          'No hay un programa de lealtad activo.',
        );
      }
      const [stamps, rewardServices] = await Promise.all([
        fetchSupabaseClientLoyaltyStamps(booking.clientId, activeProgram.id),
        activeProgram.rewardServiceId
          ? fetchSupabaseServicesByIds([activeProgram.rewardServiceId])
          : Promise.resolve([]),
      ]);
      clientLoyaltyStamps = stamps;
      const rewardServiceName = rewardServices[0]?.name ?? null;
      const clientLoyalty = computeClientLoyaltySummary(
        activeProgram,
        stamps,
        booking.clientId,
        rewardServiceName,
      );
      if (!clientLoyalty.isRewardReady) {
        throw new PolicyError(
          'LOYALTY_NOT_READY',
          'La clienta aún no alcanza los sellos requeridos para canjear recompensa.',
        );
      }
      loyaltyProgramForRedemption = activeProgram;
    }

    const recordedBy = params.actor.fullName || params.actor.email;
    if (pastLockActive && isPast && params.actor.role === 'owner') {
      await repo.writeAuditLog({
        actorId: params.actor.id,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: 'past_booking_override',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          bookingCode: booking.bookingCode,
          operation: 'checkout_split',
        },
      });
    }

    if (params.redeemClientPackageId) {
      redeemedPackage = await repo.redeemClientPackageSession({
        clientPackageId: params.redeemClientPackageId,
        bookingId: booking.id,
      });
    }

    let createdSplits: PaymentSplit[] = [];
    try {
      if (extraInventoryItem && params.extraItem) {
        await repo.adjustInventoryItem({
          itemId: extraInventoryItem.id,
          delta: -params.extraItem.quantity,
          reason: 'retail_sale',
          notes: `Checkout cita ${booking.bookingCode}`,
          bookingId: booking.id,
          skipCashEntry: true,
          createdBy: recordedBy,
        });
        await supabase
          .from('bookings')
          .update({
            subtotal_cents: booking.subtotalCents + extraRetailTotalCents,
            total_price_cents: effectiveTotalCents,
            updated_at: new Date().toISOString(),
          })
          .eq('id', booking.id);
      }

      createdSplits = await repo.recordPaymentSplits({
        bookingId: booking.id,
        splits: params.splits.map((s) => ({
          method: s.method,
          amountCents: s.amountCents,
          tipCents: s.tipCents ?? 0,
          tipStaffId:
            s.tipStaffId !== undefined
              ? s.tipStaffId
              : (s.tipCents ?? 0) > 0
                ? booking.staffId
                : null,
          reference: s.reference ?? null,
        })),
      });

      const extraSuffix =
        extraInventoryItem && params.extraItem
          ? ` + ${extraInventoryItem.name} (x${params.extraItem.quantity})`
          : '';
      const commissionPct =
        booking.staff.commissionPercent ?? settings.defaultCommissionPercent;

      for (const splitRecord of createdSplits) {
        if (splitRecord.amountCents === 0 && splitRecord.tipCents === 0) continue;
        const commissionCents = Math.round((splitRecord.amountCents * commissionPct) / 100);
        const isCrossStaffTip =
          splitRecord.tipCents > 0 &&
          Boolean(splitRecord.tipStaffId) &&
          splitRecord.tipStaffId !== booking.staffId;

        await repo.addCashEntry({
          bookingId: booking.id,
          staffId: booking.staffId,
          entryType: 'service_income',
          description: `${booking.service.name}${extraSuffix} — ${booking.client.fullName}`,
          amountCents: splitRecord.amountCents,
          tipCents: isCrossStaffTip ? 0 : splitRecord.tipCents,
          commissionCents,
          paymentMethod: mapSplitMethodToCashMethod(splitRecord.method),
          recordedBy,
        });

        if (isCrossStaffTip && splitRecord.tipStaffId) {
          await repo.addCashEntry({
            bookingId: booking.id,
            staffId: splitRecord.tipStaffId,
            entryType: 'service_income',
            description: `Propina (${booking.service.name} — ${booking.client.fullName})`,
            amountCents: 0,
            tipCents: splitRecord.tipCents,
            commissionCents: 0,
            paymentMethod: mapSplitMethodToCashMethod(splitRecord.method),
            recordedBy,
          });
        }
      }

      if (params.markCompleted !== false) {
        const unsettledDeposits = existingCashEntries.filter(
          (entry) =>
            entry.entryType === 'deposit' &&
            entry.amountCents > 0 &&
            entry.commissionCents === 0,
        );
        for (const dep of unsettledDeposits) {
          const depCommission = Math.round((dep.amountCents * commissionPct) / 100);
          if (depCommission > 0) {
            await supabase
              .from('cash_register_entries')
              .update({
                commission_cents: depCommission,
                staff_id: dep.staffId ?? booking.staffId,
              })
              .eq('id', dep.id)
              .eq('commission_cents', 0);
          }
        }
      }

      if (redeemedPackage) {
        await supabase
          .from('bookings')
          .update({
            discount_cents: booking.discountCents + booking.totalPriceCents,
            total_price_cents: effectiveTotalCents,
            package_redemption_id: redeemedPackage.id,
            updated_at: new Date().toISOString(),
          })
          .eq('id', booking.id);
      }
    } catch (checkoutErr) {
      if (redeemedPackage) {
        const prevIds = (redeemedPackage.redeemedBookingIds ?? []).filter(
          (id) => id !== booking.id,
        );
        const restoredUsed = Math.max(0, redeemedPackage.usedSessions - 1);
        await supabase
          .from('client_packages')
          .update({
            used_sessions: restoredUsed,
            redeemed_booking_ids: prevIds,
            status: restoredUsed < redeemedPackage.totalSessions ? 'active' : 'exhausted',
          })
          .eq('id', redeemedPackage.id)
          .eq('used_sessions', redeemedPackage.usedSessions);
      }
      throw checkoutErr;
    }

    if (loyaltyProgramForRedemption) {
      const requiredCount = Math.max(
        1,
        Math.floor(loyaltyProgramForRedemption.stampsRequired),
      );
      const eligibleStamps = clientLoyaltyStamps.toSorted((a, b) => {
        const dateCmp = a.stampedDate.localeCompare(b.stampedDate);
        return dateCmp !== 0 ? dateCmp : a.createdAt.localeCompare(b.createdAt);
      });
      const consumedIds = eligibleStamps.slice(0, requiredCount).map((s) => s.id);
      if (consumedIds.length > 0) {
        await supabase.from('loyalty_stamps').delete().in('id', consumedIds);
      }
      await repo.writeAuditLog({
        actorId: params.actor.id,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: 'loyalty_redeemed',
        entityType: 'client',
        entityId: booking.clientId,
        metadata: {
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          programId: loyaltyProgramForRedemption.id,
          stampsConsumed: consumedIds.length,
        },
      });
    }

    const shouldComplete =
      params.markCompleted !== false && booking.status !== 'completed';
    const hydratedFinal = shouldComplete
      ? await repo.updateBookingStatus({
          bookingId: booking.id,
          status: 'completed',
          recordedBy,
          skipLoyaltyStamp: true,
          skipRecordCash: true,
        })
      : {
          ...booking,
          subtotalCents: booking.subtotalCents + extraRetailTotalCents,
          totalPriceCents: effectiveTotalCents,
        };

    let stampAwarded: LoyaltyStamp | null = null;
    if (hydratedFinal.status === 'completed' && activeProgram) {
      const stampedDate = getDateKeyInTimezone(
        new Date(hydratedFinal.startAt),
        settings.timezone || 'America/Mexico_City',
      );
      try {
        stampAwarded = await repo.awardLoyaltyStamp({
          clientId: hydratedFinal.clientId,
          bookingId: hydratedFinal.id,
          programId: activeProgram.id,
          stampedDate,
        });
      } catch {
        stampAwarded = null;
      }
    }

    const allBookingSplits = await fetchSupabaseBookingPaymentSplits(booking.id);
    const summary = computeBookingPaymentSummary(
      hydratedFinal.totalPriceCents,
      allBookingSplits,
    );

    return {
      booking: hydratedFinal,
      splits: createdSplits,
      summary,
      stampAwarded,
      redeemedPackage,
    };
  }

  const committed = await withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    if (booking.status === 'canceled' || booking.status === 'no_show') {
      throw new PolicyError(
        'INVALID_STATE',
        'No se puede registrar cobro en una cita cancelada o a la que la clienta no llegó.',
      );
    }
    const demoBalance = computeBookingBalance(
      booking,
      cols.paymentSplits,
      db.cashEntries,
    );
    const demoAlreadyCheckedOut =
      db.cashEntries.some(
        (entry) =>
          entry.bookingId === booking.id && entry.entryType === 'service_income',
      ) && demoBalance.remainingCents <= 0;
    if (demoAlreadyCheckedOut) {
      throw new PolicyError(
        'BOOKING_ALREADY_PAID',
        'Esta cita ya fue cobrada anteriormente.',
      );
    }

    const isPast = new Date(booking.endAt).getTime() < Date.now();
    const pastLockActive = db.settings.lockPastBookings !== false;
    if (pastLockActive && isPast && params.actor.role !== 'owner') {
      throw new PolicyError(
        'PAST_BOOKING_LOCKED',
        'Las citas pasadas están bloqueadas; solo la Dueña puede cobrarlas o modificarlas.',
      );
    }

    let extraInventoryItem: InventoryItem | null = null;
    let extraRetailTotalCents = 0;
    if (params.extraItem) {
      const found = db.inventory.find(
        (i) => i.id === params.extraItem?.inventoryItemId && i.isActive,
      );
      if (!found) {
        throw new PolicyError('ITEM_NOT_FOUND', 'Producto de reventa no encontrado.');
      }
      extraInventoryItem = found;
      extraRetailTotalCents = Math.round(
        found.retailPriceCents * params.extraItem.quantity,
      );
    }

    let clientPackageForRedemption: ClientPackage | null = null;
    if (params.redeemClientPackageId) {
      const candidatePkg = cols.clientPackages.find(
        (p) =>
          p.id === params.redeemClientPackageId && p.clientId === booking.clientId,
      );
      if (!candidatePkg) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'Paquete de sesiones no encontrado para esta clienta.',
        );
      }
      const alreadyRedeemedForBooking = (candidatePkg.redeemedBookingIds ?? []).includes(
        booking.id,
      );
      if (alreadyRedeemedForBooking) {
        throw new PolicyError(
          'PACKAGE_ALREADY_REDEEMED',
          'Esta cita ya descontó una sesión de este paquete.',
        );
      }
      if (!canRedeemPackageSession(candidatePkg)) {
        throw new PolicyError(
          'PACKAGE_NOT_REDEEMABLE',
          'Este paquete no tiene sesiones disponibles o ya expiró.',
        );
      }
      clientPackageForRedemption = candidatePkg;
    }

    const effectiveTotalCents = clientPackageForRedemption
      ? extraRetailTotalCents
      : booking.totalPriceCents + extraRetailTotalCents;
    const validation = validatePaymentSplits(params.splits, effectiveTotalCents);
    if (!validation.ok) {
      throw new PolicyError(validation.code, validation.message);
    }

    let loyaltyProgramForRedemption: LoyaltyProgram | null = null;
    if (params.redeemLoyaltyReward) {
      const activeProgram = cols.loyaltyPrograms.find((p) => p.isActive);
      if (!activeProgram) {
        throw new PolicyError(
          'LOYALTY_NOT_READY',
          'No hay un programa de lealtad activo.',
        );
      }
      const rewardServiceName = activeProgram.rewardServiceId
        ? db.services.find((s) => s.id === activeProgram.rewardServiceId)?.name ?? null
        : null;
      const clientLoyalty = computeClientLoyaltySummary(
        activeProgram,
        cols.loyaltyStamps,
        booking.clientId,
        rewardServiceName,
      );
      if (!clientLoyalty.isRewardReady) {
        throw new PolicyError(
          'LOYALTY_NOT_READY',
          'La clienta aún no alcanza los sellos requeridos para canjear recompensa.',
        );
      }
      loyaltyProgramForRedemption = activeProgram;
    }

    const shouldComplete =
      params.markCompleted !== false && booking.status !== 'completed';
    const completionTransition = shouldComplete
      ? transitionBookingStatus(booking, 'completed')
      : null;
    if (completionTransition && !completionTransition.ok) {
      throw new PolicyError(completionTransition.code, completionTransition.message);
    }

    const nowIso = new Date().toISOString();
    const recordedBy = params.actor.fullName || params.actor.email;

    if (pastLockActive && isPast && params.actor.role === 'owner') {
      appendAuditLog(db, {
        actor: params.actor,
        action: 'past_booking_override',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          bookingCode: booking.bookingCode,
          operation: 'checkout_split',
        },
      });
    }

    if (clientPackageForRedemption) {
      booking.discountCents += booking.totalPriceCents;
      booking.totalPriceCents = extraRetailTotalCents;
    }

    if (extraInventoryItem && params.extraItem) {
      extraInventoryItem.stockQuantity = Math.max(
        0,
        Number((extraInventoryItem.stockQuantity - params.extraItem.quantity).toFixed(2)),
      );
      extraInventoryItem.updatedAt = nowIso;
      db.inventoryMovements.unshift({
        id: generateId('imv'),
        itemId: extraInventoryItem.id,
        delta: -params.extraItem.quantity,
        reason: 'retail_sale',
        notes: `Checkout cita ${booking.bookingCode}`,
        bookingId: booking.id,
        createdBy: recordedBy,
        createdAt: nowIso,
      });
      booking.subtotalCents += extraRetailTotalCents;
      booking.totalPriceCents = effectiveTotalCents;
    }

    const hydratedBeforeCash = hydrateBooking(db, booking);
    const createdSplits: PaymentSplit[] = [];
    const extraSuffix =
      extraInventoryItem && params.extraItem
        ? ` + ${extraInventoryItem.name} (x${params.extraItem.quantity})`
        : '';

    for (const inputSplit of params.splits) {
      const tipCents = inputSplit.tipCents ?? 0;
      const tipStaffId =
        inputSplit.tipStaffId !== undefined
          ? inputSplit.tipStaffId
          : tipCents > 0
            ? booking.staffId
            : null;
      const splitRecord: PaymentSplit = {
        id: generateId('ps'),
        bookingId: booking.id,
        method: inputSplit.method,
        amountCents: inputSplit.amountCents,
        tipCents,
        tipStaffId,
        ...(inputSplit.reference?.trim()
          ? { reference: inputSplit.reference.trim() }
          : {}),
        createdAt: nowIso,
      };
      cols.paymentSplits.push(splitRecord);
      createdSplits.push(splitRecord);

      if (splitRecord.amountCents === 0 && splitRecord.tipCents === 0) {
        continue;
      }

      const serviceStaffMember = db.staff.find((st) => st.id === booking.staffId);
      const commissionPct =
        serviceStaffMember?.commissionPercent ?? db.settings.defaultCommissionPercent;
      const commissionCents = Math.round((splitRecord.amountCents * commissionPct) / 100);
      const isCrossStaffTip =
        splitRecord.tipCents > 0 &&
        Boolean(splitRecord.tipStaffId) &&
        splitRecord.tipStaffId !== booking.staffId;

      db.cashEntries.unshift({
        id: generateId('cash'),
        bookingId: booking.id,
        staffId: booking.staffId,
        entryType: 'service_income',
        description: `${hydratedBeforeCash.service.name}${extraSuffix} — ${hydratedBeforeCash.client.fullName}`,
        amountCents: splitRecord.amountCents,
        tipCents: isCrossStaffTip ? 0 : splitRecord.tipCents,
        commissionCents,
        paymentMethod: mapSplitMethodToCashMethod(splitRecord.method),
        occurredAt: nowIso,
        recordedBy,
      });

      if (isCrossStaffTip && splitRecord.tipStaffId) {
        db.cashEntries.unshift({
          id: generateId('cash'),
          bookingId: booking.id,
          staffId: splitRecord.tipStaffId,
          entryType: 'service_income',
          description: `Propina (${hydratedBeforeCash.service.name} — ${hydratedBeforeCash.client.fullName})`,
          amountCents: 0,
          tipCents: splitRecord.tipCents,
          commissionCents: 0,
          paymentMethod: mapSplitMethodToCashMethod(splitRecord.method),
          occurredAt: nowIso,
          recordedBy,
        });
      }
    }

    if (loyaltyProgramForRedemption) {
      const programId = loyaltyProgramForRedemption.id;
      const requiredCount = Math.max(1, Math.floor(loyaltyProgramForRedemption.stampsRequired));
      const eligibleStamps = cols.loyaltyStamps
        .filter((s) => s.clientId === booking.clientId && s.programId === programId)
        .toSorted((a, b) => {
          const dateCmp = a.stampedDate.localeCompare(b.stampedDate);
          return dateCmp !== 0 ? dateCmp : a.createdAt.localeCompare(b.createdAt);
        });
      const consumedIds = new Set(
        eligibleStamps.slice(0, requiredCount).map((s) => s.id),
      );
      cols.loyaltyStamps = cols.loyaltyStamps.filter((s) => !consumedIds.has(s.id));
      db.loyaltyStamps = cols.loyaltyStamps;

      appendAuditLog(db, {
        actor: params.actor,
        action: 'loyalty_redeemed',
        entityType: 'client',
        entityId: booking.clientId,
        metadata: {
          bookingId: booking.id,
          bookingCode: booking.bookingCode,
          programId,
          stampsConsumed: consumedIds.size,
        },
      });
    }

    let redeemedPackage: ClientPackage | null = null;
    if (clientPackageForRedemption) {
      clientPackageForRedemption.usedSessions += 1;
      clientPackageForRedemption.redeemedBookingIds = [
        ...(clientPackageForRedemption.redeemedBookingIds ?? []),
        booking.id,
      ];
      if (clientPackageForRedemption.usedSessions >= clientPackageForRedemption.totalSessions) {
        clientPackageForRedemption.status = 'exhausted';
      }
      booking.packageRedemptionId = clientPackageForRedemption.id;
      redeemedPackage = { ...clientPackageForRedemption };
    }

    let outboxEvents: OutboxEventInput[] = [];
    if (completionTransition && completionTransition.ok) {
      booking.status = completionTransition.nextStatus;
      booking.updatedAt = nowIso;
      const completedStaff = db.staff.find((st) => st.id === booking.staffId);
      const completedPct =
        completedStaff?.commissionPercent ?? db.settings.defaultCommissionPercent;
      for (const entry of db.cashEntries) {
        if (
          entry.bookingId === booking.id &&
          entry.entryType === 'deposit' &&
          entry.amountCents > 0 &&
          entry.commissionCents === 0
        ) {
          entry.commissionCents = Math.round((entry.amountCents * completedPct) / 100);
          if (!entry.staffId) {
            entry.staffId = booking.staffId;
          }
        }
      }
      const hydrated = hydrateBooking(db, booking);
      const nonCashEffects = completionTransition.effects.filter(
        (effect) => effect.type !== 'RecordCash',
      );
      outboxEvents = applyInLockTransitionEffects(
        db,
        booking,
        hydrated,
        nonCashEffects,
        { recordedBy },
      );
    } else {
      booking.updatedAt = nowIso;
    }

    const stampAwarded =
      booking.status === 'completed' ? awardLoyaltyStampInLock(db, booking) : null;
    const allBookingSplits = cols.paymentSplits.filter(
      (s) => s.bookingId === booking.id,
    );
    const summary = computeBookingPaymentSummary(
      booking.totalPriceCents,
      allBookingSplits,
    );
    const hydratedFinal = hydrateBooking(db, booking);
    outboxEvents.push({
      type: 'Realtime',
      eventType: 'slot_changed',
      payload: { staffId: booking.staffId, startAt: booking.startAt },
    });

    return {
      hydrated: hydratedFinal,
      createdSplits,
      summary,
      stampAwarded,
      redeemedPackage,
      outboxEvents,
    };
  });

  await dispatchPostCommitOutbox(committed.outboxEvents);
  return {
    booking: committed.hydrated,
    splits: committed.createdSplits,
    summary: committed.summary,
    stampAwarded: committed.stampAwarded,
    ...(committed.redeemedPackage ? { redeemedPackage: committed.redeemedPackage } : {}),
  };
}

export async function manageClientBookingAction(params: {
  token: string;
  action: 'cancel' | 'reschedule' | 'upload_proof' | 'confirm_attendance';
  reason?: string;
  newStartAt?: string;
  newStaffId?: string;
  paymentProofUrl?: string;
  speiTrackingKey?: string;
  confirmedVia?: 'email' | 'whatsapp';
}): Promise<BookingWithRelations> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().manageClientBookingAction(params);
  }
  if (params.action === 'confirm_attendance') {
    const committedConfirm = await withWriteLock((db) => {
      const booking = db.bookings.find((b) => b.manageToken === params.token);
      if (!booking || isManageLinkExpired(booking.endAt, Date.now())) {
        throw new PolicyError('BOOKING_NOT_FOUND', 'No encontramos esta cita.');
      }
      if (isTerminalBookingStatus(booking.status)) {
        throw new PolicyError('INVALID_STATE', 'Esta cita ya no admite confirmación.');
      }
      const nowIso = new Date().toISOString();
      booking.attendanceStatus = 'confirmed';
      booking.attendanceConfirmedAt = nowIso;
      booking.confirmedVia = params.confirmedVia ?? booking.confirmedVia ?? 'email';
      booking.updatedAt = nowIso;
      const hydrated = hydrateBooking(db, booking);
      const outboxEvents: OutboxEventInput[] = [
        {
          type: 'Realtime',
          eventType: 'booking_updated',
          payload: { staffId: booking.staffId, startAt: booking.startAt },
        },
      ];
      return { hydrated, outboxEvents };
    });
    await dispatchPostCommitOutbox(committedConfirm.outboxEvents);
    return committedConfirm.hydrated;
  }

  if (params.action === 'upload_proof') {
    const rawProof = params.paymentProofUrl?.trim() ?? '';
    if (!rawProof) {
      throw new PolicyError(
        'MISSING_PROOF',
        'Sube una imagen o pega el enlace de tu comprobante antes de enviar.',
      );
    }
    const storedProofUrl = await persistBookingMediaField(rawProof, 'proofs');
    if (!storedProofUrl) {
      throw new PolicyError('MISSING_PROOF', 'No se pudo procesar el comprobante.');
    }
    const isExternalLink = storedProofUrl.startsWith('https://');
    const committedProof = await withWriteLock((db) => {
      const booking = db.bookings.find((b) => b.manageToken === params.token);
      if (!booking || isManageLinkExpired(booking.endAt, Date.now())) {
        throw new PolicyError('BOOKING_NOT_FOUND', 'No encontramos esta cita.');
      }
      if (isTerminalBookingStatus(booking.status)) {
        throw new PolicyError('INVALID_STATE', 'Esta cita ya no admite cambios.');
      }
      booking.paymentProofUrl = storedProofUrl;
      booking.proofDeliveryMethod = isExternalLink ? 'web_link' : 'web_upload';
      if (params.speiTrackingKey !== undefined) {
        booking.speiTrackingKey = params.speiTrackingKey.trim() || null;
      }
      booking.proofRejectedAt = null;
      booking.proofRejectionReason = null;
      booking.updatedAt = new Date().toISOString();
      if (!isExternalLink) {
        linkMediaAssetToBookingInLock(
          db,
          storedProofUrl,
          'proofs',
          booking.id,
          booking.clientId,
          booking.updatedAt,
        );
      }
      const hydrated = hydrateBooking(db, booking);
      const settingsSnapshot = { ...db.settings };
      const adminUsersSnapshot = [...db.adminUsers];
      const outboxEvents: OutboxEventInput[] = [
        {
          type: 'Notify',
          booking: hydrated,
          workflows: [],
          settings: settingsSnapshot,
          trigger: 'proof_uploaded',
          adminUsers: adminUsersSnapshot,
          onLogs: async (logs) => {
            await withWriteLock((liveDb) => {
              liveDb.notifications.unshift(...logs);
            });
          },
        },
        {
          type: 'Realtime',
          eventType: 'booking_updated',
          payload: { staffId: booking.staffId, startAt: booking.startAt },
        },
      ];
      return { hydrated, outboxEvents };
    });
    await dispatchPostCommitOutbox(committedProof.outboxEvents);
    return committedProof.hydrated;
  }

  const manageAction = params.action;

  const committed = await withWriteLock((db) => {
    const booking = db.bookings.find((b) => b.manageToken === params.token);
    if (!booking || isManageLinkExpired(booking.endAt, Date.now())) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'No encontramos esta cita.');
    }
    if (isTerminalBookingStatus(booking.status)) {
      throw new PolicyError('INVALID_STATE', 'Esta cita ya no puede modificarse.');
    }

    const minHours =
      manageAction === 'cancel'
        ? db.settings.minCancelHours
        : db.settings.minRescheduleHours;
    const policyCheck = checkManagePolicyWindow({
      startAtIso: booking.startAt,
      nowMs: Date.now(),
      minHours,
      action: manageAction,
    });
    if (!policyCheck.allowed) {
      throw new PolicyError(policyCheck.code, policyCheck.message);
    }

    if (params.action === 'cancel') {
      const transition = transitionBookingStatus(booking, 'canceled');
      if (!transition.ok) {
        throw new PolicyError(transition.code, transition.message);
      }
      booking.status = transition.nextStatus;
      booking.cancellationReason =
        params.reason || 'Cancelada por la clienta desde link personal';
      booking.updatedAt = new Date().toISOString();
      releaseBookingPackageSessionInLock(db, booking);
      const waitlistOffer = assignWaitlistPriorityOfferInLock(db, booking);
      const hydrated = hydrateBooking(db, booking);
      const outboxEvents = applyInLockTransitionEffects(
        db,
        booking,
        hydrated,
        transition.effects,
        { recordedBy: 'Clienta', skipContactEmail: true },
      );
      outboxEvents.push({
        type: 'Realtime',
        eventType: 'slot_changed',
        payload: { staffId: booking.staffId, startAt: booking.startAt },
      });
      return {
        hydrated,
        outboxEvents,
        waitlistOffer,
        salonAlert: {
          booking: hydrated,
          settings: { ...db.settings },
          kind: 'canceled' as const,
          reason: booking.cancellationReason ?? undefined,
        },
      };
    }

    if (!params.newStartAt) {
      throw new PolicyError('MISSING_SLOT', 'Selecciona un nuevo horario.');
    }

    const service = db.services.find((s) => s.id === booking.serviceId);
    if (!service || !service.isActive) {
      throw new PolicyError('SERVICE_NOT_FOUND', 'Servicio no encontrado.');
    }
    const extraServiceIds = booking.extraServiceIds ?? [];
    const extraServices = extraServiceIds.length
      ? db.services.filter((s) => extraServiceIds.includes(s.id) && s.isActive)
      : [];
    const requiredServiceIds = [service.id, ...extraServiceIds];
    const addons = db.addons.filter((a) =>
      booking.addons.some((ba) => ba.addonId === a.id),
    );
    const targetStaffId = params.newStaffId || booking.staffId;
    const now = new Date();
    const { slot } = resolveBookableSlotOrThrow({
      db,
      service,
      extraServices,
      requiredServiceIds,
      addons,
      startAt: params.newStartAt,
      staffId: targetStaffId,
      now,
      ignoreBookingId: booking.id,
      conflictMessage:
        'Ese nuevo horario ya fue ocupado. Prueba con uno de los horarios cercanos.',
    });

    const vacatedSlot = {
      id: booking.id,
      serviceId: booking.serviceId,
      staffId: booking.staffId,
      startAt: booking.startAt,
    };

    booking.staffId = slot.staffId;
    booking.startAt = slot.startAt;
    booking.endAt = slot.endAt;
    booking.occupiedStartAt = slot.occupiedStartAt;
    booking.occupiedEndAt = slot.occupiedEndAt;
    booking.attendanceStatus = 'rescheduled';
    booking.attendanceConfirmedAt = null;
    booking.updatedAt = now.toISOString();

    const waitlistOffer =
      vacatedSlot.startAt !== slot.startAt || vacatedSlot.staffId !== slot.staffId
        ? assignWaitlistPriorityOfferInLock(db, vacatedSlot, now.getTime())
        : null;

    for (const n of db.notifications) {
      if (n.bookingId === booking.id && n.status === 'pending') n.status = 'canceled';
    }

    const previousStaff = db.staff.find((s) => s.id === vacatedSlot.staffId);
    const hydrated = hydrateBooking(db, booking);
    const bookingId = booking.id;
    const conn = db.calendarConnections.find((c) => c.staffId === booking.staffId);
    const settingsSnapshot = { ...db.settings };
    const workflowsSnapshot = [...db.workflows];
    const adminUsersSnapshot = [...db.adminUsers];

    const outboxEvents: OutboxEventInput[] = [
      {
        type: 'SyncCalendar',
        booking: hydrated,
        connection: conn ? { ...conn } : undefined,
        settings: settingsSnapshot,
        action: booking.googleEventId ? 'update' : 'create',
        onSynced: async (googleEventId) => {
          hydrated.googleEventId = googleEventId;
          await withWriteLock((liveDb) => {
            const target = liveDb.bookings.find((b) => b.id === bookingId);
            if (target) target.googleEventId = googleEventId;
          });
        },
      },
      {
        type: 'Notify',
        booking: hydrated,
        workflows: workflowsSnapshot,
        settings: settingsSnapshot,
        trigger: 'booking_rescheduled',
        previousStaff: previousStaff ? { ...previousStaff } : undefined,
        adminUsers: adminUsersSnapshot,
        skipContactEmail: true,
        onLogs: async (logs) => {
          await withWriteLock((liveDb) => {
            liveDb.notifications.unshift(...logs);
          });
        },
      },
      {
        type: 'Realtime',
        eventType: 'slot_changed',
        payload: { staffId: booking.staffId, startAt: booking.startAt },
      },
    ];

    return {
      hydrated,
      outboxEvents,
      waitlistOffer,
      salonAlert: {
        booking: hydrated,
        settings: settingsSnapshot,
        kind: 'rescheduled' as const,
      },
    };
  });

  await dispatchPostCommitOutbox(committed.outboxEvents);
  await dispatchSalonBookingAlert(committed.salonAlert);
  if (committed.waitlistOffer) {
    await dispatchWaitlistPriorityOffer(committed.waitlistOffer);
  }
  return committed.hydrated;
}

export async function rescheduleBookingAdmin(params: {
  bookingId: string;
  startAt: string;
  staffId?: string;
  durationMinutes?: number;
  reason?: string;
  actor: AuditActor;
}): Promise<BookingWithRelations> {
  const newStartMs = Date.parse(params.startAt);
  if (!Number.isFinite(newStartMs)) {
    throw new PolicyError('INVALID_START_AT', 'La fecha y hora seleccionadas no son válidas.');
  }

  if (isSupabaseEnabled()) {
    const repo = createSupabaseRepository();
    const supabase = createSupabaseAdminClient();
    const [booking, settings] = await Promise.all([
      fetchSupabaseBookingById(params.bookingId),
      repo.getSalonSettings(),
    ]);
    if (!booking) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    if (!isActiveBookingStatus(booking.status)) {
      throw new PolicyError('INVALID_STATE', 'Solo se pueden mover o ajustar citas activas.');
    }

    const isPast = new Date(booking.endAt).getTime() < Date.now();
    const pastLockActive = settings.lockPastBookings !== false;
    if (pastLockActive && isPast && params.actor.role !== 'owner') {
      throw new PolicyError(
        'PAST_BOOKING_LOCKED',
        'Las citas pasadas están bloqueadas; solo la Dueña puede modificarlas.',
      );
    }

    const targetStaffId = params.staffId?.trim() || booking.staffId;
    const targetStaff =
      targetStaffId === booking.staffId
        ? booking.staff.isActive
          ? booking.staff
          : null
        : await fetchSupabaseStaffMemberById(targetStaffId);
    if (!targetStaff || !targetStaff.isActive) {
      throw new PolicyError('STAFF_NOT_FOUND', 'La profesional seleccionada no está activa.');
    }

    const extraServiceIds = (booking.extraServiceIds ?? []).filter(
      (id) => id && id !== booking.serviceId,
    );
    const extraServiceRows =
      extraServiceIds.length > 0
        ? (
            (
              await supabase
                .from('services')
                .select('id, buffer_before_minutes, buffer_after_minutes')
                .in('id', extraServiceIds)
            ).data ?? []
          )
        : [];
    const bufferBefore = Math.max(
      booking.service.bufferBeforeMinutes ?? 0,
      ...extraServiceRows.map((s) => s.buffer_before_minutes ?? 0),
    );
    const bufferAfter = Math.max(
      booking.service.bufferAfterMinutes ?? 0,
      ...extraServiceRows.map((s) => s.buffer_after_minutes ?? 0),
    );
    const nextDurationMinutes = params.durationMinutes ?? booking.totalDurationMinutes;
    const newEndMs = newStartMs + nextDurationMinutes * 60_000;
    const newOccStartMs = newStartMs - bufferBefore * 60_000;
    const newOccEndMs = newEndMs + bufferAfter * 60_000;
    const startIso = new Date(newStartMs).toISOString();
    const endIso = new Date(newEndMs).toISOString();
    const occStartIso = new Date(newOccStartMs).toISOString();
    const occEndIso = new Date(newOccEndMs).toISOString();

    const hasOverlap = await fetchSupabaseHasOverlappingBooking({
      staffId: targetStaff.id,
      excludeBookingId: booking.id,
      occStartIso,
      occEndIso,
    });
    if (hasOverlap) {
      throw new SlotConflictError(
        `Ese horario se empalma con otra cita de ${targetStaff.name}. Elige otro espacio libre.`,
        [],
      );
    }

    const nowIso = new Date().toISOString();
    const staffChanged = booking.staffId !== targetStaff.id;
    const { data: updatedBookingRow, error } = await supabase
      .from('bookings')
      .update({
        staff_id: targetStaff.id,
        start_at: startIso,
        end_at: endIso,
        occupied_start_at: occStartIso,
        occupied_end_at: occEndIso,
        occupied_range: `[${occStartIso},${occEndIso})`,
        total_duration_minutes: nextDurationMinutes,
        ...(params.durationMinutes !== undefined
          ? { custom_duration_minutes: nextDurationMinutes }
          : {}),
        ...(staffChanged ? { google_event_id: null } : {}),
        updated_at: nowIso,
      })
      .eq('id', booking.id)
      .in('status', ['pending_payment', 'pending_confirmation', 'confirmed'])
      .select('id')
      .maybeSingle();

    if (error) {
      if (error.code === '23P01') {
        throw new SlotConflictError(
          `Ese horario se empalma con otra cita de ${targetStaff.name}. Elige otro espacio libre.`,
          [],
        );
      }
      throw new PolicyError(
        'RESCHEDULE_FAILED',
        humanizeError(error.message, 'No pudimos mover la cita. Intenta de nuevo.'),
      );
    }
    if (!updatedBookingRow) {
      throw new PolicyError(
        'INVALID_STATE',
        'Esta cita ya cambió de estado y no puede reprogramarse.',
      );
    }

    await supabase
      .from('scheduled_notifications')
      .update({ status: 'canceled' })
      .eq('booking_id', booking.id)
      .eq('status', 'pending');

    if (pastLockActive && isPast && params.actor.role === 'owner') {
      await repo.writeAuditLog({
        actorId: params.actor.id,
        actorEmail: params.actor.email,
        actorRole: params.actor.role,
        action: 'past_booking_override',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          bookingCode: booking.bookingCode,
          operation: 'reschedule_admin',
          newStartAt: startIso,
          newStaffId: targetStaff.id,
          durationMinutes: nextDurationMinutes,
        },
      });
    }

    const hydrated: BookingWithRelations = {
      ...booking,
      staffId: targetStaff.id,
      staff: targetStaff,
      startAt: startIso,
      endAt: endIso,
      occupiedStartAt: occStartIso,
      occupiedEndAt: occEndIso,
      totalDurationMinutes: nextDurationMinutes,
      googleEventId: staffChanged ? null : booking.googleEventId,
      ...(params.durationMinutes !== undefined
        ? { customDurationMinutes: nextDurationMinutes }
        : {}),
      updatedAt: nowIso,
    };

    await dispatchOutboxEvent({
      type: 'Realtime',
      eventType: 'slot_changed',
      payload: { staffId: hydrated.staffId, startAt: hydrated.startAt },
    });

    const postCommitTask = (async () => {
      const needsAdminFallback = needsSupabaseStaffAdminEmailFallback([
        hydrated.staff,
        staffChanged ? booking.staff : null,
      ]);
      const [conn, prevConn, workflowsRes, activeAdmins] = await Promise.all([
        fetchSupabaseStaffCalendarConnection(hydrated.staffId),
        staffChanged && booking.googleEventId
          ? fetchSupabaseStaffCalendarConnection(booking.staffId)
          : Promise.resolve(null),
        supabase.from('notification_workflows').select('*').eq('is_enabled', true),
        needsAdminFallback ? repo.listActiveAdminUsers() : Promise.resolve([]),
      ]);
      if (staffChanged && booking.googleEventId && prevConn) {
        await dispatchOutboxEvent({
          type: 'SyncCalendar',
          booking,
          connection: { ...prevConn },
          settings,
          action: 'delete',
        });
      }
      await dispatchOutboxEvent({
        type: 'SyncCalendar',
        booking: hydrated,
        connection: conn ? { ...conn } : undefined,
        settings,
        action: !staffChanged && hydrated.googleEventId ? 'update' : 'create',
        onSynced: async (googleEventId) => {
          if (!googleEventId) return;
          hydrated.googleEventId = googleEventId;
          await supabase
            .from('bookings')
            .update({ google_event_id: googleEventId })
            .eq('id', hydrated.id);
        },
      });
      await dispatchOutboxEvent({
        type: 'Notify',
        booking: hydrated,
        workflows: (workflowsRes.data ?? []).map(mapWorkflowRow),
        settings,
        trigger: 'booking_rescheduled',
        previousStaff: booking.staffId !== hydrated.staffId ? booking.staff : undefined,
        adminUsers: activeAdmins,
        onLogs: (logs) => persistSupabaseScheduledNotifications(logs, supabase),
      });
    })();
    await runPostCommitSideEffects(postCommitTask);

    return hydrated;
  }

  const committed = await withWriteLock((db) => {
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    if (!isActiveBookingStatus(booking.status)) {
      throw new PolicyError('INVALID_STATE', 'Solo se pueden mover o ajustar citas activas.');
    }

    const isPast = new Date(booking.endAt).getTime() < Date.now();
    const pastLockActive = db.settings.lockPastBookings !== false;
    if (pastLockActive && isPast && params.actor.role !== 'owner') {
      throw new PolicyError(
        'PAST_BOOKING_LOCKED',
        'Las citas pasadas están bloqueadas; solo la Dueña puede modificarlas.',
      );
    }

    const targetStaffId = params.staffId?.trim() || booking.staffId;
    const targetStaff = db.staff.find((s) => s.id === targetStaffId && s.isActive);
    if (!targetStaff) {
      throw new PolicyError('STAFF_NOT_FOUND', 'La profesional seleccionada no está activa.');
    }

    const service = db.services.find((s) => s.id === booking.serviceId);
    const extraServices = resolveExtraServices(
      db,
      booking.serviceId,
      booking.extraServiceIds,
    );
    const bufferBefore = Math.max(
      service?.bufferBeforeMinutes ?? 0,
      ...extraServices.map((s) => s.bufferBeforeMinutes),
    );
    const bufferAfter = Math.max(
      service?.bufferAfterMinutes ?? 0,
      ...extraServices.map((s) => s.bufferAfterMinutes),
    );
    const nextDurationMinutes = params.durationMinutes ?? booking.totalDurationMinutes;
    const newEndMs = newStartMs + nextDurationMinutes * 60_000;
    const newOccStartMs = newStartMs - bufferBefore * 60_000;
    const newOccEndMs = newEndMs + bufferAfter * 60_000;

    const overlapping = db.bookings.find(
      (other) =>
        other.id !== booking.id &&
        other.staffId === targetStaff.id &&
        isActiveBookingStatus(other.status) &&
        new Date(other.occupiedStartAt).getTime() < newOccEndMs &&
        new Date(other.occupiedEndAt).getTime() > newOccStartMs,
    );
    if (overlapping) {
      throw new SlotConflictError(
        `Ese horario se empalma con otra cita de ${targetStaff.name}. Elige otro espacio libre.`,
        [],
      );
    }

    const prevStaffId = booking.staffId;
    const prevHydrated = hydrateBooking(db, booking);
    const staffChanged = prevStaffId !== targetStaff.id;
    const nowIso = new Date().toISOString();
    booking.staffId = targetStaff.id;
    booking.startAt = new Date(newStartMs).toISOString();
    booking.endAt = new Date(newEndMs).toISOString();
    booking.occupiedStartAt = new Date(newOccStartMs).toISOString();
    booking.occupiedEndAt = new Date(newOccEndMs).toISOString();
    booking.totalDurationMinutes = nextDurationMinutes;
    if (params.durationMinutes !== undefined) {
      booking.customDurationMinutes = nextDurationMinutes;
    }
    if (staffChanged) {
      booking.googleEventId = null;
    }
    booking.updatedAt = nowIso;

    for (const n of db.notifications) {
      if (n.bookingId === booking.id && n.status === 'pending') {
        n.status = 'canceled';
      }
    }

    if (pastLockActive && isPast && params.actor.role === 'owner') {
      appendAuditLog(db, {
        actor: params.actor,
        action: 'past_booking_override',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          bookingCode: booking.bookingCode,
          operation: 'reschedule_admin',
          prevStaffId,
          newStaffId: targetStaff.id,
          newStartAt: booking.startAt,
          durationMinutes: nextDurationMinutes,
        },
      });
    }

    const previousStaff = db.staff.find((s) => s.id === prevStaffId);
    const hydrated = hydrateBooking(db, booking);
    const bookingId = booking.id;
    const prevConn = staffChanged
      ? db.calendarConnections.find((c) => c.staffId === prevStaffId && c.isConnected)
      : undefined;
    const conn = db.calendarConnections.find(
      (c) => c.staffId === booking.staffId && c.isConnected,
    );
    const settingsSnapshot = { ...db.settings };
    const workflowsSnapshot = [...db.workflows];
    const adminUsersSnapshot = [...db.adminUsers];

    const outboxEvents: OutboxEventInput[] = [
      ...(staffChanged && prevHydrated.googleEventId && prevConn
        ? [
            {
              type: 'SyncCalendar' as const,
              booking: prevHydrated,
              connection: { ...prevConn },
              settings: settingsSnapshot,
              action: 'delete' as const,
            },
          ]
        : []),
      {
        type: 'SyncCalendar',
        booking: hydrated,
        connection: conn ? { ...conn } : undefined,
        settings: settingsSnapshot,
        action: !staffChanged && booking.googleEventId ? 'update' : 'create',
        onSynced: async (googleEventId) => {
          hydrated.googleEventId = googleEventId;
          await withWriteLock((liveDb) => {
            const target = liveDb.bookings.find((b) => b.id === bookingId);
            if (target) target.googleEventId = googleEventId;
          });
        },
      },
      {
        type: 'Notify',
        booking: hydrated,
        workflows: workflowsSnapshot,
        settings: settingsSnapshot,
        trigger: 'booking_rescheduled',
        previousStaff: previousStaff ? { ...previousStaff } : undefined,
        adminUsers: adminUsersSnapshot,
        onLogs: async (logs) => {
          await withWriteLock((liveDb) => {
            liveDb.notifications.unshift(...logs);
          });
        },
      },
      {
        type: 'Realtime',
        eventType: 'slot_changed',
        payload: { staffId: booking.staffId, startAt: booking.startAt },
      },
    ];

    return { hydrated, outboxEvents };
  });

  await dispatchPostCommitOutbox(committed.outboxEvents);
  return committed.hydrated;
}

export async function sendManualBookingReminder(params: {
  bookingId: string;
  channel?: 'whatsapp' | 'email' | 'both';
}): Promise<{
  ok: true;
  bookingId: string;
  channel: 'whatsapp' | 'email' | 'both';
  waMeUrl: string;
  messagePreview: string;
  logs: ScheduledNotification[];
}> {
  let hydrated: BookingWithRelations;
  let settings: SalonSettings;
  let extraNames: string[] = [];

  if (isSupabaseEnabled()) {
    const [found, fetchedSettings] = await Promise.all([
      fetchSupabaseBookingById(params.bookingId),
      createSupabaseRepository().getSalonSettings(),
    ]);
    if (!found) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    if (isTerminalBookingStatus(found.status)) {
      throw new PolicyError(
        'INVALID_STATE',
        'Solo puedes enviar recordatorios para citas activas.',
      );
    }
    hydrated = found;
    settings = { ...fetchedSettings };
    if ((hydrated.extraServiceIds ?? []).length > 0) {
      const extras = await fetchSupabaseServicesByIds(hydrated.extraServiceIds ?? []);
      extraNames = (hydrated.extraServiceIds ?? [])
        .map((id) => extras.find((s) => s.id === id)?.name)
        .filter((name): name is string => Boolean(name));
    }
  } else {
    const db = isSupabaseEnabled()
    ? await createSupabaseRepository().getSnapshot()
    : getSnapshot();
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    if (isTerminalBookingStatus(booking.status)) {
      throw new PolicyError(
        'INVALID_STATE',
        'Solo puedes enviar recordatorios para citas activas.',
      );
    }
    hydrated = hydrateBooking(db, booking);
    settings = { ...db.settings };
    extraNames = (hydrated.extraServiceIds ?? [])
      .map((id) => db.services.find((s) => s.id === id)?.name)
      .filter((name): name is string => Boolean(name));
  }

  const channel = params.channel ?? 'whatsapp';
  const env = getRuntimeIntegrationStatus();
  const tz = settings.timezone || 'America/Mexico_City';
  const dateLabel = formatDateLongInTimezone(hydrated.startAt, tz);
  const timeLabel = formatTimeInTimezone(hydrated.startAt, tz, false);
  const serviceSummary = [hydrated.service.name, ...extraNames].join(' + ');
  const manageUrl = `${env.appUrl}/cita/${hydrated.manageToken}`;
  const messagePreview = `Hola ${hydrated.client.fullName}, te recordamos tu cita en ${settings.name} (${hydrated.bookingCode}) de ${serviceSummary} con ${hydrated.staff.name} el ${dateLabel} a las ${timeLabel}. Gestiona tu cita aquí: ${manageUrl}`;
  const waMeUrl = buildWhatsAppLink(hydrated.client.phoneE164, messagePreview);

  const createdLogs: ScheduledNotification[] = [];
  const nowIso = new Date().toISOString();

  if (channel === 'whatsapp' || channel === 'both') {
    const waRes = await dispatchWhatsAppNotification({
      toPhoneE164: hydrated.client.phoneE164,
      bodyText: messagePreview,
      triggerKey: 'reminder_24h',
      templateParameters: [
        hydrated.client.fullName,
        serviceSummary,
        timeLabel,
        hydrated.staff.name,
        manageUrl,
      ],
      interactiveButtons: [
        { id: `confirm_booking:${hydrated.id}`, title: 'Confirmo' },
        { id: `reschedule_booking:${hydrated.id}`, title: 'Necesito reagendar' },
      ],
      withinServiceWindow: false,
      settingsTimezone: tz,
      fallbackEmail: hydrated.client.email
        ? {
            to: hydrated.client.email,
            subject: `Recordatorio de tu cita en ${settings.name} (${hydrated.bookingCode})`,
            booking: hydrated,
            settings,
            appUrl: env.appUrl,
            situation: 'reminder_24h',
          }
        : undefined,
    });
    createdLogs.push({
      id: generateId('ntf'),
      bookingId: hydrated.id,
      workflowId: null,
      channel: 'whatsapp',
      recipient: hydrated.client.phoneE164,
      scheduledFor: nowIso,
      status: waRes.status,
      subject: `Recordatorio manual (${hydrated.bookingCode})`,
      previewText: messagePreview.slice(0, 160),
      providerMessageId: waRes.providerMessageId,
      errorMessage: waRes.errorMessage,
      sentAt: waRes.status === 'sent' ? nowIso : null,
      createdAt: nowIso,
    });
  }

  if (channel === 'email' || channel === 'both') {
    if (!hydrated.client.email) {
      if (channel === 'email') {
        throw new PolicyError(
          'CLIENT_NO_EMAIL',
          'La clienta no tiene correo registrado para enviarle recordatorio.',
        );
      }
    } else {
      const subject = `Recordatorio de tu cita en ${settings.name} (${hydrated.bookingCode})`;
      const emailRes = await dispatchEmailNotification({
        to: hydrated.client.email,
        subject,
        bodyText: messagePreview,
        booking: hydrated,
        settings,
        appUrl: env.appUrl,
        situation: 'reminder_24h',
      });
      createdLogs.push({
        id: generateId('ntf'),
        bookingId: hydrated.id,
        workflowId: null,
        channel: 'email',
        recipient: hydrated.client.email,
        scheduledFor: nowIso,
        status: emailRes.status,
        subject,
        previewText: messagePreview.slice(0, 160),
        providerMessageId: emailRes.providerMessageId,
        errorMessage: emailRes.errorMessage,
        sentAt: emailRes.status === 'sent' ? nowIso : null,
        createdAt: nowIso,
      });
    }
  }

  if (isSupabaseEnabled()) {
    if (createdLogs.length > 0) {
      const supabase = createSupabaseAdminClient();
      await supabase.from('scheduled_notifications').insert(
        createdLogs.map((item) => ({
          booking_id: item.bookingId,
          workflow_id: item.workflowId,
          channel: item.channel,
          recipient: item.recipient,
          scheduled_for: item.scheduledFor,
          status: item.status,
          subject: item.subject,
          preview_text: item.previewText,
          provider_message_id: item.providerMessageId,
          error_message: item.errorMessage,
          sent_at: item.sentAt,
        })),
      );
    }
  } else {
    await withWriteLock((liveDb) => {
      liveDb.notifications.unshift(...createdLogs);
    });
  }

  return {
    ok: true,
    bookingId: hydrated.id,
    channel,
    waMeUrl,
    messagePreview,
    logs: createdLogs,
  };
}

export async function requestBookingReschedule(params: {
  bookingId: string;
  note?: string;
  actor: AuditActor;
}): Promise<{
  ok: true;
  bookingId: string;
  rescheduleUrl: string;
  waMeUrl: string;
  messagePreview: string;
}> {
  let hydrated: BookingWithRelations;
  let settings: SalonSettings;

  if (isSupabaseEnabled()) {
    const [found, fetchedSettings] = await Promise.all([
      fetchSupabaseBookingById(params.bookingId),
      createSupabaseRepository().getSalonSettings(),
    ]);
    if (!found) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    hydrated = found;
    settings = { ...fetchedSettings };
  } else {
    const db = isSupabaseEnabled()
    ? await createSupabaseRepository().getSnapshot()
    : getSnapshot();
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    hydrated = hydrateBooking(db, booking);
    settings = { ...db.settings };
  }

  const isPast = new Date(hydrated.endAt).getTime() < Date.now();
  if (settings.lockPastBookings !== false && isPast && params.actor.role !== 'owner') {
    throw new PolicyError(
      'PAST_BOOKING_LOCKED',
      'Las citas pasadas están bloqueadas; solo la Dueña puede modificarlas.',
    );
  }
  if (isTerminalBookingStatus(hydrated.status)) {
    throw new PolicyError(
      'INVALID_STATE',
      'Solo puedes solicitar reprogramación en citas activas.',
    );
  }

  const env = getRuntimeIntegrationStatus();
  const tz = settings.timezone || 'America/Mexico_City';
  const dateLabel = formatDateLongInTimezone(hydrated.startAt, tz);
  const timeLabel = formatTimeInTimezone(hydrated.startAt, tz, false);
  const rescheduleUrl = `${env.appUrl}/cita/${hydrated.manageToken}?action=reschedule`;
  const cleanNote = params.note?.trim();
  const noteSuffix = cleanNote ? ` ${cleanNote}` : '';
  const messagePreview = `Hola ${hydrated.client.fullName}, te escribimos de ${settings.name} sobre tu cita (${hydrated.bookingCode}) de ${hydrated.service.name} el ${dateLabel} a las ${timeLabel}.${noteSuffix} Puedes elegir un nuevo horario directamente aquí: ${rescheduleUrl}`;
  const waMeUrl = buildWhatsAppLink(hydrated.client.phoneE164, messagePreview);

  const nowIso = new Date().toISOString();
  const waRes = await dispatchWhatsAppNotification({
    toPhoneE164: hydrated.client.phoneE164,
    bodyText: messagePreview,
    triggerKey: 'booking_rescheduled',
    templateParameters: [
      hydrated.client.fullName,
      hydrated.service.name,
      dateLabel,
      timeLabel,
      rescheduleUrl,
    ],
    withinServiceWindow: false,
    settingsTimezone: tz,
    fallbackEmail: hydrated.client.email
      ? {
          to: hydrated.client.email,
          subject: `Reagenda tu cita en ${settings.name} (${hydrated.bookingCode})`,
          booking: hydrated,
          settings,
          appUrl: env.appUrl,
          situation: 'rescheduled',
        }
      : undefined,
  });
  const log: ScheduledNotification = {
    id: generateId('ntf'),
    bookingId: hydrated.id,
    workflowId: null,
    channel: 'whatsapp',
    recipient: hydrated.client.phoneE164,
    scheduledFor: nowIso,
    status: waRes.status,
    subject: `Solicitud de reprogramación (${hydrated.bookingCode})`,
    previewText: messagePreview.slice(0, 160),
    providerMessageId: waRes.providerMessageId,
    errorMessage: waRes.errorMessage,
    sentAt: waRes.status === 'sent' ? nowIso : null,
    createdAt: nowIso,
  };

  if (isSupabaseEnabled()) {
    const supabase = createSupabaseAdminClient();
    await supabase.from('scheduled_notifications').insert({
      booking_id: log.bookingId,
      workflow_id: log.workflowId,
      channel: log.channel,
      recipient: log.recipient,
      scheduled_for: log.scheduledFor,
      status: log.status,
      subject: log.subject,
      preview_text: log.previewText,
      provider_message_id: log.providerMessageId,
      error_message: log.errorMessage,
      sent_at: log.sentAt,
    });
  } else {
    await withWriteLock((liveDb) => {
      liveDb.notifications.unshift(log);
    });
  }

  return {
    ok: true,
    bookingId: hydrated.id,
    rescheduleUrl,
    waMeUrl,
    messagePreview,
  };
}


export async function confirmBookingAttendanceFromWebhook(params: {
  bookingId?: string | null;
  phoneE164?: string | null;
  via: 'whatsapp' | 'email';
}): Promise<BookingWithRelations | null> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const normalizedPhone = params.phoneE164
    ? normalizePhoneE164(params.phoneE164)
    : '';

  if (isSupabaseEnabled()) {
    const repo = createSupabaseRepository();
    const supabase = createSupabaseAdminClient();
    let targetBookingId: string | null = null;

    if (params.bookingId) {
      const bookingRes = await supabase
        .from('bookings')
        .select('id, client_id, status')
        .eq('id', params.bookingId)
        .maybeSingle();
      const row = bookingRes.data;
      if (row && isActiveBookingStatus(row.status)) {
        if (!normalizedPhone) {
          targetBookingId = row.id;
        } else {
          const clientRes = await supabase
            .from('clients')
            .select('phone_e164')
            .eq('id', row.client_id)
            .maybeSingle();
          if (
            clientRes.data &&
            phonesMatchE164(clientRes.data.phone_e164, normalizedPhone)
          ) {
            targetBookingId = row.id;
          }
        }
      }
    } else if (normalizedPhone) {
      const matchedClientIds = await fetchSupabaseClientIdsByPhone(
        normalizedPhone,
        supabase,
      );
      if (matchedClientIds.length > 0) {
        const upcomingRes = await supabase
          .from('bookings')
          .select('id, status, start_at, end_at')
          .in('client_id', matchedClientIds)
          .in('status', ['pending_payment', 'pending_confirmation', 'confirmed'])
          .gte('end_at', nowIso)
          .order('start_at', { ascending: true })
          .limit(1);
        targetBookingId = upcomingRes.data?.[0]?.id ?? null;
      }
    }

    if (!targetBookingId) return null;
    await supabase
      .from('bookings')
      .update({
        attendance_status: 'confirmed',
        attendance_confirmed_at: nowIso,
        confirmed_via: params.via,
        updated_at: nowIso,
      })
      .eq('id', targetBookingId);
    const [settings, hydrated] = await Promise.all([
      repo.getSalonSettings(),
      fetchSupabaseBookingById(targetBookingId, supabase),
    ]);
    if (!hydrated) return null;
    publishRealtimeEvent('booking_updated', {
      staffId: hydrated.staffId,
      date: getDateKeyInTimezone(new Date(hydrated.startAt), settings.timezone),
    });
    return hydrated;
  }

  const result = await withWriteLock((db) => {
    const matchesSender = (clientId: string) => {
      if (!normalizedPhone) return false;
      const client = db.clients.find((c) => c.id === clientId);
      return Boolean(client && phonesMatchE164(client.phoneE164, normalizedPhone));
    };
    const target = params.bookingId
      ? db.bookings.find(
          (b) =>
            b.id === params.bookingId &&
            isActiveBookingStatus(b.status) &&
            (normalizedPhone ? matchesSender(b.clientId) : true),
        )
      : db.bookings
          .filter((b) => {
            if (!isActiveBookingStatus(b.status)) return false;
            if (new Date(b.endAt).getTime() < nowMs) return false;
            return matchesSender(b.clientId);
          })
          .toSorted(
            (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
          )[0];

    if (!target) return null;
    target.attendanceStatus = 'confirmed';
    target.attendanceConfirmedAt = nowIso;
    target.confirmedVia = params.via;
    target.updatedAt = nowIso;
    return hydrateBooking(db, target);
  });

  if (result) {
    publishRealtimeEvent('booking_updated', {
      staffId: result.staffId,
      date: getDateKeyInTimezone(new Date(result.startAt), 'America/Mexico_City'),
    });
  }
  return result;
}

export async function rejectBookingDeposit(params: {
  bookingId: string;
  reason?: string;
  actor: AuditActor;
}): Promise<BookingWithRelations> {
  const cleanReason =
    params.reason?.trim() ||
    'No pudimos validar tu comprobante. Por favor sube una imagen clara o pega el enlace de tu recibo.';
  const nowIso = new Date().toISOString();
  const env = getRuntimeIntegrationStatus();

  if (isSupabaseEnabled()) {
    const repo = createSupabaseRepository();
    const supabase = createSupabaseAdminClient();
    const [booking, settings] = await Promise.all([
      fetchSupabaseBookingById(params.bookingId),
      repo.getSalonSettings(),
    ]);
    if (!booking) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    if (
      booking.status !== 'pending_confirmation' &&
      booking.status !== 'pending_payment'
    ) {
      throw new PolicyError(
        'INVALID_STATE',
        'Solo se puede rechazar el comprobante de citas pendientes por confirmar.',
      );
    }
    const { error } = await supabase
      .from('bookings')
      .update({
        payment_proof_url: null,
        proof_delivery_method: 'none',
        proof_rejected_at: nowIso,
        proof_rejection_reason: cleanReason,
        updated_at: nowIso,
      })
      .eq('id', booking.id);
    if (error) {
      throw new PolicyError(
        'REJECT_DEPOSIT_FAILED',
        humanizeError(
          error.message,
          'No pudimos rechazar el comprobante en este momento. Intenta de nuevo.',
        ),
      );
    }
    await repo.writeAuditLog({
      actorId: params.actor.id,
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      action: 'deposit_rejected',
      entityType: 'booking',
      entityId: booking.id,
      metadata: {
        bookingCode: booking.bookingCode,
        reason: cleanReason,
      },
    });
    const hydrated: BookingWithRelations = {
      ...booking,
      paymentProofUrl: null,
      proofDeliveryMethod: 'none',
      proofRejectedAt: nowIso,
      proofRejectionReason: cleanReason,
      updatedAt: nowIso,
    };
    publishRealtimeEvent('booking_updated', {
      staffId: hydrated.staffId,
      date: getDateKeyInTimezone(new Date(hydrated.startAt), settings.timezone),
    });
    const postCommitTask = (async () => {
      const notifyRes = await dispatchDepositRejectedNotification({
        booking: hydrated,
        settings,
        appUrl: env.appUrl,
        reason: cleanReason,
      });
      const bodyText = `Solicitamos un nuevo comprobante: ${cleanReason}`;
      await supabase.from('scheduled_notifications').insert({
        booking_id: hydrated.id,
        client_id: hydrated.clientId,
        workflow_id: null,
        trigger_key: 'deposit_rejected',
        channel: 'whatsapp',
        recipient: hydrated.client.phoneE164,
        scheduled_for: nowIso,
        status: notifyRes.status,
        delivery_status: notifyRes.status === 'sent' ? 'sent' : 'failed',
        subject: `Comprobante rechazado (${hydrated.bookingCode})`,
        preview_text: bodyText.slice(0, 160),
        body_text: bodyText,
        provider_message_id: notifyRes.providerMessageId,
        error_message: notifyRes.errorMessage,
        attempts: 1,
        max_attempts: 3,
        next_retry_at: null,
        last_attempt_at: nowIso,
        sent_at: notifyRes.status === 'sent' ? nowIso : null,
      });
    })();
    await runPostCommitSideEffects(postCommitTask);
    return hydrated;
  }

  const committed = await withWriteLock((db) => {
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    if (
      booking.status !== 'pending_confirmation' &&
      booking.status !== 'pending_payment'
    ) {
      throw new PolicyError(
        'INVALID_STATE',
        'Solo se puede rechazar el comprobante de citas pendientes por confirmar.',
      );
    }
    booking.paymentProofUrl = null;
    booking.proofDeliveryMethod = 'none';
    booking.proofRejectedAt = nowIso;
    booking.proofRejectionReason = cleanReason;
    booking.updatedAt = nowIso;
    appendAuditLog(db, {
      actor: params.actor,
      action: 'deposit_rejected',
      entityType: 'booking',
      entityId: booking.id,
      metadata: {
        bookingCode: booking.bookingCode,
        reason: cleanReason,
      },
    });
    return {
      hydrated: hydrateBooking(db, booking),
      settings: { ...db.settings },
    };
  });

  const notifyRes = await dispatchDepositRejectedNotification({
    booking: committed.hydrated,
    settings: committed.settings,
    appUrl: env.appUrl,
    reason: cleanReason,
  });

  await withWriteLock((liveDb) => {
    const bodyText = `Solicitamos un nuevo comprobante: ${cleanReason}`;
    liveDb.notifications.unshift({
      id: generateId('ntf'),
      bookingId: committed.hydrated.id,
      clientId: committed.hydrated.clientId,
      workflowId: null,
      triggerKey: 'deposit_rejected',
      channel: 'whatsapp',
      recipient: committed.hydrated.client.phoneE164,
      scheduledFor: nowIso,
      status: notifyRes.status,
      deliveryStatus: notifyRes.status === 'sent' ? 'sent' : 'failed',
      subject: `Comprobante rechazado (${committed.hydrated.bookingCode})`,
      previewText: bodyText.slice(0, 160),
      bodyText,
      providerMessageId: notifyRes.providerMessageId,
      errorMessage: notifyRes.errorMessage,
      attempts: 1,
      maxAttempts: 3,
      nextRetryAt: null,
      lastAttemptAt: nowIso,
      sentAt: notifyRes.status === 'sent' ? nowIso : null,
      createdAt: nowIso,
    });
  });

  publishRealtimeEvent('booking_updated', {
    staffId: committed.hydrated.staffId,
    date: getDateKeyInTimezone(
      new Date(committed.hydrated.startAt),
      committed.settings.timezone,
    ),
  });
  return committed.hydrated;
}

