import crypto from 'node:crypto';
import {
  sanitizeUtmToken,
} from '../attribution';
import {
  computeServiceTotals,
  diagnoseDateSlots,
  findEarliestAvailableSlots,
  findNearestAvailableSlots,
  getAvailabilityForRange,
  getAvailableSlotsForDate,
  type AvailableSlot,
} from '../availability/engine';
import {
  canAwardStamp,
} from '../loyalty/stamps';
import {
  isActiveBookingStatus,
  transitionBookingStatus,
} from '../booking/state-machine';
import {
  hasBookingProofSubmitted,
} from '../booking/balance';
import {
  findBookingsNeedingSpeiRescue,
} from '../booking/spei-rescue';
import {
  evaluateClientNoShowPolicy,
  resolveInitialBookingPolicy,
  type NoShowPolicyEvaluation,
} from '../booking/no-show-policy';
import {
  buildTouchUpBookingUrl,
  computeSuggestedTouchUpDateKey,
  generateRecurrenceDates,
  normalizeTouchUpDays,
  type RecurrenceIntervalWeeks,
} from '../booking/recurrence';
import {
  canRedeemPackageSession,
  computeClientPackageBalance,
} from '../loyalty/packages';
import {
  verifyOwnerPin,
} from '../security/auth-pin';
import {
  shouldSkipWhatsappCascade,
} from '../notifications/cascade';
import {
  canonicalizeWhatsAppPhoneE164,
  computeNotificationRetryAt,
  computeWhatsAppServiceWindow,
} from '../notifications/whatsapp-inbox';
import type {
  WhatsAppServiceWindowDTO,
} from '../contracts/whatsapp';
import {
  generateBookingCode,
  generateId,
  systemClock,
  type Clock,
} from '../clock';
import {
  assertProductionEnvValid,
} from '../env';
import {
  phonesMatchE164,
  getDateKeyInTimezone,
  normalizePhoneE164,
} from '../format';
import {
  clientIdsWhoDeclinedMarketing,
  latestMarketingOptIn,
} from '../marketing-consent';
import {
  getWhatsAppMonthKey,
} from '../integrations/whatsapp-templates';
import {
  ClientPortalSnapshotDTOSchema,
  toPublicClientPackageDTO,
  toPublicReviewDTO,
  toPublicServiceDTO,
  toPublicSettingsDTO,
  toPublicStaffDTO,
  type ClientPortalBookingDTO,
  type ClientPortalSnapshotDTO,
  type PublicReviewDTO,
} from '../public-dto';
import {
  publishRealtimeEvent,
} from '../realtime';
import {
  deleteStoredMedia,
} from '../storage/media';
import {
  buildWaitlistOfferSlotHolds,
  isStaffEligibleForAllServices,
  validateBookingMediaField,
} from './booking-slot-helpers';
import {
  dispatchOutboxEvent,
  type OutboxEventInput,
} from '../use-cases/outbox';
import {
  isSupabaseEnabled,
} from './supabase-client';
import {
  createSupabaseRepository,
} from './supabase-repo';
import {
  PolicyError,
  SlotConflictError,
  type AdminBookingsRangeData,
  type AdminBrandDomainData,
  type AdminCashDomainData,
  type AdminIntegrationsDomainData,
  type AdminInventoryDomainData,
  type AdminLoyaltyDomainData,
  type AdminOverviewData,
  type AdminOverviewDataParams,
  type AdminSettingsDomainData,
  type BookingsRangeFilter,
  type CampaignAudienceData,
  type ClientPortalRecordData,
  type CreateBookingAtomicInput,
  type CreateSlotHoldInput,
  type DiagnoseAvailabilityInput,
  type DiagnoseAvailabilityOutput,
  type ExecutiveReportData,
  type ManageBookingReadBundle,
  type NotificationDispatcher,
  type OutboxEventRecord,
  type PublicBootstrapData,
  type PublicServiceReviewsData,
  type QueryAvailabilityInput,
  type QuickSearchAvailabilityInput,
  type WhatsAppRemindersSnapshotData,
  type SalonRepository,
  type SlotHoldResult,
  MaxActiveBookingsError,
  normalizeInstagramHandle,
  type ActiveBookingRecoveryItem,
  type UpsertClientPortalProfileInput,
  type WhatsAppContactContextData,
} from './port';
import {
  applySafeSettingsShape,
  readDbFromDisk,
  withWriteLock,
  getSnapshot,
  ensurePhase3Collections,
  appendAuditLog,
  hydrateBooking,
  linkMediaAssetToBookingInLock,
  normalizeMediaStoragePath,
  type AuditActor,
} from './demo-store';
import {
  listPushSubscriptions,
  hasPushSubscriptionForAdmin,
  upsertPushSubscription,
  deletePushSubscription,
} from './db-push';
import {
  listScheduledNotifications,
  getScheduledNotificationById,
  retryScheduledNotification,
  cancelScheduledNotification,
  updateScheduledNotificationStatus,
} from './db-scheduled-notifications';
import {
  addCashEntry,
  updateCashEntry,
  deleteCashEntry,
} from './db-cash-entries';
import {
  upsertRecurringBlock,
  toggleRecurringBlock,
  deleteRecurringBlock,
} from './db-recurring-blocks';
import {
  upsertLoyaltyProgram,
} from './db-loyalty';
import {
  updateWorkflow,
  updateCalendarConnection,
  syncCalendarConnectionBusyBlocks,
} from './db-workflows-calendar';
import {
  upsertGalleryItem,
  deleteGalleryItem,
} from './db-gallery';
import {
  getWhatsAppTemplates,
  updateWhatsAppTemplate,
  updateNotificationDeliveryByProviderId,
  getWhatsAppMonthlyUsage,
  incrementWhatsAppMonthlyUsage,
} from './db-whatsapp-messaging';
import type {
  AdminRole,
  AdminUser,
  AuditAction,
  AuditLogEntry,
  Booking,
  BookingStatus,
  BookingWithRelations,
  CampaignDispatchLog,
  CashRegisterEntry,
  ClientPackage,
  ClientProfile,
  ConsentRecord,
  Coupon,
  DemoDatabase,
  LoyaltyStamp,
  PaymentMethod,
  PaymentSplit,
  RecurringBlock,
  SalonSettings,
  ScheduledNotification,
  Service,
  SlotHold,
} from '../types';
import {
  listWhatsAppThreads,
  getWhatsAppThreadDetail,
  getWhatsAppMessageById,
  recordWhatsAppMessage,
  resolveRetriedWhatsAppMessage,
  updateWhatsAppMessageStatusByProviderId,
  markWhatsAppThreadRead,
  getWhatsAppThreadWindow,
  getWhatsAppUnreadSummary,
} from './db-whatsapp';
import {
  listServicePackages,
  listServicePackagesAsync,
  upsertServicePackage,
  toggleServicePackage,
  listClientPackages,
  listClientPackagesAsync,
  assignClientPackage,
  redeemClientPackageSession,
  cancelClientPackage,
} from './db-packages';
import {
  saveOnboardingSetup,
  upsertServiceCategory,
  upsertService,
  upsertAddon,
  saveStaffSchedule,
  addDateOverride,
  addDateOverrideRange,
  preloadMexicoHolidays,
  deleteDateOverride,
  getClientLoyaltySummary,
  getServicesByIdsAsync,
  listClientsAsync,
  getNearRewardClients,
  getNearRewardClientsAsync,
  getInactiveClients,
  getInactiveClientsAsync,
  getClientArcoExport,
  getClientArcoExportAsync,
  upsertStaffMember,
  upsertAdminUser,
  createClientProfile,
  updateClientNotes,
  deleteClientProfile,
  addWaitlistEntry,
  updateWaitlistStatus,
  submitBookingReview,
  upsertCoupon,
  deleteCoupon,
  adjustInventoryItem,
  computeClientLoyaltySummaryFromDb,
  computeNearRewardClientsFromDb,
  computeInactiveClientsFromDb,
  computeClientArcoExportFromDb,
} from './db-catalog-team';
import {
  persistBookingMediaField,
  persistBrandMediaField,
  registerMediaAsset,
  getMediaAccessOwner,
  listMediaAssetsForRetention,
  markMediaRetentionWarned,
  markMediaAssetPurged,
  claimWebhookEventIdempotent,
  cleanupExpiredSlotHolds,
  attachBookingResultPhoto,
  getDemoOutboxStore,
  updateNotificationWorkflow,
  getOutboxSummary,
  drainStaleOutboxEvents,
  pruneOldFunnelEvents,
  resetClientOperationalData,
  recordFunnelEvent,
  getBookingPaymentSummaryAsync,
  getBookingStaffOwnerAsync,
  getAddonsByIdsAsync,
  getRecurringBlockStaffOwnerAsync,
  getDateOverrideStaffOwnerAsync,
} from './db-media-ops';
import {
  processExpiredWaitlistOffers,
  processProactiveTouchUpInvites,
  checkInBookingAdmin,
  assignWaitlistPriorityOfferInLock,
  dispatchWaitlistPriorityOffer,
} from './db-waitlist-touchup';
import {
  resolveExtraServices,
  releaseBookingPackageSessionInLock,
  getEffectiveGiftCardBalance,
  awardLoyaltyStampInLock,
  buildAvailabilityContext,
  resolveBookableSlotOrThrow,
  applyInLockTransitionEffects,
  dispatchPostCommitOutbox,
} from './db-booking-helpers';
export {
  listPushSubscriptions,
  hasPushSubscriptionForAdmin,
  upsertPushSubscription,
  deletePushSubscription,
};
export {
  listScheduledNotifications,
  getScheduledNotificationById,
  retryScheduledNotification,
  cancelScheduledNotification,
  updateScheduledNotificationStatus,
};
export { addCashEntry, updateCashEntry, deleteCashEntry };
export { upsertRecurringBlock, toggleRecurringBlock, deleteRecurringBlock };
export { upsertLoyaltyProgram };
export { updateWorkflow, updateCalendarConnection, syncCalendarConnectionBusyBlocks };
export { upsertGalleryItem, deleteGalleryItem };
export {
  getWhatsAppTemplates,
  updateNotificationDeliveryByProviderId,
  getWhatsAppMonthlyUsage,
  incrementWhatsAppMonthlyUsage,
};
export {
  listServicePackages,
  listServicePackagesAsync,
  upsertServicePackage,
  toggleServicePackage,
  listClientPackages,
  listClientPackagesAsync,
  assignClientPackage,
  redeemClientPackageSession,
  cancelClientPackage,
};
export {
  MaxActiveBookingsError,
  normalizeInstagramHandle,
  PolicyError,
  SlotConflictError,
};

export {
  getSnapshot,
  listWhatsAppThreads,
  getWhatsAppThreadDetail,
  getWhatsAppMessageById,
  recordWhatsAppMessage,
  updateWhatsAppMessageStatusByProviderId,
  markWhatsAppThreadRead,
  getWhatsAppThreadWindow,
  getWhatsAppUnreadSummary,
};
export {
  saveOnboardingSetup,
  upsertServiceCategory,
  upsertService,
  upsertAddon,
  saveStaffSchedule,
  addDateOverride,
  addDateOverrideRange,
  preloadMexicoHolidays,
  deleteDateOverride,
  getClientLoyaltySummary,
  getServicesByIdsAsync,
  listClientsAsync,
  getNearRewardClients,
  getNearRewardClientsAsync,
  getInactiveClients,
  getInactiveClientsAsync,
  getClientArcoExport,
  getClientArcoExportAsync,
  upsertStaffMember,
  upsertAdminUser,
  createClientProfile,
  updateClientNotes,
  deleteClientProfile,
  addWaitlistEntry,
  updateWaitlistStatus,
  submitBookingReview,
  upsertCoupon,
  deleteCoupon,
  adjustInventoryItem,
};
export {
  persistBookingMediaField,
  persistBrandMediaField,
  registerMediaAsset,
  getMediaAccessOwner,
  listMediaAssetsForRetention,
  markMediaRetentionWarned,
  markMediaAssetPurged,
  claimWebhookEventIdempotent,
  cleanupExpiredSlotHolds,
  attachBookingResultPhoto,
  updateNotificationWorkflow,
  getOutboxSummary,
  drainStaleOutboxEvents,
  pruneOldFunnelEvents,
  resetClientOperationalData,
  recordFunnelEvent,
  getBookingPaymentSummaryAsync,
  getBookingStaffOwnerAsync,
  getAddonsByIdsAsync,
  getRecurringBlockStaffOwnerAsync,
  getDateOverrideStaffOwnerAsync,
};
export {
  processExpiredWaitlistOffers,
  processProactiveTouchUpInvites,
  checkInBookingAdmin,
};
import {
  confirmBookingDepositFromWebhook,
  recordBookingCheckoutAtomic,
  manageClientBookingAction,
  rescheduleBookingAdmin,
  sendManualBookingReminder,
  requestBookingReschedule,
  confirmBookingAttendanceFromWebhook,
  rejectBookingDeposit,
} from './db-bookings-ops';
export {
  confirmBookingDepositFromWebhook,
  recordBookingCheckoutAtomic,
  manageClientBookingAction,
  rescheduleBookingAdmin,
  sendManualBookingReminder,
  requestBookingReschedule,
  confirmBookingAttendanceFromWebhook,
  rejectBookingDeposit,
};

