import {
  getCloudflareContext,
} from '@opennextjs/cloudflare';
import type {
  SupabaseClient,
} from '@supabase/supabase-js';
import {
  computeServiceTotals,
  diagnoseDateSlots,
  findEarliestAvailableSlots,
  getAvailabilityForRange,
  getAvailableSlotsForDate,
  type AvailabilityContext,
  type AvailableSlot,
} from '../availability/engine';
import {
  hasBookingProofSubmitted,
} from '../booking/balance';
import {
  computeSpeiRescueWindow,
} from '../booking/spei-rescue';
import {
  systemClock,
  type Clock,
} from '../clock';
import {
  isSafeInternalBookingMediaPath,
} from '../contracts';
import {
  humanizeError,
} from '../errors/humanize';
import {
  getDateKeyInTimezone,
  normalizePhoneE164,
  phonesMatchE164,
} from '../format';
import {
  latestMarketingOptIn,
} from '../marketing-consent';
import {
  logError,
} from '../logger';
import {
  computeClientLoyaltySummary,
} from '../loyalty/stamps';
import {
  shiftMetricDateKey,
} from '../metrics';
import {
  buildPublicServiceReviews,
  getOrLoadPublicBundleSWR,
  type PublicBundleWithReviews,
  type PublicCompletedReviewEntry,
} from '../public/public-cache';
import {
  PublicLoyaltySummarySchema,
  toPublicReviewDTO,
  toPublicServiceDTO,
  toPublicSettingsDTO,
  toPublicStaffDTO,
  type ClientPortalSnapshotDTO,
  type PublicServiceDTO,
} from '../public-dto';
import {
  dispatchOutboxEvent,
} from '../use-cases/outbox';
import {
  deleteStoredMedia,
  MediaValidationError,
  storeMediaUpload,
} from '../storage/media';
import {
  buildWaitlistOfferSlotHolds,
  findNearestAfterConflict,
  resolveBookableSlotFromContext,
} from './booking-slot-helpers';
import type {
  AdminRole,
  AdminUser,
  Booking,
  BookingWithRelations,
  CalendarConnection,
  ClientProfile,
  DemoDatabase,
  MediaAssetRecord,
  NotificationWorkflow,
  PaymentSplit,
  SalonSettings,
  ScheduledNotification,
  Service,
  ServiceAddon,
  StaffMember,
  WhatsAppTemplateConfig,
} from '../types';
import type {
  Database,
} from './database.types';
import {
  createSupabasePackageMethods,
} from './supabase-packages';
import {
  createSupabaseWhatsAppInboxMethods,
} from './supabase-whatsapp-inbox';
import {
  createSupabaseMediaRetentionMethods,
} from './supabase-media-retention';
import {
  createSupabaseAdminClient,
} from './supabase-client';
import {
  PolicyError,
  SlotConflictError,
  type AdminBookingsRangeData,
  type BookingsRangeFilter,
  type CleanupExpiredSlotHoldsResult,
  type ClientPortalRecordData,
  type CreateSlotHoldInput,
  type DiagnoseAvailabilityInput,
  type DiagnoseAvailabilityOutput,
  type ManageBookingReadBundle,
  type PublicBootstrapData,
  type PublicServiceReviewsData,
  type QueryAvailabilityInput,
  type QueryAvailabilityOutput,
  type QuickSearchAvailabilityInput,
  type QuickSearchAvailabilityOutput,
  type RecordPaymentSplitsInput,
  type RegisterMediaAssetInput,
  type ResetClientDataResult,
  type SalonRepository,
  type SlotHoldResult,
  type UpsertClientPortalProfileInput,
  type ValidateCouponResult,
  type WhatsAppContactContextData,
} from './port';
import {
  createSupabaseOutboxMethods,
} from './supabase-outbox';
import {
  isRecord,
  asString,
  indexBookingAddonsByBookingId,
  indexRulesByScheduleId,
  indexStaffServicesByStaffId,
  mapSettingsRow,
  mapStaffRow,
  mapAdminUserRow,
  mapCategoryRow,
  mapServiceRow,
  mapAddonRow,
  mapScheduleRow,
  mapDateOverrideRow,
  mapPublicOverrideRow,
  mapCalendarConnectionRow,
  mapClientRow,
  mapSlotHoldRow,
  mapBookingRow,
  mapWorkflowRow,
  mapNotificationRow,
  mapGalleryRow,
  mapCouponRow,
  mapWaitlistRow,
  mapFunnelEventRow,
  mapBookingPaymentRow,
  mapReviewRow,
  mapInventoryItemRow,
  mapInventoryMovementRow,
  mapCashEntryRow,
  mapPaymentSplitRow,
  mapRecurringBlockRow,
  mapLoyaltyProgramRow,
  mapLoyaltyStampRow,
  mapCouponRedemptionRow,
  mapConsentRow,
  mapAuditLogRow,
  UUID_RE,
  normalizeMediaStoragePath,
  inferMediaFolder,
  inferContentTypeFromPath,
  mapMediaAssetRow,
  mapWhatsAppTemplateRow,
  mapWhatsAppMonthlyUsageRow,
  mapServicePackageRow,
  mapClientPackageRow,
  mapPushSubscriptionRow,
  isTypedRow,
  asBundleRows,
  mapWhatsAppThreadRow,
  mapWhatsAppMessageRow,
  type Tables,
  type Views,
  isUniqueViolationPgError,
  normalizeRpcUuid,
  computeBusyRangeForSlotIso,
  extractPgErrorCode,
  isSlotConflictPgError,
} from './supabase-mappers';
import {
  buildEmptyClientPortalSnapshot,
  assembleClientPortalSnapshot,
  assembleAdminBookingsRangeResult,
  buildFallbackServiceForBooking,
  buildFallbackStaffForBooking,
  buildFallbackClientForBooking,
} from './supabase-assemblers';
import {
  fetchSupabaseServicesByIds,
  fetchSupabaseBookingById,
  fetchSupabaseClientLoyaltySummary,
  hydrateBookingRowWithClient,
  phoneLookupVariants,
} from './supabase-lookups';
import {
  createSupabasePushMethods,
} from './supabase-push';
import {
  createSupabaseWhatsAppMessagingMethods,
} from './supabase-whatsapp-messaging';
import {
  createSupabaseScheduledNotificationMethods,
} from './supabase-scheduled-notifications';
import {
  createSupabaseCashEntryMethods,
} from './supabase-cash-entries';
import {
  createSupabaseRecurringBlockMethods,
} from './supabase-recurring-blocks';
import {
  createSupabaseWorkflowCalendarMethods,
} from './supabase-workflows-calendar';
import {
  createSupabaseGalleryMethods,
} from './supabase-gallery';
import {
  createSupabaseLoyaltyMethods,
} from './supabase-loyalty';
import {
  createSupabaseAuditMethods,
} from './supabase-audit';
import {
  createSupabaseAdminDomainMethods,
} from './supabase-admin-domains';
import {
  createSupabaseCatalogTeamMethods,
} from './supabase-catalog-team';
import {
  createSupabaseBookingWriteMethods,
} from './supabase-bookings-write';