function hydrateBookingsWithRelationsFromDb(
  db: Readonly<DemoDatabase>,
  role?: AdminRole,
  staffMemberId?: string | null,
  filter?: BookingsRangeFilter,
): BookingWithRelations[] {
  const effectiveRole = filter?.role ?? role;
  const effectiveStaffMemberId =
    filter?.staffMemberId !== undefined ? filter.staffMemberId : staffMemberId;
  if (effectiveRole === 'specialist' && !effectiveStaffMemberId) {
    return [];
  }
  const effectiveStaffId =
    effectiveRole === 'specialist'
      ? (effectiveStaffMemberId ?? null)
      : filter?.staffId && filter.staffId !== 'all'
        ? filter.staffId
        : null;
  const tz = db.settings.timezone || 'America/Mexico_City';
  const fromKey = filter?.from?.trim() || null;
  const toKey = filter?.to?.trim() || null;

  const filtered = db.bookings.filter((b) => {
    if (effectiveStaffId && b.staffId !== effectiveStaffId) return false;
    if (fromKey || toKey) {
      const dateKey = getDateKeyInTimezone(new Date(b.startAt), tz);
      if (fromKey && dateKey < fromKey) return false;
      if (toKey && dateKey > toKey) return false;
    }
    return true;
  });

  return filtered
    .map((b) => hydrateBooking(db, b))
    .toSorted((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
}

function getBookingsWithRelations(filter?: BookingsRangeFilter): BookingWithRelations[] {
  return hydrateBookingsWithRelationsFromDb(
    getSnapshot(),
    filter?.role,
    filter?.staffMemberId,
    filter,
  );
}

function getAdminBookingsRangeFromDemo(
  filter?: BookingsRangeFilter,
): AdminBookingsRangeData {
  const db = getSnapshot();
  const timezone = db.settings.timezone || 'America/Mexico_City';
  if (filter?.role === 'specialist' && !filter.staffMemberId) {
    return { bookings: [], paymentSplits: [], cashEntries: [], timezone };
  }
  const bookings = hydrateBookingsWithRelationsFromDb(
    db,
    filter?.role,
    filter?.staffMemberId,
    filter,
  );
  const bookingIds = new Set(bookings.map((b) => b.id));
  const paymentSplits = (db.paymentSplits ?? []).filter((split) =>
    bookingIds.has(split.bookingId),
  );
  const cashEntries = (db.cashEntries ?? []).filter(
    (entry) => entry.bookingId !== null && bookingIds.has(entry.bookingId),
  );
  return { bookings, paymentSplits, cashEntries, timezone };
}

function getExecutiveReportDataFromDemo(options?: {
  scopeStaffId?: string | null;
  fromDate?: string | null;
  toDate?: string | null;
}): ExecutiveReportData {
  const db = getSnapshot();
  const scopeStaffId = options?.scopeStaffId?.trim() || null;
  const bookings = scopeStaffId
    ? db.bookings.filter((b) => b.staffId === scopeStaffId)
    : [...db.bookings];
  const bookingIds = new Set(bookings.map((b) => b.id));
  const staff = scopeStaffId
    ? db.staff.filter((s) => s.id === scopeStaffId)
    : [...db.staff];
  const schedules = scopeStaffId
    ? db.schedules.filter((sc) => sc.staffId === scopeStaffId)
    : [...db.schedules];
  const reviews = scopeStaffId
    ? db.reviews.filter(
        (r) =>
          r.staffId === scopeStaffId ||
          (r.staffId === null && bookingIds.has(r.bookingId)),
      )
    : [...db.reviews];
  const allPaymentSplits = db.paymentSplits ?? [];
  const paymentSplits = scopeStaffId
    ? allPaymentSplits.filter((ps) => bookingIds.has(ps.bookingId))
    : [...allPaymentSplits];
  const allCashEntries = db.cashEntries ?? [];
  const cashEntries = scopeStaffId
    ? allCashEntries.filter(
        (entry) =>
          entry.staffId === scopeStaffId ||
          (entry.bookingId !== null && bookingIds.has(entry.bookingId)),
      )
    : [...allCashEntries];
  return {
    settings: {
      timezone: db.settings.timezone || 'America/Mexico_City',
      currency: db.settings.currency,
    },
    bookings,
    services: [...db.services],
    staff,
    schedules,
    reviews,
    paymentSplits,
    cashEntries,
    funnelEvents: scopeStaffId ? [] : [...(db.funnelEvents ?? [])],
  };
}

export function getBookingByToken(token: string): BookingWithRelations | null {
  const db = getSnapshot();
  const found = db.bookings.find((b) => b.manageToken === token);
  return found ? hydrateBooking(db, found) : null;
}

function getManageBookingReadBundleFromDemo(token: string): ManageBookingReadBundle | null {
  const db = getSnapshot();
  const raw = db.bookings.find((b) => b.manageToken === token);
  if (!raw) return null;
  const booking = hydrateBooking(db, raw);
  const extraIds = Array.from(
    new Set(
      (booking.extraServiceIds ?? [])
        .map((id) => id.trim())
        .filter((id) => id.length > 0 && id !== booking.serviceId),
    ),
  );
  const extraIdSet = new Set(extraIds);
  const extraServices =
    extraIdSet.size > 0
      ? db.services.filter((srv) => extraIdSet.has(srv.id))
      : [];
  return {
    booking,
    settings: db.settings,
    extraServices,
    loyaltySummary: computeClientLoyaltySummaryFromDb(db, booking.clientId),
  };
}

export async function recordAuditEvent(params: {
  actor: AuditActor;
  action: AuditAction;
  entityType: string;
  entityId: string;
  metadata?: Record<string, string | number | boolean | null>;
}): Promise<AuditLogEntry> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().writeAuditLog({
      actorId: params.actor.id,
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId,
      metadata: params.metadata,
    });
  }
  return withWriteLock((db) => appendAuditLog(db, params));
}

interface ExtendedQueryAvailabilityInput extends QueryAvailabilityInput {
  extraServiceIds?: string[];
}

interface ExtendedCreateBookingAtomicInput extends CreateBookingAtomicInput {
  extraServiceIds?: string[];
  clientInstagram?: string | null;
  proofDeliveryMethod?: 'web_upload' | 'web_link' | 'instagram_dm' | 'none';
  customDurationMinutes?: number | null;
  customPriceCents?: number | null;
  internalNotes?: string | null;
  notifyEmail?: boolean;
  notifyWhatsapp?: boolean;
  privacyConsentAccepted?: boolean;
  marketingOptIn?: boolean;
  enforceMaxActiveBookings?: boolean;
  recurrenceSeriesId?: string | null;
  recurrenceIndex?: number;
  recurrenceTotal?: number;
  actor?: AuditActor;
}

export function queryAvailability(params: ExtendedQueryAvailabilityInput) {
  const db = getSnapshot();
  const service = db.services.find((s) => s.id === params.serviceId);
  if (!service) {
    throw new PolicyError('SERVICE_NOT_FOUND', 'Servicio no encontrado.');
  }
  const extraServices = resolveExtraServices(db, service.id, params.extraServiceIds);
  const addons = db.addons.filter((a) => params.addonIds.includes(a.id) && a.isActive);
  const requiredServiceIds = [service.id, ...extraServices.map((s) => s.id)];
  const eligibleStaff = db.staff.filter((st) =>
    isStaffEligibleForAllServices(st, requiredServiceIds),
  );
  const effectiveSlotHolds = [
    ...db.slotHolds,
    ...buildWaitlistOfferSlotHolds(
      db.waitlist,
      db.services,
      Date.now(),
      params.waitlistOfferToken,
    ),
  ];

  const summary = getAvailabilityForRange(
    {
      settings: db.settings,
      service,
      extraServices,
      addons,
      staffMembers: eligibleStaff,
      schedules: db.schedules,
      dateOverrides: db.dateOverrides,
      recurringBlocks: db.recurringBlocks ?? [],
      bookings: db.bookings,
      slotHolds: effectiveSlotHolds,
      calendarConnections: db.calendarConnections,
      callerSessionToken: params.sessionToken,
      ignoreBookingId: params.ignoreBookingId,
    },
    params.startDate,
    Math.min(Math.max(params.days, 1), 45),
    params.staffId || null,
  );

  const totals = computeServiceTotals(service, addons, extraServices);
  return {
    service,
    extraServices,
    addons,
    totals,
    activeStaffCount: eligibleStaff.length,
    days: summary,
  };
}

function computeQuickSearchAvailability(
  db: Readonly<DemoDatabase>,
  params: {
    serviceId: string;
    extraServiceIds?: string[];
    addonIds: string[];
    staffId?: string | null;
    startDate: string;
    days: number;
    limit?: number;
    sessionToken?: string | null;
    waitlistOfferToken?: string | null;
  },
) {
  const service = db.services.find((s) => s.id === params.serviceId && s.isActive);
  if (!service) {
    throw new PolicyError('SERVICE_NOT_FOUND', 'Servicio no encontrado.');
  }
  const extraServices = resolveExtraServices(db, service.id, params.extraServiceIds);
  const addons = db.addons.filter((a) => params.addonIds.includes(a.id) && a.isActive);
  const requiredServiceIds = [service.id, ...extraServices.map((s) => s.id)];
  const eligibleStaff = db.staff.filter((st) =>
    isStaffEligibleForAllServices(st, requiredServiceIds),
  );
  const effectiveSlotHolds = [
    ...db.slotHolds,
    ...buildWaitlistOfferSlotHolds(
      db.waitlist,
      db.services,
      Date.now(),
      params.waitlistOfferToken,
    ),
  ];

  const slots = findEarliestAvailableSlots(
    {
      settings: db.settings,
      service,
      extraServices,
      addons,
      staffMembers: eligibleStaff,
      schedules: db.schedules,
      dateOverrides: db.dateOverrides,
      recurringBlocks: db.recurringBlocks ?? [],
      bookings: db.bookings,
      slotHolds: effectiveSlotHolds,
      calendarConnections: db.calendarConnections,
      callerSessionToken: params.sessionToken,
    },
    params.startDate,
    Math.min(Math.max(params.days, 1), 45),
    Math.min(Math.max(params.limit ?? 12, 1), 30),
    params.staffId || null,
  );

  const totals = computeServiceTotals(service, addons, extraServices);
  return {
    service,
    extraServices,
    addons,
    totals,
    slots,
  };
}

export function quickSearchAvailability(params: {
  serviceId: string;
  extraServiceIds?: string[];
  addonIds: string[];
  staffId?: string | null;
  startDate: string;
  days: number;
  limit?: number;
  sessionToken?: string | null;
  waitlistOfferToken?: string | null;
}) {
  return computeQuickSearchAvailability(getSnapshot(), params);
}

export async function quickSearchAvailabilityAsync(
  params: QuickSearchAvailabilityInput,
) {
  return getRepository().quickSearchAvailability(params);
}

export async function queryAvailabilityWithExtras(
  params: ExtendedQueryAvailabilityInput,
) {
  const repo = getRepository();
  if (isSupabaseEnabled()) {
    return repo.queryAvailability(params);
  }
  return queryAvailability(params);
}

function validateCouponInDb(
  db: DemoDatabase,
  code: string,
  subtotalCents: number,
  clientId?: string | null,
) {
  const normalized = code.trim().toUpperCase();
  const coupon = db.coupons.find((c) => c.code.toUpperCase() === normalized && c.isActive);
  if (!coupon) {
    return { valid: false as const, error: 'Código no válido o inactivo.' };
  }
  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < Date.now()) {
    return { valid: false as const, error: 'Este código ya expiró.' };
  }
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
    return { valid: false as const, error: 'Este código alcanzó su límite de usos.' };
  }
  if (subtotalCents < coupon.minSubtotalCents) {
    return {
      valid: false as const,
      error: `Monto mínimo requerido: $${(coupon.minSubtotalCents / 100).toFixed(0)} MXN.`,
    };
  }

  if (coupon.kind === 'coupon' && clientId) {
    const hasActiveRedemption = (db.couponRedemptions ?? []).some(
      (r) =>
        r.couponId === coupon.id &&
        r.clientId === clientId &&
        r.status === 'active',
    );
    if (hasActiveRedemption) {
      return {
        valid: false as const,
        error: 'Ya usaste este cupón en una cita activa.',
      };
    }
  }

  let discountCents = 0;
  if (coupon.kind === 'gift_card') {
    const balance = getEffectiveGiftCardBalance(db, coupon);
    if (balance <= 0) {
      return { valid: false as const, error: 'Esta tarjeta de regalo ya no tiene saldo disponible.' };
    }
    discountCents = Math.min(subtotalCents, balance);
  } else if (coupon.discountType === 'percent') {
    discountCents = Math.round((subtotalCents * coupon.discountValue) / 100);
  } else {
    discountCents = Math.min(subtotalCents, coupon.discountValue);
  }

  return { valid: true as const, coupon, discountCents };
}

export function validateCouponCode(
  code: string,
  subtotalCents: number,
  clientId?: string | null,
) {
  const db = getSnapshot();
  return validateCouponInDb(db, code, subtotalCents, clientId);
}

interface ExtendedCreateSlotHoldInput extends CreateSlotHoldInput {
  extraServiceIds?: string[];
}

export async function createOrRefreshSlotHold(
  params: ExtendedCreateSlotHoldInput,
): Promise<SlotHoldResult> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().createOrRefreshSlotHold(params);
  }
  const created = await withWriteLock((db) => {
    const service = db.services.find((s) => s.id === params.serviceId);
    if (!service || !service.isActive) {
      throw new PolicyError('SERVICE_NOT_FOUND', 'Servicio no encontrado.');
    }

    const extraServices = resolveExtraServices(db, service.id, params.extraServiceIds);
    const requiredServiceIds = [service.id, ...extraServices.map((s) => s.id)];
    const addons = db.addons.filter((a) => params.addonIds.includes(a.id) && a.isActive);
    const now = new Date();
    const { slot } = resolveBookableSlotOrThrow({
      db,
      service,
      extraServices,
      requiredServiceIds,
      addons,
      startAt: params.startAt,
      staffId: params.staffId,
      now,
      ignoreHoldSessionToken: params.sessionToken,
      waitlistOfferToken: params.waitlistOfferToken ?? null,
      conflictMessage: 'Ese horario acaba de ser apartado hace unos segundos.',
    });

    db.slotHolds = db.slotHolds.filter((h) => h.sessionToken !== params.sessionToken);

    const holdMinutes = db.settings.slotHoldMinutes || 5;
    const hold: SlotHold = {
      id: generateId('hold'),
      staffId: slot.staffId,
      serviceId: params.serviceId,
      sessionToken: params.sessionToken,
      startAt: slot.occupiedStartAt,
      endAt: slot.occupiedEndAt,
      expiresAt: new Date(now.getTime() + holdMinutes * 60_000).toISOString(),
      createdAt: now.toISOString(),
    };
    db.slotHolds.push(hold);
    return { hold: { ...hold, holdId: hold.id }, staffId: slot.staffId, startAt: slot.startAt };
  });

  await dispatchOutboxEvent({
    type: 'Realtime',
    eventType: 'hold_changed',
    payload: { staffId: created.staffId, startAt: created.startAt },
  });
  return created.hold;
}

export async function createOrRefreshSlotHoldWithExtras(
  params: ExtendedCreateSlotHoldInput,
): Promise<SlotHoldResult> {
  const repo = getRepository();
  if (isSupabaseEnabled()) {
    return repo.createOrRefreshSlotHold(params);
  }
  return createOrRefreshSlotHold(params);
}

export async function releaseSlotHold(sessionToken: string): Promise<void> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().releaseSlotHold(sessionToken);
  }
  const released = await withWriteLock((db) => {
    const before = db.slotHolds.length;
    db.slotHolds = db.slotHolds.filter((h) => h.sessionToken !== sessionToken);
    return db.slotHolds.length !== before;
  });
  if (released) {
    await dispatchOutboxEvent({
      type: 'Realtime',
      eventType: 'hold_changed',
    });
  }
}

export async function createBookingAtomic(
  params: ExtendedCreateBookingAtomicInput,
): Promise<BookingWithRelations> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().createBookingAtomic(params);
  }
  const normalizedInstagram = normalizeInstagramHandle(params.clientInstagram);
  const allowInternalMediaPath = params.source !== 'web';
  const validatedInspo = validateBookingMediaField(
    params.inspoPhotoUrl,
    'inspo',
    allowInternalMediaPath,
  );
  const validatedProof = validateBookingMediaField(
    params.paymentProofUrl,
    'proofs',
    allowInternalMediaPath,
  );
  const initialInspoPhotoUrl =
    validatedInspo.kind === 'url' ? validatedInspo.url : null;
  const initialPaymentProofUrl =
    validatedProof.kind === 'url' ? validatedProof.url : null;
  const resolvedProofDeliveryMethod =
    params.proofDeliveryMethod ??
    (validatedProof.kind === 'data_url'
      ? 'web_upload'
      : validatedProof.kind === 'url'
        ? validatedProof.url.startsWith('https://')
          ? 'web_link'
          : 'web_upload'
        : 'none');

  const committed = await withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);

    const phoneE164 = normalizePhoneE164(params.clientPhone);

    if (params.idempotencyKey) {
      const existing = db.bookings.find(
        (b) => b.idempotencyKey === params.idempotencyKey,
      );
      if (existing) {
        const hydratedExisting = hydrateBooking(db, existing);
        const sameService = hydratedExisting.serviceId === params.serviceId;
        const sameStart =
          Date.parse(hydratedExisting.startAt) === Date.parse(params.startAt);
        const sameClient = phonesMatchE164(
          hydratedExisting.client.phoneE164,
          phoneE164,
        );
        if (!sameService || !sameStart || !sameClient) {
          throw new PolicyError(
            'IDEMPOTENCY_CONFLICT',
            'La clave de confirmación ya corresponde a otra cita. Actualiza la página e intenta de nuevo.',
          );
        }
        return {
          hydrated: hydratedExisting,
          outboxEvents: [] as OutboxEventInput[],
          isReplay: true,
          bookingId: existing.id,
          clientId: existing.clientId,
        };
      }
    }

    if (params.couponCode?.trim() && params.redeemClientPackageId?.trim()) {
      throw new PolicyError(
        'DISCOUNT_STACKING_NOT_ALLOWED',
        'No es posible combinar un cupón o tarjeta de regalo con un paquete de sesiones en la misma cita.',
      );
    }

    const service = db.services.find((s) => s.id === params.serviceId);
    if (!service || !service.isActive) {
      throw new PolicyError('SERVICE_NOT_FOUND', 'El servicio seleccionado no está disponible.');
    }

    const extraServices = resolveExtraServices(db, service.id, params.extraServiceIds);
    const addons = db.addons.filter((a) => params.addonIds.includes(a.id) && a.isActive);
    const computedTotals = computeServiceTotals(service, addons, extraServices);
    const customDuration =
      typeof params.customDurationMinutes === 'number' && params.customDurationMinutes > 0
        ? params.customDurationMinutes
        : null;
    const hasCustomDuration = customDuration !== null;
    const totalDurationMinutes = customDuration ?? computedTotals.totalDurationMinutes;
    const subtotalCents =
      typeof params.customPriceCents === 'number' && params.customPriceCents >= 0
        ? params.customPriceCents
        : computedTotals.subtotalCents;

    const now = new Date();
    const nowIso = now.toISOString();
    const existingClient = db.clients.find((c) => phonesMatchE164(c.phoneE164, phoneE164));
    const callerOwnsClient =
      params.source === 'manual' ||
      params.source === 'walk_in' ||
      Boolean(
        params.authenticatedClientPhoneE164 &&
          phonesMatchE164(params.authenticatedClientPhoneE164, phoneE164),
      );

    if (params.enforceMaxActiveBookings && existingClient) {
      const maxActive = db.settings.maxActiveBookingsPerClient ?? 3;
      const activeFutureBookings = db.bookings
        .filter(
          (b) =>
            b.clientId === existingClient.id &&
            isActiveBookingStatus(b.status) &&
            new Date(b.endAt).getTime() > now.getTime(),
        )
        .toSorted((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());
      if (activeFutureBookings.length >= maxActive) {
        const activeBookings: ActiveBookingRecoveryItem[] = callerOwnsClient
          ? activeFutureBookings.map((b) => {
              const svc = db.services.find((s) => s.id === b.serviceId);
              const st = db.staff.find((s) => s.id === b.staffId);
              return {
                bookingCode: b.bookingCode,
                serviceName: svc?.name ?? 'Servicio',
                staffName: st?.name ?? 'Profesional',
                startAt: b.startAt,
                manageUrl: `/cita/${b.manageToken}`,
              };
            })
          : [];
        const limitMessage = callerOwnsClient
          ? `Ya cuentas con ${activeFutureBookings.length} citas activas (límite máximo: ${maxActive}). Cancela o reagenda una cita existente antes de agendar otra.`
          : `Ya cuentas con ${activeFutureBookings.length} citas activas (límite máximo: ${maxActive}). Verifica tu WhatsApp en "Mis citas" para reprogramar o cancelar una cita existente.`;
        throw new MaxActiveBookingsError(limitMessage, activeBookings);
      }
    }

    const requiredServiceIds = [service.id, ...extraServices.map((s) => s.id)];
    const serviceForSlot: Service = hasCustomDuration
      ? {
          ...service,
          durationMinutes: totalDurationMinutes,
          bufferBeforeMinutes: computedTotals.bufferBeforeMinutes,
          bufferAfterMinutes: computedTotals.bufferAfterMinutes,
        }
      : service;
    const extraServicesForSlot = hasCustomDuration ? [] : extraServices;
    const addonsForSlot = hasCustomDuration ? [] : addons;

    const { slot, staff: chosenStaff } = resolveBookableSlotOrThrow({
      db,
      service: serviceForSlot,
      extraServices: extraServicesForSlot,
      requiredServiceIds,
      addons: addonsForSlot,
      startAt: params.startAt,
      staffId: params.staffId,
      now,
      ignoreHoldSessionToken: params.sessionToken ?? undefined,
      waitlistOfferToken: params.waitlistOfferToken ?? null,
      conflictMessage:
        'Ese horario acaba de ser reservado hace unos segundos. Elige uno de los horarios más cercanos sin perder tus datos.',
    });

    if (params.holdId) {
      const matchingHold = db.slotHolds.find((h) => h.id === params.holdId);
      const slotOccStartMs = new Date(slot.occupiedStartAt).getTime();
      const slotOccEndMs = new Date(slot.occupiedEndAt).getTime();
      const holdMatches =
        Boolean(matchingHold) &&
        Boolean(params.sessionToken) &&
        matchingHold?.sessionToken === params.sessionToken &&
        matchingHold?.staffId === chosenStaff.id &&
        new Date(matchingHold.expiresAt).getTime() > now.getTime() &&
        new Date(matchingHold.startAt).getTime() <= slotOccStartMs &&
        new Date(matchingHold.endAt).getTime() >= slotOccEndMs;

      if (!holdMatches) {
        const ctx = buildAvailabilityContext(db, serviceForSlot, addonsForSlot, {
          extraServices: extraServicesForSlot,
          now,
          callerSessionToken: params.sessionToken ?? null,
          waitlistOfferToken: params.waitlistOfferToken ?? null,
        });
        const suggestions = findNearestAvailableSlots(
          ctx,
          params.startAt,
          chosenStaff.id,
          3,
        );
        throw new SlotConflictError(
          'El apartado de este horario expiró o pertenece a otra sesión. Elige uno de los horarios disponibles.',
          suggestions,
        );
      }
    }

    const conn = db.calendarConnections.find(
      (c) => c.staffId === chosenStaff.id && c.isConnected,
    );

    let discountCents = 0;
    let appliedCoupon: Coupon | null = null;
    if (params.couponCode?.trim()) {
      const check = validateCouponInDb(
        db,
        params.couponCode,
        subtotalCents,
        existingClient?.id ?? null,
      );
      if (!check.valid) {
        throw new PolicyError('COUPON_INVALID', check.error);
      }
      discountCents = check.discountCents;
      appliedCoupon = check.coupon;
    }

    let redeemedPackage: ClientPackage | null = null;
    const requestedPackageId = params.redeemClientPackageId?.trim() || '';
    if (requestedPackageId) {
      if (
        !params.authenticatedClientPhoneE164 ||
        !phonesMatchE164(params.authenticatedClientPhoneE164, phoneE164)
      ) {
        throw new PolicyError(
          'PACKAGE_AUTH_REQUIRED',
          'Inicia sesión con tu WhatsApp para usar sesiones de tu paquete.',
        );
      }
      if (!existingClient) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'No encontramos un paquete activo asociado a tu cuenta.',
        );
      }
      const pkgCandidate = cols.clientPackages.find(
        (p) => p.id === requestedPackageId && p.clientId === existingClient.id,
      );
      if (!pkgCandidate) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'Paquete de sesiones no encontrado en tu cuenta.',
        );
      }
      if (pkgCandidate.serviceId !== service.id) {
        throw new PolicyError(
          'PACKAGE_SERVICE_MISMATCH',
          'Este paquete solo aplica para su servicio incluido.',
        );
      }
      if (!canRedeemPackageSession(pkgCandidate, now.getTime())) {
        throw new PolicyError(
          'PACKAGE_NOT_REDEEMABLE',
          'Este paquete ya no tiene sesiones disponibles o expiró.',
        );
      }
      redeemedPackage = pkgCandidate;
      const packageDiscountCents = Math.max(
        0,
        Math.min(subtotalCents - discountCents, service.priceCents),
      );
      discountCents += packageDiscountCents;
    }

    let client = existingClient;
    if (!client) {
      client = {
        id: generateId('cli'),
        fullName: params.clientName.trim(),
        phoneE164,
        email: params.clientEmail?.trim() || null,
        ...(normalizedInstagram ? { instagramHandle: normalizedInstagram } : {}),
        birthday: params.clientBirthday || null,
        notes: '',
        noShowCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.clients.push(client);
    } else {
      if (callerOwnsClient) {
        client.fullName = params.clientName.trim() || client.fullName;
        if (params.clientEmail?.trim()) client.email = params.clientEmail.trim();
        if (normalizedInstagram) client.instagramHandle = normalizedInstagram;
        if (params.clientBirthday) client.birthday = params.clientBirthday;
      } else {
        if (!client.email && params.clientEmail?.trim()) {
          client.email = params.clientEmail.trim();
        }
        if (!client.instagramHandle && normalizedInstagram) {
          client.instagramHandle = normalizedInstagram;
        }
        if (!client.birthday && params.clientBirthday) {
          client.birthday = params.clientBirthday;
        }
      }
      client.updatedAt = nowIso;
    }

    const totalPriceCents = Math.max(0, subtotalCents - discountCents);
    const { depositAmountCents, status, noShowPolicy } =
      resolveInitialBookingPolicy({
        paymentMode: db.settings.paymentMode,
        settingsDepositAmountCents: db.settings.depositAmountCents,
        noShowDepositThreshold: db.settings.noShowDepositThreshold,
        service,
        extraServices,
        clientNoShowCount: client.noShowCount,
        hasRedeemedPackage: Boolean(redeemedPackage),
        totalPriceCents,
        forceConfirmed: params.forceConfirmed,
      });
    const bookingCode = generateBookingCode();
    const manageToken = crypto.randomBytes(12).toString('hex');
    const resolvedInstagram = normalizedInstagram ?? client.instagramHandle;

    const booking: Booking = {
      id: generateId('bk'),
      bookingCode,
      manageToken,
      idempotencyKey: params.idempotencyKey || null,
      serviceId: service.id,
      extraServiceIds: extraServices.map((s) => s.id),
      staffId: chosenStaff.id,
      clientId: client.id,
      ...(resolvedInstagram ? { clientInstagram: resolvedInstagram } : {}),
      startAt: slot.startAt,
      endAt: slot.endAt,
      occupiedStartAt: slot.occupiedStartAt,
      occupiedEndAt: slot.occupiedEndAt,
      totalDurationMinutes,
      ...(hasCustomDuration ? { customDurationMinutes: totalDurationMinutes } : {}),
      subtotalCents,
      discountCents,
      totalPriceCents,
      ...(typeof params.customPriceCents === 'number'
        ? { customPriceCents: params.customPriceCents }
        : {}),
      depositAmountCents,
      couponCode: appliedCoupon ? appliedCoupon.code : null,
      status,
      source: params.source ?? 'web',
      clientNotes: params.clientNotes?.trim() || '',
      internalNotes: params.internalNotes?.trim() || '',
      inspoPhotoUrl: initialInspoPhotoUrl,
      paymentProofUrl: initialPaymentProofUrl,
      proofDeliveryMethod: resolvedProofDeliveryMethod,
      attendanceStatus: 'pending',
      ...(sanitizeUtmToken(params.utmSource)
        ? { utmSource: sanitizeUtmToken(params.utmSource) }
        : {}),
      ...(sanitizeUtmToken(params.utmMedium)
        ? { utmMedium: sanitizeUtmToken(params.utmMedium) }
        : {}),
      ...(sanitizeUtmToken(params.utmCampaign)
        ? { utmCampaign: sanitizeUtmToken(params.utmCampaign) }
        : {}),
      googleEventId: null,
      cancellationReason: null,
      rescheduledFromId: null,
      ...(redeemedPackage ? { packageRedemptionId: redeemedPackage.id } : {}),
      ...(params.recurrenceSeriesId
        ? { recurrenceSeriesId: params.recurrenceSeriesId }
        : {}),
      ...(typeof params.recurrenceIndex === 'number'
        ? { recurrenceIndex: params.recurrenceIndex }
        : {}),
      ...(typeof params.recurrenceTotal === 'number'
        ? { recurrenceTotal: params.recurrenceTotal }
        : {}),
      ...(noShowPolicy.requiresMandatoryDeposit ? { noShowPolicyEnforced: true } : {}),
      addons: addons.map((a) => ({
        addonId: a.id,
        name: a.name,
        extraMinutes: a.extraMinutes,
        extraPriceCents: a.extraPriceCents,
      })),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    db.bookings.push(booking);

    if (redeemedPackage) {
      redeemedPackage.usedSessions += 1;
      redeemedPackage.redeemedBookingIds = [
        ...(redeemedPackage.redeemedBookingIds ?? []),
        booking.id,
      ];
      if (redeemedPackage.usedSessions >= redeemedPackage.totalSessions) {
        redeemedPackage.status = 'exhausted';
      }
    }

    linkMediaAssetToBookingInLock(
      db,
      initialInspoPhotoUrl,
      'inspo',
      booking.id,
      client.id,
      nowIso,
    );
    linkMediaAssetToBookingInLock(
      db,
      initialPaymentProofUrl,
      'proofs',
      booking.id,
      client.id,
      nowIso,
    );

    if (appliedCoupon) {
      cols.couponRedemptions.unshift({
        id: generateId('cred'),
        couponId: appliedCoupon.id,
        bookingId: booking.id,
        clientId: client.id,
        amountCents: discountCents,
        status: 'active',
        createdAt: nowIso,
        releasedAt: null,
      });
      appliedCoupon.usedCount += 1;
      if (appliedCoupon.kind === 'gift_card') {
        appliedCoupon.remainingBalanceCents = getEffectiveGiftCardBalance(
          db,
          appliedCoupon,
        );
      }
    }

    if (params.privacyConsentAccepted) {
      cols.consents.unshift({
        id: generateId('cns'),
        clientId: client.id,
        bookingId: booking.id,
        policyVersion: db.settings.privacyPolicyVersion || '2026-11',
        acceptedAt: nowIso,
        marketingOptIn: Boolean(params.marketingOptIn),
      });
    }

    if (typeof params.customPriceCents === 'number' && params.actor) {
      appendAuditLog(db, {
        actor: params.actor,
        action: 'booking_price_override',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          bookingCode: booking.bookingCode,
          computedSubtotalCents: computedTotals.subtotalCents,
          customPriceCents: params.customPriceCents,
        },
      });
    }

    if (params.holdId || params.sessionToken) {
      db.slotHolds = db.slotHolds.filter(
        (h) =>
          (params.holdId ? h.id !== params.holdId : true) &&
          (params.sessionToken ? h.sessionToken !== params.sessionToken : true),
      );
    }

    if (params.waitlistOfferToken?.trim()) {
      const token = params.waitlistOfferToken.trim();
      const matchedOffer = db.waitlist.find(
        (entry) =>
          entry.priorityOfferToken === token &&
          entry.status === 'notified',
      );
      if (matchedOffer) {
        matchedOffer.status = 'booked';
      }
    }

    const hydrated = hydrateBooking(db, booking);
    const bookingId = booking.id;
    const settingsSnapshot = { ...db.settings };
    const workflowsSnapshot = db.workflows.map((wf) => ({
      ...wf,
      channels: wf.channels.filter((ch) => {
        if (ch === 'email' && params.notifyEmail === false) return false;
        if (ch === 'whatsapp' && params.notifyWhatsapp === false) return false;
        return true;
      }),
    }));

    const outboxEvents: OutboxEventInput[] = [
      {
        type: 'SyncCalendar',
        booking: hydrated,
        connection: conn ? { ...conn } : undefined,
        settings: settingsSnapshot,
        action: 'create',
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
        trigger: 'booking_created',
        adminUsers: [...db.adminUsers],
        onLogs: async (logs) => {
          await withWriteLock((liveDb) => {
            liveDb.notifications.unshift(...logs);
          });
        },
      },
      {
        type: 'Realtime',
        eventType: 'slot_changed',
        payload: {
          staffId: booking.staffId,
          startAt: booking.startAt,
        },
      },
    ];

    return {
      hydrated,
      outboxEvents,
      isReplay: false,
      bookingId: booking.id,
      clientId: client.id,
    };
  });

  if (
    !committed.isReplay &&
    (validatedInspo.kind === 'data_url' || validatedProof.kind === 'data_url')
  ) {
    const uploadedPaths: string[] = [];
    let uploadedInspoUrl: string | null = null;
    let uploadedProofUrl: string | null = null;
    try {
      if (validatedInspo.kind === 'data_url') {
        uploadedInspoUrl = await persistBookingMediaField(
          validatedInspo.dataUrl,
          'inspo',
          { bookingId: committed.bookingId, clientId: committed.clientId },
        );
        const storagePath = uploadedInspoUrl
          ? normalizeMediaStoragePath(uploadedInspoUrl)
          : null;
        if (storagePath) uploadedPaths.push(storagePath);
      }
      if (validatedProof.kind === 'data_url') {
        uploadedProofUrl = await persistBookingMediaField(
          validatedProof.dataUrl,
          'proofs',
          { bookingId: committed.bookingId, clientId: committed.clientId },
        );
        const storagePath = uploadedProofUrl
          ? normalizeMediaStoragePath(uploadedProofUrl)
          : null;
        if (storagePath) uploadedPaths.push(storagePath);
      }
    } catch (err) {
      for (const storagePath of uploadedPaths) {
        await deleteStoredMedia(storagePath).catch(() => {});
      }
      throw err;
    }

    await withWriteLock((liveDb) => {
      const target = liveDb.bookings.find((b) => b.id === committed.bookingId);
      if (!target) return;
      if (uploadedInspoUrl) target.inspoPhotoUrl = uploadedInspoUrl;
      if (uploadedProofUrl) target.paymentProofUrl = uploadedProofUrl;
    });
    if (uploadedInspoUrl) committed.hydrated.inspoPhotoUrl = uploadedInspoUrl;
    if (uploadedProofUrl) committed.hydrated.paymentProofUrl = uploadedProofUrl;
  }

  await dispatchPostCommitOutbox(committed.outboxEvents);
  return committed.hydrated;
}