function normalizeOptionalInstagram(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const stripped = trimmed
    .replace(/^https?:\/\/(?:www\.)?instagram\.com\//i, '')
    .replace(/^(?:www\.)?instagram\.com\//i, '')
    .replace(/[/?#].*$/, '')
    .replace(/^@+/, '')
    .trim();
  return stripped ? `@${stripped.toLowerCase()}` : null;
}

function parsePgTstzRange(rangeStr: string): { startAt: string; endAt: string } | null {
  const trimmed = rangeStr.trim();
  if (trimmed.length < 5) return null;
  const inner = trimmed.slice(1, -1);
  const commaIdx = inner.indexOf(',');
  if (commaIdx <= 0) return null;
  const rawStart = inner.slice(0, commaIdx).trim().replace(/^"|"$/g, '');
  const rawEnd = inner.slice(commaIdx + 1).trim().replace(/^"|"$/g, '');
  const startDate = new Date(rawStart);
  const endDate = new Date(rawEnd);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return null;
  }
  return {
    startAt: startDate.toISOString(),
    endAt: endDate.toISOString(),
  };
}

const POST_COMMIT_SIDE_EFFECT_MAX_WAIT_MS = 2500;

function tryRegisterWorkerWaitUntil(promise: Promise<unknown>): boolean {
  try {
    const cfContext: unknown = getCloudflareContext();
    if (!cfContext || typeof cfContext !== 'object') {
      return false;
    }
    const execCtx: unknown = Reflect.get(cfContext, 'ctx');
    if (!execCtx || typeof execCtx !== 'object') {
      return false;
    }
    const waitUntil: unknown = Reflect.get(execCtx, 'waitUntil');
    if (typeof waitUntil !== 'function') {
      return false;
    }
    Reflect.apply(waitUntil, execCtx, [promise]);
    return true;
  } catch {
    return false;
  }
}

export async function runPostCommitSideEffects(
  task: Promise<void>,
  maxWaitMs = POST_COMMIT_SIDE_EFFECT_MAX_WAIT_MS,
): Promise<void> {
  const safeTask = task.catch((err) => {
    logError('booking_post_commit_side_effects_failed', { error: err });
  });
  const registeredInWorker = tryRegisterWorkerWaitUntil(safeTask);
  if (!registeredInWorker) {
    await safeTask;
    return;
  }
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<void>((resolve) => {
    timerId = setTimeout(resolve, maxWaitMs);
  });
  try {
    await Promise.race([safeTask, timeoutPromise]);
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

export async function persistSupabaseScheduledNotifications(
  logs: ScheduledNotification[],
  clientOverride?: SupabaseClient<Database>,
): Promise<void> {
  if (logs.length === 0) return;
  const supabase = clientOverride ?? createSupabaseAdminClient();
  await supabase.from('scheduled_notifications').insert(
    logs.map((log) => ({
      booking_id: log.bookingId,
      client_id: log.clientId ?? null,
      workflow_id: log.workflowId,
      trigger_key: log.triggerKey ?? null,
      channel: log.channel,
      recipient: log.recipient,
      scheduled_for: log.scheduledFor,
      status: log.status,
      delivery_status:
        log.deliveryStatus ??
        (log.status === 'sent'
          ? 'sent'
          : log.status === 'failed'
            ? 'failed'
            : log.status === 'pending'
              ? 'queued'
              : null),
      subject: log.subject,
      preview_text: log.previewText,
      body_text: log.bodyText ?? log.previewText,
      provider_message_id: log.providerMessageId,
      error_message: log.errorMessage,
      attempts: log.attempts ?? (log.status === 'pending' ? 0 : 1),
      max_attempts: log.maxAttempts ?? 3,
      next_retry_at: log.nextRetryAt ?? null,
      last_attempt_at: log.lastAttemptAt ?? (log.sentAt ?? null),
      sent_at: log.sentAt,
    })),
  );
}

function computeBusyRangeForDateWindow(
  startDate: string,
  days: number,
): { fromIso: string; toIso: string } | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return undefined;
  const spanDays = Math.min(Math.max(Math.trunc(days), 1), 60);
  return {
    fromIso: `${shiftMetricDateKey(startDate, -1)}T00:00:00.000Z`,
    toIso: `${shiftMetricDateKey(startDate, spanDays + 1)}T23:59:59.999Z`,
  };
}

interface BusyIntervalSummaryRow {
  source_kind: string;
  source_id: string;
  staff_id: string;
  occupied_range: string;
  updated_at: string;
}

async function loadPublicBootstrapViaTables(
  supabase: SupabaseClient<Database>,
): Promise<PublicBootstrapData> {
  const [
    settingsRes,
    categoriesRes,
    servicesRes,
    addonsRes,
    staffRes,
    staffServicesRes,
    galleryRes,
    reviewsRes,
    scheduleRes,
  ] = await Promise.all([
    supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
    supabase.from('service_categories').select('*'),
    supabase.from('services').select('*').eq('is_active', true),
    supabase.from('service_addons').select('*').eq('is_active', true),
    supabase.from('staff_members').select('*').eq('is_active', true),
    supabase.from('staff_services').select('*'),
    supabase.from('gallery_items').select('*'),
    supabase.from('booking_reviews').select('rating'),
    supabase.from('availability_schedules').select('*').eq('is_default', true),
  ]);

  if (!settingsRes.data) {
    throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
  }

  const staffLinks = staffServicesRes.data ?? [];
  const scheduleRows = scheduleRes.data ?? [];
  const scheduleIds = scheduleRows.map((row) => row.id);
  const ruleRows =
    scheduleIds.length > 0
      ? ((await supabase.from('availability_rules').select('*').in('schedule_id', scheduleIds))
          .data ?? [])
      : [];
  const publicSchedules = scheduleRows.map((row) => mapScheduleRow(row, ruleRows));
  const ratings = reviewsRes.data ?? [];
  const count = ratings.length;
  const average =
    count > 0
      ? Number(
          (ratings.reduce((sum, r) => sum + r.rating, 0) / count).toFixed(1),
        )
      : 5.0;

  return {
    settings: toPublicSettingsDTO(mapSettingsRow(settingsRes.data)),
    categories: (categoriesRes.data ?? [])
      .map(mapCategoryRow)
      .toSorted((a, b) => a.displayOrder - b.displayOrder),
    services: (servicesRes.data ?? [])
      .map(mapServiceRow)
      .filter((s) => s.isPrivate !== true)
      .toSorted((a, b) => a.displayOrder - b.displayOrder)
      .map(toPublicServiceDTO),
    addons: (addonsRes.data ?? [])
      .map(mapAddonRow)
      .toSorted((a, b) => a.displayOrder - b.displayOrder),
    staff: (staffRes.data ?? [])
      .map((row) => mapStaffRow(row, staffLinks))
      .toSorted((a, b) => a.displayOrder - b.displayOrder)
      .map((member) => toPublicStaffDTO(member, publicSchedules)),
    gallery: (galleryRes.data ?? [])
      .map(mapGalleryRow)
      .toSorted((a, b) => a.displayOrder - b.displayOrder),
    reviewsSummary: { count, average },
  };
}

async function loadPublicReviewsViaTables(
  supabase: SupabaseClient<Database>,
): Promise<PublicCompletedReviewEntry[]> {
  const reviewsRes = await supabase.from('booking_reviews').select('*');
  const reviews = (reviewsRes.data ?? []).map(mapReviewRow);
  if (reviews.length === 0) {
    return [];
  }

  const bookingIds = Array.from(new Set(reviews.map((review) => review.bookingId)));
  const bookingsRes = await supabase
    .from('bookings')
    .select('*')
    .in('id', bookingIds)
    .eq('status', 'completed');
  const completedBookings = (bookingsRes.data ?? [])
    .map((row) => mapBookingRow(row, []))
    .filter((booking) => booking.status === 'completed');
  if (completedBookings.length === 0) {
    return [];
  }

  const bookingById = new Map(
    completedBookings.map((booking) => [booking.id, booking]),
  );
  const clientIds = Array.from(
    new Set(
      reviews.flatMap((review) => {
        const booking = bookingById.get(review.bookingId);
        if (!booking) return [];
        const targetId = review.clientId ?? booking.clientId;
        return targetId ? [targetId] : [];
      }),
    ),
  );
  const clientsRes =
    clientIds.length > 0
      ? await supabase.from('clients').select('*').in('id', clientIds)
      : { data: [] as Tables['clients']['Row'][] };
  const clientById = new Map(
    (clientsRes.data ?? []).map((row) => [row.id, mapClientRow(row)]),
  );

  const entries: PublicCompletedReviewEntry[] = [];
  for (const review of reviews) {
    const booking = bookingById.get(review.bookingId);
    if (!booking) continue;
    const client = clientById.get(review.clientId ?? booking.clientId);
    entries.push({
      review: toPublicReviewDTO(review, {
        serviceId: booking.serviceId,
        clientFullName: client?.fullName ?? null,
      }),
      extraServiceIds: booking.extraServiceIds ?? [],
    });
  }
  return entries;
}

async function loadPublicBundleViaRpcOrFallback(
  supabase: SupabaseClient<Database>,
): Promise<PublicBundleWithReviews> {
  const rpcRes = await supabase.rpc('get_public_bootstrap_bundle');
  const rpcData = rpcRes.data;
  if (!rpcRes.error && isRecord(rpcData)) {
    const rawSettings = rpcData.settings;
    if (!isTypedRow<Tables['salon_settings']['Row']>(rawSettings)) {
      throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
    }
    const staffLinks = asBundleRows<Tables['staff_services']['Row']>(
      rpcData.staff_services,
    );
    const bundleRuleRows = asBundleRows<Tables['availability_rules']['Row']>(rpcData.rules);
    const bundleSchedules = asBundleRows<Tables['availability_schedules']['Row']>(
      rpcData.schedules,
    ).map((row) => mapScheduleRow(row, bundleRuleRows));
    const rawSummary = isRecord(rpcData.reviews_summary) ? rpcData.reviews_summary : null;
    const count =
      rawSummary && typeof rawSummary.count === 'number' ? rawSummary.count : 0;
    const average =
      rawSummary && typeof rawSummary.average === 'number'
        ? Number(rawSummary.average.toFixed(1))
        : 5.0;

    const bootstrap: PublicBootstrapData = {
      settings: toPublicSettingsDTO(mapSettingsRow(rawSettings)),
      categories: asBundleRows<Tables['service_categories']['Row']>(rpcData.categories)
        .map(mapCategoryRow)
        .toSorted((a, b) => a.displayOrder - b.displayOrder),
      services: asBundleRows<Tables['services']['Row']>(rpcData.services)
        .map(mapServiceRow)
        .filter((s) => s.isActive && s.isPrivate !== true)
        .toSorted((a, b) => a.displayOrder - b.displayOrder)
        .map(toPublicServiceDTO),
      addons: asBundleRows<Tables['service_addons']['Row']>(rpcData.addons)
        .map(mapAddonRow)
        .filter((a) => a.isActive)
        .toSorted((a, b) => a.displayOrder - b.displayOrder),
      staff: asBundleRows<Tables['staff_members']['Row']>(rpcData.staff)
        .map((row) => mapStaffRow(row, staffLinks))
        .filter((st) => st.isActive)
        .toSorted((a, b) => a.displayOrder - b.displayOrder)
        .map((member) => toPublicStaffDTO(member, bundleSchedules)),
      gallery: asBundleRows<Tables['gallery_items']['Row']>(rpcData.gallery)
        .map(mapGalleryRow)
        .toSorted((a, b) => a.displayOrder - b.displayOrder),
      reviewsSummary: { count, average },
    };

    const rawCompleted = asBundleRows<{
      review?: unknown;
      service_id?: unknown;
      extra_service_ids?: unknown;
      client_full_name?: unknown;
    }>(rpcData.completed_reviews);
    const completedReviews: PublicCompletedReviewEntry[] = [];
    for (const item of rawCompleted) {
      if (!isTypedRow<Tables['booking_reviews']['Row']>(item.review)) continue;
      const mappedReview = mapReviewRow(item.review);
      const primaryServiceId = asString(item.service_id, '');
      const extraIds = Array.isArray(item.extra_service_ids)
        ? item.extra_service_ids.filter((id): id is string => typeof id === 'string')
        : [];
      const clientFullName =
        typeof item.client_full_name === 'string' ? item.client_full_name : null;
      completedReviews.push({
        review: toPublicReviewDTO(mappedReview, {
          serviceId: primaryServiceId,
          clientFullName,
        }),
        extraServiceIds: extraIds,
      });
    }

    return { bootstrap, completedReviews };
  }

  const [bootstrap, completedReviews] = await Promise.all([
    loadPublicBootstrapViaTables(supabase),
    loadPublicReviewsViaTables(supabase),
  ]);
  return { bootstrap, completedReviews };
}

function hydrateManageBundleBooking(bundle: Record<string, unknown>): BookingWithRelations | null {
  const rawBooking = bundle.booking;
  if (!isTypedRow<Tables['bookings']['Row']>(rawBooking)) {
    return null;
  }
  const rawSettings = bundle.settings;
  const defaultCommission = isTypedRow<Tables['salon_settings']['Row']>(rawSettings)
    ? rawSettings.default_commission_percent
    : 35;
  const mapped = mapBookingRow(
    rawBooking,
    asBundleRows<Tables['booking_addons']['Row']>(bundle.booking_addons),
  );
  const service = isTypedRow<Tables['services']['Row']>(bundle.service)
    ? mapServiceRow(bundle.service)
    : buildFallbackServiceForBooking(mapped);
  const staffLinks = asBundleRows<Tables['staff_services']['Row']>(bundle.staff_services);
  const staff = isTypedRow<Tables['staff_members']['Row']>(bundle.staff)
    ? mapStaffRow(bundle.staff, staffLinks)
    : buildFallbackStaffForBooking(mapped, defaultCommission);
  const client = isTypedRow<Tables['clients']['Row']>(bundle.client)
    ? mapClientRow(bundle.client)
    : buildFallbackClientForBooking(mapped);
  const review = isTypedRow<Tables['booking_reviews']['Row']>(bundle.review)
    ? mapReviewRow(bundle.review)
    : null;
  return { ...mapped, service, staff, client, review };
}

export function createSupabaseRepository(
  clock: Clock = systemClock,
  clientOverride?: SupabaseClient<Database>,
  repoOptions?: { usePublicRpcBundles?: boolean },
): SalonRepository {
  const getClient = (): SupabaseClient<Database> =>
    clientOverride ?? createSupabaseAdminClient();
  const usePublicRpcBundles = repoOptions?.usePublicRpcBundles ?? !clientOverride;

  async function hydrateAvailabilityContextResult(params: {
    supabase: SupabaseClient<Database>;
    serviceRow: Tables['services']['Row'];
    settingsRow: Tables['salon_settings']['Row'];
    extraServiceRows: Tables['services']['Row'][];
    uniqueExtraIds: string[];
    addonRows: Tables['service_addons']['Row'][];
    addonIds: string[];
    staffRows: Tables['staff_members']['Row'][];
    staffLinks: Tables['staff_services']['Row'][];
    scheduleRows: Tables['availability_schedules']['Row'][];
    ruleRows: Tables['availability_rules']['Row'][];
    publicOverrideRows: Views['public_busy_overrides']['Row'][];
    recurringBlockRows: Tables['recurring_blocks']['Row'][];
    busyIntervalRows: BusyIntervalSummaryRow[];
    holdRows: Tables['slot_holds']['Row'][];
    calendarRows: Tables['calendar_connections']['Row'][];
    waitlistOfferRows: Tables['waitlist_entries']['Row'][];
    offerServiceRows?: Tables['services']['Row'][];
    sessionToken?: string | null;
    ignoreBookingId?: string | null;
    waitlistOfferToken?: string | null;
  }): Promise<{
    settings: SalonSettings;
    service: Service;
    extraServices: Service[];
    addons: ServiceAddon[];
    eligibleStaff: StaffMember[];
    ctx: AvailabilityContext;
  }> {
    const settings = mapSettingsRow(params.settingsRow);
    const service = mapServiceRow(params.serviceRow);
    const extraServices = params.extraServiceRows
      .filter((row) => params.uniqueExtraIds.includes(row.id) && row.is_active)
      .map(mapServiceRow);
    if (extraServices.length !== params.uniqueExtraIds.length) {
      throw new PolicyError(
        'SERVICE_NOT_FOUND',
        'Uno de los servicios adicionales seleccionados no está disponible.',
      );
    }

    const addons = params.addonRows
      .filter((a) => params.addonIds.includes(a.id))
      .map(mapAddonRow);

    const requiredServiceIds = [service.id, ...extraServices.map((s) => s.id)];
    const allActiveStaff = params.staffRows.map((row) =>
      mapStaffRow(row, params.staffLinks),
    );
    const eligibleStaff = allActiveStaff.filter(
      (st) =>
        st.serviceIds.length === 0 ||
        requiredServiceIds.every((id) => st.serviceIds.includes(id)),
    );
    const schedules = params.scheduleRows.map((row) =>
      mapScheduleRow(row, params.ruleRows),
    );
    const dateOverrides = params.publicOverrideRows.map(mapPublicOverrideRow);
    const recurringBlocks = params.recurringBlockRows.map(mapRecurringBlockRow);
    const baseSlotHolds = params.holdRows.map(mapSlotHoldRow);
    const activeWaitlistOffers = params.waitlistOfferRows.map(mapWaitlistRow);
    const servicesById = new Map<string, Service>([
      [service.id, service],
      ...extraServices.map((srv): [string, Service] => [srv.id, srv]),
    ]);
    for (const offerSvcRow of params.offerServiceRows ?? []) {
      const mapped = mapServiceRow(offerSvcRow);
      servicesById.set(mapped.id, mapped);
    }
    const missingOfferServiceIds = Array.from(
      new Set(
        activeWaitlistOffers
          .filter(
            (entry) =>
              entry.status === 'notified' &&
              Boolean(entry.priorityOfferToken?.trim()) &&
              Boolean(entry.priorityOfferSlotStartAt) &&
              Boolean(entry.priorityOfferStaffId) &&
              Boolean(entry.priorityOfferExpiresAt) &&
              Date.parse(entry.priorityOfferExpiresAt ?? '') > clock.nowMs() &&
              !servicesById.has(entry.serviceId),
          )
          .map((entry) => entry.serviceId),
      ),
    );
    if (missingOfferServiceIds.length > 0) {
      const extraOfferServicesRes = await params.supabase
        .from('services')
        .select('*')
        .in('id', missingOfferServiceIds);
      for (const row of extraOfferServicesRes.data ?? []) {
        const mapped = mapServiceRow(row);
        servicesById.set(mapped.id, mapped);
      }
    }
    const waitlistOfferHolds = buildWaitlistOfferSlotHolds(
      activeWaitlistOffers,
      servicesById,
      clock.nowMs(),
      params.waitlistOfferToken,
    );
    const slotHolds = [...baseSlotHolds, ...waitlistOfferHolds];
    const calendarConnections = params.calendarRows.map(mapCalendarConnectionRow);

    const busyBookings: Booking[] = [];
    for (const interval of params.busyIntervalRows) {
      if (interval.source_kind !== 'booking') continue;
      if (params.ignoreBookingId && interval.source_id === params.ignoreBookingId) continue;
      const parsedRange = parsePgTstzRange(interval.occupied_range);
      if (!parsedRange) continue;
      busyBookings.push({
        id: interval.source_id,
        bookingCode: '',
        manageToken: '',
        idempotencyKey: null,
        serviceId: service.id,
        staffId: interval.staff_id,
        clientId: '',
        startAt: parsedRange.startAt,
        endAt: parsedRange.endAt,
        occupiedStartAt: parsedRange.startAt,
        occupiedEndAt: parsedRange.endAt,
        totalDurationMinutes: service.durationMinutes,
        subtotalCents: 0,
        discountCents: 0,
        totalPriceCents: 0,
        depositAmountCents: 0,
        couponCode: null,
        status: 'confirmed',
        source: 'web',
        clientNotes: '',
        internalNotes: '',
        inspoPhotoUrl: null,
        paymentProofUrl: null,
        googleEventId: null,
        cancellationReason: null,
        rescheduledFromId: null,
        addons: [],
        createdAt: interval.updated_at,
        updatedAt: interval.updated_at,
      });
    }

    const ctx: AvailabilityContext = {
      settings,
      service,
      extraServices,
      addons,
      staffMembers: eligibleStaff,
      schedules,
      dateOverrides,
      recurringBlocks,
      bookings: busyBookings,
      slotHolds,
      calendarConnections,
      now: clock.now(),
      callerSessionToken: params.sessionToken ?? null,
      ignoreBookingId: params.ignoreBookingId ?? null,
    };

    return { settings, service, extraServices, addons, eligibleStaff, ctx };
  }

  async function loadPublicAvailabilityContext(params: {
    serviceId: string;
    extraServiceIds?: string[];
    addonIds: string[];
    sessionToken?: string | null;
    ignoreBookingId?: string | null;
    waitlistOfferToken?: string | null;
    busyRange?: { fromIso: string; toIso: string };
  }): Promise<{
    settings: SalonSettings;
    service: Service;
    extraServices: Service[];
    addons: ServiceAddon[];
    eligibleStaff: StaffMember[];
    ctx: AvailabilityContext;
  }> {
    const supabase = getClient();
    const nowIso = clock.now().toISOString();
    const uniqueExtraIds = Array.from(
      new Set(
        (params.extraServiceIds ?? [])
          .map((id) => id.trim())
          .filter((id) => id.length > 0 && id !== params.serviceId),
      ),
    );

    if (
      usePublicRpcBundles &&
      UUID_RE.test(params.serviceId) &&
      uniqueExtraIds.every((id) => UUID_RE.test(id))
    ) {
      const rpcRes = await supabase.rpc('get_availability_context_bundle', {
        p_service_id: params.serviceId,
        p_extra_service_ids: uniqueExtraIds.length > 0 ? uniqueExtraIds : null,
        p_now: nowIso,
        p_busy_from: params.busyRange?.fromIso ?? null,
        p_busy_to: params.busyRange?.toIso ?? null,
      });
      const bundle = rpcRes.data;
      if (!rpcRes.error && isRecord(bundle)) {
        const rawSettings = bundle.settings;
        const rawService = bundle.service;
        if (!isTypedRow<Tables['salon_settings']['Row']>(rawSettings)) {
          throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
        }
        if (!isTypedRow<Tables['services']['Row']>(rawService)) {
          throw new PolicyError('SERVICE_NOT_FOUND', 'Servicio no encontrado.');
        }
        return hydrateAvailabilityContextResult({
          supabase,
          settingsRow: rawSettings,
          serviceRow: rawService,
          extraServiceRows: asBundleRows<Tables['services']['Row']>(bundle.extra_services),
          uniqueExtraIds,
          addonRows: asBundleRows<Tables['service_addons']['Row']>(bundle.addons),
          addonIds: params.addonIds,
          staffRows: asBundleRows<Tables['staff_members']['Row']>(bundle.staff),
          staffLinks: asBundleRows<Tables['staff_services']['Row']>(bundle.staff_services),
          scheduleRows: asBundleRows<Tables['availability_schedules']['Row']>(bundle.schedules),
          ruleRows: asBundleRows<Tables['availability_rules']['Row']>(bundle.rules),
          publicOverrideRows: asBundleRows<Views['public_busy_overrides']['Row']>(
            bundle.public_overrides,
          ),
          recurringBlockRows: asBundleRows<Tables['recurring_blocks']['Row']>(
            bundle.recurring_blocks,
          ),
          busyIntervalRows: asBundleRows<BusyIntervalSummaryRow>(bundle.busy_intervals),
          holdRows: asBundleRows<Tables['slot_holds']['Row']>(bundle.slot_holds),
          calendarRows: asBundleRows<Tables['calendar_connections']['Row']>(
            bundle.calendar_connections,
          ),
          waitlistOfferRows: asBundleRows<Tables['waitlist_entries']['Row']>(
            bundle.waitlist_offers,
          ),
          offerServiceRows: asBundleRows<Tables['services']['Row']>(bundle.offer_services),
          sessionToken: params.sessionToken,
          ignoreBookingId: params.ignoreBookingId,
          waitlistOfferToken: params.waitlistOfferToken,
        });
      }
    }

    let busyIntervalsQuery = supabase
      .from('public_busy_intervals')
      .select('source_kind, source_id, staff_id, occupied_range, updated_at');
    if (params.busyRange) {
      busyIntervalsQuery = busyIntervalsQuery.filter(
        'occupied_range',
        'ov',
        `[${params.busyRange.fromIso},${params.busyRange.toIso}]`,
      );
    }

    const [
      settingsRes,
      servicesRes,
      extraServicesRes,
      addonsRes,
      staffRes,
      staffServicesRes,
      schedulesRes,
      rulesRes,
      publicOverridesRes,
      recurringBlocksRes,
      busyIntervalsRes,
      holdsRes,
      calRes,
      waitlistOffersRes,
    ] = await Promise.all([
      supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
      supabase.from('services').select('*').eq('id', params.serviceId).maybeSingle(),
      uniqueExtraIds.length > 0
        ? supabase.from('services').select('*').in('id', uniqueExtraIds).eq('is_active', true)
        : Promise.resolve({ data: [] as Tables['services']['Row'][] }),
      supabase.from('service_addons').select('*').eq('is_active', true),
      supabase.from('staff_members').select('*').eq('is_active', true),
      supabase.from('staff_services').select('*'),
      supabase.from('availability_schedules').select('*'),
      supabase.from('availability_rules').select('*'),
      supabase.from('public_busy_overrides').select('*'),
      supabase.from('recurring_blocks').select('*').eq('is_active', true),
      busyIntervalsQuery,
      supabase.from('slot_holds').select('*').gt('expires_at', nowIso),
      supabase.from('calendar_connections').select('*').eq('is_connected', true),
      supabase
        .from('waitlist_entries')
        .select('*')
        .eq('status', 'notified')
        .gt('priority_offer_expires_at', nowIso),
    ]);

    if (!settingsRes.data) {
      throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
    }
    if (!servicesRes.data) {
      throw new PolicyError('SERVICE_NOT_FOUND', 'Servicio no encontrado.');
    }

    return hydrateAvailabilityContextResult({
      supabase,
      settingsRow: settingsRes.data,
      serviceRow: servicesRes.data,
      extraServiceRows: extraServicesRes.data ?? [],
      uniqueExtraIds,
      addonRows: addonsRes.data ?? [],
      addonIds: params.addonIds,
      staffRows: staffRes.data ?? [],
      staffLinks: staffServicesRes.data ?? [],
      scheduleRows: schedulesRes.data ?? [],
      ruleRows: rulesRes.data ?? [],
      publicOverrideRows: publicOverridesRes.data ?? [],
      recurringBlockRows: recurringBlocksRes.data ?? [],
      busyIntervalRows: busyIntervalsRes.data ?? [],
      holdRows: holdsRes.data ?? [],
      calendarRows: calRes.data ?? [],
      waitlistOfferRows: waitlistOffersRes.data ?? [],
      sessionToken: params.sessionToken,
      ignoreBookingId: params.ignoreBookingId,
      waitlistOfferToken: params.waitlistOfferToken,
    });
  }

  async function getSalonSettings(): Promise<SalonSettings> {
    const supabase = getClient();
    const settingsRes = await supabase
      .from('salon_settings')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    if (!settingsRes.data) {
      if (settingsRes.error) {
        logError('supabase_salon_settings_error', {
          code: settingsRes.error.code,
          message: settingsRes.error.message,
        });
      }
      throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
    }

    return mapSettingsRow(settingsRes.data);
  }

  async function getSnapshot(): Promise<Readonly<DemoDatabase>> {
    const supabase = getClient();
    const nowIso = clock.now().toISOString();

    const [
      settingsRes,
      staffRes,
      staffServicesRes,
      adminUsersRes,
      categoriesRes,
      servicesRes,
    ] = await Promise.all([
      supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
      supabase.from('staff_members').select('*'),
      supabase.from('staff_services').select('*'),
      supabase.from('admin_users').select('*'),
      supabase.from('service_categories').select('*'),
      supabase.from('services').select('*'),
    ]);

    if (!settingsRes.data) {
      if (settingsRes.error) {
        logError('supabase_snapshot_settings_error', {
          code: settingsRes.error.code,
          message: settingsRes.error.message,
        });
      }
      throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
    }

    const [
      addonsRes,
      schedulesRes,
      rulesRes,
      overridesRes,
      calendarsRes,
      clientsRes,
    ] = await Promise.all([
      supabase.from('service_addons').select('*'),
      supabase.from('availability_schedules').select('*'),
      supabase.from('availability_rules').select('*'),
      supabase.from('date_overrides').select('*'),
      supabase.from('calendar_connections').select('*'),
      supabase.from('clients').select('*'),
    ]);

    const [
      holdsRes,
      bookingsRes,
      bookingAddonsRes,
      workflowsRes,
      notificationsRes,
      galleryRes,
    ] = await Promise.all([
      supabase.from('slot_holds').select('*').gt('expires_at', nowIso),
      supabase.from('bookings').select('*'),
      supabase.from('booking_addons').select('*'),
      supabase.from('notification_workflows').select('*'),
      supabase.from('scheduled_notifications').select('*'),
      supabase.from('gallery_items').select('*'),
    ]);

    const [
      couponsRes,
      waitlistRes,
      reviewsRes,
      inventoryRes,
      movementsRes,
      cashRes,
    ] = await Promise.all([
      supabase.from('coupons').select('*'),
      supabase.from('waitlist_entries').select('*'),
      supabase.from('booking_reviews').select('*'),
      supabase.from('inventory_items').select('*'),
      supabase.from('inventory_movements').select('*'),
      supabase.from('cash_register_entries').select('*'),
    ]);

    const [
      paymentSplitsRes,
      recurringBlocksRes,
      loyaltyProgramsRes,
      loyaltyStampsRes,
      couponRedemptionsRes,
      consentsRes,
    ] = await Promise.all([
      supabase.from('payment_splits').select('*'),
      supabase.from('recurring_blocks').select('*'),
      supabase.from('loyalty_programs').select('*'),
      supabase.from('loyalty_stamps').select('*'),
      supabase.from('coupon_redemptions').select('*'),
      supabase.from('consents').select('*'),
    ]);

    const [
      auditLogsRes,
      bookingPaymentsRes,
      mediaAssetsRes,
      whatsappTemplatesRes,
      whatsappMonthlyUsageRes,
      funnelEventsRes,
      whatsappThreadsRes,
      whatsappMessagesRes,
      servicePackagesRes,
      clientPackagesRes,
      pushSubscriptionsRes,
    ] = await Promise.all([
      supabase.from('audit_logs').select('*'),
      supabase.from('booking_payments').select('*'),
      supabase.from('media_assets').select('*'),
      supabase.from('whatsapp_templates').select('*'),
      supabase.from('whatsapp_monthly_usage').select('*'),
      supabase.from('funnel_events').select('*'),
      supabase.from('whatsapp_threads').select('*'),
      supabase.from('whatsapp_messages').select('*'),
      supabase.from('service_packages').select('*'),
      supabase.from('client_packages').select('*'),
      supabase.from('push_subscriptions').select('*'),
    ]);

    const staffLinks = indexStaffServicesByStaffId(staffServicesRes.data ?? []);
    const ruleRows = indexRulesByScheduleId(rulesRes.data ?? []);
    const bookingAddonRows = indexBookingAddonsByBookingId(bookingAddonsRes.data ?? []);

    return {
      settings: mapSettingsRow(settingsRes.data),
      staff: (staffRes.data ?? []).map((row) => mapStaffRow(row, staffLinks)),
      adminUsers: (adminUsersRes.data ?? []).map(mapAdminUserRow),
      categories: (categoriesRes.data ?? []).map(mapCategoryRow),
      services: (servicesRes.data ?? []).map(mapServiceRow),
      addons: (addonsRes.data ?? []).map(mapAddonRow),
      schedules: (schedulesRes.data ?? []).map((row) => mapScheduleRow(row, ruleRows)),
      dateOverrides: (overridesRes.data ?? []).map(mapDateOverrideRow),
      calendarConnections: (calendarsRes.data ?? []).map(mapCalendarConnectionRow),
      clients: (clientsRes.data ?? []).map(mapClientRow),
      slotHolds: (holdsRes.data ?? []).map(mapSlotHoldRow),
      bookings: (bookingsRes.data ?? []).map((row) => mapBookingRow(row, bookingAddonRows)),
      workflows: (workflowsRes.data ?? []).map(mapWorkflowRow),
      notifications: (notificationsRes.data ?? []).map(mapNotificationRow),
      gallery: (galleryRes.data ?? []).map(mapGalleryRow),
      coupons: (couponsRes.data ?? []).map(mapCouponRow),
      waitlist: (waitlistRes.data ?? []).map(mapWaitlistRow),
      reviews: (reviewsRes.data ?? []).map(mapReviewRow),
      inventory: (inventoryRes.data ?? []).map(mapInventoryItemRow),
      inventoryMovements: (movementsRes.data ?? []).map(mapInventoryMovementRow),
      cashEntries: (cashRes.data ?? []).map(mapCashEntryRow),
      paymentSplits: (paymentSplitsRes.data ?? []).map(mapPaymentSplitRow),
      recurringBlocks: (recurringBlocksRes.data ?? []).map(mapRecurringBlockRow),
      loyaltyPrograms: (loyaltyProgramsRes.data ?? []).map(mapLoyaltyProgramRow),
      loyaltyStamps: (loyaltyStampsRes.data ?? []).map(mapLoyaltyStampRow),
      couponRedemptions: (couponRedemptionsRes.data ?? []).map(mapCouponRedemptionRow),
      consents: (consentsRes.data ?? []).map(mapConsentRow),
      auditLogs: (auditLogsRes.data ?? []).map(mapAuditLogRow),
      bookingPayments: (bookingPaymentsRes.data ?? []).map(mapBookingPaymentRow),
      mediaAssets: (mediaAssetsRes.data ?? []).map(mapMediaAssetRow),
      whatsappTemplates: (whatsappTemplatesRes.data ?? [])
        .map(mapWhatsAppTemplateRow)
        .filter((tpl): tpl is WhatsAppTemplateConfig => tpl !== null),
      whatsappMonthlyUsage: (whatsappMonthlyUsageRes.data ?? []).map(
        mapWhatsAppMonthlyUsageRow,
      ),
      whatsappThreads: (whatsappThreadsRes.data ?? []).map(mapWhatsAppThreadRow),
      whatsappMessages: (whatsappMessagesRes.data ?? []).map(mapWhatsAppMessageRow),
      funnelEvents: (funnelEventsRes.data ?? []).map(mapFunnelEventRow),
      servicePackages: (servicePackagesRes.data ?? []).map(mapServicePackageRow),
      clientPackages: (clientPackagesRes.data ?? []).map(mapClientPackageRow),
      pushSubscriptions: (pushSubscriptionsRes.data ?? []).map(mapPushSubscriptionRow),
    };
  }

  async function loadTargetedBookingsRange(
    filter: BookingsRangeFilter | undefined,
    includePayments: boolean,
  ): Promise<AdminBookingsRangeData> {
    const supabase = getClient();
    const isSpecialist = filter?.role === 'specialist';
    const rawFilterStaffId =
      filter?.staffId && filter.staffId !== 'all' ? filter.staffId.trim() : null;
    const rawStaffMemberId = filter?.staffMemberId?.trim() || null;
    const fromKey = filter?.from?.trim() || null;
    const toKey = filter?.to?.trim() || null;
    const rpcStaffMemberId = normalizeRpcUuid(rawStaffMemberId);
    const rpcFilterStaffId = normalizeRpcUuid(rawFilterStaffId);

    if (
      usePublicRpcBundles &&
      (!rawStaffMemberId || rpcStaffMemberId) &&
      (!rawFilterStaffId || rpcFilterStaffId)
    ) {
      const rpcRes = await supabase.rpc('get_admin_bookings_range_bundle', {
        p_role: filter?.role ?? '',
        p_staff_member_id: rpcStaffMemberId,
        p_filter_staff_id: rpcFilterStaffId,
        p_from_date: fromKey,
        p_to_date: toKey,
        p_include_payments: includePayments,
      });
      const bundle = rpcRes.data;
      if (!rpcRes.error && isRecord(bundle)) {
        const timezone =
          typeof bundle.timezone === 'string' && bundle.timezone.trim()
            ? bundle.timezone.trim()
            : 'America/Mexico_City';
        const defaultCommissionPercent =
          typeof bundle.default_commission_percent === 'number' &&
          Number.isFinite(bundle.default_commission_percent)
            ? bundle.default_commission_percent
            : 35;
        return assembleAdminBookingsRangeResult({
          timezone,
          defaultCommissionPercent,
          bookingRows: asBundleRows<Tables['bookings']['Row']>(bundle.bookings),
          bookingAddonRows: asBundleRows<Tables['booking_addons']['Row']>(
            bundle.booking_addons,
          ),
          serviceRows: asBundleRows<Tables['services']['Row']>(bundle.services),
          staffRows: asBundleRows<Tables['staff_members']['Row']>(bundle.staff),
          staffServiceRows: asBundleRows<Tables['staff_services']['Row']>(
            bundle.staff_services,
          ),
          clientRows: asBundleRows<Tables['clients']['Row']>(bundle.clients),
          reviewRows: asBundleRows<Tables['booking_reviews']['Row']>(bundle.reviews),
          splitRows: asBundleRows<Tables['payment_splits']['Row']>(
            bundle.payment_splits,
          ),
          cashRows: asBundleRows<Tables['cash_register_entries']['Row']>(
            bundle.cash_entries,
          ),
          includePayments,
        });
      }
    }

    if (isSpecialist && !filter?.staffMemberId) {
      const settingsRes = await supabase
        .from('salon_settings')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();
      return {
        bookings: [],
        paymentSplits: [],
        cashEntries: [],
        timezone: settingsRes.data?.timezone || 'America/Mexico_City',
      };
    }

    const effectiveStaffId = isSpecialist
      ? (filter?.staffMemberId ?? null)
      : filter?.staffId && filter.staffId !== 'all'
        ? filter.staffId
        : null;
    const bufferedFromIso = fromKey
      ? `${shiftMetricDateKey(fromKey, -1)}T00:00:00.000Z`
      : null;
    const bufferedToIso = toKey
      ? `${shiftMetricDateKey(toKey, 1)}T23:59:59.999Z`
      : null;

    let bookingsQuery = supabase.from('bookings').select('*');
    if (effectiveStaffId) {
      bookingsQuery = bookingsQuery.eq('staff_id', effectiveStaffId);
    }
    if (bufferedFromIso) {
      bookingsQuery = bookingsQuery.gte('start_at', bufferedFromIso);
    }
    if (bufferedToIso) {
      bookingsQuery = bookingsQuery.lte('start_at', bufferedToIso);
    }

    const staffQuery = effectiveStaffId
      ? supabase.from('staff_members').select('*').eq('id', effectiveStaffId)
      : supabase.from('staff_members').select('*');
    const staffServicesQuery = effectiveStaffId
      ? supabase.from('staff_services').select('*').eq('staff_id', effectiveStaffId)
      : supabase.from('staff_services').select('*');

    const [settingsRes, bookingsRes, servicesRes, staffRes, staffServicesRes] =
      await Promise.all([
        supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
        bookingsQuery,
        supabase.from('services').select('*'),
        staffQuery,
        staffServicesQuery,
      ]);

    const timezone = settingsRes.data?.timezone || 'America/Mexico_City';
    const rawBookingRows = bookingsRes.data ?? [];
    const filteredRows = rawBookingRows.filter((row) => {
      if (effectiveStaffId && row.staff_id !== effectiveStaffId) return false;
      if (fromKey || toKey) {
        const startDate = new Date(row.start_at);
        if (Number.isNaN(startDate.getTime())) return false;
        const dateKey = getDateKeyInTimezone(startDate, timezone);
        if (fromKey && dateKey < fromKey) return false;
        if (toKey && dateKey > toKey) return false;
      }
      return true;
    });

    if (filteredRows.length === 0) {
      return { bookings: [], paymentSplits: [], cashEntries: [], timezone };
    }

    const bookingIds = filteredRows.map((row) => row.id);
    const clientIds = Array.from(new Set(filteredRows.map((row) => row.client_id)));

    const [clientsRes, addonsRes, reviewsRes, splitsRes, cashRes] = await Promise.all([
      supabase.from('clients').select('*').in('id', clientIds),
      bookingIds.length > 0
        ? supabase.from('booking_addons').select('*').in('booking_id', bookingIds)
        : Promise.resolve({ data: [] as Tables['booking_addons']['Row'][] }),
      bookingIds.length > 0
        ? supabase.from('booking_reviews').select('*').in('booking_id', bookingIds)
        : Promise.resolve({ data: [] as Tables['booking_reviews']['Row'][] }),
      includePayments
        ? supabase.from('payment_splits').select('*').in('booking_id', bookingIds)
        : Promise.resolve({ data: [] as Tables['payment_splits']['Row'][] }),
      includePayments
        ? supabase
            .from('cash_register_entries')
            .select('*')
            .in('booking_id', bookingIds)
        : Promise.resolve({ data: [] as Tables['cash_register_entries']['Row'][] }),
    ]);

    return assembleAdminBookingsRangeResult({
      timezone,
      defaultCommissionPercent: settingsRes.data?.default_commission_percent ?? 35,
      bookingRows: filteredRows,
      bookingAddonRows: addonsRes.data ?? [],
      serviceRows: servicesRes.data ?? [],
      staffRows: staffRes.data ?? [],
      staffServiceRows: staffServicesRes.data ?? [],
      clientRows: clientsRes.data ?? [],
      reviewRows: reviewsRes.data ?? [],
      splitRows: splitsRes.data ?? [],
      cashRows: cashRes.data ?? [],
      includePayments,
    });
  }

  async function registerMediaAssetInternal(
    input: RegisterMediaAssetInput,
  ): Promise<MediaAssetRecord> {
    const supabase = getClient();
    const storagePath = normalizeMediaStoragePath(input.storagePath);
    if (!storagePath) {
      throw new PolicyError(
        'INVALID_MEDIA_URL',
        'No pudimos abrir el archivo solicitado. Vuelve a subir la imagen.',
      );
    }
    const existingRes = await supabase
      .from('media_assets')
      .select('*')
      .eq('storage_path', storagePath)
      .maybeSingle();

    if (existingRes.data) {
      if (
        existingRes.data.booking_id &&
        input.bookingId &&
        existingRes.data.booking_id !== input.bookingId
      ) {
        throw new PolicyError(
          'INVALID_MEDIA_URL',
          'Este archivo ya pertenece a otra cita. Sube una imagen nueva.',
        );
      }
      if (
        existingRes.data.client_id &&
        input.clientId &&
        existingRes.data.client_id !== input.clientId
      ) {
        throw new PolicyError(
          'INVALID_MEDIA_URL',
          'Este archivo pertenece a otra clienta. Sube una imagen nueva.',
        );
      }
      const patch: Tables['media_assets']['Update'] = {};
      if (!existingRes.data.booking_id && input.bookingId !== undefined && input.bookingId !== null) {
        patch.booking_id = input.bookingId;
      }
      if (!existingRes.data.client_id && input.clientId !== undefined && input.clientId !== null) {
        patch.client_id = input.clientId;
      }
      if (input.contentType) {
        patch.content_type = input.contentType;
      }
      if (input.sizeBytes > 0) {
        patch.size_bytes = Math.floor(input.sizeBytes);
      }
      if (Object.keys(patch).length === 0) {
        return mapMediaAssetRow(existingRes.data);
      }
      const updated = await supabase
        .from('media_assets')
        .update(patch)
        .eq('id', existingRes.data.id)
        .select('*')
        .single();
      if (updated.error || !updated.data) {
        throw new PolicyError(
          'MEDIA_ASSET_UPDATE_FAILED',
          humanizeError(updated.error?.message, 'No se pudo actualizar la imagen.'),
        );
      }
      return mapMediaAssetRow(updated.data);
    }

    const inserted = await supabase
      .from('media_assets')
      .insert({
        storage_path: storagePath,
        folder: input.folder,
        booking_id: input.bookingId ?? null,
        client_id: input.clientId ?? null,
        content_type: input.contentType,
        size_bytes: Math.max(0, Math.floor(input.sizeBytes)),
        ...(input.createdAt ? { created_at: input.createdAt } : {}),
      })
      .select('*')
      .single();

    if (inserted.error || !inserted.data) {
      throw new PolicyError(
        'MEDIA_ASSET_REGISTER_FAILED',
        humanizeError(inserted.error?.message, 'No se pudo guardar la imagen.'),
      );
    }
    return mapMediaAssetRow(inserted.data);
  }

  async function persistScheduledNotifications(
    logs: ScheduledNotification[],
  ): Promise<void> {
    if (logs.length === 0) return;
    const supabase = getClient();
    await supabase.from('scheduled_notifications').insert(
      logs.map((log) => ({
        booking_id: log.bookingId,
        client_id: log.clientId ?? null,
        workflow_id: log.workflowId,
        trigger_key: log.triggerKey ?? null,
        channel: log.channel,
        recipient: log.recipient,
        scheduled_for: log.scheduledFor,
        status: log.status,
        delivery_status:
          log.deliveryStatus ??
          (log.status === 'sent'
            ? 'sent'
            : log.status === 'failed'
              ? 'failed'
              : log.status === 'pending'
                ? 'queued'
                : null),
        subject: log.subject,
        preview_text: log.previewText,
        body_text: log.bodyText ?? log.previewText,
        provider_message_id: log.providerMessageId,
        error_message: log.errorMessage,
        attempts: log.attempts ?? (log.status === 'pending' ? 0 : 1),
        max_attempts: log.maxAttempts ?? 3,
        next_retry_at: log.nextRetryAt ?? null,
        last_attempt_at: log.lastAttemptAt ?? (log.sentAt ?? null),
        sent_at: log.sentAt,
      })),
    );
  }

  async function validateCouponCode(
    code: string,
    subtotalCents: number,
    clientId?: string | null,
  ): Promise<ValidateCouponResult> {
    const supabase = getClient();
    const normalized = code.trim().toUpperCase();
    const { data, error } = await supabase
      .from('coupons')
      .select('*')
      .eq('code', normalized)
      .eq('is_active', true)
      .maybeSingle();

    if (error || !data) {
      return { valid: false, error: 'Código no válido o inactivo.' };
    }
    const coupon = mapCouponRow(data);
    if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() <= clock.nowMs()) {
      return { valid: false, error: 'Este código ya expiró.' };
    }
    if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
      return { valid: false, error: 'Este código alcanzó su límite de usos.' };
    }
    if (subtotalCents < coupon.minSubtotalCents) {
      return {
        valid: false,
        error: `Monto mínimo requerido: $${(coupon.minSubtotalCents / 100).toFixed(0)} MXN.`,
      };
    }

    const cleanClientId = clientId?.trim() || null;
    if (coupon.kind === 'coupon' && cleanClientId) {
      const redemptionRes = await supabase
        .from('coupon_redemptions')
        .select('id')
        .eq('coupon_id', coupon.id)
        .eq('client_id', cleanClientId)
        .eq('status', 'active')
        .limit(1);
      if ((redemptionRes.data ?? []).length > 0) {
        return {
          valid: false,
          error: 'Ya usaste este cupón en una cita activa.',
        };
      }
    }

    let discountCents = 0;
    if (coupon.kind === 'gift_card') {
      const balance = coupon.remainingBalanceCents ?? coupon.discountValue;
      if (balance <= 0) {
        return { valid: false, error: 'Esta tarjeta de regalo ya no tiene saldo disponible.' };
      }
      discountCents = Math.min(subtotalCents, balance);
    } else if (coupon.discountType === 'percent') {
      discountCents = Math.round((subtotalCents * coupon.discountValue) / 100);
    } else {
      discountCents = Math.min(subtotalCents, coupon.discountValue);
    }

    return { valid: true, coupon, discountCents };
  }

  async function hydrateBookingRowTargeted(
    bookingRow: Tables['bookings']['Row'],
  ): Promise<BookingWithRelations> {
    return hydrateBookingRowWithClient(getClient(), bookingRow);
  }

  async function getBookingByIdHydrated(bookingId: string): Promise<BookingWithRelations> {
    const supabase = getClient();
    const bookingRes = await supabase
      .from('bookings')
      .select('*')
      .eq('id', bookingId)
      .maybeSingle();
    if (!bookingRes.data) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    return hydrateBookingRowTargeted(bookingRes.data);
  }

  return {
    ...createSupabaseWhatsAppInboxMethods(getClient, clock),
    ...createSupabasePackageMethods(getClient, clock),
    ...createSupabaseScheduledNotificationMethods(getClient, clock),
    ...createSupabaseCashEntryMethods(getClient, clock),
    ...createSupabaseRecurringBlockMethods(getClient),
    ...createSupabaseWorkflowCalendarMethods(getClient, clock),
    ...createSupabaseGalleryMethods(getClient),
    ...createSupabaseLoyaltyMethods(getClient),
    ...createSupabaseAuditMethods(getClient, clock),
    getSalonSettings,
    getSnapshot,

    ...createSupabaseAdminDomainMethods(getClient, clock, { usePublicRpcBundles }),
    ...createSupabaseCatalogTeamMethods(getClient, clock, {
      getSalonSettings,
      clientOverride,
    }),

    async getClientById(clientId: string): Promise<ClientProfile | null> {
      const cleanId = clientId.trim();
      if (!cleanId) return null;
      const supabase = getClient();
      const { data } = await supabase
        .from('clients')
        .select('*')
        .eq('id', cleanId)
        .maybeSingle();
      return data ? mapClientRow(data) : null;
    },

    async getBookingById(bookingId: string): Promise<BookingWithRelations | null> {
      return fetchSupabaseBookingById(bookingId, getClient());
    },

    async listActiveAdminUsers(): Promise<AdminUser[]> {
      const supabase = getClient();
      const { data } = await supabase
        .from('admin_users')
        .select('*')
        .eq('is_active', true);
      return (data ?? []).map(mapAdminUserRow).filter((u) => u.isActive);
    },

    async listActiveServices(limit?: number): Promise<Service[]> {
      const supabase = getClient();
      let query = supabase
        .from('services')
        .select('*')
        .eq('is_active', true)
        .order('display_order', { ascending: true });
      if (limit !== undefined && limit > 0) {
        query = query.limit(Math.floor(limit));
      }
      const { data } = await query;
      const active = (data ?? [])
        .map(mapServiceRow)
        .filter((s) => s.isActive)
        .toSorted((a, b) => a.displayOrder - b.displayOrder);
      return limit !== undefined && limit > 0
        ? active.slice(0, Math.floor(limit))
        : active;
    },

    async listStaffOverrideDates(staffId: string): Promise<string[]> {
      const cleanStaffId = staffId.trim();
      if (!cleanStaffId) return [];
      const supabase = getClient();
      const { data } = await supabase
        .from('date_overrides')
        .select('staff_id, override_date')
        .eq('staff_id', cleanStaffId);
      return (data ?? [])
        .filter((row) => row.staff_id === cleanStaffId)
        .map((row) => row.override_date);
    },

    async listStaffClientIds(staffId: string): Promise<string[]> {
      const cleanStaffId = staffId.trim();
      if (!cleanStaffId) return [];
      const supabase = getClient();
      const { data } = await supabase
        .from('bookings')
        .select('client_id, staff_id')
        .eq('staff_id', cleanStaffId);
      return Array.from(
        new Set(
          (data ?? [])
            .filter((row) => row.staff_id === cleanStaffId)
            .map((row) => row.client_id),
        ),
      );
    },

    async diagnoseAvailability(
      params: DiagnoseAvailabilityInput,
    ): Promise<DiagnoseAvailabilityOutput> {
      const supabase = getClient();
      const isSpecialist = params.role === 'specialist';
      const requestedStaffId = params.staffId?.trim() || '';
      const scopedBlockStaffId = isSpecialist
        ? (params.staffMemberId ?? null)
        : requestedStaffId || null;

      let blocksQuery = supabase.from('recurring_blocks').select('*');
      if (scopedBlockStaffId) {
        blocksQuery = blocksQuery.eq('staff_id', scopedBlockStaffId);
      }

      const [settingsRes, servicesRes, staffRes, staffServicesRes, blocksRes] =
        await Promise.all([
          supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
          supabase.from('services').select('*'),
          supabase.from('staff_members').select('*'),
          supabase.from('staff_services').select('*'),
          blocksQuery,
        ]);

      if (!settingsRes.data) {
        throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
      }

      const settings = mapSettingsRow(settingsRes.data);
      const tz = settings.timezone || 'America/Mexico_City';
      const date = params.date?.trim() || getDateKeyInTimezone(clock.now(), tz);
      const services = (servicesRes.data ?? [])
        .map(mapServiceRow)
        .toSorted((a, b) => a.displayOrder - b.displayOrder);
      const staffLinks = staffServicesRes.data ?? [];
      const staffMembers = (staffRes.data ?? [])
        .map((row) => mapStaffRow(row, staffLinks))
        .toSorted((a, b) => a.displayOrder - b.displayOrder);
      const allBlocks = (blocksRes.data ?? []).map(mapRecurringBlockRow);
      const scopedBlocks = isSpecialist
        ? params.staffMemberId
          ? allBlocks.filter((b) => b.staffId === params.staffMemberId)
          : []
        : requestedStaffId
          ? allBlocks.filter((b) => b.staffId === requestedStaffId)
          : allBlocks;

      const targetStaffId = isSpecialist
        ? (params.staffMemberId ?? '')
        : requestedStaffId || staffMembers[0]?.id || '';
      const targetServiceId = params.serviceId?.trim() || services[0]?.id || '';
      const service = services.find((s) => s.id === targetServiceId);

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
      const cleanExtraServiceIds = Array.from(
        new Set(
          (params.extraServiceIds ?? [])
            .map((id) => id.trim())
            .filter((id) => id.length > 0 && id !== service.id),
        ),
      );
      const extraServices = services.filter(
        (s) => cleanExtraServiceIds.includes(s.id) && s.isActive,
      );

      const nowIso = clock.now().toISOString();
      const bufferedFromIso = `${shiftMetricDateKey(date, -1)}T00:00:00.000Z`;
      const bufferedToIso = `${shiftMetricDateKey(date, 1)}T23:59:59.999Z`;

      const [addonsRes, schedulesRes, overridesRes, bookingsRes, holdsRes, calendarsRes] =
        await Promise.all([
          cleanAddonIds.length > 0
            ? supabase
                .from('service_addons')
                .select('*')
                .in('id', cleanAddonIds)
                .eq('is_active', true)
            : Promise.resolve({ data: [] as Tables['service_addons']['Row'][] }),
          supabase
            .from('availability_schedules')
            .select('*')
            .eq('staff_id', targetStaffId),
          supabase.from('date_overrides').select('*').eq('staff_id', targetStaffId),
          supabase
            .from('bookings')
            .select('*')
            .eq('staff_id', targetStaffId)
            .gte('start_at', bufferedFromIso)
            .lte('start_at', bufferedToIso),
          supabase
            .from('slot_holds')
            .select('*')
            .eq('staff_id', targetStaffId)
            .gt('expires_at', nowIso),
          supabase
            .from('calendar_connections')
            .select('*')
            .eq('staff_id', targetStaffId),
        ]);

      const scheduleRows = (schedulesRes.data ?? []).filter(
        (row) => row.staff_id === targetStaffId,
      );
      const scheduleIds = scheduleRows.map((row) => row.id);
      const rulesRes =
        scheduleIds.length > 0
          ? await supabase
              .from('availability_rules')
              .select('*')
              .in('schedule_id', scheduleIds)
          : { data: [] as Tables['availability_rules']['Row'][] };

      const addons = (addonsRes.data ?? [])
        .map(mapAddonRow)
        .filter((a) => cleanAddonIds.includes(a.id) && a.isActive);
      const schedules = scheduleRows.map((row) =>
        mapScheduleRow(row, rulesRes.data ?? []),
      );
      const dateOverrides = (overridesRes.data ?? [])
        .filter((row) => row.staff_id === targetStaffId)
        .map(mapDateOverrideRow);
      const bookings = (bookingsRes.data ?? [])
        .filter((row) => row.staff_id === targetStaffId)
        .map((row) => mapBookingRow(row, []));
      const slotHolds = (holdsRes.data ?? [])
        .filter((row) => row.staff_id === targetStaffId)
        .map(mapSlotHoldRow);
      const calendarConnections = (calendarsRes.data ?? [])
        .filter((row) => row.staff_id === targetStaffId)
        .map(mapCalendarConnectionRow);

      const diagnosis = diagnoseDateSlots(
        {
          settings,
          service,
          extraServices,
          addons,
          staffMembers,
          schedules,
          dateOverrides,
          recurringBlocks: allBlocks,
          bookings,
          slotHolds,
          calendarConnections,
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
      const supabase = getClient();
      if (!usePublicRpcBundles) {
        return loadPublicBootstrapViaTables(supabase);
      }
      const bundle = await getOrLoadPublicBundleSWR(() =>
        loadPublicBundleViaRpcOrFallback(supabase),
      );
      return bundle.bootstrap;
    },

    async getPublicServiceBySlug(slug: string): Promise<PublicServiceDTO | null> {
      const trimmed = slug.trim();
      if (!trimmed) return null;
      const supabase = getClient();
      const res = await supabase
        .from('services')
        .select('*')
        .eq('slug', trimmed)
        .eq('is_active', true)
        .maybeSingle();
      if (!res.data || !res.data.is_active || res.data.slug !== trimmed) {
        return null;
      }
      return toPublicServiceDTO(mapServiceRow(res.data));
    },

    async getPublicReviewsForService(
      serviceId: string | null,
    ): Promise<PublicServiceReviewsData> {
      const supabase = getClient();
      if (!usePublicRpcBundles) {
        return buildPublicServiceReviews(
          await loadPublicReviewsViaTables(supabase),
          serviceId,
        );
      }
      const bundle = await getOrLoadPublicBundleSWR(() =>
        loadPublicBundleViaRpcOrFallback(supabase),
      );
      return buildPublicServiceReviews(bundle.completedReviews, serviceId);
    },

    async getClientPortalRecordByPhone(
      phoneE164: string,
    ): Promise<ClientPortalRecordData> {
      const normalized = normalizePhoneE164(phoneE164);
      if (!normalized) {
        return { client: null, latestBooking: null };
      }
      const supabase = getClient();
      const clientsRes = await supabase
        .from('clients')
        .select('*')
        .in('phone_e164', phoneLookupVariants(normalized));
      const matchedRow = (clientsRes.data ?? []).find((row) =>
        phonesMatchE164(row.phone_e164, normalized),
      );
      if (!matchedRow) {
        return { client: null, latestBooking: null };
      }
      const client = mapClientRow(matchedRow);
      const [bookingsRes, consentsRes] = await Promise.all([
        supabase
          .from('bookings')
          .select('*')
          .eq('client_id', client.id)
          .neq('status', 'canceled')
          .order('start_at', { ascending: false })
          .limit(1),
        supabase
          .from('consents')
          .select('*')
          .eq('client_id', client.id)
          .order('accepted_at', { ascending: false })
          .limit(1),
      ]);
      const marketingOptIn = latestMarketingOptIn(
        (consentsRes.data ?? []).map(mapConsentRow),
        client.id,
      );
      let latestBooking: ClientPortalRecordData['latestBooking'] = null;
      let latestStartMs = -Infinity;
      for (const row of bookingsRes.data ?? []) {
        if (row.client_id !== client.id || row.status === 'canceled') continue;
        const startMs = Date.parse(row.start_at);
        const score = Number.isFinite(startMs) ? startMs : 0;
        if (!latestBooking || score > latestStartMs) {
          latestBooking = {
            clientId: row.client_id,
            serviceId: row.service_id,
            staffId: row.staff_id,
            status: row.status,
            startAt: row.start_at,
          };
          latestStartMs = score;
        }
      }
      return { client, latestBooking, marketingOptIn };
    },

    async getClientPortalSnapshotByPhone(
      phoneE164: string,
    ): Promise<ClientPortalSnapshotDTO> {
      const normalized = normalizePhoneE164(phoneE164);
      if (!normalized) {
        return buildEmptyClientPortalSnapshot(normalized);
      }

      const supabase = getClient();
      const variants = phoneLookupVariants(normalized);

      if (usePublicRpcBundles) {
        const rpcRes = await supabase.rpc('get_client_portal_bundle', {
          p_phone_variants: variants,
        });
        const bundle = rpcRes.data;
        if (!rpcRes.error && isRecord(bundle)) {
          if (bundle.found === false) {
            return buildEmptyClientPortalSnapshot(normalized);
          }
          const rawClient = bundle.client;
          if (isTypedRow<Tables['clients']['Row']>(rawClient)) {
            const rawProgram = bundle.loyalty_program;
            const rawTouchUpDays =
              typeof bundle.touch_up_days === 'number' ||
              typeof bundle.touch_up_days === 'string'
                ? Number(bundle.touch_up_days)
                : undefined;
            return assembleClientPortalSnapshot({
              client: mapClientRow(rawClient),
              timezone:
                typeof bundle.timezone === 'string' && bundle.timezone.trim()
                  ? bundle.timezone.trim()
                  : 'America/Mexico_City',
              touchUpDays:
                rawTouchUpDays !== undefined && Number.isFinite(rawTouchUpDays)
                  ? rawTouchUpDays
                  : undefined,
              bookingRows: asBundleRows<Tables['bookings']['Row']>(bundle.bookings),
              bookingAddonRows: asBundleRows<Tables['booking_addons']['Row']>(
                bundle.booking_addons,
              ),
              serviceRows: asBundleRows<Tables['services']['Row']>(bundle.services),
              staffRows: asBundleRows<Tables['staff_members']['Row']>(bundle.staff),
              packageRows: asBundleRows<Tables['client_packages']['Row']>(
                bundle.client_packages,
              ),
              activeProgramRow: isTypedRow<Tables['loyalty_programs']['Row']>(
                rawProgram,
              )
                ? rawProgram
                : null,
              stampRows: asBundleRows<Tables['loyalty_stamps']['Row']>(
                bundle.loyalty_stamps,
              ),
              nowMs: clock.nowMs(),
            });
          }
        }
      }

      const clientsRes = await supabase
        .from('clients')
        .select('*')
        .in('phone_e164', variants);
      const matchedRow = (clientsRes.data ?? []).find((row) =>
        phonesMatchE164(row.phone_e164, normalized),
      );
      if (!matchedRow) {
        return buildEmptyClientPortalSnapshot(normalized);
      }

      const client = mapClientRow(matchedRow);
      const [
        settings,
        bookingsRes,
        servicesRes,
        staffRes,
        programsRes,
        stampsRes,
        packagesRes,
      ] = await Promise.all([
        getSalonSettings(),
        supabase
          .from('bookings')
          .select('*')
          .eq('client_id', client.id)
          .order('start_at', { ascending: false }),
        supabase.from('services').select('*'),
        supabase.from('staff_members').select('*'),
        supabase.from('loyalty_programs').select('*').eq('is_active', true).limit(1),
        supabase.from('loyalty_stamps').select('*').eq('client_id', client.id),
        supabase
          .from('client_packages')
          .select('*')
          .eq('client_id', client.id)
          .order('purchased_at', { ascending: false }),
      ]);

      const bookingRows = bookingsRes.data ?? [];
      const bookingIds = bookingRows.map((row) => row.id);
      const bookingAddonsRes =
        bookingIds.length > 0
          ? await supabase.from('booking_addons').select('*').in('booking_id', bookingIds)
          : { data: [] as Tables['booking_addons']['Row'][] };

      return assembleClientPortalSnapshot({
        client,
        timezone: settings.timezone || 'America/Mexico_City',
        touchUpDays: settings.landingContent?.touchUpDays,
        bookingRows,
        bookingAddonRows: bookingAddonsRes.data ?? [],
        serviceRows: servicesRes.data ?? [],
        staffRows: staffRes.data ?? [],
        packageRows: packagesRes.data ?? [],
        activeProgramRow: (programsRes.data ?? [])[0] ?? null,
        stampRows: stampsRes.data ?? [],
        nowMs: clock.nowMs(),
      });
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

      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      const cleanEmail =
        params.email === undefined ? undefined : params.email?.trim() || null;
      const cleanInstagram =
        params.instagramHandle === undefined
          ? undefined
          : normalizeOptionalInstagram(params.instagramHandle);
      const cleanBirthday =
        params.birthday === undefined ? undefined : params.birthday?.trim() || null;

      const existingRes = await supabase
        .from('clients')
        .select('*')
        .in('phone_e164', phoneLookupVariants(normalized));
      const matchedRow = (existingRes.data ?? []).find((row) =>
        phonesMatchE164(row.phone_e164, normalized),
      );

      const buildPortalClientPatch = (): Tables['clients']['Update'] => {
        const patch: Tables['clients']['Update'] = {
          full_name: trimmedName,
          updated_at: nowIso,
        };
        if (cleanEmail !== undefined) patch.email = cleanEmail;
        if (cleanInstagram !== undefined) patch.instagram_handle = cleanInstagram;
        if (cleanBirthday !== undefined) patch.birthday = cleanBirthday;
        return patch;
      };

      const updateMatchedPortalClient = async (
        rowId: string,
      ): Promise<Tables['clients']['Row']> => {
        const { data, error } = await supabase
          .from('clients')
          .update(buildPortalClientPatch())
          .eq('id', rowId)
          .select('*')
          .single();
        if (error || !data) {
          throw new PolicyError(
            'CLIENT_UPDATE_FAILED',
            humanizeError(error?.message, 'No se pudo actualizar tu perfil.'),
          );
        }
        return data;
      };

      let savedRow: Tables['clients']['Row'];
      if (matchedRow) {
        savedRow = await updateMatchedPortalClient(matchedRow.id);
      } else {
        const { data, error } = await supabase
          .from('clients')
          .insert({
            full_name: trimmedName,
            phone_e164: normalized,
            email: cleanEmail ?? null,
            instagram_handle: cleanInstagram ?? null,
            birthday: cleanBirthday ?? null,
            notes: '',
            no_show_count: 0,
          })
          .select('*')
          .single();
        if (!error && data) {
          savedRow = data;
        } else if (isUniqueViolationPgError(error)) {
          const raceRes = await supabase
            .from('clients')
            .select('*')
            .in('phone_e164', phoneLookupVariants(normalized));
          const raceRow = (raceRes.data ?? []).find((row) =>
            phonesMatchE164(row.phone_e164, normalized),
          );
          if (!raceRow) {
            throw new PolicyError(
              'CLIENT_CREATE_FAILED',
              humanizeError(error?.message, 'No se pudo guardar tu perfil.'),
            );
          }
          savedRow = await updateMatchedPortalClient(raceRow.id);
        } else {
          throw new PolicyError(
            'CLIENT_CREATE_FAILED',
            humanizeError(error?.message, 'No se pudo guardar tu perfil.'),
          );
        }
      }

      const client = mapClientRow(savedRow);
      const [bookingsRes, consentsRes] = await Promise.all([
        supabase
          .from('bookings')
          .select('*')
          .eq('client_id', client.id)
          .neq('status', 'canceled')
          .order('start_at', { ascending: false })
          .limit(1),
        supabase
          .from('consents')
          .select('*')
          .eq('client_id', client.id)
          .order('accepted_at', { ascending: false })
          .limit(1),
      ]);
      const marketingOptIn = latestMarketingOptIn(
        (consentsRes.data ?? []).map(mapConsentRow),
        client.id,
      );
      let latestBooking: ClientPortalRecordData['latestBooking'] = null;
      let latestStartMs = -Infinity;
      for (const row of bookingsRes.data ?? []) {
        if (row.client_id !== client.id || row.status === 'canceled') continue;
        const startMs = Date.parse(row.start_at);
        const score = Number.isFinite(startMs) ? startMs : 0;
        if (!latestBooking || score > latestStartMs) {
          latestBooking = {
            clientId: row.client_id,
            serviceId: row.service_id,
            staffId: row.staff_id,
            status: row.status,
            startAt: row.start_at,
          };
          latestStartMs = score;
        }
      }
      return { client, latestBooking, marketingOptIn };
    },

    async getNotificationWorkflows(): Promise<NotificationWorkflow[]> {
      const supabase = getClient();
      const { data } = await supabase.from('notification_workflows').select('*');
      return (data ?? []).map(mapWorkflowRow);
    },

    async findApprovedBookingPayment(
      provider: 'manual_transfer' | 'stripe' | 'mercadopago',
      providerPaymentId: string,
    ): Promise<{ bookingId: string } | null> {
      const trimmed = providerPaymentId.trim();
      if (!trimmed) return null;
      const supabase = getClient();
      const { data } = await supabase
        .from('booking_payments')
        .select('booking_id')
        .eq('provider', provider)
        .eq('provider_payment_id', trimmed)
        .eq('status', 'paid')
        .limit(1)
        .maybeSingle();
      return data?.booking_id ? { bookingId: data.booking_id } : null;
    },

    async getCalendarConnectionByWatchChannelId(
      channelId: string,
    ): Promise<CalendarConnection | null> {
      const trimmed = channelId.trim();
      if (!trimmed) return null;
      const supabase = getClient();
      const { data } = await supabase
        .from('calendar_connections')
        .select('*')
        .eq('watch_channel_id', trimmed)
        .eq('is_connected', true)
        .limit(1)
        .maybeSingle();
      return data ? mapCalendarConnectionRow(data) : null;
    },

    async staffMemberExists(staffId: string): Promise<boolean> {
      const trimmed = staffId.trim();
      if (!trimmed) return false;
      const supabase = getClient();
      const { data } = await supabase
        .from('staff_members')
        .select('id')
        .eq('id', trimmed)
        .maybeSingle();
      return Boolean(data?.id);
    },

    async getStaffMemberById(staffId: string): Promise<StaffMember | null> {
      const trimmed = staffId.trim();
      if (!trimmed) return null;
      const supabase = getClient();
      const [staffRes, linksRes] = await Promise.all([
        supabase.from('staff_members').select('*').eq('id', trimmed).maybeSingle(),
        supabase.from('staff_services').select('*').eq('staff_id', trimmed),
      ]);
      if (!staffRes.data) return null;
      return mapStaffRow(staffRes.data, linksRes.data ?? []);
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
      const variants = Array.from(
        new Set(normalizedPhones.flatMap((phone) => phoneLookupVariants(phone))),
      );
      const supabase = getClient();
      const clientsRes = await supabase
        .from('clients')
        .select('*')
        .in('phone_e164', variants);
      const clients = (clientsRes.data ?? [])
        .map(mapClientRow)
        .filter((client) =>
          normalizedPhones.some((phone) => phonesMatchE164(client.phoneE164, phone)),
        );
      if (clients.length === 0) {
        return { clients: [], bookings: [] };
      }
      const clientIds = clients.map((c) => c.id);
      const bookingsRes = await supabase
        .from('bookings')
        .select('*')
        .in('client_id', clientIds)
        .in('status', ['pending_payment', 'pending_confirmation', 'confirmed']);
      const bookings = (bookingsRes.data ?? []).map((row) => mapBookingRow(row, []));
      return { clients, bookings };
    },

    async getBookingsWithRelations(
      filter?: BookingsRangeFilter,
    ): Promise<BookingWithRelations[]> {
      const result = await loadTargetedBookingsRange(filter, false);
      return result.bookings;
    },

    async getAdminBookingsRange(
      filter?: BookingsRangeFilter,
    ): Promise<AdminBookingsRangeData> {
      return loadTargetedBookingsRange(filter, true);
    },

    async getManageBookingReadBundle(
      token: string,
    ): Promise<ManageBookingReadBundle | null> {
      const supabase = getClient();
      const loadViaTables = async (): Promise<ManageBookingReadBundle | null> => {
        const bookingRes = await supabase
          .from('bookings')
          .select('*')
          .eq('manage_token', token)
          .maybeSingle();
        if (!bookingRes.data) {
          return null;
        }
        const booking = await hydrateBookingRowTargeted(bookingRes.data);
        const extraIds = Array.from(
          new Set(
            (booking.extraServiceIds ?? [])
              .map((id) => id.trim())
              .filter((id) => id.length > 0 && id !== booking.serviceId),
          ),
        );
        const [settings, extraServices, loyaltySummary] = await Promise.all([
          getSalonSettings(),
          fetchSupabaseServicesByIds(extraIds, supabase),
          fetchSupabaseClientLoyaltySummary(booking.clientId, supabase),
        ]);
        return { booking, settings, extraServices, loyaltySummary };
      };

      if (!usePublicRpcBundles) {
        return loadViaTables();
      }

      const rpcRes = await supabase.rpc('get_manage_booking_bundle', {
        p_token: token,
      });
      const bundle = rpcRes.data;
      if (!rpcRes.error && isRecord(bundle)) {
        if (bundle.found === false) {
          return null;
        }
        const hydratedBooking = hydrateManageBundleBooking(bundle);
        const rawSettings = bundle.settings;
        if (
          hydratedBooking &&
          isTypedRow<Tables['salon_settings']['Row']>(rawSettings)
        ) {
          const settings = mapSettingsRow(rawSettings);
          const extraServices = asBundleRows<Tables['services']['Row']>(
            bundle.extra_services,
          )
            .map(mapServiceRow)
            .filter((srv) => srv.id !== hydratedBooking.serviceId);
          const rawProgram = bundle.loyalty_program;
          const activeProgram = isTypedRow<Tables['loyalty_programs']['Row']>(rawProgram)
            ? mapLoyaltyProgramRow(rawProgram)
            : null;
          const stamps = activeProgram
            ? asBundleRows<Tables['loyalty_stamps']['Row']>(bundle.loyalty_stamps).map(
                mapLoyaltyStampRow,
              )
            : [];
          const rewardServiceName =
            typeof bundle.reward_service_name === 'string'
              ? bundle.reward_service_name
              : null;
          const loyaltySummary = activeProgram
            ? PublicLoyaltySummarySchema.parse(
                computeClientLoyaltySummary(
                  activeProgram,
                  stamps,
                  hydratedBooking.clientId,
                  rewardServiceName,
                ),
              )
            : null;

          return {
            booking: hydratedBooking,
            settings,
            extraServices,
            loyaltySummary,
          };
        }
      }

      return loadViaTables();
    },

    async getBookingByToken(token: string): Promise<BookingWithRelations | null> {
      const supabase = getClient();
      if (usePublicRpcBundles) {
        const rpcRes = await supabase.rpc('get_manage_booking_bundle', {
          p_token: token,
        });
        const bundle = rpcRes.data;
        if (!rpcRes.error && isRecord(bundle)) {
          if (bundle.found === false) {
            return null;
          }
          const hydrated = hydrateManageBundleBooking(bundle);
          if (hydrated) {
            return hydrated;
          }
        }
      }

      const bookingRes = await supabase
        .from('bookings')
        .select('*')
        .eq('manage_token', token)
        .maybeSingle();
      if (!bookingRes.data) {
        return null;
      }
      return hydrateBookingRowTargeted(bookingRes.data);
    },

    async queryAvailability(
      params: QueryAvailabilityInput,
    ): Promise<QueryAvailabilityOutput> {
      const boundedDays = Math.min(Math.max(params.days, 1), 45);
      const { settings, service, extraServices, addons, eligibleStaff, ctx } =
        await loadPublicAvailabilityContext({
          serviceId: params.serviceId,
          extraServiceIds: params.extraServiceIds,
          addonIds: params.addonIds,
          sessionToken: params.sessionToken,
          ignoreBookingId: params.ignoreBookingId,
          waitlistOfferToken: params.waitlistOfferToken,
          busyRange: computeBusyRangeForDateWindow(params.startDate, boundedDays),
        });

      const days = getAvailabilityForRange(
        ctx,
        params.startDate,
        boundedDays,
        params.staffId || null,
      );
      const totals = computeServiceTotals(service, addons, extraServices);

      return {
        service,
        extraServices,
        addons,
        totals,
        activeStaffCount: eligibleStaff.length,
        days,
        timezone: settings.timezone,
      };
    },

    async quickSearchAvailability(
      params: QuickSearchAvailabilityInput,
    ): Promise<QuickSearchAvailabilityOutput> {
      const boundedDays = Math.min(Math.max(params.days, 1), 45);
      const { service, extraServices, addons, ctx } =
        await loadPublicAvailabilityContext({
          serviceId: params.serviceId,
          extraServiceIds: params.extraServiceIds,
          addonIds: params.addonIds,
          sessionToken: params.sessionToken,
          waitlistOfferToken: params.waitlistOfferToken,
          busyRange: computeBusyRangeForDateWindow(params.startDate, boundedDays),
        });

      const slots = findEarliestAvailableSlots(
        ctx,
        params.startDate,
        boundedDays,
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
    },

    async getNextQuickSlots(
      serviceId: string,
      staffId?: string | null,
    ): Promise<Array<AvailableSlot & { date: string }>> {
      const { settings, ctx } = await loadPublicAvailabilityContext({
        serviceId,
        addonIds: [],
        busyRange: {
          fromIso: new Date(clock.nowMs() - 24 * 3_600_000).toISOString(),
          toIso: new Date(clock.nowMs() + 16 * 86_400_000).toISOString(),
        },
      });
      const found: Array<AvailableSlot & { date: string }> = [];
      for (let i = 0; i < 14 && found.length < 6; i++) {
        const dt = new Date(clock.nowMs() + i * 86_400_000);
        const dateKey = getDateKeyInTimezone(dt, settings.timezone);
        const daySlots = getAvailableSlotsForDate(ctx, dateKey, staffId || null);
        for (const slot of daySlots) {
          found.push({ ...slot, date: dateKey });
          if (found.length >= 6) break;
        }
      }
      return found;
    },

    validateCouponCode,

    async createOrRefreshSlotHold(
      params: CreateSlotHoldInput,
    ): Promise<SlotHoldResult> {
      const supabase = getClient();
      const { settings, ctx } = await loadPublicAvailabilityContext({
        serviceId: params.serviceId,
        extraServiceIds: params.extraServiceIds,
        addonIds: params.addonIds,
        sessionToken: params.sessionToken,
        waitlistOfferToken: params.waitlistOfferToken,
        busyRange: computeBusyRangeForSlotIso(params.startAt, clock.nowMs()),
      });

      const { slot } = resolveBookableSlotFromContext({
        ctx,
        startAt: params.startAt,
        staffId: params.staffId,
        ignoreHoldSessionToken: params.sessionToken,
        conflictMessage: 'Ese horario acaba de ser apartado hace unos segundos.',
      });

      const holdMinutes = settings.slotHoldMinutes || 5;
      const expiresAt = new Date(clock.nowMs() + holdMinutes * 60_000).toISOString();
      const heldRange = `[${slot.occupiedStartAt},${slot.occupiedEndAt})`;

      const atomicHoldRes = await supabase.rpc('upsert_slot_hold_atomic', {
        p_staff_id: slot.staffId,
        p_service_id: params.serviceId,
        p_session_token: params.sessionToken,
        p_start_at: slot.occupiedStartAt,
        p_end_at: slot.occupiedEndAt,
        p_expires_at: expiresAt,
      });

      let data: Tables['slot_holds']['Row'] | null = null;
      let error: { code?: string; message?: string; details?: string; hint?: string } | null =
        null;

      if (!atomicHoldRes.error && isRecord(atomicHoldRes.data) && typeof atomicHoldRes.data.id === 'string') {
        data = atomicHoldRes.data as Tables['slot_holds']['Row'];
      } else if (atomicHoldRes.error && isSlotConflictPgError(atomicHoldRes.error)) {
        error = atomicHoldRes.error;
      } else {
        await supabase.rpc('purge_expired_slot_holds');
        await supabase
          .from('slot_holds')
          .delete()
          .eq('session_token', params.sessionToken);

        const fallbackRes = await supabase
          .from('slot_holds')
          .insert({
            staff_id: slot.staffId,
            service_id: params.serviceId,
            session_token: params.sessionToken,
            start_at: slot.occupiedStartAt,
            end_at: slot.occupiedEndAt,
            held_range: heldRange,
            expires_at: expiresAt,
          })
          .select('*')
          .single();
        data = fallbackRes.data;
        error = fallbackRes.error;
      }

      if (error || !data) {
        if (isSlotConflictPgError(error)) {
          const suggestions = findNearestAfterConflict(ctx, slot, slot.staffId);
          throw new SlotConflictError(
            'Ese horario acaba de ser apartado hace unos segundos.',
            suggestions,
          );
        }
        const pgErr = extractPgErrorCode(
          error,
          'No se pudo apartar el horario. Intenta de nuevo.',
        );
        throw new PolicyError(pgErr.code || 'HOLD_FAILED', pgErr.message);
      }

      const hold = mapSlotHoldRow(data);
      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'hold_changed',
        payload: { staffId: hold.staffId, startAt: params.startAt },
      });

      return { ...hold, holdId: hold.id };
    },

    async releaseSlotHold(sessionToken: string): Promise<void> {
      const supabase = getClient();
      const { data } = await supabase
        .from('slot_holds')
        .delete()
        .eq('session_token', sessionToken)
        .select('staff_id');
      if (data && data.length > 0) {
        await dispatchOutboxEvent({
          type: 'Realtime',
          eventType: 'hold_changed',
          payload: { staffId: data[0]?.staff_id },
        });
      }
    },

    ...createSupabaseBookingWriteMethods(getClient, clock, {
      loadPublicAvailabilityContext,
      getSalonSettings,
      registerMediaAssetInternal,
      persistScheduledNotifications,
      validateCouponCode,
      hydrateBookingRowTargeted,
      getBookingByIdHydrated,
      listActiveAdminUsers: async () => {
        const supabase = getClient();
        const { data } = await supabase
          .from('admin_users')
          .select('*')
          .eq('is_active', true);
        return (data ?? []).map(mapAdminUserRow);
      },
      runPostCommitSideEffects,
      persistSupabaseScheduledNotifications,
    }),

    ...createSupabaseOutboxMethods(getClient, clock),

    async recordPaymentSplits(params: RecordPaymentSplitsInput): Promise<PaymentSplit[]> {
      const supabase = getClient();
      if (params.splits.length === 0) return [];
      const { data, error } = await supabase
        .from('payment_splits')
        .insert(
          params.splits.map((split) => ({
            booking_id: params.bookingId,
            method: split.method,
            amount_cents: split.amountCents,
            tip_cents: split.tipCents ?? 0,
            tip_staff_id: split.tipStaffId ?? null,
            reference: split.reference ?? null,
          })),
        )
        .select('*');
      if (error || !data) {
        throw new PolicyError(
          'PAYMENT_SPLITS_FAILED',
          humanizeError(error?.message, 'No se pudieron registrar los pagos divididos.'),
        );
      }
      return data.map(mapPaymentSplitRow);
    },

    registerMediaAsset: registerMediaAssetInternal,

    async claimWebhookEventIdempotent(
      provider: string,
      eventId: string,
    ): Promise<boolean> {
      const cleanProvider = provider.trim().toLowerCase();
      const cleanEventId = eventId.trim();
      if (!cleanProvider || !cleanEventId) return false;

      const supabase = getClient();
      const { error } = await supabase.from('webhook_events').insert({
        provider: cleanProvider,
        event_id: cleanEventId,
      });

      if (!error) return true;
      if (error.code === '23505') return false;

      throw new PolicyError(
        'WEBHOOK_EVENT_CLAIM_FAILED',
        humanizeError(error.message, 'No se pudo procesar la notificación externa.'),
      );
    },

    async cleanupExpiredSlotHolds(): Promise<CleanupExpiredSlotHoldsResult> {
      const supabase = getClient();
      const { data, error } = await supabase.rpc('purge_expired_slot_holds');
      if (error) {
        return {
          cleanedCount: 0,
          dbAlive: false,
        };
      }
      return {
        cleanedCount: typeof data === 'number' ? data : 0,
        dbAlive: true,
      };
    },

    async pruneOldFunnelEvents(olderThanIso: string): Promise<number> {
      const supabase = getClient();
      const { count, error } = await supabase
        .from('funnel_events')
        .delete({ count: 'exact' })
        .lt('created_at', olderThanIso);
      if (error) {
        return 0;
      }
      return count ?? 0;
    },

    async resetClientOperationalData(): Promise<ResetClientDataResult> {
      const supabase = getClient();
      const nowIso = clock.now().toISOString();

      const assertStep = async (
        op: PromiseLike<{ error: { message?: string } | null }>,
      ): Promise<void> => {
        const { error } = await op;
        if (error) {
          throw new PolicyError(
            'RESET_CLIENT_DATA_FAILED',
            humanizeError(
              error.message,
              'No pudimos reiniciar los datos de clientas en este momento.',
            ),
          );
        }
      };

      const { data: mediaRows } = await supabase
        .from('media_assets')
        .select('storage_path, folder')
        .in('folder', ['proofs', 'inspo']);
      for (const row of mediaRows ?? []) {
        await deleteStoredMedia(row.storage_path).catch(() => {});
      }

      const idDeleteTables = [
        'whatsapp_messages',
        'scheduled_notifications',
        'outbox_events',
        'payment_splits',
        'booking_payments',
        'booking_addons',
        'booking_reviews',
        'loyalty_stamps',
        'coupon_redemptions',
        'consents',
        'cash_register_entries',
        'inventory_movements',
        'media_assets',
        'slot_holds',
        'waitlist_entries',
        'funnel_events',
        'audit_logs',
        'date_overrides',
      ] as const;

      for (const table of idDeleteTables) {
        await assertStep(supabase.from(table).delete().not('id', 'is', null));
      }

      await assertStep(
        supabase.from('whatsapp_sessions').delete().not('phone_e164', 'is', null),
      );
      await assertStep(
        supabase.from('webhook_events').delete().not('event_id', 'is', null),
      );
      await assertStep(
        supabase.from('whatsapp_threads').delete().not('id', 'is', null),
      );
      await assertStep(
        supabase
          .from('bookings')
          .update({ rescheduled_from_id: null })
          .not('rescheduled_from_id', 'is', null),
      );
      await assertStep(supabase.from('bookings').delete().not('id', 'is', null));
      await assertStep(
        supabase.from('public_busy_intervals').delete().not('id', 'is', null),
      );
      await assertStep(supabase.from('client_packages').delete().not('id', 'is', null));
      await assertStep(
        supabase.from('client_otp_challenges').delete().not('phone_e164', 'is', null),
      );
      await assertStep(supabase.from('clients').delete().not('id', 'is', null));
      await assertStep(
        supabase
          .from('recurring_blocks')
          .delete()
          .neq('id', '10000000-0000-4000-8000-000000001101'),
      );
      await assertStep(supabase.from('inventory_items').delete().not('id', 'is', null));

      const baseInventoryRows: Tables['inventory_items']['Insert'][] = [
        {
          id: '10000000-0000-4000-8000-000000001301',
          sku: 'RB-MILKY-04',
          name: 'Rubber Base Milky #04 (15ml)',
          category: 'Gel / Esmalte',
          unit: 'frasco',
          stock_quantity: 6,
          min_stock_alert: 3,
          cost_cents: 18500,
          retail_price_cents: 0,
          is_for_retail: false,
          is_active: true,
          updated_at: nowIso,
        },
        {
          id: '10000000-0000-4000-8000-000000001302',
          sku: 'GEL-CHERRY-08',
          name: 'Gel Color Cherry Lacquer #08',
          category: 'Gel / Esmalte',
          unit: 'frasco',
          stock_quantity: 8,
          min_stock_alert: 2,
          cost_cents: 14000,
          retail_price_cents: 0,
          is_for_retail: false,
          is_active: true,
          updated_at: nowIso,
        },
        {
          id: '10000000-0000-4000-8000-000000001303',
          sku: 'OIL-CUT-BOT',
          name: 'Aceite de Cutícula Botánico (Reventa)',
          category: 'Reventa',
          unit: 'pza',
          stock_quantity: 10,
          min_stock_alert: 4,
          cost_cents: 9500,
          retail_price_cents: 24000,
          is_for_retail: true,
          is_active: true,
          updated_at: nowIso,
        },
        {
          id: '10000000-0000-4000-8000-000000001304',
          sku: 'TIP-SOFT-ALM',
          name: 'Tips Softgel Almendra Corta (Caja 240)',
          category: 'Insumo',
          unit: 'caja',
          stock_quantity: 4,
          min_stock_alert: 2,
          cost_cents: 26000,
          retail_price_cents: 0,
          is_for_retail: false,
          is_active: true,
          updated_at: nowIso,
        },
      ];
      await assertStep(supabase.from('inventory_items').insert(baseInventoryRows));

      const couponsRes = await supabase
        .from('coupons')
        .select('id, kind, discount_value, expires_at');
      if (couponsRes.error) {
        throw couponsRes.error;
      }

      const giftCardExpiryIso = new Date(clock.nowMs() + 90 * 86_400_000).toISOString();
      await assertStep(
        supabase
          .from('coupons')
          .update({ used_count: 0, is_active: true })
          .eq('kind', 'coupon'),
      );

      for (const coupon of couponsRes.data ?? []) {
        if (coupon.kind !== 'gift_card') continue;
        const nextExpiresAt =
          coupon.id === '10000000-0000-4000-8000-000000000702' || coupon.expires_at !== null
            ? giftCardExpiryIso
            : null;
        await assertStep(
          supabase
            .from('coupons')
            .update({
              used_count: 0,
              remaining_balance_cents: coupon.discount_value,
              expires_at: nextExpiresAt,
              is_active: true,
            })
            .eq('id', coupon.id),
        );
      }
      await assertStep(
        supabase
          .from('whatsapp_monthly_usage')
          .update({
            sent_count: 0,
            warned_80_at: null,
            warned_100_at: null,
            updated_at: nowIso,
          })
          .not('month_key', 'is', null),
      );

      return {
        clearedClients: true,
        restoredInventoryCount: baseInventoryRows.length,
        resetAt: nowIso,
      };
    },

    async listUnpaidDepositRescueCandidates(
      nowMs = clock.nowMs(),
      limit = 10,
    ) {
      const supabase = getClient();
      const settings = await getSalonSettings();
      const expireMinutes = settings.unpaidDepositExpireMinutes ?? 120;
      const window = computeSpeiRescueWindow({ expireMinutes, nowMs });
      if (!window) return [];

      const nowIso = new Date(nowMs).toISOString();
      const { data: candidates } = await supabase
        .from('bookings')
        .select(
          'id, created_at, deposit_amount_cents, payment_proof_url, proof_delivery_method, package_redemption_id',
        )
        .eq('source', 'web')
        .in('status', ['pending_payment', 'pending_confirmation'])
        .gt('deposit_amount_cents', 0)
        .is('payment_proof_url', null)
        .is('package_redemption_id', null)
        .gt('created_at', window.minCreatedAtIso)
        .lte('created_at', window.maxCreatedAtIso)
        .gt('start_at', nowIso)
        .order('created_at', { ascending: true })
        .limit(Math.max(1, Math.floor(limit)));

      const eligible = (candidates ?? []).filter(
        (row) =>
          !hasBookingProofSubmitted({
            paymentProofUrl: row.payment_proof_url,
            proofDeliveryMethod: row.proof_delivery_method,
          }),
      );
      if (eligible.length === 0) return [];

      const candidateIds = eligible.map((row) => row.id);
      const [splitsRes, cashRes, paymentsRes] = await Promise.all([
        supabase
          .from('payment_splits')
          .select('booking_id, amount_cents')
          .in('booking_id', candidateIds)
          .gt('amount_cents', 0),
        supabase
          .from('cash_register_entries')
          .select('booking_id, amount_cents')
          .in('booking_id', candidateIds)
          .eq('entry_type', 'deposit')
          .gt('amount_cents', 0),
        supabase
          .from('booking_payments')
          .select('booking_id, status')
          .in('booking_id', candidateIds)
          .eq('status', 'paid'),
      ]);

      const paidSet = new Set<string>([
        ...(splitsRes.data ?? []).map((r) => r.booking_id),
        ...(cashRes.data ?? [])
          .map((r) => r.booking_id)
          .filter((id): id is string => Boolean(id)),
        ...(paymentsRes.data ?? []).map((r) => r.booking_id),
      ]);

      const out: Array<{
        booking: BookingWithRelations;
        settings: SalonSettings;
        minutesRemaining: number;
      }> = [];
      for (const row of eligible) {
        if (paidSet.has(row.id)) continue;
        const hydrated = await getBookingByIdHydrated(row.id);
        if (!hydrated) continue;
        const createdMs = Date.parse(row.created_at);
        const expiresAtMs = createdMs + expireMinutes * 60_000;
        const minutesRemaining = Math.max(
          1,
          Math.ceil((expiresAtMs - nowMs) / 60_000),
        );
        out.push({ booking: hydrated, settings, minutesRemaining });
      }
      return out;
    },

    async expireUnpaidDepositBookings(
      nowMs = clock.nowMs(),
      options?: { limit?: number; deadlineMs?: number },
    ) {
      const supabase = getClient();
      const settings = await getSalonSettings();
      const expireMinutes = settings.unpaidDepositExpireMinutes ?? 120;
      if (expireMinutes <= 0) {
        return { expiredCount: 0, bookingIds: [] };
      }
      const nowIso = new Date(nowMs).toISOString();
      const cutoffIso = new Date(nowMs - expireMinutes * 60_000).toISOString();
      let candidateQuery = supabase
        .from('bookings')
        .select(
          'id, deposit_amount_cents, payment_proof_url, proof_delivery_method, package_redemption_id',
        )
        .eq('source', 'web')
        .in('status', ['pending_payment', 'pending_confirmation'])
        .gt('deposit_amount_cents', 0)
        .is('payment_proof_url', null)
        .is('package_redemption_id', null)
        .lte('created_at', cutoffIso)
        .gt('start_at', nowIso)
        .order('created_at', { ascending: true });
      if (options?.limit && options.limit > 0) {
        candidateQuery = candidateQuery.limit(options.limit);
      }
      const { data: candidates } = await candidateQuery;

      const candidateIds = (candidates ?? [])
        .filter(
          (row) =>
            !hasBookingProofSubmitted({
              paymentProofUrl: row.payment_proof_url,
              proofDeliveryMethod: row.proof_delivery_method,
            }),
        )
        .map((row) => row.id);
      if (candidateIds.length === 0) {
        return { expiredCount: 0, bookingIds: [] };
      }

      const [splitsRes, cashRes, paymentsRes] = await Promise.all([
        supabase
          .from('payment_splits')
          .select('booking_id, amount_cents')
          .in('booking_id', candidateIds)
          .gt('amount_cents', 0),
        supabase
          .from('cash_register_entries')
          .select('booking_id, amount_cents')
          .in('booking_id', candidateIds)
          .eq('entry_type', 'deposit')
          .gt('amount_cents', 0),
        supabase
          .from('booking_payments')
          .select('booking_id, status')
          .in('booking_id', candidateIds)
          .eq('status', 'paid'),
      ]);

      const paidSet = new Set<string>([
        ...(splitsRes.data ?? []).map((r) => r.booking_id),
        ...(cashRes.data ?? [])
          .map((r) => r.booking_id)
          .filter((id): id is string => Boolean(id)),
        ...(paymentsRes.data ?? []).map((r) => r.booking_id),
      ]);

      const expiredIds: string[] = [];
      for (const bookingId of candidateIds) {
        if (options?.deadlineMs !== undefined && Date.now() >= options.deadlineMs) {
          break;
        }
        if (paidSet.has(bookingId)) continue;
        try {
          await this.updateBookingStatus({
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
    },

    async attachBookingResultPhoto(params: {
      bookingId: string;
      resultPhotoUrl: string | null;
      publishToGallery?: boolean;
      actor?: {
        id: string;
        email: string;
        role: AdminRole;
        fullName?: string;
      };
    }): Promise<BookingWithRelations> {
      const supabase = getClient();
      const { data: existingRow } = await supabase
        .from('bookings')
        .select('*')
        .eq('id', params.bookingId)
        .maybeSingle();
      if (!existingRow) {
        throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
      }
      const hydratedBefore = await hydrateBookingRowTargeted(existingRow);

      const rawInput = params.resultPhotoUrl?.trim() || null;
      let persistedResultUrl: string | null = null;
      let uploadedMeta: {
        storagePath: string;
        contentType: string;
        sizeBytes: number;
      } | null = null;
      let galleryUploadUrl: string | null = null;

      if (rawInput) {
        if (rawInput.toLowerCase().startsWith('data:')) {
          try {
            const stored = await storeMediaUpload({
              dataUrl: rawInput,
              folder: 'inspo',
            });
            persistedResultUrl = `/api/media/${stored.storagePath}`;
            uploadedMeta = {
              storagePath: stored.storagePath,
              contentType: stored.contentType,
              sizeBytes: stored.sizeBytes,
            };
            if (
              params.publishToGallery &&
              (params.actor?.role === 'owner' || params.actor?.role === 'admin')
            ) {
              const storedGallery = await storeMediaUpload({
                dataUrl: rawInput,
                folder: 'gallery',
              });
              galleryUploadUrl = `/api/media/${storedGallery.storagePath}`;
            }
          } catch (err) {
            if (err instanceof MediaValidationError) {
              throw new PolicyError(err.code, err.message);
            }
            throw err;
          }
        } else if (isSafeInternalBookingMediaPath(rawInput, 'inspo')) {
          persistedResultUrl = rawInput.startsWith('/api/media/')
            ? rawInput
            : `/api/media/${rawInput}`;
          if (
            params.publishToGallery &&
            (params.actor?.role === 'owner' || params.actor?.role === 'admin')
          ) {
            galleryUploadUrl = persistedResultUrl;
          }
        } else {
          throw new PolicyError(
            'INVALID_MEDIA_URL',
            'Sube una imagen válida desde tu dispositivo o galería.',
          );
        }
      }

      const nowIso = clock.now().toISOString();
      const { error: updateErr } = await supabase
        .from('bookings')
        .update({
          result_photo_url: persistedResultUrl,
          updated_at: nowIso,
        })
        .eq('id', hydratedBefore.id);
      if (updateErr) {
        throw new PolicyError(
          'UPDATE_FAILED',
          humanizeError(updateErr.message, 'No se pudo guardar la foto del resultado.'),
        );
      }

      if (persistedResultUrl) {
        const storagePath =
          uploadedMeta?.storagePath ?? normalizeMediaStoragePath(persistedResultUrl);
        if (storagePath && inferMediaFolder(storagePath)) {
          await registerMediaAssetInternal({
            storagePath,
            folder: 'inspo',
            bookingId: hydratedBefore.id,
            clientId: hydratedBefore.clientId,
            contentType:
              uploadedMeta?.contentType ?? inferContentTypeFromPath(storagePath),
            sizeBytes: uploadedMeta?.sizeBytes ?? 0,
          });
        }
      }

      if (galleryUploadUrl) {
        await this.upsertGalleryItem({
          title: hydratedBefore.service.name,
          caption: 'Set realizado en LAIKONA NAILS',
          category: 'Resultados',
          imageUrl: galleryUploadUrl,
          serviceId: hydratedBefore.serviceId,
          isFeatured: true,
        });
      }

      const hydrated: BookingWithRelations = {
        ...hydratedBefore,
        resultPhotoUrl: persistedResultUrl,
        updatedAt: nowIso,
      };
      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'booking_updated',
        payload: { staffId: hydrated.staffId, startAt: hydrated.startAt },
      });
      return hydrated;
    },

    ...createSupabasePushMethods(getClient),
    ...createSupabaseWhatsAppMessagingMethods(getClient, clock),
    ...createSupabaseMediaRetentionMethods(getClient, clock),
  };
}