export async function createBookingWithExtras(
  params: ExtendedCreateBookingAtomicInput,
): Promise<BookingWithRelations> {
  const repo = getRepository();
  if (isSupabaseEnabled()) {
    return repo.createBookingAtomic(params);
  }
  return createBookingAtomic(params);
}

export async function updateBookingStatus(params: {
  bookingId: string;
  status: BookingStatus;
  cancellationReason?: string;
  internalNotes?: string;
  paymentMethod?: PaymentMethod;
  tipCents?: number;
  recordedBy?: string;
  actor?: AuditActor;
  skipDepositEntries?: boolean;
  skipRecordCash?: boolean;
}): Promise<BookingWithRelations> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateBookingStatus(params);
  }
  const committed = await withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');

    const isPast = new Date(booking.endAt).getTime() < Date.now();
    const pastLockActive = db.settings.lockPastBookings !== false;
    if (pastLockActive && isPast && params.actor && params.actor.role !== 'owner') {
      throw new PolicyError(
        'PAST_BOOKING_LOCKED',
        'Las citas pasadas están bloqueadas; solo la Dueña puede modificarlas.',
      );
    }

    const prevStatus = booking.status;
    const transition = transitionBookingStatus(booking, params.status);
    if (!transition.ok) {
      throw new PolicyError(transition.code, transition.message);
    }

    const nowIso = new Date().toISOString();
    booking.status = transition.nextStatus;
    if (params.cancellationReason !== undefined) {
      booking.cancellationReason = params.cancellationReason;
    }
    if (params.internalNotes !== undefined) {
      booking.internalNotes = params.internalNotes;
    }
    booking.updatedAt = nowIso;

    if (pastLockActive && isPast && params.actor && params.actor.role === 'owner') {
      appendAuditLog(db, {
        actor: params.actor,
        action: 'past_booking_override',
        entityType: 'booking',
        entityId: booking.id,
        metadata: {
          bookingCode: booking.bookingCode,
          fromStatus: prevStatus,
          toStatus: transition.nextStatus,
        },
      });
    }

    if (
      (prevStatus === 'pending_confirmation' || prevStatus === 'pending_payment') &&
      transition.nextStatus === 'confirmed'
    ) {
      booking.confirmedVia = booking.confirmedVia ?? 'manual';
      if (!params.skipDepositEntries && booking.depositAmountCents > 0) {
        if (!cols.paymentSplits.some((s) => s.bookingId === booking.id)) {
          cols.paymentSplits.push({
            id: generateId('ps'),
            bookingId: booking.id,
            method: 'transfer',
            amountCents: booking.depositAmountCents,
            tipCents: 0,
            tipStaffId: null,
            reference: 'Anticipo SPEI aprobado',
            createdAt: nowIso,
          });
        }
        if (
          !db.cashEntries.some(
            (e) => e.bookingId === booking.id && e.entryType === 'deposit',
          )
        ) {
          const clientName =
            db.clients.find((c) => c.id === booking.clientId)?.fullName ?? 'Clienta';
          db.cashEntries.unshift({
            id: generateId('cash'),
            bookingId: booking.id,
            staffId: booking.staffId,
            entryType: 'deposit',
            description: `Anticipo SPEI ${booking.bookingCode} — ${clientName}`,
            amountCents: booking.depositAmountCents,
            tipCents: 0,
            commissionCents: 0,
            paymentMethod: 'transfer',
            occurredAt: nowIso,
            recordedBy: params.recordedBy ?? params.actor?.fullName ?? 'Admin',
          });
        }
      }
      if (params.actor) {
        appendAuditLog(db, {
          actor: params.actor,
          action: 'deposit_approved',
          entityType: 'booking',
          entityId: booking.id,
          metadata: {
            bookingCode: booking.bookingCode,
            depositAmountCents: booking.depositAmountCents,
          },
        });
      }
    }

    if (transition.nextStatus === 'canceled') {
      releaseBookingPackageSessionInLock(db, booking);
      if (params.actor) {
        appendAuditLog(db, {
          actor: params.actor,
          action: 'booking_canceled',
          entityType: 'booking',
          entityId: booking.id,
          metadata: {
            bookingCode: booking.bookingCode,
            reason: booking.cancellationReason,
          },
        });
      }
    }

    const waitlistOffer =
      transition.nextStatus === 'canceled'
        ? assignWaitlistPriorityOfferInLock(db, booking)
        : null;

    if (transition.nextStatus === 'completed') {
      awardLoyaltyStampInLock(db, booking);
    }

    const hydrated = hydrateBooking(db, booking);
    const effectiveTransitionEffects = params.skipRecordCash
      ? transition.effects.filter((effect) => effect.type !== 'RecordCash')
      : transition.effects;
    const outboxEvents = applyInLockTransitionEffects(
      db,
      booking,
      hydrated,
      effectiveTransitionEffects,
      {
        paymentMethod: params.paymentMethod,
        tipCents: params.tipCents,
        recordedBy: params.recordedBy,
      },
    );
    outboxEvents.push({
      type: 'Realtime',
      eventType: 'slot_changed',
      payload: { staffId: booking.staffId, startAt: booking.startAt },
    });

    return { hydrated, outboxEvents, waitlistOffer };
  });

  await dispatchPostCommitOutbox(committed.outboxEvents);
  if (committed.waitlistOffer) {
    await dispatchWaitlistPriorityOffer(committed.waitlistOffer);
  }
  return committed.hydrated;
}

export async function updateSalonSettings(
  patch: Partial<Omit<SalonSettings, 'landingContent'>> & {
    landingContent?: Partial<SalonSettings['landingContent']>;
  },
): Promise<SalonSettings> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateSalonSettings(patch);
  }
  return withWriteLock((db) => {
    const existingHash = db.settings.ownerPinHash ?? null;
    const nextHash =
      patch.ownerPinHash !== undefined ? patch.ownerPinHash : existingHash;
    const merged: SalonSettings = {
      ...db.settings,
      ...patch,
      landingContent: patch.landingContent
        ? {
            ...db.settings.landingContent,
            ...patch.landingContent,
            ...(patch.landingContent.sections !== undefined
              ? {
                  sections: {
                    ...db.settings.landingContent.sections,
                    ...patch.landingContent.sections,
                  },
                }
              : {}),
          }
        : db.settings.landingContent,
      updatedAt: new Date().toISOString(),
    };
    db.settings = applySafeSettingsShape(merged, nextHash);
    publishRealtimeEvent('settings_updated');
    return db.settings;
  });
}

export function verifyStoredOwnerPin(pin: string | null | undefined): {
  required: boolean;
  valid: boolean;
} {
  const db = readDbFromDisk();
  const storedHash = db.settings.ownerPinHash ?? null;
  const required = Boolean(db.settings.ownerPinEnabled && storedHash);
  if (!required) {
    return { required: false, valid: true };
  }
  if (!pin || !pin.trim()) {
    return { required: true, valid: false };
  }
  return {
    required: true,
    valid: verifyOwnerPin(pin, storedHash),
  };
}

export async function verifyStoredOwnerPinAsync(
  pin: string | null | undefined,
  preloadedSettings?: SalonSettings,
): Promise<{
  required: boolean;
  valid: boolean;
}> {
  const settings = preloadedSettings
    ? preloadedSettings
    : isSupabaseEnabled()
      ? await createSupabaseRepository().getSalonSettings()
      : readDbFromDisk().settings;
  const storedHash = settings.ownerPinHash ?? null;
  const required = Boolean(settings.ownerPinEnabled && storedHash);
  if (!required) {
    return { required: false, valid: true };
  }
  if (!pin || !pin.trim()) {
    return { required: true, valid: false };
  }
  return {
    required: true,
    valid: verifyOwnerPin(pin, storedHash),
  };
}

export function getClientNoShowPolicyStatus(phone: string): NoShowPolicyEvaluation {
  const db = getSnapshot();
  const normalized = normalizePhoneE164(phone);
  const client = normalized
    ? db.clients.find((c) => c.phoneE164 === normalized)
    : undefined;
  return evaluateClientNoShowPolicy({
    noShowCount: client?.noShowCount ?? 0,
    threshold: db.settings.noShowDepositThreshold,
    baseDepositAmountCents: db.settings.depositAmountCents ?? 20_000,
  });
}

export async function createRecurringBookingSeries(
  params: ExtendedCreateBookingAtomicInput & {
    recurrence: { intervalWeeks: RecurrenceIntervalWeeks; count: number };
  },
): Promise<{
  seriesId: string;
  created: BookingWithRelations[];
  skippedConflicts: Array<{
    index: number;
    startAt: string;
    dateKey: string;
    reason: string;
    code: string;
  }>;
}> {
  const settings = await getRepository().getSalonSettings();
  const tz = settings.timezone || 'America/Mexico_City';
  let occurrences: ReturnType<typeof generateRecurrenceDates>;
  try {
    occurrences = generateRecurrenceDates({
      startAt: params.startAt,
      intervalWeeks: params.recurrence.intervalWeeks,
      count: params.recurrence.count,
      timezone: tz,
    });
  } catch (err) {
    throw new PolicyError(
      'INVALID_RECURRENCE',
      err instanceof Error ? err.message : 'Configuración de recurrencia inválida.',
    );
  }

  const seriesId = generateId('ser');
  const created: BookingWithRelations[] = [];
  const skippedConflicts: Array<{
    index: number;
    startAt: string;
    dateKey: string;
    reason: string;
    code: string;
  }> = [];

  for (const occ of occurrences) {
    try {
      const booking = await createBookingAtomic({
        ...params,
        startAt: occ.startAt,
        idempotencyKey: params.idempotencyKey
          ? `${params.idempotencyKey}:occ-${occ.index}`
          : null,
        recurrenceSeriesId: seriesId,
        recurrenceIndex: occ.index + 1,
        recurrenceTotal: occurrences.length,
      });
      created.push(booking);
    } catch (err) {
      if (occ.index === 0) {
        throw err;
      }
      if (err instanceof SlotConflictError || err instanceof PolicyError) {
        skippedConflicts.push({
          index: occ.index + 1,
          startAt: occ.startAt,
          dateKey: occ.dateKey,
          reason: err.message,
          code: err.code,
        });
        continue;
      }
      throw err;
    }
  }

  return {
    seriesId,
    created,
    skippedConflicts,
  };
}

function computeClientPortalSnapshotByPhone(
  db: Readonly<DemoDatabase>,
  phoneE164: string,
): ClientPortalSnapshotDTO {
  const normalized = normalizePhoneE164(phoneE164);
  const client = normalized
    ? db.clients.find((c) => phonesMatchE164(c.phoneE164, normalized))
    : undefined;

  if (!client) {
    return ClientPortalSnapshotDTOSchema.parse({
      phoneE164: normalized,
      clientId: null,
      clientName: null,
      bookings: [],
      loyaltySummary: null,
      packages: [],
    });
  }

  const tz = db.settings.timezone || 'America/Mexico_City';
  const nowMs = Date.now();
  const todayKey = getDateKeyInTimezone(new Date(nowMs), tz);
  const touchUpDays = normalizeTouchUpDays(db.settings.landingContent?.touchUpDays);
  const serviceById = new Map(db.services.map((s) => [s.id, s]));
  const staffById = new Map(db.staff.map((st) => [st.id, st]));

  const portalBookings: ClientPortalBookingDTO[] = db.bookings
    .filter((b) => b.clientId === client.id)
    .toSorted((a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime())
    .map((b) => {
      const svc = serviceById.get(b.serviceId);
      const st = staffById.get(b.staffId);
      const serviceSlug = svc?.slug ?? '';
      const staffBookingSlug = st?.bookingSlug ?? '';
      const rawSuggestedDateKey = computeSuggestedTouchUpDateKey({
        startAt: b.startAt,
        touchUpDays,
        timezone: tz,
      });
      const suggestedDateKey =
        rawSuggestedDateKey >= todayKey ? rawSuggestedDateKey : undefined;
      return {
        id: b.id,
        bookingCode: b.bookingCode,
        manageToken: b.manageToken,
        manageUrl: `/cita/${b.manageToken}`,
        status: b.status,
        startAt: b.startAt,
        endAt: b.endAt,
        totalDurationMinutes: b.totalDurationMinutes,
        totalPriceCents: b.totalPriceCents,
        depositAmountCents: b.depositAmountCents,
        hasPaymentProof: Boolean(b.paymentProofUrl?.trim()),
        serviceId: b.serviceId,
        serviceName: svc?.name ?? 'Servicio',
        serviceSlug,
        staffId: b.staffId,
        staffName: st?.name ?? 'Profesional',
        staffBookingSlug,
        addons: b.addons.map((a) => ({
          name: a.name,
          extraPriceCents: a.extraPriceCents,
        })),
        touchUpUrl: buildTouchUpBookingUrl({
          serviceSlug,
          staffSlug: staffBookingSlug,
          suggestedDateKey,
          paso: 'horario',
        }),
      };
    });

  const packages = (db.clientPackages ?? [])
    .filter((p) => p.clientId === client.id)
    .toSorted(
      (a, b) => new Date(b.purchasedAt).getTime() - new Date(a.purchasedAt).getTime(),
    )
    .map((p) => {
      const balance = computeClientPackageBalance(p, nowMs);
      const svc = serviceById.get(p.serviceId);
      return toPublicClientPackageDTO(p, {
        serviceName: svc?.name ?? 'Servicio',
        serviceSlug: svc?.slug ?? '',
        remainingSessions: balance.remainingSessions,
        effectiveStatus: balance.effectiveStatus,
      });
    });

  return ClientPortalSnapshotDTOSchema.parse({
    phoneE164: client.phoneE164,
    clientId: client.id,
    clientName: client.fullName,
    bookings: portalBookings,
    loyaltySummary: computeClientLoyaltySummaryFromDb(db, client.id),
    packages,
  });
}

export function getClientPortalSnapshotByPhone(
  phoneE164: string,
): ClientPortalSnapshotDTO {
  return computeClientPortalSnapshotByPhone(getSnapshot(), phoneE164);
}

export async function getClientPortalSnapshotByPhoneAsync(
  phoneE164: string,
): Promise<ClientPortalSnapshotDTO> {
  return getRepository().getClientPortalSnapshotByPhone(phoneE164);
}

export async function logCampaignDispatch(
  params: Omit<CampaignDispatchLog, 'id' | 'dispatchedAt'>,
): Promise<CampaignDispatchLog> {
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const entry: CampaignDispatchLog = {
      ...params,
      id: generateId('cmp'),
      dispatchedAt: new Date().toISOString(),
    };
    cols.campaignDispatches.unshift(entry);
    if (cols.campaignDispatches.length > 200) {
      cols.campaignDispatches.length = 200;
    }
    return { ...entry };
  });
}

export async function listCampaignDispatches(limit = 50): Promise<CampaignDispatchLog[]> {
  if (isSupabaseEnabled()) {
    return [];
  }
  return (getSnapshot().campaignDispatches ?? []).slice(0, Math.max(1, Math.min(limit, 200)));
}

function isScheduledNotificationDue(
  notification: ScheduledNotification,
  nowMs: number,
): boolean {
  if (notification.status === 'pending') {
    const scheduledMs = Date.parse(notification.scheduledFor);
    return Number.isFinite(scheduledMs) && scheduledMs <= nowMs;
  }
  if (notification.status === 'failed' && notification.nextRetryAt) {
    const attempts = notification.attempts ?? 0;
    const maxAttempts = notification.maxAttempts ?? 3;
    const retryMs = Date.parse(notification.nextRetryAt);
    return attempts < maxAttempts && Number.isFinite(retryMs) && retryMs <= nowMs;
  }
  return false;
}

export async function processDueScheduledNotifications(
  dispatcher: NotificationDispatcher,
  nowMs = Date.now(),
): Promise<{
  processed: number;
  sentCount: number;
  failedCount: number;
  canceledCount: number;
  skippedCount: number;
  retriedCount: number;
}> {
  if (isSupabaseEnabled()) {
    const result = await createSupabaseRepository().processDueScheduledNotifications(
      dispatcher,
      nowMs,
    );
    return {
      ...result,
      skippedCount: result.skippedCount ?? 0,
      retriedCount: result.retriedCount ?? 0,
    };
  }
  const phase1 = await withWriteLock((db) => {
    const due = db.notifications.filter((n) => isScheduledNotificationDue(n, nowMs));
    const threads = db.whatsappThreads ?? [];

    let canceledCount = 0;
    let skippedCount = 0;
    const workItems: Array<{
      notificationId: string;
      isRetry: boolean;
      notification: ScheduledNotification;
      booking: BookingWithRelations;
      settings: SalonSettings;
      whatsappServiceWindow?: WhatsAppServiceWindowDTO;
      isReminder24h: boolean;
      isTouchUp: boolean;
    }> = [];

    for (const item of due) {
      const isRetry = item.status === 'failed';
      const rawBooking = item.bookingId
        ? db.bookings.find((b) => b.id === item.bookingId)
        : undefined;
      if (!rawBooking || rawBooking.status === 'canceled' || rawBooking.status === 'no_show') {
        item.status = 'canceled';
        item.nextRetryAt = null;
        canceledCount += 1;
        continue;
      }

      const wf = item.workflowId
        ? db.workflows.find((w) => w.id === item.workflowId)
        : null;
      const isAfterBooking = wf?.triggerEvent === 'after_booking';

      if (!isAfterBooking && rawBooking.status === 'completed') {
        item.status = 'canceled';
        item.errorMessage = 'booking_already_completed';
        item.nextRetryAt = null;
        canceledCount += 1;
        continue;
      }

      if (isAfterBooking) {
        if (rawBooking.status !== 'completed') {
          const endMs = Date.parse(rawBooking.endAt);
          if (Number.isFinite(endMs) && nowMs - endMs > 7 * 86_400_000) {
            item.status = 'canceled';
            item.errorMessage = 'booking_not_completed';
            item.nextRetryAt = null;
            canceledCount += 1;
          }
          continue;
        }
        if ((wf?.offsetMinutes ?? 0) >= 1440 && rawBooking.touchupInvitedAt) {
          item.status = 'canceled';
          item.errorMessage = 'already_invited_touchup';
          item.nextRetryAt = null;
          canceledCount += 1;
          continue;
        }
      }

      const alreadySentEmail = db.notifications.some((n) => {
        if (n.bookingId !== rawBooking.id || n.channel !== 'email' || n.status !== 'sent') {
          return false;
        }
        const nWf = n.workflowId
          ? db.workflows.find((w) => w.id === n.workflowId)
          : null;
        return nWf?.triggerEvent === 'before_booking';
      });

      if (
        item.channel === 'whatsapp' &&
        !isAfterBooking &&
        shouldSkipWhatsappCascade(rawBooking, alreadySentEmail)
      ) {
        item.status = 'canceled';
        item.errorMessage = 'skipped_cascade';
        item.sentAt = null;
        item.nextRetryAt = null;
        skippedCount += 1;
        canceledCount += 1;
        continue;
      }

      const hydrated = hydrateBooking(db, rawBooking);
      let whatsappServiceWindow: WhatsAppServiceWindowDTO | undefined;
      if (item.channel === 'whatsapp') {
        const canonical = canonicalizeWhatsAppPhoneE164(item.recipient);
        const matchingThread = threads.find(
          (t) =>
            (canonical && canonicalizeWhatsAppPhoneE164(t.phoneE164) === canonical) ||
            phonesMatchE164(t.phoneE164, item.recipient),
        );
        whatsappServiceWindow = computeWhatsAppServiceWindow(
          matchingThread?.lastInboundAt ?? null,
          nowMs,
        );
      }
      workItems.push({
        notificationId: item.id,
        isRetry,
        notification: { ...item, bodyText: item.bodyText || item.previewText },
        booking: hydrated,
        settings: { ...db.settings },
        whatsappServiceWindow,
        isReminder24h: Boolean(wf?.triggerEvent === 'before_booking' && wf.offsetMinutes >= 720),
        isTouchUp: Boolean(isAfterBooking && (wf?.offsetMinutes ?? 0) >= 1440),
      });
    }

    return {
      totalDue: due.length,
      canceledCount,
      skippedCount,
      workItems,
    };
  });

  if (phase1.workItems.length === 0) {
    return {
      processed: phase1.totalDue,
      sentCount: 0,
      failedCount: 0,
      canceledCount: phase1.canceledCount,
      skippedCount: phase1.skippedCount,
      retriedCount: 0,
    };
  }

  const dispatchResults: Array<{
    work: (typeof phase1.workItems)[number];
    res: {
      status: 'sent' | 'failed';
      providerMessageId: string | null;
      errorMessage: string | null;
    };
  }> = [];

  for (const work of phase1.workItems) {
    const res = await dispatcher({
      notification: work.notification,
      booking: work.booking,
      settings: work.settings,
      whatsappServiceWindow: work.whatsappServiceWindow,
    });
    dispatchResults.push({ work, res });
  }

  return withWriteLock((db) => {
    let sentCount = 0;
    let failedCount = 0;
    let retriedCount = 0;
    const attemptIso = new Date(nowMs).toISOString();

    for (const { work, res } of dispatchResults) {
      const item = db.notifications.find((n) => n.id === work.notificationId);
      if (!item) continue;
      const rawBooking = item.bookingId
        ? db.bookings.find((b) => b.id === item.bookingId)
        : undefined;

      const nextAttempt = (item.attempts ?? 0) + 1;
      const maxAttempts = item.maxAttempts ?? 3;
      item.attempts = nextAttempt;
      item.maxAttempts = maxAttempts;
      item.lastAttemptAt = attemptIso;
      item.status = res.status;
      item.providerMessageId = res.providerMessageId;
      item.errorMessage = res.errorMessage;

      if (res.status === 'sent') {
        item.deliveryStatus = 'sent';
        item.sentAt = attemptIso;
        item.nextRetryAt = null;
        if (rawBooking && work.isReminder24h) {
          rawBooking.reminder24hSentAt = attemptIso;
        }
        if (rawBooking && work.isTouchUp) {
          rawBooking.touchupInvitedAt = attemptIso;
        }
        sentCount += 1;
        if (work.isRetry) {
          retriedCount += 1;
        }
      } else {
        item.deliveryStatus = 'failed';
        item.sentAt = null;
        item.nextRetryAt =
          nextAttempt < maxAttempts
            ? computeNotificationRetryAt(nextAttempt, nowMs)
            : null;
        failedCount += 1;
      }
    }

    return {
      processed: phase1.totalDue,
      sentCount,
      failedCount,
      canceledCount: phase1.canceledCount,
      skippedCount: phase1.skippedCount,
      retriedCount,
    };
  });
}

function getNextQuickSlots(serviceId: string, staffId?: string | null) {
  const db = getSnapshot();
  const service = db.services.find((s) => s.id === serviceId);
  if (!service) return [];
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: db.settings.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const eligibleStaff = db.staff.filter(
    (st) => st.isActive && (st.serviceIds.length === 0 || st.serviceIds.includes(service.id)),
  );
  const found: Array<AvailableSlot & { date: string }> = [];
  for (let i = 0; i < 14 && found.length < 6; i++) {
    const dt = new Date(Date.now() + i * 86_400_000);
    const dateKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: db.settings.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
    if (dateKey < today) continue;
    const slots = getAvailableSlotsForDate(
      {
        settings: db.settings,
        service,
        addons: [],
        staffMembers: eligibleStaff,
        schedules: db.schedules,
        dateOverrides: db.dateOverrides,
        recurringBlocks: db.recurringBlocks ?? [],
        bookings: db.bookings,
        slotHolds: db.slotHolds,
        calendarConnections: db.calendarConnections,
      },
      dateKey,
      staffId || null,
    );
    for (const s of slots.slice(0, 2)) {
      found.push({ ...s, date: dateKey });
      if (found.length >= 6) break;
    }
  }
  return found;
}

function createDemoRepository(clock: Clock = systemClock): SalonRepository {
  return {
    async getSalonSettings() {
      return getSnapshot().settings;
    },
    async getSnapshot() {
      return getSnapshot();
    },
    async getAdminOverviewData(
      params: AdminOverviewDataParams,
    ): Promise<AdminOverviewData> {
      const db = getSnapshot();
      const isSpecialist = params.role === 'specialist';
      const isOwner = params.role === 'owner';
      const ownStaffId = isSpecialist ? params.staffMemberId : null;
      const scopeList = <T extends { staffId: string | null }>(items: readonly T[]): T[] =>
        !isSpecialist
          ? [...items]
          : ownStaffId
            ? items.filter((item) => item.staffId === ownStaffId)
            : [];

      const bookings =
        isSpecialist && !ownStaffId
          ? []
          : hydrateBookingsWithRelationsFromDb(db, params.role, params.staffMemberId);
      const visibleBookingIds = new Set(bookings.map((b) => b.id));
      const visibleClientIds = new Set(bookings.map((b) => b.clientId));

      const scopedStaff = isSpecialist
        ? ownStaffId
          ? db.staff.filter((s) => s.id === ownStaffId)
          : []
        : [...db.staff];
      const scopedClients = isSpecialist
        ? db.clients.filter((c) => visibleClientIds.has(c.id))
        : [...db.clients];
      const scopedReviews = isSpecialist
        ? db.reviews.filter(
            (r) =>
              (ownStaffId !== null && r.staffId === ownStaffId) ||
              (r.staffId === null && visibleBookingIds.has(r.bookingId)),
          )
        : [...db.reviews];
      const isLite = params.scope === 'lite';
      const scopedNotifications = (
        isSpecialist
          ? db.notifications.filter(
              (n) => n.bookingId !== null && visibleBookingIds.has(n.bookingId),
            )
          : db.notifications
      ).slice(0, 30);

      const tz = db.settings.timezone || 'America/Mexico_City';
      const monthKey =
        params.whatsappMonthKey?.trim() ||
        getWhatsAppMonthKey(new Date(params.nowMs), tz);
      const [whatsappUsage, whatsappTemplates, whatsappInboxSummary] = await Promise.all([
        getWhatsAppMonthlyUsage(monthKey),
        isSpecialist ? Promise.resolve([]) : getWhatsAppTemplates(),
        isSpecialist
          ? Promise.resolve(undefined)
          : getWhatsAppUnreadSummary({
              role: params.role,
              staffMemberId: params.staffMemberId,
              nowMs: params.nowMs,
            }),
      ]);

      const scopedCashEntries = isSpecialist
        ? ownStaffId
          ? db.cashEntries.filter(
              (entry) =>
                entry.staffId === ownStaffId ||
                (entry.bookingId !== null && visibleBookingIds.has(entry.bookingId)),
            )
          : []
        : [...db.cashEntries];

      return {
        settings: db.settings,
        bookings,
        services: [...db.services],
        categories: [...db.categories],
        addons: [...db.addons],
        staff: scopedStaff,
        adminUsers: isSpecialist ? [] : [...db.adminUsers],
        schedules: scopeList(db.schedules),
        dateOverrides: scopeList(db.dateOverrides),
        calendarConnections: scopeList(db.calendarConnections),
        clients: scopedClients,
        workflows: isLite || isSpecialist ? [] : [...db.workflows],
        notifications: scopedNotifications,
        gallery: isLite ? [] : [...db.gallery],
        coupons: isLite || isSpecialist ? [] : [...db.coupons],
        waitlist: isSpecialist ? [] : [...db.waitlist],
        reviews: scopedReviews,
        inventory: isSpecialist ? [] : [...db.inventory],
        inventoryMovements: isLite || isSpecialist ? [] : db.inventoryMovements.slice(0, 30),
        cashEntries: scopedCashEntries,
        paymentSplits: (db.paymentSplits ?? []).filter((s) =>
          visibleBookingIds.has(s.bookingId),
        ),
        recurringBlocks: scopeList(db.recurringBlocks ?? []),
        loyaltyPrograms: [...(db.loyaltyPrograms ?? [])],
        loyaltyStamps: isSpecialist
          ? (db.loyaltyStamps ?? []).filter((st) => visibleClientIds.has(st.clientId))
          : [...(db.loyaltyStamps ?? [])],
        recentAuditLogs: !isLite && isOwner ? (db.auditLogs ?? []).slice(0, 40) : [],
        whatsappUsage,
        whatsappTemplates,
        ...(whatsappInboxSummary ? { whatsappInboxSummary } : {}),
      };
    },
    async getAdminCashDomainData(params: {
      role: AdminRole;
      staffMemberId: string | null;
    }): Promise<AdminCashDomainData> {
      const db = getSnapshot();
      const isSpecialist = params.role === 'specialist';
      const ownStaffId = isSpecialist ? params.staffMemberId : null;
      if (isSpecialist && !ownStaffId) {
        return { cashEntries: [], paymentSplits: [] };
      }
      const visibleBookingIds = new Set(
        db.bookings
          .filter((b) => !isSpecialist || b.staffId === ownStaffId)
          .map((b) => b.id),
      );
      const cashEntries = isSpecialist
        ? db.cashEntries.filter(
            (entry) =>
              entry.staffId === ownStaffId ||
              (entry.bookingId !== null && visibleBookingIds.has(entry.bookingId)),
          )
        : [...db.cashEntries];
      const paymentSplits = (db.paymentSplits ?? []).filter((split) =>
        visibleBookingIds.has(split.bookingId),
      );
      return { cashEntries, paymentSplits };
    },
    async getAdminInventoryDomainData(): Promise<AdminInventoryDomainData> {
      const db = getSnapshot();
      return {
        inventory: [...db.inventory],
        inventoryMovements: db.inventoryMovements.slice(0, 50),
      };
    },
    async getAdminLoyaltyDomainData(): Promise<AdminLoyaltyDomainData> {
      const db = getSnapshot();
      const programs = db.loyaltyPrograms ?? [];
      const activeProgram = programs.find((p) => p.isActive) ?? programs[0] ?? null;
      return {
        loyaltyProgram: activeProgram,
        loyaltyStamps: [...(db.loyaltyStamps ?? [])],
        coupons: [...db.coupons],
      };
    },
    async getAdminBrandDomainData(): Promise<AdminBrandDomainData> {
      const db = getSnapshot();
      return { gallery: [...db.gallery] };
    },
    async getAdminSettingsDomainData(params: {
      role: AdminRole;
    }): Promise<AdminSettingsDomainData> {
      const db = getSnapshot();
      return {
        recentAuditLogs: params.role === 'owner' ? (db.auditLogs ?? []).slice(0, 40) : [],
        adminUsers: params.role === 'specialist' ? [] : [...db.adminUsers],
      };
    },
    async getAdminIntegrationsDomainData(params: {
      role: AdminRole;
      staffMemberId: string | null;
    }): Promise<AdminIntegrationsDomainData> {
      const db = getSnapshot();
      const isSpecialist = params.role === 'specialist';
      const ownStaffId = isSpecialist ? params.staffMemberId : null;
      return {
        workflows: isSpecialist ? [] : [...db.workflows],
        notifications: isSpecialist ? [] : db.notifications.slice(0, 30),
        calendarConnections: isSpecialist
          ? ownStaffId
            ? db.calendarConnections.filter((c) => c.staffId === ownStaffId)
            : []
          : [...db.calendarConnections],
      };
    },
    async getCampaignAudienceData(): Promise<CampaignAudienceData> {
      const db = getSnapshot();
      return {
        settings: {
          name: db.settings.name,
          timezone: db.settings.timezone,
        },
        clients: [...db.clients],
        bookings: [...db.bookings],
        services: db.services.map((s) => ({ id: s.id, name: s.name })),
        marketingDeclinedClientIds: [...clientIdsWhoDeclinedMarketing(db.consents ?? [])],
      };
    },
    async getWhatsAppRemindersSnapshot(params?: {
      role?: AdminRole;
      staffMemberId?: string | null;
      nowMs?: number;
    }): Promise<WhatsAppRemindersSnapshotData> {
      const db = getSnapshot();
      const nowMs = params?.nowMs ?? clock.nowMs();
      const [queue, allItems, outboxSummary] = await Promise.all([
        listScheduledNotifications({
          status: 'pending',
          limit: 100,
          role: params?.role,
          staffMemberId: params?.staffMemberId,
        }),
        listScheduledNotifications({
          limit: 180,
          role: params?.role,
          staffMemberId: params?.staffMemberId,
        }),
        getOutboxSummary(),
      ]);
      const history = allItems.filter((item) => item.status !== 'pending');
      const workflowById = new Map(db.workflows.map((w) => [w.id, w]));

      const isSpecialist = params?.role === 'specialist';
      const staffMemberId = params?.staffMemberId ?? null;
      const scopedBookings = isSpecialist
        ? staffMemberId
          ? db.bookings.filter((b) => b.staffId === staffMemberId)
          : []
        : db.bookings;
      const scopedBookingIds = new Set(scopedBookings.map((b) => b.id));
      const scopedClientIds = new Set(scopedBookings.map((b) => b.clientId));
      const visibleNotifications = isSpecialist
        ? staffMemberId
          ? db.notifications.filter((n) =>
              n.bookingId
                ? scopedBookingIds.has(n.bookingId)
                : Boolean(n.clientId && scopedClientIds.has(n.clientId)),
            )
          : []
        : db.notifications;

      let pendingCount = 0;
      let sentCount = 0;
      let deliveredCount = 0;
      let readCount = 0;
      let failedCount = 0;
      let canceledCount = 0;
      let skippedCascadeCount = 0;
      const coveredBookingIds = new Set<string>();

      for (const n of visibleNotifications) {
        if (n.status === 'pending') pendingCount += 1;
        else if (n.status === 'sent') {
          sentCount += 1;
          if (n.deliveryStatus === 'delivered' || n.deliveryStatus === 'read') {
            deliveredCount += 1;
          }
          if (n.deliveryStatus === 'read') {
            readCount += 1;
          }
        } else if (n.status === 'failed') failedCount += 1;
        else if (n.status === 'canceled') {
          canceledCount += 1;
          if (n.errorMessage === 'skipped_cascade') {
            skippedCascadeCount += 1;
          }
        }
        if (n.bookingId && (n.status === 'pending' || n.status === 'sent')) {
          const wf = n.workflowId ? workflowById.get(n.workflowId) : undefined;
          if (
            wf?.triggerEvent === 'before_booking' ||
            n.triggerKey === 'reminder_24h' ||
            n.triggerKey === 'reminder_2h'
          ) {
            coveredBookingIds.add(n.bookingId);
          }
        }
      }

      const bookingsWithoutRemindersCount = scopedBookings.filter(
        (b) =>
          isActiveBookingStatus(b.status) &&
          Date.parse(b.startAt) > nowMs &&
          !coveredBookingIds.has(b.id),
      ).length;

      return {
        workflows: [...db.workflows],
        queue,
        history,
        metrics: {
          pendingCount,
          sentCount,
          deliveredCount,
          readCount,
          failedCount,
          canceledCount,
          skippedCascadeCount,
          bookingsWithoutRemindersCount,
        },
        outboxSummary,
      };
    },
    async getClientById(clientId: string): Promise<ClientProfile | null> {
      const cleanId = clientId.trim();
      if (!cleanId) return null;
      const found = getSnapshot().clients.find((c) => c.id === cleanId);
      return found ? { ...found } : null;
    },
    async getBookingById(bookingId: string): Promise<BookingWithRelations | null> {
      const cleanId = bookingId.trim();
      if (!cleanId) return null;
      const db = getSnapshot();
      const raw = db.bookings.find((b) => b.id === cleanId);
      return raw ? hydrateBooking(db, raw) : null;
    },
    async listActiveAdminUsers(): Promise<AdminUser[]> {
      return getSnapshot().adminUsers.filter((u) => u.isActive);
    },
    async listActiveServices(limit?: number): Promise<Service[]> {
      const active = getSnapshot()
        .services.filter((s) => s.isActive)
        .toSorted((a, b) => a.displayOrder - b.displayOrder);
      return limit !== undefined && limit > 0
        ? active.slice(0, Math.floor(limit))
        : active;
    },
    async listCashEntries(): Promise<CashRegisterEntry[]> {
      return [...getSnapshot().cashEntries];
    },
    async listRecurringBlocks(staffId?: string | null): Promise<RecurringBlock[]> {
      const cleanStaffId = staffId?.trim() || null;
      const all = getSnapshot().recurringBlocks ?? [];
      return cleanStaffId ? all.filter((b) => b.staffId === cleanStaffId) : [...all];
    },
    async toggleRecurringBlock(id: string, isActive: boolean): Promise<RecurringBlock> {
      return withWriteLock((db) => {
        const cols = ensurePhase3Collections(db);
        const block = cols.recurringBlocks.find((b) => b.id === id);
        if (!block) {
          throw new PolicyError('BLOCK_NOT_FOUND', 'Bloqueo recurrente no encontrado.');
        }
        block.isActive = isActive;
        publishRealtimeEvent('availability_updated', { staffId: block.staffId });
        return block;
      });
    },
    async listStaffOverrideDates(staffId: string): Promise<string[]> {
      const cleanStaffId = staffId.trim();
      if (!cleanStaffId) return [];
      return getSnapshot()
        .dateOverrides.filter((o) => o.staffId === cleanStaffId)
        .map((o) => o.overrideDate);
    },
    async listStaffClientIds(staffId: string): Promise<string[]> {
      const cleanStaffId = staffId.trim();
      if (!cleanStaffId) return [];
      return Array.from(
        new Set(
          getSnapshot()
            .bookings.filter((b) => b.staffId === cleanStaffId)
            .map((b) => b.clientId),
        ),
      );
    },
    async diagnoseAvailability(
      params: DiagnoseAvailabilityInput,
    ): Promise<DiagnoseAvailabilityOutput> {
      const db = getSnapshot();
      const tz = db.settings.timezone || 'America/Mexico_City';
      const date = params.date?.trim() || getDateKeyInTimezone(clock.now(), tz);
      const isSpecialist = params.role === 'specialist';
      const requestedStaffId = params.staffId?.trim() || '';
      const allBlocks = db.recurringBlocks ?? [];
      const scopedBlocks = isSpecialist
        ? params.staffMemberId
          ? allBlocks.filter((b) => b.staffId === params.staffMemberId)
          : []
        : requestedStaffId
          ? allBlocks.filter((b) => b.staffId === requestedStaffId)
          : [...allBlocks];

      const targetStaffId = isSpecialist
        ? (params.staffMemberId ?? '')
        : requestedStaffId || db.staff[0]?.id || '';
      const targetServiceId = params.serviceId?.trim() || db.services[0]?.id || '';
      const service = db.services.find((s) => s.id === targetServiceId);
      if (!targetStaffId || !service) {
        return {
          date,
          diagnosis: [],
          recurringBlocks: scopedBlocks,
        };
      }

      const cleanAddonIds = Array.from(
        new Set((params.addonIds ?? []).map((id) => id.trim()).filter(Boolean)),
      );
      const addons = db.addons.filter(
        (a) => cleanAddonIds.includes(a.id) && a.isActive,
      );
      const cleanExtraServiceIds = Array.from(
        new Set(
          (params.extraServiceIds ?? [])
            .map((id) => id.trim())
            .filter((id) => id.length > 0 && id !== service.id),
        ),
      );
      const extraServices = db.services.filter(
        (s) => cleanExtraServiceIds.includes(s.id) && s.isActive,
      );

      const diagnosis = diagnoseDateSlots(
        {
          settings: db.settings,
          service,
          extraServices,
          addons,
          staffMembers: db.staff,
          schedules: db.schedules,
          dateOverrides: db.dateOverrides,
          recurringBlocks: allBlocks,
          bookings: db.bookings,
          slotHolds: db.slotHolds,
          calendarConnections: db.calendarConnections,
          now: clock.now(),
        },
        date,
        targetStaffId,
      );

      return {
        date,
        diagnosis,
        recurringBlocks: scopedBlocks,
      };
    },
    async getPublicBootstrap(): Promise<PublicBootstrapData> {
      const db = getSnapshot();
      const reviewsCount = db.reviews.length;
      const average =
        reviewsCount > 0
          ? Number(
              (
                db.reviews.reduce((sum, r) => sum + r.rating, 0) / reviewsCount
              ).toFixed(1),
            )
          : 5.0;
      return {
        settings: toPublicSettingsDTO(db.settings),
        categories: db.categories.toSorted((a, b) => a.displayOrder - b.displayOrder),
        services: db.services
          .filter((s) => s.isActive && !s.isPrivate)
          .toSorted((a, b) => a.displayOrder - b.displayOrder)
          .map(toPublicServiceDTO),
        addons: db.addons
          .filter((a) => a.isActive)
          .toSorted((a, b) => a.displayOrder - b.displayOrder),
        staff: db.staff
          .filter((s) => s.isActive)
          .toSorted((a, b) => a.displayOrder - b.displayOrder)
          .map((member) => toPublicStaffDTO(member, db.schedules)),
        gallery: db.gallery.toSorted((a, b) => a.displayOrder - b.displayOrder),
        reviewsSummary: { count: reviewsCount, average },
      };
    },
    async getPublicServiceBySlug(slug: string) {
      const trimmed = slug.trim();
      if (!trimmed) return null;
      const found = getSnapshot().services.find(
        (s) => s.isActive && s.slug === trimmed,
      );
      return found ? toPublicServiceDTO(found) : null;
    },
    async getPublicReviewsForService(
      serviceId: string | null,
    ): Promise<PublicServiceReviewsData> {
      const db = getSnapshot();
      const bookingById = new Map(db.bookings.map((b) => [b.id, b]));
      const clientById = new Map(db.clients.map((c) => [c.id, c]));

      const studioReviews: PublicReviewDTO[] = db.reviews
        .flatMap((review) => {
          const booking = bookingById.get(review.bookingId);
          if (!booking || booking.status !== 'completed') {
            return [];
          }
          const client = clientById.get(review.clientId ?? booking.clientId);
          return [
            toPublicReviewDTO(review, {
              serviceId: booking.serviceId,
              clientFullName: client?.fullName ?? null,
            }),
          ];
        })
        .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));

      const serviceReviews: PublicReviewDTO[] = serviceId
        ? db.reviews
            .flatMap((review) => {
              const booking = bookingById.get(review.bookingId);
              if (!booking || booking.status !== 'completed') {
                return [];
              }
              const matchesService =
                booking.serviceId === serviceId ||
                Boolean(booking.extraServiceIds?.includes(serviceId));
              if (!matchesService) {
                return [];
              }
              const client = clientById.get(review.clientId ?? booking.clientId);
              return [
                toPublicReviewDTO(review, {
                  serviceId,
                  clientFullName: client?.fullName ?? null,
                }),
              ];
            })
            .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [];

      return { studioReviews, serviceReviews };
    },
    async getClientPortalRecordByPhone(
      phoneE164: string,
    ): Promise<ClientPortalRecordData> {
      const normalized = normalizePhoneE164(phoneE164);
      if (!normalized) {
        return { client: null, latestBooking: null };
      }
      const db = getSnapshot();
      const client =
        db.clients.find((entry) => phonesMatchE164(entry.phoneE164, normalized)) ??
        null;
      if (!client) {
        return { client: null, latestBooking: null };
      }
      let latestBooking: ClientPortalRecordData['latestBooking'] = null;
      let latestStartMs = -Infinity;
      for (const booking of db.bookings) {
        if (booking.clientId !== client.id) continue;
        if (booking.status === 'canceled') continue;
        const startMs = Date.parse(booking.startAt);
        const score = Number.isFinite(startMs) ? startMs : 0;
        if (!latestBooking || score > latestStartMs) {
          latestBooking = {
            clientId: booking.clientId,
            serviceId: booking.serviceId,
            staffId: booking.staffId,
            status: booking.status,
            startAt: booking.startAt,
          };
          latestStartMs = score;
        }
      }
      return {
        client: { ...client },
        latestBooking,
        marketingOptIn: latestMarketingOptIn(db.consents ?? [], client.id),
      };
    },
    async getClientPortalSnapshotByPhone(phoneE164: string) {
      return computeClientPortalSnapshotByPhone(getSnapshot(), phoneE164);
    },
    async upsertClientPortalProfileByPhone(
      params: UpsertClientPortalProfileInput,
    ): Promise<ClientPortalRecordData> {
      const normalized = normalizePhoneE164(params.phoneE164);
      if (!normalized) {
        throw new PolicyError('INVALID_PHONE', 'Escribe un WhatsApp válido de 10 dígitos.');
      }
      const trimmedName = params.fullName.trim();
      if (trimmedName.length < 2) {
        throw new PolicyError('INVALID_CLIENT_NAME', 'Escribe tu nombre completo.');
      }
      const cleanEmail =
        params.email === undefined ? undefined : params.email?.trim() || null;
      const cleanInstagram =
        params.instagramHandle === undefined
          ? undefined
          : normalizeInstagramHandle(params.instagramHandle);
      const cleanBirthday =
        params.birthday === undefined ? undefined : params.birthday?.trim() || null;

      return withWriteLock((db) => {
        const nowIso = clock.now().toISOString();
        const existing = db.clients.find((entry) =>
          phonesMatchE164(entry.phoneE164, normalized),
        );
        let savedClient: ClientProfile;
        if (existing) {
          existing.fullName = trimmedName;
          if (cleanEmail !== undefined) existing.email = cleanEmail;
          if (cleanInstagram !== undefined) {
            existing.instagramHandle = cleanInstagram ?? undefined;
          }
          if (cleanBirthday !== undefined) existing.birthday = cleanBirthday;
          existing.updatedAt = nowIso;
          savedClient = existing;
        } else {
          savedClient = {
            id: generateId('cli', clock),
            fullName: trimmedName,
            phoneE164: normalized,
            email: cleanEmail ?? null,
            instagramHandle: cleanInstagram ?? undefined,
            birthday: cleanBirthday ?? null,
            notes: '',
            noShowCount: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          db.clients.push(savedClient);
        }

        let latestBooking: ClientPortalRecordData['latestBooking'] = null;
        let latestStartMs = -Infinity;
        for (const booking of db.bookings) {
          if (booking.clientId !== savedClient.id) continue;
          if (booking.status === 'canceled') continue;
          const startMs = Date.parse(booking.startAt);
          const score = Number.isFinite(startMs) ? startMs : 0;
          if (!latestBooking || score > latestStartMs) {
            latestBooking = {
              clientId: booking.clientId,
              serviceId: booking.serviceId,
              staffId: booking.staffId,
              status: booking.status,
              startAt: booking.startAt,
            };
            latestStartMs = score;
          }
        }
        return {
          client: { ...savedClient },
          latestBooking,
          marketingOptIn: latestMarketingOptIn(db.consents ?? [], savedClient.id),
        };
      });
    },
    async getNotificationWorkflows() {
      return [...getSnapshot().workflows];
    },
    async findApprovedBookingPayment(provider, providerPaymentId) {
      const trimmed = providerPaymentId.trim();
      if (!trimmed) return null;
      const found = (getSnapshot().bookingPayments ?? []).find(
        (entry) =>
          entry.provider === provider &&
          entry.providerPaymentId === trimmed &&
          entry.status === 'approved',
      );
      return found ? { bookingId: found.bookingId } : null;
    },
    async getCalendarConnectionByWatchChannelId(channelId) {
      const trimmed = channelId.trim();
      if (!trimmed) return null;
      return (
        getSnapshot().calendarConnections.find(
          (c) => c.watchChannelId === trimmed && c.isConnected,
        ) ?? null
      );
    },
    async staffMemberExists(staffId) {
      const trimmed = staffId.trim();
      if (!trimmed) return false;
      return getSnapshot().staff.some((s) => s.id === trimmed);
    },
    async getStaffMemberById(staffId) {
      const trimmed = staffId.trim();
      if (!trimmed) return null;
      return getSnapshot().staff.find((s) => s.id === trimmed) ?? null;
    },
    async getWhatsAppContactContextByPhones(
      phones: string[],
    ): Promise<WhatsAppContactContextData> {
      const normalizedPhones = Array.from(
        new Set(phones.map((p) => normalizePhoneE164(p)).filter(Boolean)),
      );
      if (normalizedPhones.length === 0) {
        return { clients: [], bookings: [] };
      }
      const db = getSnapshot();
      const clients = db.clients.filter((client) =>
        normalizedPhones.some((phone) => phonesMatchE164(client.phoneE164, phone)),
      );
      if (clients.length === 0) {
        return { clients: [], bookings: [] };
      }
      const clientIds = new Set(clients.map((c) => c.id));
      const bookings = db.bookings.filter(
        (booking) =>
          clientIds.has(booking.clientId) && isActiveBookingStatus(booking.status),
      );
      return { clients, bookings };
    },
    async getBookingsWithRelations(filter) {
      return getBookingsWithRelations(filter);
    },
    async getAdminBookingsRange(filter) {
      return getAdminBookingsRangeFromDemo(filter);
    },
    async getExecutiveReportData(options) {
      return getExecutiveReportDataFromDemo(options);
    },
    async getBookingByToken(token) {
      return getBookingByToken(token);
    },
    async getManageBookingReadBundle(token) {
      return getManageBookingReadBundleFromDemo(token);
    },
    async queryAvailability(params) {
      return queryAvailability(params);
    },
    async quickSearchAvailability(params) {
      return computeQuickSearchAvailability(getSnapshot(), params);
    },
    async getNextQuickSlots(serviceId, staffId) {
      return getNextQuickSlots(serviceId, staffId);
    },
    async validateCouponCode(code, subtotalCents, clientId) {
      return validateCouponCode(code, subtotalCents, clientId);
    },
    createOrRefreshSlotHold,
    releaseSlotHold,
    createBookingAtomic,
    updateBookingStatus,
    manageClientBookingAction,
    processDueScheduledNotifications,
    async enqueueOutboxEvent(eventType, payload, availableAt) {
      const nowIso = clock.now().toISOString();
      const record: OutboxEventRecord = {
        id: generateId('outbox', clock),
        eventType,
        payload,
        status: 'pending',
        attempts: 0,
        availableAt: availableAt ?? nowIso,
        processedAt: null,
        lastError: null,
        createdAt: nowIso,
      };
      getDemoOutboxStore().push(record);
      return record;
    },
    async dequeueOutboxEvents(limit = 20, nowMs = clock.nowMs()) {
      const store = getDemoOutboxStore();
      const claimed: OutboxEventRecord[] = [];
      for (const item of store) {
        if (claimed.length >= limit) break;
        if (
          item.status === 'pending' &&
          new Date(item.availableAt).getTime() <= nowMs
        ) {
          item.status = 'processing';
          item.attempts += 1;
          claimed.push({ ...item });
        }
      }
      return claimed;
    },
    async ackOutboxEvent(id) {
      const found = getDemoOutboxStore().find((e) => e.id === id);
      if (found) {
        found.status = 'processed';
        found.processedAt = clock.now().toISOString();
      }
    },
    async failOutboxEvent(id, errorMessage, retryAfterMs = 60_000) {
      const found = getDemoOutboxStore().find((e) => e.id === id);
      if (found) {
        found.status = found.attempts >= 5 ? 'failed' : 'pending';
        found.lastError = errorMessage;
        found.availableAt = new Date(clock.nowMs() + retryAfterMs).toISOString();
      }
    },
    updateSalonSettings,
    upsertService,
    upsertServiceCategory,
    upsertAddon,
    saveStaffSchedule,
    addDateOverride,
    deleteDateOverride,
    upsertStaffMember,
    upsertAdminUser,
    async listClients() {
      return [...getSnapshot().clients];
    },
    async getNearRewardClients() {
      return computeNearRewardClientsFromDb(getSnapshot());
    },
    async getInactiveClients(inactiveDays) {
      return computeInactiveClientsFromDb(getSnapshot(), inactiveDays, clock.nowMs());
    },
    async getClientArcoExport(clientId) {
      return computeClientArcoExportFromDb(
        getSnapshot(),
        clientId,
        clock.now().toISOString(),
      );
    },
    updateClientNotes,
    deleteClientProfile,
    addWaitlistEntry,
    updateWaitlistStatus,
    submitBookingReview,
    upsertCoupon,
    deleteCoupon,
    adjustInventoryItem,
    addCashEntry,
    updateCashEntry,
    deleteCashEntry,
    updateWorkflow,
    updateCalendarConnection,
    upsertGalleryItem,
    deleteGalleryItem,
    async recordPaymentSplits(params) {
      return withWriteLock((db) => {
        const cols = ensurePhase3Collections(db);
        const nowIso = clock.now().toISOString();
        const created: PaymentSplit[] = params.splits.map((split) => ({
          id: generateId('ps', clock),
          bookingId: params.bookingId,
          method: split.method,
          amountCents: split.amountCents,
          tipCents: split.tipCents ?? 0,
          tipStaffId: split.tipStaffId ?? null,
          ...(split.reference?.trim() ? { reference: split.reference.trim() } : {}),
          createdAt: nowIso,
        }));
        cols.paymentSplits.push(...created);
        return created;
      });
    },
    upsertRecurringBlock,
    deleteRecurringBlock,
    upsertLoyaltyProgram,
    async awardLoyaltyStamp(params) {
      return withWriteLock((db) => {
        const cols = ensurePhase3Collections(db);
        if (!canAwardStamp(cols.loyaltyStamps, params)) {
          throw new PolicyError(
            'DUPLICATE_STAMP',
            'Ya se otorgó un sello para esta clienta hoy.',
          );
        }
        const stamp: LoyaltyStamp = {
          id: generateId('lst', clock),
          clientId: params.clientId,
          bookingId: params.bookingId,
          programId: params.programId,
          stampedDate: params.stampedDate,
          createdAt: clock.now().toISOString(),
        };
        cols.loyaltyStamps.unshift(stamp);
        return stamp;
      });
    },
    async recordConsent(params) {
      return withWriteLock((db) => {
        const cols = ensurePhase3Collections(db);
        const consent: ConsentRecord = {
          id: generateId('cns', clock),
          clientId: params.clientId,
          bookingId: params.bookingId ?? null,
          policyVersion: params.policyVersion,
          acceptedAt: clock.now().toISOString(),
          marketingOptIn: Boolean(params.marketingOptIn),
        };
        cols.consents.unshift(consent);
        return consent;
      });
    },
    async writeAuditLog(params) {
      return withWriteLock((db) =>
        appendAuditLog(db, {
          actor: {
            id: params.actorId,
            email: params.actorEmail,
            role: params.actorRole,
          },
          action: params.action,
          entityType: params.entityType,
          entityId: params.entityId,
          metadata: params.metadata,
        }),
      );
    },
    async listAuditLogsForEntity(params) {
      const db = getSnapshot();
      const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
      return (db.auditLogs ?? [])
        .filter(
          (entry) =>
            entry.entityType === params.entityType && entry.entityId === params.entityId,
        )
        .slice(0, limit);
    },
    registerMediaAsset,
    getMediaAccessOwner,
    listMediaAssetsForRetention,
    markMediaRetentionWarned,
    markMediaAssetPurged,
    getWhatsAppTemplates,
    updateWhatsAppTemplate,
    updateNotificationDeliveryByProviderId,
    getWhatsAppMonthlyUsage,
    incrementWhatsAppMonthlyUsage,
    claimWebhookEventIdempotent,
    cleanupExpiredSlotHolds,
    listWhatsAppThreads,
    getWhatsAppThreadDetail,
    getWhatsAppMessageById,
    recordWhatsAppMessage,
    resolveRetriedWhatsAppMessage,
    updateWhatsAppMessageStatusByProviderId,
    markWhatsAppThreadRead,
    getWhatsAppThreadWindow,
    getWhatsAppUnreadSummary,
    listScheduledNotifications,
    getScheduledNotificationById,
    retryScheduledNotification,
    cancelScheduledNotification,
    updateScheduledNotificationStatus,
    updateNotificationWorkflow,
    getOutboxSummary,
    drainStaleOutboxEvents,
    pruneOldFunnelEvents,
    resetClientOperationalData,
    listServicePackages: async () => listServicePackages(),
    upsertServicePackage,
    toggleServicePackage,
    listClientPackages: async (clientId) => listClientPackages(clientId),
    assignClientPackage,
    redeemClientPackageSession,
    cancelClientPackage,
    listUnpaidDepositRescueCandidates,
    expireUnpaidDepositBookings,
    attachBookingResultPhoto,
    listPushSubscriptions,
    hasPushSubscriptionForAdmin,
    upsertPushSubscription,
    deletePushSubscription,
  };
}

async function listUnpaidDepositRescueCandidates(
  nowMs = Date.now(),
  limit = 10,
): Promise<
  Array<{
    booking: BookingWithRelations;
    settings: SalonSettings;
    minutesRemaining: number;
  }>
> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().listUnpaidDepositRescueCandidates(nowMs, limit);
  }
  const db = getSnapshot();
  const expireMinutes = db.settings.unpaidDepositExpireMinutes ?? 120;
  const candidates = findBookingsNeedingSpeiRescue({
    bookings: db.bookings,
    paymentSplits: db.paymentSplits ?? [],
    cashEntries: db.cashEntries,
    bookingPayments: db.bookingPayments ?? [],
    expireMinutes,
    nowMs,
    limit,
  });
  const byId = new Map(db.bookings.map((b) => [b.id, b]));
  const settingsCopy = { ...db.settings };
  const out: Array<{
    booking: BookingWithRelations;
    settings: SalonSettings;
    minutesRemaining: number;
  }> = [];
  for (const item of candidates) {
    const raw = byId.get(item.bookingId);
    if (!raw) continue;
    out.push({
      booking: hydrateBooking(db, raw),
      settings: settingsCopy,
      minutesRemaining: item.minutesRemaining,
    });
  }
  return out;
}

export async function expireUnpaidDepositBookings(
  nowMs = Date.now(),
  options?: { limit?: number; deadlineMs?: number },
): Promise<{ expiredCount: number; bookingIds: string[] }> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().expireUnpaidDepositBookings(nowMs, options);
  }
  const db = getSnapshot();
  const expireMinutes = db.settings.unpaidDepositExpireMinutes ?? 120;
  if (expireMinutes <= 0) {
    return { expiredCount: 0, bookingIds: [] };
  }
  const cutoffMs = nowMs - expireMinutes * 60_000;
  const cols = db.paymentSplits ?? [];
  const candidateIds: string[] = [];
  for (const booking of db.bookings) {
    if (booking.source !== 'web') continue;
    if (booking.status !== 'pending_payment' && booking.status !== 'pending_confirmation') {
      continue;
    }
    if (booking.depositAmountCents <= 0) continue;
    if (hasBookingProofSubmitted(booking)) continue;
    if (booking.packageRedemptionId) continue;
    const createdMs = new Date(booking.createdAt).getTime();
    const startMs = new Date(booking.startAt).getTime();
    if (!Number.isFinite(createdMs) || createdMs > cutoffMs) continue;
    if (!Number.isFinite(startMs) || startMs <= nowMs) continue;
    const hasPaidSplit = cols.some((s) => s.bookingId === booking.id && s.amountCents > 0);
    const hasDepositCash = db.cashEntries.some(
      (e) => e.bookingId === booking.id && e.entryType === 'deposit' && e.amountCents > 0,
    );
    const hasPaidOnlinePayment = (db.bookingPayments ?? []).some(
      (p) => p.bookingId === booking.id && p.status === 'approved',
    );
    if (hasPaidSplit || hasDepositCash || hasPaidOnlinePayment) continue;
    candidateIds.push(booking.id);
  }
  const limit =
    typeof options?.limit === 'number' && options.limit > 0
      ? Math.floor(options.limit)
      : candidateIds.length;
  const deadlineMs = options?.deadlineMs;
  const expiredIds: string[] = [];
  for (const bookingId of candidateIds.slice(0, limit)) {
    if (deadlineMs && Date.now() >= deadlineMs) break;
    try {
      await updateBookingStatus({
        bookingId,
        status: 'canceled',
        cancellationReason: 'Liberación automática por anticipo vencido',
        recordedBy: 'Sistema',
      });
      expiredIds.push(bookingId);
    } catch {
      continue;
    }
  }
  return { expiredCount: expiredIds.length, bookingIds: expiredIds };
}

export function getRepository(clock: Clock = systemClock): SalonRepository {
  assertProductionEnvValid(process.env, {
    requireCoreSecrets:
      isSupabaseEnabled() || Boolean(process.env.R2_ACCOUNT_ID?.trim()),
  });
  if (isSupabaseEnabled()) {
    return createSupabaseRepository(clock);
  }
  return createDemoRepository(clock);
}
