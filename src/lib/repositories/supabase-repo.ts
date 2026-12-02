import { getCloudflareContext } from '@opennextjs/cloudflare';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeUtmToken } from '../attribution';
import {
  assertSlotBookable,
  computeServiceTotals,
  diagnoseDateSlots,
  findEarliestAvailableSlots,
  findNearestAvailableSlots,
  getAvailabilityForRange,
  getAvailableSlotsForDate,
  type AvailabilityContext,
  type AvailableSlot,
} from '../availability/engine';
import { checkManagePolicyWindow } from '../availability/policy';
import {
  DEFAULT_NO_SHOW_DEPOSIT_THRESHOLD,
  resolveInitialBookingPolicy,
} from '../booking/no-show-policy';
import {
  buildTouchUpBookingUrl,
  computeSuggestedTouchUpDateKey,
  normalizeTouchUpDays,
} from '../booking/recurrence';
import { resolveCajaConfig } from '../caja/caja-config';
import {
  isActiveBookingStatus,
  transitionBookingStatus,
} from '../booking/state-machine';
import { computeBookingBalance } from '../booking/balance';
import { generateBookingCode, generateId, systemClock, type Clock } from '../clock';
import {
  isSafeExternalProofUrl,
  isSafeInternalBookingMediaPath,
  LandingContentSchema,
} from '../contracts';
import { createDefaultWhatsAppTemplates } from '../demo-seed';
import { humanizeError } from '../errors/humanize';
import {
  getConfiguredWhatsAppMonthlyQuota,
  getRuntimeIntegrationStatus,
  getWhatsAppTemplateNameOverrides,
} from '../env';
import {
  getOfficialWhatsAppTemplateSpec,
  getWhatsAppMonthKey,
  sanitizeWhatsAppTemplateName,
} from '../integrations/whatsapp-templates';
import {
  getDateKeyInTimezone,
  normalizePhoneE164,
  phonesMatchE164,
  slugify,
} from '../format';
import { logError } from '../logger';
import {
  canRedeemPackageSession,
  computeClientPackageBalance,
} from '../loyalty/packages';
import { computeClientLoyaltySummary } from '../loyalty/stamps';
import { shiftMetricDateKey } from '../metrics';
import {
  selectNextWaitlistCandidate,
  shouldSkipWhatsappCascade,
  WAITLIST_OFFER_TTL_MINUTES,
} from '../notifications/cascade';
import {
  canonicalizeWhatsAppPhoneE164,
  computeNotificationRetryAt,
  computeWhatsAppServiceWindow,
  inferReminderTriggerKey,
  resolveNextDeliveryStatus,
} from '../notifications/whatsapp-inbox';
import type {
  WhatsAppInboxSummaryDTO,
  WhatsAppReminderItemDTO,
  WhatsAppServiceWindowDTO,
  WhatsAppThreadBookingContextDTO,
  WhatsAppThreadSummaryDTO,
} from '../contracts/whatsapp';
import {
  buildPublicServiceReviews,
  getOrLoadPublicBundleSWR,
  type PublicBundleWithReviews,
  type PublicCompletedReviewEntry,
} from '../public/public-cache';
import {
  ClientPortalSnapshotDTOSchema,
  PublicLoyaltySummarySchema,
  toPublicClientPackageDTO,
  toPublicReviewDTO,
  toPublicServiceDTO,
  toPublicSettingsDTO,
  toPublicStaffDTO,
  type ClientPortalBookingDTO,
  type ClientPortalSnapshotDTO,
  type PublicLoyaltySummaryDTO,
  type PublicServiceDTO,
} from '../public-dto';
import { dispatchOutboxEvent } from '../use-cases/outbox';
import {
  deleteStoredMedia,
  MediaValidationError,
  storeMediaUpload,
  validateMediaDataUrl,
} from '../storage/media';
import type {
  AdminRole,
  AdminUser,
  AuditLogEntry,
  AvailabilityRule,
  AvailabilitySchedule,
  Booking,
  BookingLayoutView,
  BookingPayment,
  BookingReview,
  BookingWithRelations,
  CalendarConnection,
  CashRegisterEntry,
  ClientPackage,
  ClientProfile,
  ConsentRecord,
  Coupon,
  CouponRedemption,
  DateOverride,
  DemoDatabase,
  FunnelEventRecord,
  GalleryItem,
  InventoryItem,
  InventoryMovement,
  LoyaltyProgram,
  LoyaltyStamp,
  MediaAccessOwner,
  MediaAssetFolder,
  MediaAssetRecord,
  NotificationChannel,
  NotificationWorkflow,
  PaymentSplit,
  PushSubscriptionRecord,
  RecurringBlock,
  SalonSettings,
  ScheduledNotification,
  Service,
  ServiceAddon,
  ServiceCategory,
  ServicePackage,
  SlotHold,
  StaffMember,
  WaitlistEntry,
  WhatsAppMessage,
  WhatsAppMonthlyUsage,
  WhatsAppMonthlyUsageSummary,
  WhatsAppQuotaAlertLevel,
  WhatsAppTemplateConfig,
  WhatsAppTemplateTriggerKey,
  WhatsAppThread,
} from '../types';
import {
  dispatchSalonBookingAlert,
  dispatchWaitlistPriorityOffer,
} from './booking-alerts';
import type { Database } from './database.types';
import { createSupabaseAdminClient } from './supabase-client';
import {
  MaxActiveBookingsError,
  normalizeInstagramHandle,
  PolicyError,
  SlotConflictError,
  type ActiveBookingRecoveryItem,
  type AdjustInventoryInput,
  type AdminBookingsRangeData,
  type AdminOverviewData,
  type AdminOverviewDataParams,
  type AwardLoyaltyStampInput,
  type BookingsRangeFilter,
  type CampaignAudienceData,
  type CleanupExpiredSlotHoldsResult,
  type ClientArcoExport,
  type ClientPortalRecordData,
  type CreateBookingAtomicInput,
  type CreateSlotHoldInput,
  type DiagnoseAvailabilityInput,
  type DiagnoseAvailabilityOutput,
  type ExecutiveReportData,
  type GetWhatsAppThreadDetailParams,
  type InactiveClientRecord,
  type ListScheduledNotificationsParams,
  type ListWhatsAppThreadsParams,
  type ManageBookingReadBundle,
  type ManageClientBookingInput,
  type NearRewardClientRecord,
  type NotificationDispatcher,
  type OutboxEventRecord,
  type OutboxSummary,
  type ProcessDueNotificationsResult,
  type PublicBootstrapData,
  type PublicServiceReviewsData,
  type QueryAvailabilityInput,
  type QueryAvailabilityOutput,
  type QuickSearchAvailabilityInput,
  type QuickSearchAvailabilityOutput,
  type RecordConsentInput,
  type RecordPaymentSplitsInput,
  type RecordWhatsAppMessageInput,
  type RegisterMediaAssetInput,
  type ResetClientDataResult,
  type ResolveRetriedWhatsAppMessageInput,
  type SalonRepository,
  type SlotHoldResult,
  type SubmitReviewInput,
  type UpdateBookingStatusInput,
  type UpdateCashEntryInput,
  type UpdateClientNotesInput,
  type UpdateScheduledNotificationStatusInput,
  type UpdateWhatsAppMessageStatusInput,
  type UpsertClientPortalProfileInput,
  type ValidateCouponResult,
  type WhatsAppRemindersSnapshotData,
  type WhatsAppContactContextData,
  type WhatsAppThreadDetailData,
  type WriteAuditLogInput,
} from './port';

type Tables = Database['public']['Tables'];
type Views = Database['public']['Views'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asSlotInterval(value: number): 15 | 30 | 60 {
  if (value === 15 || value === 60) return value;
  return 30;
}

function asDayOfWeek(value: number): 0 | 1 | 2 | 3 | 4 | 5 | 6 {
  if (value >= 0 && value <= 6 && Number.isInteger(value)) {
    return value as 0 | 1 | 2 | 3 | 4 | 5 | 6;
  }
  return 1;
}

function asRating(value: number): 1 | 2 | 3 | 4 | 5 {
  if (value === 1 || value === 2 || value === 3 || value === 4 || value === 5) {
    return value;
  }
  return 5;
}

function asBookingLayouts(values: string[]): BookingLayoutView[] {
  const allowed: BookingLayoutView[] = [];
  for (const item of values) {
    if (item === 'month' || item === 'week' || item === 'column') {
      allowed.push(item);
    }
  }
  return allowed.length > 0 ? allowed : ['month', 'week', 'column'];
}

function asNotificationChannels(values: string[]): NotificationChannel[] {
  const out: NotificationChannel[] = [];
  for (const item of values) {
    if (item === 'email' || item === 'whatsapp' || item === 'sms') {
      out.push(item);
    }
  }
  return out;
}

function mapLandingContent(raw: unknown): SalonSettings['landingContent'] {
  if (!isRecord(raw)) {
    return {
      heroEyebrow: '',
      heroTitle: '',
      heroSubtitle: '',
      aboutTitle: '',
      aboutBody: '',
    };
  }
  const base = {
    heroEyebrow: asString(raw.heroEyebrow),
    heroTitle: asString(raw.heroTitle),
    heroSubtitle: asString(raw.heroSubtitle),
    aboutTitle: asString(raw.aboutTitle),
    aboutBody: asString(raw.aboutBody),
  };
  const parsed = LandingContentSchema.safeParse({
    ...raw,
    ...base,
  });
  return parsed.success ? parsed.data : base;
}

function mapSettingsRowBase(row: Tables['salon_settings']['Row']): SalonSettings {
  return {
    id: 'default',
    name: row.name,
    tagline: row.tagline,
    description: row.description,
    logoUrl: row.logo_url,
    coverImageUrl: row.cover_image_url,
    address: row.address,
    mapsUrl: row.maps_url,
    instagramHandle: row.instagram_handle,
    ...(row.sister_studio_handle ? { sisterStudioHandle: row.sister_studio_handle } : {}),
    whatsappNumber: row.whatsapp_number,
    contactEmail: row.contact_email,
    timezone: row.timezone,
    brandAccentLight: row.brand_accent_light,
    brandAccentDark: row.brand_accent_dark,
    defaultPublicMode: row.default_public_mode,
    defaultAdminMode: row.default_admin_mode,
    cornerStyle: row.corner_style,
    publicPalette: row.public_palette ?? 'laikona',
    defaultBookingLayout: row.default_booking_layout,
    enabledBookingLayouts: asBookingLayouts(row.enabled_booking_layouts),
    lockTimezone: row.lock_timezone,
    slotIntervalMinutes: asSlotInterval(row.slot_interval_minutes),
    enableSlotHold: row.enable_slot_hold,
    slotHoldMinutes: row.slot_hold_minutes,
    unpaidDepositExpireMinutes:
      typeof row.unpaid_deposit_expire_minutes === 'number'
        ? row.unpaid_deposit_expire_minutes
        : 120,
    minBookingNoticeMinutes: row.min_booking_notice_minutes,
    maxBookingDaysAhead: row.max_booking_days_ahead,
    minCancelHours: row.min_cancel_hours,
    minRescheduleHours: row.min_reschedule_hours,
    cancellationPolicyText: row.cancellation_policy_text,
    bookingInstructionsText: row.booking_instructions_text,
    paymentMode: row.payment_mode,
    depositBankName: row.deposit_bank_name ?? '',
    depositAccountHolder: row.deposit_account_holder ?? '',
    ...(row.deposit_beneficiary ? { depositBeneficiary: row.deposit_beneficiary } : {}),
    depositClabe: row.deposit_clabe ?? '',
    ...(typeof row.deposit_amount_cents === 'number'
      ? { depositAmountCents: row.deposit_amount_cents }
      : {}),
    depositInstructions: row.deposit_instructions ?? '',
    currency: row.currency === 'USD' ? 'USD' : 'MXN',
    ...(row.service_mode ? { serviceMode: row.service_mode } : {}),
    ...(row.business_type ? { businessType: row.business_type } : {}),
    ...(row.team_size_tier ? { teamSizeTier: row.team_size_tier } : {}),
    ...(typeof row.onboarding_completed === 'boolean'
      ? { onboardingCompleted: row.onboarding_completed }
      : {}),
    ...(typeof row.sound_alerts_enabled === 'boolean'
      ? { soundAlertsEnabled: row.sound_alerts_enabled }
      : {}),
    ...(typeof row.lock_past_bookings === 'boolean'
      ? { lockPastBookings: row.lock_past_bookings }
      : {}),
    ...(typeof row.max_active_bookings_per_client === 'number'
      ? { maxActiveBookingsPerClient: row.max_active_bookings_per_client }
      : {}),
    ...(row.privacy_policy_version
      ? { privacyPolicyVersion: row.privacy_policy_version }
      : {}),
    ...(typeof row.optimize_continuous_slots === 'boolean'
      ? { optimizeContinuousSlots: row.optimize_continuous_slots }
      : {}),
    ...(typeof row.no_show_deposit_threshold === 'number'
      ? { noShowDepositThreshold: row.no_show_deposit_threshold }
      : { noShowDepositThreshold: DEFAULT_NO_SHOW_DEPOSIT_THRESHOLD }),
    ...(typeof row.owner_pin_enabled === 'boolean'
      ? {
          ownerPinEnabled:
            row.owner_pin_enabled && Boolean(row.owner_pin_hash),
        }
      : { ownerPinEnabled: false }),
    hasOwnerPin: Boolean(row.owner_pin_hash),
    landingContent: mapLandingContent(row.landing_content),
    whatsappBookingEnabled: row.whatsapp_booking_enabled,
    smsRemindersEnabled: row.sms_reminders_enabled,
    ...(row.retention_notice_email !== undefined
      ? { retentionNoticeEmail: row.retention_notice_email }
      : {}),
    ...(typeof row.whatsapp_monthly_quota === 'number'
      ? { whatsappMonthlyQuota: row.whatsapp_monthly_quota }
      : {}),
    metaPixelId: row.meta_pixel_id,
    ga4MeasurementId: row.ga4_measurement_id,
    googleReviewUrl: row.google_review_url,
    defaultCommissionPercent: Number(row.default_commission_percent),
    updatedAt: row.updated_at,
  };
}

function attachNonEnumerableOwnerPinHash(
  settings: SalonSettings,
  ownerPinHash: string | null | undefined,
): SalonSettings {
  Object.defineProperty(settings, 'ownerPinHash', {
    value: ownerPinHash ?? null,
    enumerable: false,
    configurable: true,
    writable: false,
  });
  return settings;
}

function mapSettingsRow(row: Tables['salon_settings']['Row']): SalonSettings {
  return attachNonEnumerableOwnerPinHash(mapSettingsRowBase(row), row.owner_pin_hash);
}

export function needsSupabaseStaffAdminEmailFallback(
  staff: ReadonlyArray<Pick<StaffMember, 'notificationEmail'> | null | undefined>,
): boolean {
  if (!getRuntimeIntegrationStatus().resendConfigured) return false;
  return staff.some((member) => member != null && !member.notificationEmail);
}

function mapStaffRow(
  row: Tables['staff_members']['Row'],
  staffServices: Tables['staff_services']['Row'][],
): StaffMember {
  return {
    id: row.id,
    name: row.name,
    roleTitle: row.role_title,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    bookingSlug: row.booking_slug,
    ...(row.notification_email !== undefined
      ? { notificationEmail: row.notification_email }
      : {}),
    commissionPercent: Number(row.commission_percent),
    isActive: row.is_active,
    displayOrder: row.display_order,
    serviceIds: staffServices
      .filter((link) => link.staff_id === row.id)
      .map((link) => link.service_id),
  };
}

function mapAdminUserRow(row: Tables['admin_users']['Row']): AdminUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    staffMemberId: row.staff_member_id,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

function mapCategoryRow(row: Tables['service_categories']['Row']): ServiceCategory {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    displayOrder: row.display_order,
  };
}

function mapServiceRow(row: Tables['services']['Row']): Service {
  return {
    id: row.id,
    categoryId: row.category_id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    durationMinutes: row.duration_minutes,
    priceCents: row.price_cents,
    ...(typeof row.is_starting_price === 'boolean'
      ? { isStartingPrice: row.is_starting_price }
      : {}),
    bufferBeforeMinutes: row.buffer_before_minutes,
    bufferAfterMinutes: row.buffer_after_minutes,
    requiresConfirmation: row.requires_confirmation,
    depositRequired: row.deposit_required,
    depositAmountCents: row.deposit_amount_cents,
    allowInspoPhoto: row.allow_inspo_photo,
    isActive: row.is_active,
    isFeatured: row.is_featured,
    ...(typeof row.is_private === 'boolean' ? { isPrivate: row.is_private } : {}),
    displayOrder: row.display_order,
    imageUrl: row.image_url,
  };
}

function mapAddonRow(row: Tables['service_addons']['Row']): ServiceAddon {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    extraMinutes: row.extra_minutes,
    extraPriceCents: row.extra_price_cents,
    appliesToAll: row.applies_to_all,
    serviceIds: row.service_ids,
    isActive: row.is_active,
    displayOrder: row.display_order,
  };
}

function mapScheduleRow(
  row: Tables['availability_schedules']['Row'],
  rules: Tables['availability_rules']['Row'][],
): AvailabilitySchedule {
  return {
    id: row.id,
    staffId: row.staff_id,
    name: row.name,
    timezone: row.timezone,
    isDefault: row.is_default,
    rules: rules
      .filter((r) => r.schedule_id === row.id)
      .map((r) => ({
        id: r.id,
        dayOfWeek: asDayOfWeek(r.day_of_week),
        startTime: r.start_time,
        endTime: r.end_time,
        ...(Array.isArray(r.fixed_start_times) && r.fixed_start_times.length > 0
          ? { fixedStartTimes: r.fixed_start_times }
          : {}),
      })),
  };
}

function mapDateOverrideRow(row: Tables['date_overrides']['Row']): DateOverride {
  return {
    id: row.id,
    staffId: row.staff_id,
    overrideDate: row.override_date,
    isUnavailable: row.is_unavailable,
    startTime: row.start_time,
    endTime: row.end_time,
    reason: row.reason,
    ...(row.public_note ? { publicNote: row.public_note } : {}),
    ...(row.redirect_staff_id !== undefined
      ? { redirectStaffId: row.redirect_staff_id }
      : {}),
  };
}

function mapPublicOverrideRow(row: Views['public_busy_overrides']['Row']): DateOverride {
  return {
    id: row.id,
    staffId: row.staff_id,
    overrideDate: row.override_date,
    isUnavailable: row.is_unavailable,
    startTime: row.start_time,
    endTime: row.end_time,
    reason: '',
    ...(row.public_note ? { publicNote: row.public_note } : {}),
    ...(row.redirect_staff_id !== undefined
      ? { redirectStaffId: row.redirect_staff_id }
      : {}),
  };
}

function parseAvailableCalendars(
  raw: unknown,
): CalendarConnection['availableCalendars'] {
  if (!Array.isArray(raw)) return [];
  const out: CalendarConnection['availableCalendars'] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = asString(item.id);
    const summary = asString(item.summary);
    if (!id) continue;
    out.push({
      id,
      summary,
      primary: typeof item.primary === 'boolean' ? item.primary : undefined,
    });
  }
  return out;
}

function parseExternalBusyBlocks(
  raw: unknown,
): NonNullable<CalendarConnection['externalBusyBlocks']> {
  if (!Array.isArray(raw)) return [];
  const out: NonNullable<CalendarConnection['externalBusyBlocks']> = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const startAt = asString(item.startAt);
    const endAt = asString(item.endAt);
    if (!startAt || !endAt) continue;
    out.push({
      startAt,
      endAt,
      summary: typeof item.summary === 'string' ? item.summary : undefined,
    });
  }
  return out;
}

function mapCalendarConnectionRow(
  row: Tables['calendar_connections']['Row'],
): CalendarConnection {
  return {
    id: row.id,
    staffId: row.staff_id,
    provider: 'google',
    accountEmail: row.account_email,
    destinationCalendarId: row.destination_calendar_id,
    conflictCalendarIds: row.conflict_calendar_ids,
    availableCalendars: parseAvailableCalendars(row.available_calendars),
    isConnected: row.is_connected,
    lastSyncedAt: row.last_synced_at,
    externalBusyBlocks: parseExternalBusyBlocks(row.external_busy_blocks),
    accessTokenEncrypted: row.access_token_encrypted,
    refreshTokenEncrypted: row.refresh_token_encrypted,
    tokenExpiresAt: row.token_expires_at,
    watchChannelId: row.watch_channel_id,
    watchResourceId: row.watch_resource_id,
    watchExpiration: row.watch_expiration,
  };
}

function mapClientRow(row: Tables['clients']['Row']): ClientProfile {
  return {
    id: row.id,
    fullName: row.full_name,
    phoneE164: row.phone_e164,
    email: row.email,
    ...(row.instagram_handle ? { instagramHandle: row.instagram_handle } : {}),
    birthday: row.birthday,
    notes: row.notes,
    noShowCount: row.no_show_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSlotHoldRow(row: Tables['slot_holds']['Row']): SlotHold {
  return {
    id: row.id,
    staffId: row.staff_id,
    serviceId: row.service_id,
    sessionToken: row.session_token,
    startAt: row.start_at,
    endAt: row.end_at,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function mapBookingRow(
  row: Tables['bookings']['Row'],
  bookingAddons: Tables['booking_addons']['Row'][],
): Booking {
  return {
    id: row.id,
    bookingCode: row.booking_code,
    manageToken: row.manage_token,
    idempotencyKey: row.idempotency_key,
    serviceId: row.service_id,
    ...(Array.isArray(row.extra_service_ids) && row.extra_service_ids.length > 0
      ? { extraServiceIds: row.extra_service_ids }
      : {}),
    staffId: row.staff_id,
    clientId: row.client_id,
    ...(row.client_instagram ? { clientInstagram: row.client_instagram } : {}),
    startAt: row.start_at,
    endAt: row.end_at,
    occupiedStartAt: row.occupied_start_at,
    occupiedEndAt: row.occupied_end_at,
    totalDurationMinutes: row.total_duration_minutes,
    ...(typeof row.custom_duration_minutes === 'number'
      ? { customDurationMinutes: row.custom_duration_minutes }
      : {}),
    subtotalCents: row.subtotal_cents,
    discountCents: row.discount_cents,
    totalPriceCents: row.total_price_cents,
    ...(typeof row.custom_price_cents === 'number'
      ? { customPriceCents: row.custom_price_cents }
      : {}),
    depositAmountCents: row.deposit_amount_cents,
    couponCode: row.coupon_code,
    status: row.status,
    ...(row.attendance_status !== undefined
      ? { attendanceStatus: row.attendance_status }
      : {}),
    ...(row.attendance_confirmed_at !== undefined
      ? { attendanceConfirmedAt: row.attendance_confirmed_at }
      : {}),
    ...(row.reminder_24h_sent_at !== undefined
      ? { reminder24hSentAt: row.reminder_24h_sent_at }
      : {}),
    ...(row.confirmed_via !== undefined ? { confirmedVia: row.confirmed_via } : {}),
    ...(row.checkout_url !== undefined ? { checkoutUrl: row.checkout_url } : {}),
    source: row.source,
    clientNotes: row.client_notes,
    internalNotes: row.internal_notes,
    inspoPhotoUrl: row.inspo_photo_url,
    paymentProofUrl: row.payment_proof_url,
    ...(row.spei_tracking_key !== undefined
      ? { speiTrackingKey: row.spei_tracking_key }
      : {}),
    ...(row.result_photo_url !== undefined
      ? { resultPhotoUrl: row.result_photo_url }
      : {}),
    ...(row.package_redemption_id !== undefined
      ? { packageRedemptionId: row.package_redemption_id }
      : {}),
    ...(row.proof_delivery_method
      ? { proofDeliveryMethod: row.proof_delivery_method }
      : {}),
    ...(row.proof_rejected_at !== undefined
      ? { proofRejectedAt: row.proof_rejected_at }
      : {}),
    ...(row.proof_rejection_reason !== undefined
      ? { proofRejectionReason: row.proof_rejection_reason }
      : {}),
    ...(row.touchup_invited_at !== undefined
      ? { touchupInvitedAt: row.touchup_invited_at }
      : {}),
    ...(row.utm_source !== undefined ? { utmSource: row.utm_source } : {}),
    ...(row.utm_medium !== undefined ? { utmMedium: row.utm_medium } : {}),
    ...(row.utm_campaign !== undefined ? { utmCampaign: row.utm_campaign } : {}),
    googleEventId: row.google_event_id,
    cancellationReason: row.cancellation_reason,
    rescheduledFromId: row.rescheduled_from_id,
    addons: bookingAddons
      .filter((a) => a.booking_id === row.id)
      .map((a) => ({
        addonId: a.addon_id ?? a.id,
        name: a.name_snapshot,
        extraMinutes: a.extra_minutes,
        extraPriceCents: a.extra_price_cents,
      })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWorkflowRow(
  row: Tables['notification_workflows']['Row'],
): NotificationWorkflow {
  return {
    id: row.id,
    name: row.name,
    triggerEvent: row.trigger_event,
    offsetMinutes: row.offset_minutes,
    channels: asNotificationChannels(row.channels),
    isEnabled: row.is_enabled,
    subjectTemplate: row.subject_template,
    messageTemplate: row.message_template,
  };
}

export const mapSupabaseWorkflowRow = mapWorkflowRow;

function mapNotificationRow(
  row: Tables['scheduled_notifications']['Row'],
): ScheduledNotification {
  return {
    id: row.id,
    bookingId: row.booking_id,
    clientId: row.client_id ?? null,
    workflowId: row.workflow_id,
    triggerKey:
      row.trigger_key && isWhatsAppTriggerKey(row.trigger_key)
        ? row.trigger_key
        : null,
    channel: row.channel,
    recipient: row.recipient,
    scheduledFor: row.scheduled_for,
    status: row.status,
    deliveryStatus: row.delivery_status ?? null,
    subject: row.subject,
    previewText: row.preview_text,
    bodyText: row.body_text || row.preview_text,
    providerMessageId: row.provider_message_id,
    errorMessage: row.error_message,
    attempts: row.attempts ?? 0,
    maxAttempts: row.max_attempts ?? 3,
    nextRetryAt: row.next_retry_at ?? null,
    lastAttemptAt: row.last_attempt_at ?? null,
    sentAt: row.sent_at,
    createdAt: row.created_at,
  };
}

function mapGalleryRow(row: Tables['gallery_items']['Row']): GalleryItem {
  return {
    id: row.id,
    title: row.title,
    caption: row.caption,
    category: row.category,
    imageUrl: row.image_url,
    serviceId: row.service_id,
    isFeatured: row.is_featured,
    displayOrder: row.display_order,
  };
}

function mapCouponRow(row: Tables['coupons']['Row']): Coupon {
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    discountType: row.discount_type,
    discountValue: row.discount_value,
    remainingBalanceCents: row.remaining_balance_cents,
    maxUses: row.max_uses,
    usedCount: row.used_count,
    minSubtotalCents: row.min_subtotal_cents,
    expiresAt: row.expires_at,
    recipientName: row.recipient_name,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

function mapWaitlistRow(row: Tables['waitlist_entries']['Row']): WaitlistEntry {
  return {
    id: row.id,
    serviceId: row.service_id,
    preferredStaffId: row.preferred_staff_id,
    desiredDate: row.desired_date,
    preferredWindow: row.preferred_window,
    clientName: row.client_name,
    clientPhoneE164: row.client_phone_e164,
    clientEmail: row.client_email,
    notes: row.notes,
    status: row.status,
    notifiedAt: row.notified_at,
    ...(row.priority_offer_token !== undefined
      ? { priorityOfferToken: row.priority_offer_token }
      : {}),
    ...(row.priority_offer_expires_at !== undefined
      ? { priorityOfferExpiresAt: row.priority_offer_expires_at }
      : {}),
    ...(row.priority_offer_slot_start_at !== undefined
      ? { priorityOfferSlotStartAt: row.priority_offer_slot_start_at }
      : {}),
    ...(row.priority_offer_staff_id !== undefined
      ? { priorityOfferStaffId: row.priority_offer_staff_id }
      : {}),
    createdAt: row.created_at,
  };
}

function mapFunnelEventRow(
  row: Tables['funnel_events']['Row'],
): FunnelEventRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    eventType: row.event_type,
    serviceSlug: row.service_slug,
    staffSlug: row.staff_slug,
    createdAt: row.created_at,
  };
}

function mapBookingPaymentStatus(
  status: Tables['booking_payments']['Row']['status'],
): BookingPayment['status'] {
  if (status === 'paid') return 'approved';
  if (status === 'failed') return 'rejected';
  return status;
}

function mapBookingPaymentRow(row: Tables['booking_payments']['Row']): BookingPayment {
  return {
    id: row.id,
    bookingId: row.booking_id,
    provider: row.provider,
    amountCents: row.amount_cents,
    currency: row.currency === 'USD' ? 'USD' : 'MXN',
    status: mapBookingPaymentStatus(row.status),
    providerPaymentId: row.provider_payment_id,
    checkoutUrl: row.checkout_url ?? null,
    createdAt: row.created_at,
    updatedAt: row.paid_at ?? row.created_at,
  };
}

function mapReviewRow(row: Tables['booking_reviews']['Row']): BookingReview {
  return {
    id: row.id,
    bookingId: row.booking_id,
    clientId: row.client_id,
    staffId: row.staff_id,
    rating: asRating(row.rating),
    comment: row.comment,
    clickedGoogleReview: row.clicked_google_review,
    createdAt: row.created_at,
  };
}

function mapInventoryItemRow(row: Tables['inventory_items']['Row']): InventoryItem {
  return {
    id: row.id,
    sku: row.sku ?? '',
    name: row.name,
    category: row.category,
    unit: row.unit,
    stockQuantity: Number(row.stock_quantity),
    minStockAlert: Number(row.min_stock_alert),
    costCents: row.cost_cents,
    retailPriceCents: row.retail_price_cents,
    isForRetail: row.is_for_retail,
    isActive: row.is_active,
    updatedAt: row.updated_at,
  };
}

function mapInventoryMovementRow(
  row: Tables['inventory_movements']['Row'],
): InventoryMovement {
  return {
    id: row.id,
    itemId: row.item_id,
    delta: Number(row.delta),
    reason: row.reason,
    notes: row.notes,
    bookingId: row.booking_id,
    createdBy: row.created_by ?? 'Admin',
    createdAt: row.created_at,
  };
}

function mapCashEntryRow(
  row: Tables['cash_register_entries']['Row'],
): CashRegisterEntry {
  return {
    id: row.id,
    bookingId: row.booking_id,
    staffId: row.staff_id,
    entryType: row.entry_type,
    description: row.description,
    amountCents: row.amount_cents,
    tipCents: row.tip_cents,
    commissionCents: row.commission_cents,
    paymentMethod: row.payment_method,
    occurredAt: row.occurred_at,
    recordedBy: row.recorded_by ?? 'Admin',
  };
}

function mapOutboxRow(row: Tables['outbox_events']['Row']): OutboxEventRecord {
  return {
    id: row.id,
    eventType: row.event_type,
    payload: isRecord(row.payload) ? row.payload : {},
    status: row.status,
    attempts: row.attempts,
    availableAt: row.available_at,
    processedAt: row.processed_at,
    lastError: row.last_error,
    createdAt: row.created_at,
  };
}

function mapAuditMetadata(
  raw: unknown,
): Record<string, string | number | boolean | null> {
  if (!isRecord(raw)) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (
      val === null ||
      typeof val === 'string' ||
      typeof val === 'number' ||
      typeof val === 'boolean'
    ) {
      out[key] = val;
    }
  }
  return out;
}

function mapPaymentSplitRow(row: Tables['payment_splits']['Row']): PaymentSplit {
  return {
    id: row.id,
    bookingId: row.booking_id,
    method: row.method,
    amountCents: row.amount_cents,
    tipCents: row.tip_cents,
    tipStaffId: row.tip_staff_id,
    ...(row.reference ? { reference: row.reference } : {}),
    createdAt: row.created_at,
  };
}

function mapRecurringBlockRow(row: Tables['recurring_blocks']['Row']): RecurringBlock {
  return {
    id: row.id,
    staffId: row.staff_id,
    reason: row.reason,
    frequency: row.frequency,
    weekdays: Array.isArray(row.weekdays) ? row.weekdays : [],
    dayOfMonth: row.day_of_month,
    startTime: row.start_time,
    endTime: row.end_time,
    untilDate: row.until_date,
    isActive: row.is_active,
  };
}

function mapLoyaltyProgramRow(row: Tables['loyalty_programs']['Row']): LoyaltyProgram {
  return {
    id: row.id,
    isActive: row.is_active,
    name: row.name,
    stampsRequired: row.stamps_required,
    rewardType: row.reward_type,
    rewardServiceId: row.reward_service_id,
    discountPercent: row.discount_percent,
    maxDiscountCents: row.max_discount_cents,
    validDays: row.valid_days,
  };
}

function mapLoyaltyStampRow(row: Tables['loyalty_stamps']['Row']): LoyaltyStamp {
  return {
    id: row.id,
    clientId: row.client_id,
    bookingId: row.booking_id,
    programId: row.program_id,
    stampedDate: row.stamped_date,
    createdAt: row.created_at,
  };
}

function mapCouponRedemptionRow(
  row: Tables['coupon_redemptions']['Row'],
): CouponRedemption {
  return {
    id: row.id,
    couponId: row.coupon_id,
    bookingId: row.booking_id,
    clientId: row.client_id,
    amountCents: row.amount_cents,
    status: row.status,
    createdAt: row.created_at,
    releasedAt: row.released_at ?? null,
  };
}

function mapConsentRow(row: Tables['consents']['Row']): ConsentRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    bookingId: row.booking_id,
    policyVersion: row.policy_version,
    acceptedAt: row.accepted_at,
    marketingOptIn: row.marketing_opt_in,
  };
}

function mapAuditLogRow(row: Tables['audit_logs']['Row']): AuditLogEntry {
  return {
    id: row.id,
    actorId: row.actor_id,
    actorEmail: row.actor_email,
    actorRole: row.actor_role,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    metadata: mapAuditMetadata(row.metadata),
    createdAt: row.created_at,
  };
}

const MONTH_KEY_RE = /^\d{4}-\d{2}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toUuidOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return UUID_RE.test(trimmed) ? trimmed : null;
}

const VALID_WHATSAPP_TRIGGERS = new Set<WhatsAppTemplateTriggerKey>([
  'booking_confirmed',
  'reminder_24h',
  'reminder_2h',
  'booking_rescheduled',
  'booking_canceled',
  'waitlist_offer',
  'deposit_rejected',
  'client_otp',
  'touchup_invite',
]);

function isWhatsAppTriggerKey(value: string): value is WhatsAppTemplateTriggerKey {
  return VALID_WHATSAPP_TRIGGERS.has(value as WhatsAppTemplateTriggerKey);
}

function normalizeMediaStoragePath(raw: string): string {
  const withoutQuery = raw.trim().split(/[?#]/)[0] ?? '';
  return withoutQuery.replace(/^\/+/, '').replace(/^api\/media\/+/, '');
}

function inferMediaFolder(storagePath: string): MediaAssetFolder | null {
  if (storagePath.startsWith('proofs/')) return 'proofs';
  if (storagePath.startsWith('inspo/')) return 'inspo';
  if (storagePath.startsWith('gallery/')) return 'gallery';
  return null;
}

function inferContentTypeFromPath(storagePath: string): string {
  const lower = storagePath.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

function mapMediaAssetRow(row: Tables['media_assets']['Row']): MediaAssetRecord {
  return {
    id: row.id,
    storagePath: row.storage_path,
    folder: row.folder,
    bookingId: row.booking_id,
    clientId: row.client_id,
    contentType: row.content_type,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at,
    retentionWarned30dAt: row.retention_warned_30d_at,
    retentionWarned7dAt: row.retention_warned_7d_at,
    purgedAt: row.purged_at,
  };
}

function mapWhatsAppTemplateRow(
  row: Tables['whatsapp_templates']['Row'],
): WhatsAppTemplateConfig | null {
  if (!isWhatsAppTriggerKey(row.trigger_key)) return null;
  return {
    id: row.id,
    triggerKey: row.trigger_key,
    templateName: row.template_name,
    category: row.category,
    languageCode: row.language_code,
    isActive: row.is_active,
    updatedAt: row.updated_at,
  };
}

function mapWhatsAppMonthlyUsageRow(
  row: Tables['whatsapp_monthly_usage']['Row'],
): WhatsAppMonthlyUsage {
  return {
    monthKey: row.month_key,
    sentCount: row.sent_count,
    quotaLimit: row.quota_limit,
    warned80At: row.warned_80_at,
    warned100At: row.warned_100_at,
    updatedAt: row.updated_at,
  };
}

function mapServicePackageRow(
  row: Tables['service_packages']['Row'],
): ServicePackage {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    serviceId: row.service_id,
    totalSessions: row.total_sessions,
    priceCents: row.price_cents,
    validDays: row.valid_days,
    isActive: row.is_active,
    createdAt: row.created_at,
  };
}

function mapClientPackageRow(
  row: Tables['client_packages']['Row'],
): ClientPackage {
  return {
    id: row.id,
    clientId: row.client_id,
    packageId: row.package_id,
    packageName: row.package_name,
    serviceId: row.service_id,
    totalSessions: row.total_sessions,
    usedSessions: row.used_sessions,
    purchasedAt: row.purchased_at,
    expiresAt: row.expires_at,
    status: row.status,
    notes: row.notes,
    redeemedBookingIds: Array.isArray(row.redeemed_booking_ids)
      ? row.redeemed_booking_ids
      : [],
  };
}

function mapPushSubscriptionRow(
  row: Tables['push_subscriptions']['Row'],
): PushSubscriptionRecord {
  return {
    id: row.id,
    adminEmail: row.admin_email,
    adminRole: row.admin_role,
    staffMemberId: row.staff_member_id,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    userAgent: row.user_agent,
    createdAt: row.created_at,
    lastNotifiedAt: row.last_notified_at,
  };
}

function isTypedRow<T>(value: unknown): value is T {
  return isRecord(value);
}

function asBundleRows<T>(value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const item of value) {
    if (isTypedRow<T>(item)) {
      out.push(item);
    }
  }
  return out;
}

function mapWhatsAppThreadRow(
  row: Tables['whatsapp_threads']['Row'],
): WhatsAppThread {
  return {
    id: row.id,
    phoneE164: row.phone_e164,
    clientId: row.client_id,
    contactName: row.contact_name,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview,
    lastMessageDirection: row.last_message_direction,
    lastInboundAt: row.last_inbound_at,
    unreadCount: row.unread_count,
    lastReadAt: row.last_read_at,
    hasFailedMessages: row.has_failed_messages,
    isArchived: row.is_archived,
    assignedStaffId: row.assigned_staff_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapWhatsAppMessageRow(
  row: Tables['whatsapp_messages']['Row'],
): WhatsAppMessage {
  const params = Array.isArray(row.template_params)
    ? row.template_params.filter((v): v is string => typeof v === 'string')
    : [];
  return {
    id: row.id,
    threadId: row.thread_id,
    phoneE164: row.phone_e164,
    clientId: row.client_id,
    bookingId: row.booking_id,
    notificationId: row.notification_id,
    direction: row.direction,
    senderKind: row.sender_kind,
    senderName: row.sender_name,
    messageType: row.message_type,
    bodyText: row.body_text,
    templateName: row.template_name,
    templateTriggerKey:
      row.template_trigger_key && isWhatsAppTriggerKey(row.template_trigger_key)
        ? row.template_trigger_key
        : null,
    templateParams: params,
    deliveryStatus: row.delivery_status,
    deliveryMode: row.delivery_mode,
    providerMessageId: row.provider_message_id,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    sentAt: row.sent_at,
    deliveredAt: row.delivered_at,
    readAt: row.read_at,
    failedAt: row.failed_at,
    createdAt: row.created_at,
  };
}

function phoneLookupVariants(canonicalPhone: string): string[] {
  const variants = new Set<string>([canonicalPhone]);
  const digits = canonicalPhone.replace(/\D/g, '');
  if (digits.startsWith('52') && digits.length === 12) {
    variants.add(`+521${digits.slice(2)}`);
  } else if (digits.startsWith('521') && digits.length === 13) {
    variants.add(`+52${digits.slice(3)}`);
  }
  return Array.from(variants);
}

function isSupabaseScheduledNotificationDue(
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

function buildWhatsAppUsageSummary(usage: {
  monthKey: string;
  sentCount: number;
  quotaLimit: number;
  warned80At: string | null;
  warned100At: string | null;
}): WhatsAppMonthlyUsageSummary {
  const quotaLimit = Math.max(1, Math.floor(usage.quotaLimit));
  const sentCount = Math.max(0, Math.floor(usage.sentCount));
  const percentUsed = Math.round((sentCount / quotaLimit) * 100);
  const alertLevel: WhatsAppQuotaAlertLevel =
    sentCount >= quotaLimit
      ? 'limit_100'
      : sentCount * 100 >= quotaLimit * 80
        ? 'warning_80'
        : 'ok';
  return {
    monthKey: usage.monthKey,
    sentCount,
    quotaLimit,
    percentUsed,
    alertLevel,
    warned80At: usage.warned80At,
    warned100At: usage.warned100At,
  };
}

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

async function assignAndDispatchSupabaseWaitlistOffer(params: {
  supabase: SupabaseClient<Database>;
  vacatedSlot: { id: string | null; serviceId: string; staffId: string; startAt: string };
  settings: SalonSettings;
  nowMs?: number;
}): Promise<void> {
  const { supabase, vacatedSlot, settings } = params;
  const nowMs = params.nowMs ?? Date.now();
  const slotStartMs = Date.parse(vacatedSlot.startAt);
  if (!Number.isFinite(slotStartMs) || slotStartMs <= nowMs) return;

  const tz = settings.timezone || 'America/Mexico_City';
  const dateKey = getDateKeyInTimezone(new Date(vacatedSlot.startAt), tz);
  const waitingRes = await supabase
    .from('waitlist_entries')
    .select('*')
    .eq('status', 'waiting')
    .eq('service_id', vacatedSlot.serviceId);
  const waitingEntries = (waitingRes.data ?? []).map(mapWaitlistRow);
  const candidate = selectNextWaitlistCandidate(waitingEntries, {
    serviceId: vacatedSlot.serviceId,
    staffId: vacatedSlot.staffId,
    dateKey,
    nowMs,
  });
  if (!candidate) return;

  const nowIso = new Date(nowMs).toISOString();
  const offerToken = generateId('wlo');
  const offerExpiresAt = new Date(
    nowMs + WAITLIST_OFFER_TTL_MINUTES * 60_000,
  ).toISOString();

  const { data: claimedRow } = await supabase
    .from('waitlist_entries')
    .update({
      status: 'notified',
      notified_at: nowIso,
      priority_offer_token: offerToken,
      priority_offer_expires_at: offerExpiresAt,
      priority_offer_slot_start_at: vacatedSlot.startAt,
      priority_offer_staff_id: vacatedSlot.staffId,
    })
    .eq('id', candidate.id)
    .eq('status', 'waiting')
    .select('id')
    .maybeSingle();
  if (!claimedRow?.id) return;

  const normalizedPhone = normalizePhoneE164(candidate.clientPhoneE164);
  const [serviceRes, staffRes, clientsRes] = await Promise.all([
    supabase
      .from('services')
      .select('id, name, slug')
      .eq('id', vacatedSlot.serviceId)
      .maybeSingle(),
    supabase
      .from('staff_members')
      .select('id, name')
      .eq('id', vacatedSlot.staffId)
      .maybeSingle(),
    normalizedPhone
      ? supabase
          .from('clients')
          .select('id, phone_e164, email')
          .in('phone_e164', phoneLookupVariants(normalizedPhone))
      : Promise.resolve({
          data: [] as Array<{ id: string; phone_e164: string; email: string | null }>,
        }),
  ]);
  const matchedClient = (clientsRes.data ?? []).find((row) =>
    phonesMatchE164(row.phone_e164, candidate.clientPhoneE164),
  );

  await dispatchWaitlistPriorityOffer(
    {
      entryId: candidate.id,
      bookingId: vacatedSlot.id,
      clientId: matchedClient?.id ?? null,
      clientName: candidate.clientName,
      clientPhoneE164: candidate.clientPhoneE164,
      clientEmail: candidate.clientEmail ?? matchedClient?.email ?? null,
      serviceName: serviceRes.data?.name ?? 'Servicio',
      serviceSlug: serviceRes.data?.slug ?? 'servicio',
      staffName: staffRes.data?.name ?? 'Profesional',
      slotStartAt: vacatedSlot.startAt,
      dateKey,
      offerToken,
      offerExpiresAt,
      settings,
    },
    (log) => persistSupabaseScheduledNotifications([log], supabase),
  );
}

async function hydrateBookingRowWithClient(
  supabase: SupabaseClient<Database>,
  bookingRow: Tables['bookings']['Row'],
): Promise<BookingWithRelations> {
  const [
    bookingAddonsRes,
    serviceRes,
    staffRes,
    staffServicesRes,
    clientRes,
    reviewRes,
  ] = await Promise.all([
    supabase.from('booking_addons').select('*').eq('booking_id', bookingRow.id),
    supabase.from('services').select('*').eq('id', bookingRow.service_id).maybeSingle(),
    supabase.from('staff_members').select('*').eq('id', bookingRow.staff_id).maybeSingle(),
    supabase.from('staff_services').select('*').eq('staff_id', bookingRow.staff_id),
    supabase.from('clients').select('*').eq('id', bookingRow.client_id).maybeSingle(),
    bookingRow.status === 'completed'
      ? supabase.from('booking_reviews').select('*').eq('booking_id', bookingRow.id).maybeSingle()
      : Promise.resolve({ data: null as Tables['booking_reviews']['Row'] | null }),
  ]);

  const booking = mapBookingRow(bookingRow, bookingAddonsRes.data ?? []);
  const service = serviceRes.data
    ? mapServiceRow(serviceRes.data)
    : buildFallbackServiceForBooking(booking);
  const staff = staffRes.data
    ? mapStaffRow(staffRes.data, staffServicesRes.data ?? [])
    : buildFallbackStaffForBooking(booking);
  const client = clientRes.data
    ? mapClientRow(clientRes.data)
    : buildFallbackClientForBooking(booking);
  const review = reviewRes.data ? mapReviewRow(reviewRes.data) : null;

  return { ...booking, service, staff, client, review };
}

function buildFallbackServiceForBooking(booking: Booking): Service {
  return {
    id: booking.serviceId,
    categoryId: null,
    name: 'Servicio',
    slug: 'servicio',
    description: '',
    durationMinutes: booking.totalDurationMinutes,
    priceCents: booking.subtotalCents,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    requiresConfirmation: false,
    depositRequired: false,
    depositAmountCents: booking.depositAmountCents,
    allowInspoPhoto: false,
    isActive: true,
    isFeatured: false,
    displayOrder: 0,
    imageUrl: null,
  };
}

function buildFallbackStaffForBooking(
  booking: Booking,
  defaultCommissionPercent = 35,
): StaffMember {
  return {
    id: booking.staffId,
    name: 'Profesional',
    roleTitle: 'Nail Artist',
    bio: '',
    avatarUrl: null,
    bookingSlug: 'especialista',
    commissionPercent: defaultCommissionPercent,
    isActive: true,
    displayOrder: 0,
    serviceIds: [],
  };
}

function buildFallbackClientForBooking(booking: Booking): ClientProfile {
  return {
    id: booking.clientId,
    fullName: 'Clienta',
    phoneE164: '',
    email: null,
    birthday: null,
    notes: '',
    noShowCount: 0,
    createdAt: booking.createdAt,
    updatedAt: booking.updatedAt,
  };
}

function extractPgErrorCode(
  error: { code?: string; message?: string } | null,
  fallback = 'No pudimos completar la operación. Intenta de nuevo en unos segundos.',
): {
  code: string;
  message: string;
} {
  return {
    code: error?.code ?? '',
    message: humanizeError(error?.message, fallback),
  };
}

function isSlotConflictPgError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code === '23P01') return true;
  if (
    error.code === 'P0001' &&
    typeof error.message === 'string' &&
    (error.message.includes('HOLD_OWNERSHIP_MISMATCH') ||
      error.message.includes('SLOT_HELD_BY_OTHER_SESSION'))
  ) {
    return true;
  }
  return false;
}

function isUniqueViolationPgError(
  error: { code?: string; message?: string; details?: string } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === '23505') return true;
  const combined = `${error.message ?? ''} ${error.details ?? ''}`.toLowerCase();
  return combined.includes('duplicate key value violates unique constraint');
}

function buildBookingClientPatch(
  existing: Tables['clients']['Row'],
  params: {
    clientName: string;
    clientEmail?: string | null;
    clientBirthday?: string | null;
    normalizedInstagram: string | null;
    nowIso: string;
  },
): Tables['clients']['Update'] {
  const patch: Tables['clients']['Update'] = {
    full_name: params.clientName.trim() || existing.full_name,
    email: params.clientEmail?.trim() || existing.email,
    birthday: params.clientBirthday || existing.birthday,
    updated_at: params.nowIso,
  };
  if (params.normalizedInstagram) {
    patch.instagram_handle = params.normalizedInstagram;
  }
  return patch;
}

function applyBookingClientPatchResult(
  existing: Tables['clients']['Row'],
  patch: Tables['clients']['Update'],
  nowIso: string,
): ClientProfile {
  return mapClientRow({
    ...existing,
    full_name: patch.full_name ?? existing.full_name,
    email: patch.email !== undefined ? patch.email : existing.email,
    instagram_handle:
      patch.instagram_handle !== undefined
        ? patch.instagram_handle
        : existing.instagram_handle,
    birthday: patch.birthday !== undefined ? patch.birthday : existing.birthday,
    updated_at: nowIso,
  });
}

const MAX_BOOKING_ATOMIC_ATTEMPTS = 5;

function isAuthUserAlreadyRegisteredError(
  error: { message?: string; code?: string; status?: number } | null | undefined,
): boolean {
  if (!error) return false;
  const code = (error.code ?? '').toLowerCase();
  if (code === 'email_exists' || code === 'user_already_exists') return true;
  const msg = (error.message ?? '').toLowerCase();
  return (
    msg.includes('already been registered') ||
    msg.includes('already registered') ||
    msg.includes('already exists')
  );
}

async function findSupabaseAuthUserIdByEmail(
  authAdmin: SupabaseClient<Database>['auth']['admin'],
  normalizedEmail: string,
): Promise<string | null> {
  const perPage = 1000;
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await authAdmin.listUsers({ page, perPage });
    if (error || !data?.users) {
      return null;
    }
    const matched = data.users.find(
      (candidate) => candidate.email?.trim().toLowerCase() === normalizedEmail,
    );
    if (matched?.id) {
      return matched.id;
    }
    if (data.users.length < perPage) {
      return null;
    }
  }
  return null;
}

function findNearestAfterConflict(
  ctx: AvailabilityContext,
  conflictedSlot: AvailableSlot,
  preferredStaffId: string | null,
): AvailableSlot[] {
  const syntheticConflict: Booking = {
    id: 'conflict-synthetic',
    bookingCode: '',
    manageToken: '',
    idempotencyKey: null,
    serviceId: ctx.service.id,
    staffId: conflictedSlot.staffId,
    clientId: '',
    startAt: conflictedSlot.startAt,
    endAt: conflictedSlot.endAt,
    occupiedStartAt: conflictedSlot.occupiedStartAt,
    occupiedEndAt: conflictedSlot.occupiedEndAt,
    totalDurationMinutes: ctx.service.durationMinutes,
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
    createdAt: conflictedSlot.startAt,
    updatedAt: conflictedSlot.startAt,
  };
  const updatedCtx: AvailabilityContext = {
    ...ctx,
    bookings: [...ctx.bookings, syntheticConflict],
  };
  return findNearestAvailableSlots(
    updatedCtx,
    conflictedSlot.startAt,
    preferredStaffId,
    3,
  );
}

function resolveBookableSlotOrThrow(params: {
  ctx: AvailabilityContext;
  startAt: string;
  staffId?: string | null;
  ignoreBookingId?: string;
  ignoreHoldSessionToken?: string;
  conflictMessage: string;
}): AvailableSlot {
  const { ctx, startAt, staffId, ignoreBookingId, ignoreHoldSessionToken, conflictMessage } =
    params;

  if (staffId) {
    const check = assertSlotBookable(ctx, {
      startAt,
      staffId,
      now: ctx.now,
      ignoreBookingId,
      ignoreHoldSessionToken,
    });
    if (check.ok) {
      return check.slot;
    }
    if (check.code === 'SLOT_TAKEN') {
      throw new SlotConflictError(conflictMessage, check.suggestedSlots);
    }
    throw new PolicyError(check.code, check.message, check.suggestedSlots);
  }

  const startDate = new Date(startAt);
  const tz = ctx.settings.timezone || 'America/Mexico_City';
  const targetDateKey = Number.isNaN(startDate.getTime())
    ? null
    : getDateKeyInTimezone(startDate, tz);

  const requiredServiceIds = [
    ctx.service.id,
    ...(ctx.extraServices ?? []).map((s) => s.id),
  ];

  const eligibleStaff = ctx.staffMembers
    .filter(
      (st) =>
        st.isActive &&
        (st.serviceIds.length === 0 ||
          requiredServiceIds.every((id) => st.serviceIds.includes(id))),
    )
    .toSorted((a, b) => {
      if (targetDateKey) {
        const countA = ctx.bookings.filter(
          (bk) =>
            bk.staffId === a.id &&
            isActiveBookingStatus(bk.status) &&
            getDateKeyInTimezone(new Date(bk.startAt), tz) === targetDateKey,
        ).length;
        const countB = ctx.bookings.filter(
          (bk) =>
            bk.staffId === b.id &&
            isActiveBookingStatus(bk.status) &&
            getDateKeyInTimezone(new Date(bk.startAt), tz) === targetDateKey,
        ).length;
        if (countA !== countB) return countA - countB;
      }
      return a.displayOrder - b.displayOrder;
    });

  if (eligibleStaff.length === 0) {
    throw new PolicyError('STAFF_INELIGIBLE', 'Profesional no disponible para este servicio.');
  }

  let firstFailure: Extract<ReturnType<typeof assertSlotBookable>, { ok: false }> | null =
    null;

  for (const candidate of eligibleStaff) {
    const check = assertSlotBookable(ctx, {
      startAt,
      staffId: candidate.id,
      now: ctx.now,
      ignoreBookingId,
      ignoreHoldSessionToken,
    });
    if (check.ok) {
      return check.slot;
    }
    if (!firstFailure || check.code === 'SLOT_TAKEN') {
      firstFailure = check;
    }
  }

  const suggestedSlots = Number.isNaN(startDate.getTime())
    ? []
    : findNearestAvailableSlots(ctx, startAt, null, 3);

  if (firstFailure?.code === 'SLOT_TAKEN') {
    throw new SlotConflictError(conflictMessage, suggestedSlots);
  }
  throw new PolicyError(
    firstFailure?.code ?? 'OUTSIDE_HOURS',
    firstFailure?.message ?? 'El horario seleccionado no está disponible.',
    suggestedSlots,
  );
}

type ValidatedBookingMediaField =
  | { kind: 'none' }
  | { kind: 'url'; url: string }
  | { kind: 'data_url'; dataUrl: string };

function validateBookingMediaField(
  value: string | null | undefined,
  folder: 'inspo' | 'proofs',
): ValidatedBookingMediaField {
  const trimmed = value?.trim();
  if (!trimmed) return { kind: 'none' };
  if (trimmed.toLowerCase().startsWith('data:')) {
    try {
      validateMediaDataUrl(trimmed);
      return { kind: 'data_url', dataUrl: trimmed };
    } catch (err) {
      if (err instanceof MediaValidationError) {
        throw new PolicyError(err.code, err.message);
      }
      throw err;
    }
  }
  if (folder === 'proofs' && isSafeExternalProofUrl(trimmed)) {
    return { kind: 'url', url: trimmed };
  }
  if (isSafeInternalBookingMediaPath(trimmed, folder)) {
    return {
      kind: 'url',
      url: trimmed.startsWith('/api/media/') ? trimmed : `/api/media/${trimmed}`,
    };
  }
  throw new PolicyError(
    'INVALID_MEDIA_URL',
    folder === 'proofs'
      ? 'Sube una foto desde tu celular o pega un enlace seguro a tu comprobante.'
      : 'Sube una foto directamente desde tu galería o cámara. No se permiten enlaces externos.',
  );
}

function buildWaitlistOfferSlotHolds(
  waitlist: readonly WaitlistEntry[],
  servicesById: ReadonlyMap<string, Service>,
  nowMs: number,
  callerOfferToken?: string | null,
): SlotHold[] {
  const trimmedToken = callerOfferToken?.trim() || null;
  const holds: SlotHold[] = [];
  for (const entry of waitlist) {
    if (entry.status !== 'notified') continue;
    const offerToken = entry.priorityOfferToken?.trim();
    const slotStartAt = entry.priorityOfferSlotStartAt;
    const staffId = entry.priorityOfferStaffId;
    const expiresAt = entry.priorityOfferExpiresAt;
    if (!offerToken || !slotStartAt || !staffId || !expiresAt) continue;
    const expiresMs = Date.parse(expiresAt);
    if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) continue;
    if (trimmedToken && offerToken === trimmedToken) continue;
    const startMs = Date.parse(slotStartAt);
    if (!Number.isFinite(startMs)) continue;
    const matchedService = servicesById.get(entry.serviceId);
    const durationMinutes = matchedService?.durationMinutes ?? 60;
    const bufferBeforeMinutes = matchedService?.bufferBeforeMinutes ?? 0;
    const bufferAfterMinutes = matchedService?.bufferAfterMinutes ?? 0;
    holds.push({
      id: `wlo-hold-${entry.id}`,
      staffId,
      serviceId: entry.serviceId,
      sessionToken: `waitlist-offer:${entry.id}`,
      startAt: new Date(startMs - bufferBeforeMinutes * 60_000).toISOString(),
      endAt: new Date(
        startMs + (durationMinutes + bufferAfterMinutes) * 60_000,
      ).toISOString(),
      expiresAt,
      createdAt: entry.notifiedAt ?? entry.createdAt,
    });
  }
  return holds;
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

function computeBusyRangeForSlotIso(
  slotIso: string,
  fallbackNowMs: number,
): { fromIso: string; toIso: string } {
  const slotMs = Date.parse(slotIso);
  if (Number.isFinite(slotMs)) {
    return {
      fromIso: new Date(slotMs - 36 * 3_600_000).toISOString(),
      toIso: new Date(slotMs + 36 * 3_600_000).toISOString(),
    };
  }
  return {
    fromIso: new Date(fallbackNowMs - 48 * 3_600_000).toISOString(),
    toIso: new Date(fallbackNowMs + 60 * 86_400_000).toISOString(),
  };
}

async function countOutboxEventsByStatus(
  supabase: SupabaseClient<Database>,
): Promise<OutboxSummary> {
  const [pendingRes, processingRes, failedRes, processedRes] = await Promise.all([
    supabase
      .from('outbox_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
    supabase
      .from('outbox_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'processing'),
    supabase
      .from('outbox_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'failed'),
    supabase
      .from('outbox_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'processed'),
  ]);
  return {
    pendingCount: pendingRes.count ?? 0,
    processingCount: processingRes.count ?? 0,
    failedCount: failedRes.count ?? 0,
    processedCount: processedRes.count ?? 0,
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

const RPC_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeRpcUuid(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return RPC_UUID_RE.test(trimmed) ? trimmed : null;
}

interface ExecutiveReportBookingRow {
  id: string;
  booking_code: string;
  service_id: string;
  staff_id: string;
  client_id: string;
  start_at: string;
  end_at: string;
  occupied_start_at: string;
  occupied_end_at: string;
  total_duration_minutes: number;
  subtotal_cents: number;
  discount_cents: number;
  total_price_cents: number;
  deposit_amount_cents: number;
  status: Database['public']['Tables']['bookings']['Row']['status'];
  source: Database['public']['Tables']['bookings']['Row']['source'];
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
}

function buildEmptyClientPortalSnapshot(phoneE164: string): ClientPortalSnapshotDTO {
  return ClientPortalSnapshotDTOSchema.parse({
    phoneE164,
    clientId: null,
    clientName: null,
    bookings: [],
    loyaltySummary: null,
    packages: [],
  });
}

function assembleClientPortalSnapshot(params: {
  client: ClientProfile;
  timezone: string;
  touchUpDays?: number | null;
  bookingRows: Tables['bookings']['Row'][];
  bookingAddonRows: Tables['booking_addons']['Row'][];
  serviceRows: Tables['services']['Row'][];
  staffRows: Tables['staff_members']['Row'][];
  packageRows: Tables['client_packages']['Row'][];
  activeProgramRow: Tables['loyalty_programs']['Row'] | null;
  stampRows: Tables['loyalty_stamps']['Row'][];
  nowMs: number;
}): ClientPortalSnapshotDTO {
  const tz = params.timezone.trim() || 'America/Mexico_City';
  const touchUpDays = normalizeTouchUpDays(params.touchUpDays);
  const todayKey = getDateKeyInTimezone(new Date(params.nowMs), tz);
  const serviceById = new Map(
    params.serviceRows.map((row) => {
      const mapped = mapServiceRow(row);
      return [mapped.id, mapped] as const;
    }),
  );
  const staffById = new Map(
    params.staffRows.map((row) => {
      const mapped = mapStaffRow(row, []);
      return [mapped.id, mapped] as const;
    }),
  );

  const portalBookings: ClientPortalBookingDTO[] = params.bookingRows
    .map((row) => mapBookingRow(row, params.bookingAddonRows))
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

  const activeProgram = params.activeProgramRow
    ? mapLoyaltyProgramRow(params.activeProgramRow)
    : null;
  const stamps = params.stampRows.map(mapLoyaltyStampRow);
  const rewardServiceName = activeProgram?.rewardServiceId
    ? (serviceById.get(activeProgram.rewardServiceId)?.name ?? null)
    : null;
  const loyaltySummary = activeProgram
    ? PublicLoyaltySummarySchema.parse(
        computeClientLoyaltySummary(
          activeProgram,
          stamps,
          params.client.id,
          rewardServiceName,
        ),
      )
    : null;

  const portalPackages = params.packageRows.map((row) => {
    const mapped = mapClientPackageRow(row);
    const balance = computeClientPackageBalance(mapped, params.nowMs);
    const svc = serviceById.get(mapped.serviceId);
    return toPublicClientPackageDTO(mapped, {
      serviceName: svc?.name ?? 'Servicio',
      serviceSlug: svc?.slug ?? '',
      remainingSessions: balance.remainingSessions,
      effectiveStatus: balance.effectiveStatus,
    });
  });

  return ClientPortalSnapshotDTOSchema.parse({
    phoneE164: params.client.phoneE164,
    clientId: params.client.id,
    clientName: params.client.fullName,
    bookings: portalBookings,
    loyaltySummary,
    packages: portalPackages,
  });
}

function assembleAdminBookingsRangeResult(params: {
  timezone: string;
  defaultCommissionPercent: number;
  bookingRows: Tables['bookings']['Row'][];
  bookingAddonRows: Tables['booking_addons']['Row'][];
  serviceRows: Tables['services']['Row'][];
  staffRows: Tables['staff_members']['Row'][];
  staffServiceRows?: Tables['staff_services']['Row'][];
  clientRows: Tables['clients']['Row'][];
  splitRows: Tables['payment_splits']['Row'][];
  cashRows: Tables['cash_register_entries']['Row'][];
  includePayments: boolean;
}): AdminBookingsRangeData {
  const timezone = params.timezone.trim() || 'America/Mexico_City';
  if (params.bookingRows.length === 0) {
    return { bookings: [], paymentSplits: [], cashEntries: [], timezone };
  }

  const servicesById = new Map<string, Service>(
    params.serviceRows.map((row) => {
      const mapped = mapServiceRow(row);
      return [mapped.id, mapped];
    }),
  );
  const staffLinks = params.staffServiceRows ?? [];
  const staffById = new Map<string, StaffMember>(
    params.staffRows.map((row) => {
      const mapped = mapStaffRow(row, staffLinks);
      return [mapped.id, mapped];
    }),
  );
  const clientsById = new Map<string, ClientProfile>(
    params.clientRows.map((row) => {
      const mapped = mapClientRow(row);
      return [mapped.id, mapped];
    }),
  );

  const bookingIdSet = new Set(params.bookingRows.map((row) => row.id));
  const bookings: BookingWithRelations[] = params.bookingRows
    .map((row) => {
      const mapped = mapBookingRow(row, params.bookingAddonRows);
      const service =
        servicesById.get(mapped.serviceId) ?? buildFallbackServiceForBooking(mapped);
      const staff =
        staffById.get(mapped.staffId) ??
        buildFallbackStaffForBooking(mapped, params.defaultCommissionPercent);
      const client =
        clientsById.get(mapped.clientId) ?? buildFallbackClientForBooking(mapped);
      return { ...mapped, service, staff, client, review: null };
    })
    .toSorted((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());

  const paymentSplits = params.includePayments
    ? params.splitRows
        .map(mapPaymentSplitRow)
        .filter((split) => bookingIdSet.has(split.bookingId))
    : [];
  const cashEntries = params.includePayments
    ? params.cashRows
        .map(mapCashEntryRow)
        .filter((entry) => entry.bookingId !== null && bookingIdSet.has(entry.bookingId))
    : [];

  return { bookings, paymentSplits, cashEntries, timezone };
}

function assembleExecutiveReportData(params: {
  settingsRow: { timezone?: string | null; currency?: string | null } | null;
  bookingRows: ExecutiveReportBookingRow[];
  serviceRows: Tables['services']['Row'][];
  staffRows: Tables['staff_members']['Row'][];
  scheduleRows: Tables['availability_schedules']['Row'][];
  ruleRows: Tables['availability_rules']['Row'][];
  reviewRows: Tables['booking_reviews']['Row'][];
  paymentSplitRows: Tables['payment_splits']['Row'][];
  cashRows: Tables['cash_register_entries']['Row'][];
  funnelEventRows: Tables['funnel_events']['Row'][];
  scopeStaffId: string | null;
}): ExecutiveReportData {
  const timezone =
    typeof params.settingsRow?.timezone === 'string' && params.settingsRow.timezone.trim()
      ? params.settingsRow.timezone.trim()
      : 'America/Mexico_City';
  const currency = params.settingsRow?.currency === 'USD' ? 'USD' : 'MXN';
  const services = params.serviceRows.map(mapServiceRow);
  const allBookings: Booking[] = params.bookingRows.map((row) => ({
    id: row.id,
    bookingCode: row.booking_code,
    manageToken: '',
    idempotencyKey: null,
    serviceId: row.service_id,
    extraServiceIds: [],
    staffId: row.staff_id,
    clientId: row.client_id,
    startAt: row.start_at,
    endAt: row.end_at,
    occupiedStartAt: row.occupied_start_at,
    occupiedEndAt: row.occupied_end_at,
    totalDurationMinutes: row.total_duration_minutes,
    subtotalCents: row.subtotal_cents,
    discountCents: row.discount_cents,
    totalPriceCents: row.total_price_cents,
    depositAmountCents: row.deposit_amount_cents,
    couponCode: null,
    status: row.status,
    source: row.source,
    ...(row.utm_source !== undefined ? { utmSource: row.utm_source } : {}),
    ...(row.utm_medium !== undefined ? { utmMedium: row.utm_medium } : {}),
    ...(row.utm_campaign !== undefined ? { utmCampaign: row.utm_campaign } : {}),
    clientNotes: '',
    internalNotes: '',
    inspoPhotoUrl: null,
    paymentProofUrl: null,
    googleEventId: null,
    cancellationReason: row.cancellation_reason,
    rescheduledFromId: null,
    addons: [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
  const bookings = params.scopeStaffId
    ? allBookings.filter((b) => b.staffId === params.scopeStaffId)
    : allBookings;
  const bookingIds = new Set(bookings.map((b) => b.id));
  const allStaff = params.staffRows.map((row) => mapStaffRow(row, []));
  const staff = params.scopeStaffId
    ? allStaff.filter((s) => s.id === params.scopeStaffId)
    : allStaff;
  const allSchedules = params.scheduleRows.map((row) =>
    mapScheduleRow(row, params.ruleRows),
  );
  const schedules = params.scopeStaffId
    ? allSchedules.filter((sc) => sc.staffId === params.scopeStaffId)
    : allSchedules;
  const allReviews = params.reviewRows.map(mapReviewRow);
  const reviews = params.scopeStaffId
    ? allReviews.filter(
        (r) =>
          r.staffId === params.scopeStaffId ||
          (r.staffId === null && bookingIds.has(r.bookingId)),
      )
    : allReviews;
  const allSplits = params.paymentSplitRows.map(mapPaymentSplitRow);
  const paymentSplits = params.scopeStaffId
    ? allSplits.filter((ps) => bookingIds.has(ps.bookingId))
    : allSplits;
  const allCash = params.cashRows.map(mapCashEntryRow);
  const cashEntries = params.scopeStaffId
    ? allCash.filter(
        (entry) =>
          entry.staffId === params.scopeStaffId ||
          (entry.bookingId !== null && bookingIds.has(entry.bookingId)),
      )
    : allCash;
  const funnelEvents = params.scopeStaffId
    ? []
    : params.funnelEventRows.map(mapFunnelEventRow);

  return {
    settings: { timezone, currency },
    bookings,
    services,
    staff,
    schedules,
    reviews,
    paymentSplits,
    cashEntries,
    funnelEvents,
  };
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

    const staffLinks = staffServicesRes.data ?? [];
    const ruleRows = rulesRes.data ?? [];
    const bookingAddonRows = bookingAddonsRes.data ?? [];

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

    const [clientsRes, addonsRes, splitsRes, cashRes] = await Promise.all([
      supabase.from('clients').select('*').in('id', clientIds),
      bookingIds.length > 0
        ? supabase.from('booking_addons').select('*').in('booking_id', bookingIds)
        : Promise.resolve({ data: [] as Tables['booking_addons']['Row'][] }),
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
      const patch: Tables['media_assets']['Update'] = {};
      if (input.bookingId !== undefined && input.bookingId !== null) {
        patch.booking_id = input.bookingId;
      }
      if (input.clientId !== undefined && input.clientId !== null) {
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

  async function resolveQuotaAndMonth(
    monthKey?: string,
  ): Promise<{ targetMonthKey: string; quotaLimit: number }> {
    const supabase = getClient();
    const settingsRes = await supabase
      .from('salon_settings')
      .select('timezone, whatsapp_monthly_quota')
      .eq('id', 'default')
      .maybeSingle();
    const tz = settingsRes.data?.timezone || 'America/Mexico_City';
    const trimmed = monthKey?.trim();
    const targetMonthKey =
      trimmed && MONTH_KEY_RE.test(trimmed)
        ? trimmed
        : getDateKeyInTimezone(clock.now(), tz).slice(0, 7);
    const envQuota = getConfiguredWhatsAppMonthlyQuota();
    const dbQuota =
      typeof settingsRes.data?.whatsapp_monthly_quota === 'number' &&
      settingsRes.data.whatsapp_monthly_quota >= 1
        ? Math.floor(settingsRes.data.whatsapp_monthly_quota)
        : 500;
    const quotaLimit = envQuota !== undefined && envQuota >= 1 ? envQuota : dbQuota;
    return { targetMonthKey, quotaLimit };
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
    getSalonSettings,
    getSnapshot,

    async getAdminOverviewData(
      params: AdminOverviewDataParams,
    ): Promise<AdminOverviewData> {
      const supabase = getClient();
      const isSpecialist = params.role === 'specialist';
      const isOwner = params.role === 'owner';
      const ownStaffId = isSpecialist ? params.staffMemberId : null;

      const buildUsage = (
        settings: SalonSettings,
        monthKey: string,
        row: Tables['whatsapp_monthly_usage']['Row'] | null | undefined,
      ): WhatsAppMonthlyUsageSummary => {
        const envQuota = getConfiguredWhatsAppMonthlyQuota();
        const dbQuota =
          typeof settings.whatsappMonthlyQuota === 'number' &&
          settings.whatsappMonthlyQuota >= 1
            ? Math.floor(settings.whatsappMonthlyQuota)
            : 500;
        const quotaLimit = envQuota !== undefined && envQuota >= 1 ? envQuota : dbQuota;
        return buildWhatsAppUsageSummary({
          monthKey,
          sentCount: row?.sent_count ?? 0,
          quotaLimit: row?.quota_limit ?? quotaLimit,
          warned80At: row?.warned_80_at ?? null,
          warned100At: row?.warned_100_at ?? null,
        });
      };

      const hydrateOverviewBookings = (paramsHydrate: {
        bookingRows: Tables['bookings']['Row'][];
        bookingAddonRows: Tables['booking_addons']['Row'][];
        services: Service[];
        staff: StaffMember[];
        clients: ClientProfile[];
        reviews: BookingReview[];
        defaultCommissionPercent: number;
      }): BookingWithRelations[] => {
        const servicesById = new Map(paramsHydrate.services.map((s) => [s.id, s]));
        const staffById = new Map(paramsHydrate.staff.map((s) => [s.id, s]));
        const clientsById = new Map(paramsHydrate.clients.map((c) => [c.id, c]));
        const reviewByBookingId = new Map(
          paramsHydrate.reviews.map((r) => [r.bookingId, r]),
        );

        return paramsHydrate.bookingRows
          .map((row) => {
            const mapped = mapBookingRow(row, paramsHydrate.bookingAddonRows);
            const service =
              servicesById.get(mapped.serviceId) ?? buildFallbackServiceForBooking(mapped);
            const staffMember =
              staffById.get(mapped.staffId) ??
              buildFallbackStaffForBooking(mapped, paramsHydrate.defaultCommissionPercent);
            const client =
              clientsById.get(mapped.clientId) ?? buildFallbackClientForBooking(mapped);
            const review = reviewByBookingId.get(mapped.id) ?? null;
            return { ...mapped, service, staff: staffMember, client, review };
          })
          .toSorted(
            (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
          );
      };

      if (isSpecialist && !ownStaffId) {
        const [
          settingsRes,
          categoriesRes,
          servicesRes,
          addonsRes,
          galleryRes,
          loyaltyProgramsRes,
          usageRes,
        ] = await Promise.all([
          supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
          supabase.from('service_categories').select('*'),
          supabase.from('services').select('*'),
          supabase.from('service_addons').select('*'),
          supabase.from('gallery_items').select('*'),
          supabase.from('loyalty_programs').select('*'),
          supabase
            .from('whatsapp_monthly_usage')
            .select('*')
            .eq('month_key', getWhatsAppMonthKey(new Date(params.nowMs), 'America/Mexico_City'))
            .maybeSingle(),
        ]);

        if (!settingsRes.data) {
          throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
        }

        const settings = mapSettingsRow(settingsRes.data);
        const tz = settings.timezone || 'America/Mexico_City';
        const monthKey =
          params.whatsappMonthKey?.trim() ||
          getWhatsAppMonthKey(new Date(params.nowMs), tz);

        return {
          settings,
          bookings: [],
          services: (servicesRes.data ?? []).map(mapServiceRow),
          categories: (categoriesRes.data ?? []).map(mapCategoryRow),
          addons: (addonsRes.data ?? []).map(mapAddonRow),
          staff: [],
          adminUsers: [],
          schedules: [],
          dateOverrides: [],
          calendarConnections: [],
          clients: [],
          workflows: [],
          notifications: [],
          gallery: (galleryRes.data ?? []).map(mapGalleryRow),
          coupons: [],
          waitlist: [],
          reviews: [],
          inventory: [],
          inventoryMovements: [],
          cashEntries: [],
          paymentSplits: [],
          recurringBlocks: [],
          loyaltyPrograms: (loyaltyProgramsRes.data ?? []).map(mapLoyaltyProgramRow),
          loyaltyStamps: [],
          recentAuditLogs: [],
          whatsappUsage: buildUsage(settings, monthKey, usageRes.data),
          whatsappTemplates: [],
        };
      }

      const initialMonthKey =
        params.whatsappMonthKey?.trim() ||
        getWhatsAppMonthKey(new Date(params.nowMs), 'America/Mexico_City');
      const bookingsSinceIso = new Date(params.nowMs - 180 * 86_400_000).toISOString();
      const cashSinceIso = new Date(params.nowMs - 120 * 86_400_000).toISOString();

      try {
        const rpcRes = await supabase.rpc('get_admin_overview_bundle', {
          p_role: params.role,
          p_staff_id: ownStaffId ?? null,
          p_bookings_since: bookingsSinceIso,
          p_cash_since: cashSinceIso,
          p_month_key: initialMonthKey,
        });
        const rpcData = rpcRes.data;
        const rawSettings = isRecord(rpcData) ? rpcData.settings : undefined;
        if (
          !rpcRes.error &&
          isRecord(rpcData) &&
          isTypedRow<Tables['salon_settings']['Row']>(rawSettings)
        ) {
          const bundle = rpcData;
          const settings = mapSettingsRow(rawSettings);
          const monthKey =
            params.whatsappMonthKey?.trim() ||
            getWhatsAppMonthKey(
              new Date(params.nowMs),
              settings.timezone || 'America/Mexico_City',
            );
          const staffLinks = asBundleRows<Tables['staff_services']['Row']>(
            bundle.staff_services,
          );
          const staff = asBundleRows<Tables['staff_members']['Row']>(bundle.staff).map(
            (row) => mapStaffRow(row, staffLinks),
          );
          const services = asBundleRows<Tables['services']['Row']>(bundle.services).map(
            mapServiceRow,
          );
          const clients = asBundleRows<Tables['clients']['Row']>(bundle.clients).map(
            mapClientRow,
          );
          const reviews = asBundleRows<Tables['booking_reviews']['Row']>(
            bundle.reviews,
          ).map(mapReviewRow);
          const bookings = hydrateOverviewBookings({
            bookingRows: asBundleRows<Tables['bookings']['Row']>(bundle.bookings),
            bookingAddonRows: asBundleRows<Tables['booking_addons']['Row']>(
              bundle.booking_addons,
            ),
            services,
            staff,
            clients,
            reviews,
            defaultCommissionPercent: settings.defaultCommissionPercent,
          });
          const scheduleRules = asBundleRows<Tables['availability_rules']['Row']>(
            bundle.rules,
          );
          const allNotifications = asBundleRows<
            Tables['scheduled_notifications']['Row']
          >(bundle.notifications).map(mapNotificationRow);

          let unreadCount = 0;
          let failedCount = 0;
          let windowOpenCount = 0;
          let totalThreads = 0;
          for (const t of asBundleRows<{
            unread_count?: number;
            has_failed_messages?: boolean;
            last_inbound_at?: string | null;
          }>(bundle.whatsapp_threads)) {
            totalThreads += 1;
            unreadCount += Number(t.unread_count ?? 0);
            if (t.has_failed_messages) failedCount += 1;
            if (computeWhatsAppServiceWindow(t.last_inbound_at ?? null, params.nowMs).isOpen) {
              windowOpenCount += 1;
            }
          }
          let failedRemindersCount = 0;
          let pendingRemindersCount = 0;
          for (const n of allNotifications) {
            if (n.status === 'failed') failedRemindersCount += 1;
            if (n.status === 'pending') pendingRemindersCount += 1;
          }

          const mappedTemplates = asBundleRows<Tables['whatsapp_templates']['Row']>(
            bundle.whatsapp_templates,
          )
            .map(mapWhatsAppTemplateRow)
            .filter((tpl): tpl is WhatsAppTemplateConfig => tpl !== null);
          const defaultTemplates = createDefaultWhatsAppTemplates(
            clock.now().toISOString(),
          );
          const tplByTrigger = new Map<
            WhatsAppTemplateTriggerKey,
            WhatsAppTemplateConfig
          >();
          for (const tpl of defaultTemplates) tplByTrigger.set(tpl.triggerKey, tpl);
          for (const tpl of mappedTemplates) tplByTrigger.set(tpl.triggerKey, tpl);
          const tplOverrides = getWhatsAppTemplateNameOverrides();
          const whatsappTemplates = Array.from(tplByTrigger.values()).map((tpl) => ({
            ...tpl,
            templateName: tplOverrides[tpl.triggerKey] ?? tpl.templateName,
          }));
          const usageRow = isTypedRow<Tables['whatsapp_monthly_usage']['Row']>(
            bundle.whatsapp_usage,
          )
            ? bundle.whatsapp_usage
            : null;

          return {
            settings,
            bookings,
            services,
            categories: asBundleRows<Tables['service_categories']['Row']>(
              bundle.categories,
            ).map(mapCategoryRow),
            addons: asBundleRows<Tables['service_addons']['Row']>(bundle.addons).map(
              mapAddonRow,
            ),
            staff,
            adminUsers: isSpecialist
              ? []
              : asBundleRows<Tables['admin_users']['Row']>(bundle.admin_users).map(
                  mapAdminUserRow,
                ),
            schedules: asBundleRows<Tables['availability_schedules']['Row']>(
              bundle.schedules,
            ).map((row) => mapScheduleRow(row, scheduleRules)),
            dateOverrides: asBundleRows<Tables['date_overrides']['Row']>(
              bundle.date_overrides,
            ).map(mapDateOverrideRow),
            calendarConnections: asBundleRows<Tables['calendar_connections']['Row']>(
              bundle.calendar_connections,
            ).map(mapCalendarConnectionRow),
            clients,
            workflows: isSpecialist
              ? []
              : asBundleRows<Tables['notification_workflows']['Row']>(
                  bundle.workflows,
                ).map(mapWorkflowRow),
            notifications: allNotifications.slice(0, 30),
            gallery: asBundleRows<Tables['gallery_items']['Row']>(bundle.gallery).map(
              mapGalleryRow,
            ),
            coupons: isSpecialist
              ? []
              : asBundleRows<Tables['coupons']['Row']>(bundle.coupons).map(
                  mapCouponRow,
                ),
            waitlist: isSpecialist
              ? []
              : asBundleRows<Tables['waitlist_entries']['Row']>(bundle.waitlist).map(
                  mapWaitlistRow,
                ),
            reviews,
            inventory: isSpecialist
              ? []
              : asBundleRows<Tables['inventory_items']['Row']>(bundle.inventory).map(
                  mapInventoryItemRow,
                ),
            inventoryMovements: isSpecialist
              ? []
              : asBundleRows<Tables['inventory_movements']['Row']>(
                  bundle.inventory_movements,
                )
                  .map(mapInventoryMovementRow)
                  .slice(0, 30),
            cashEntries: asBundleRows<Tables['cash_register_entries']['Row']>(
              bundle.cash_entries,
            ).map(mapCashEntryRow),
            paymentSplits: asBundleRows<Tables['payment_splits']['Row']>(
              bundle.payment_splits,
            ).map(mapPaymentSplitRow),
            recurringBlocks: asBundleRows<Tables['recurring_blocks']['Row']>(
              bundle.recurring_blocks,
            ).map(mapRecurringBlockRow),
            loyaltyPrograms: asBundleRows<Tables['loyalty_programs']['Row']>(
              bundle.loyalty_programs,
            ).map(mapLoyaltyProgramRow),
            loyaltyStamps: asBundleRows<Tables['loyalty_stamps']['Row']>(
              bundle.loyalty_stamps,
            ).map(mapLoyaltyStampRow),
            recentAuditLogs: isOwner
              ? asBundleRows<Tables['audit_logs']['Row']>(bundle.audit_logs)
                  .map(mapAuditLogRow)
                  .slice(0, 40)
              : [],
            whatsappUsage: buildUsage(settings, monthKey, usageRow),
            whatsappTemplates: isSpecialist ? [] : whatsappTemplates,
            ...(isSpecialist
              ? {}
              : {
                  whatsappInboxSummary: {
                    unreadCount,
                    failedCount,
                    failedRemindersCount,
                    pendingRemindersCount,
                    windowOpenCount,
                    totalThreads,
                  },
                }),
          };
        }
      } catch {
        logError('admin_overview_rpc_fallback');
      }

      if (isSpecialist && ownStaffId) {
        const [
          settingsRes,
          staffRes,
          staffServicesRes,
          categoriesRes,
          servicesRes,
          addonsRes,
          galleryRes,
          schedulesRes,
          overridesRes,
          recurringBlocksRes,
          calendarsRes,
          bookingsRes,
          cashRes,
          loyaltyProgramsRes,
        ] = await Promise.all([
          supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
          supabase.from('staff_members').select('*').eq('id', ownStaffId),
          supabase.from('staff_services').select('*').eq('staff_id', ownStaffId),
          supabase.from('service_categories').select('*'),
          supabase.from('services').select('*'),
          supabase.from('service_addons').select('*'),
          supabase.from('gallery_items').select('*'),
          supabase.from('availability_schedules').select('*').eq('staff_id', ownStaffId),
          supabase.from('date_overrides').select('*').eq('staff_id', ownStaffId),
          supabase.from('recurring_blocks').select('*').eq('staff_id', ownStaffId),
          supabase.from('calendar_connections').select('*').eq('staff_id', ownStaffId),
          supabase.from('bookings').select('*').eq('staff_id', ownStaffId),
          supabase.from('cash_register_entries').select('*').eq('staff_id', ownStaffId),
          supabase.from('loyalty_programs').select('*'),
        ]);

        if (!settingsRes.data) {
          throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
        }

        const settings = mapSettingsRow(settingsRes.data);
        const tz = settings.timezone || 'America/Mexico_City';
        const monthKey =
          params.whatsappMonthKey?.trim() ||
          getWhatsAppMonthKey(new Date(params.nowMs), tz);

        const scopedBookingRows = (bookingsRes.data ?? []).filter(
          (row) => row.staff_id === ownStaffId,
        );
        const scopedScheduleRows = (schedulesRes.data ?? []).filter(
          (row) => row.staff_id === ownStaffId,
        );
        const scheduleIds = scopedScheduleRows.map((row) => row.id);
        const bookingIds = scopedBookingRows.map((row) => row.id);
        const bookingIdSet = new Set(bookingIds);
        const clientIds = Array.from(new Set(scopedBookingRows.map((row) => row.client_id)));
        const clientIdSet = new Set(clientIds);
        const loyaltyPrograms = (loyaltyProgramsRes.data ?? []).map(mapLoyaltyProgramRow);

        const [
          usageRes,
          rulesRes,
          bookingAddonsRes,
          clientsRes,
          paymentSplitsRes,
          bookingCashRes,
          reviewsRes,
          loyaltyStampsRes,
          notificationsRes,
        ] = await Promise.all([
          supabase
            .from('whatsapp_monthly_usage')
            .select('*')
            .eq('month_key', monthKey)
            .maybeSingle(),
          scheduleIds.length > 0
            ? supabase
                .from('availability_rules')
                .select('*')
                .in('schedule_id', scheduleIds)
            : Promise.resolve({ data: [] as Tables['availability_rules']['Row'][] }),
          bookingIds.length > 0
            ? supabase.from('booking_addons').select('*').in('booking_id', bookingIds)
            : Promise.resolve({ data: [] as Tables['booking_addons']['Row'][] }),
          clientIds.length > 0
            ? supabase.from('clients').select('*').in('id', clientIds)
            : Promise.resolve({ data: [] as Tables['clients']['Row'][] }),
          bookingIds.length > 0
            ? supabase.from('payment_splits').select('*').in('booking_id', bookingIds)
            : Promise.resolve({ data: [] as Tables['payment_splits']['Row'][] }),
          bookingIds.length > 0
            ? supabase.from('cash_register_entries').select('*').in('booking_id', bookingIds)
            : Promise.resolve({ data: [] as Tables['cash_register_entries']['Row'][] }),
          bookingIds.length > 0
            ? supabase.from('booking_reviews').select('*').in('booking_id', bookingIds)
            : Promise.resolve({ data: [] as Tables['booking_reviews']['Row'][] }),
          loyaltyPrograms.length > 0 && clientIds.length > 0
            ? supabase.from('loyalty_stamps').select('*').in('client_id', clientIds)
            : Promise.resolve({ data: [] as Tables['loyalty_stamps']['Row'][] }),
          bookingIds.length > 0
            ? supabase
                .from('scheduled_notifications')
                .select('*')
                .in('booking_id', bookingIds)
                .order('created_at', { ascending: false })
                .limit(30)
            : Promise.resolve({
                data: [] as Tables['scheduled_notifications']['Row'][],
              }),
        ]);

        const cashById = new Map<string, CashRegisterEntry>();
        for (const row of cashRes.data ?? []) {
          if (row.staff_id === ownStaffId) {
            cashById.set(row.id, mapCashEntryRow(row));
          }
        }
        for (const row of bookingCashRes.data ?? []) {
          if (row.booking_id && bookingIdSet.has(row.booking_id) && !cashById.has(row.id)) {
            cashById.set(row.id, mapCashEntryRow(row));
          }
        }

        const staffLinks = staffServicesRes.data ?? [];
        const staff = (staffRes.data ?? [])
          .filter((row) => row.id === ownStaffId)
          .map((row) => mapStaffRow(row, staffLinks));
        const services = (servicesRes.data ?? []).map(mapServiceRow);
        const clients = (clientsRes.data ?? [])
          .filter((row) => clientIdSet.has(row.id))
          .map(mapClientRow);
        const reviews = (reviewsRes.data ?? [])
          .map(mapReviewRow)
          .filter(
            (r) =>
              r.staffId === ownStaffId ||
              (r.staffId === null && bookingIdSet.has(r.bookingId)),
          );
        const bookings = hydrateOverviewBookings({
          bookingRows: scopedBookingRows,
          bookingAddonRows: bookingAddonsRes.data ?? [],
          services,
          staff,
          clients,
          reviews,
          defaultCommissionPercent: settings.defaultCommissionPercent,
        });

        return {
          settings,
          bookings,
          services,
          categories: (categoriesRes.data ?? []).map(mapCategoryRow),
          addons: (addonsRes.data ?? []).map(mapAddonRow),
          staff,
          adminUsers: [],
          schedules: scopedScheduleRows.map((row) =>
            mapScheduleRow(row, rulesRes.data ?? []),
          ),
          dateOverrides: (overridesRes.data ?? [])
            .filter((row) => row.staff_id === ownStaffId)
            .map(mapDateOverrideRow),
          calendarConnections: (calendarsRes.data ?? [])
            .filter((row) => row.staff_id === ownStaffId)
            .map(mapCalendarConnectionRow),
          clients,
          workflows: [],
          notifications: (notificationsRes.data ?? [])
            .map(mapNotificationRow)
            .filter((n) => n.bookingId !== null && bookingIdSet.has(n.bookingId))
            .slice(0, 30),
          gallery: (galleryRes.data ?? []).map(mapGalleryRow),
          coupons: [],
          waitlist: [],
          reviews,
          inventory: [],
          inventoryMovements: [],
          cashEntries: Array.from(cashById.values()),
          paymentSplits: (paymentSplitsRes.data ?? [])
            .map(mapPaymentSplitRow)
            .filter((s) => bookingIdSet.has(s.bookingId)),
          recurringBlocks: (recurringBlocksRes.data ?? [])
            .filter((row) => row.staff_id === ownStaffId)
            .map(mapRecurringBlockRow),
          loyaltyPrograms,
          loyaltyStamps: (loyaltyStampsRes.data ?? [])
            .map(mapLoyaltyStampRow)
            .filter((st) => clientIdSet.has(st.clientId)),
          recentAuditLogs: [],
          whatsappUsage: buildUsage(settings, monthKey, usageRes.data),
          whatsappTemplates: [],
        };
      }

      const [
        settingsRes,
        staffRes,
        staffServicesRes,
        categoriesRes,
        servicesRes,
        addonsRes,
        galleryRes,
        schedulesRes,
        rulesRes,
        overridesRes,
        recurringBlocksRes,
        calendarsRes,
        bookingsRes,
        clientsRes,
        loyaltyProgramsRes,
        inventoryRes,
      ] = await Promise.all([
        supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
        supabase.from('staff_members').select('*'),
        supabase.from('staff_services').select('*'),
        supabase.from('service_categories').select('*'),
        supabase.from('services').select('*'),
        supabase.from('service_addons').select('*'),
        supabase.from('gallery_items').select('*'),
        supabase.from('availability_schedules').select('*'),
        supabase.from('availability_rules').select('*'),
        supabase.from('date_overrides').select('*'),
        supabase.from('recurring_blocks').select('*'),
        supabase.from('calendar_connections').select('*'),
        supabase.from('bookings').select('*'),
        supabase.from('clients').select('*'),
        supabase.from('loyalty_programs').select('*'),
        supabase.from('inventory_items').select('*'),
      ]);

      if (!settingsRes.data) {
        throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
      }

      const settings = mapSettingsRow(settingsRes.data);
      const tz = settings.timezone || 'America/Mexico_City';
      const monthKey =
        params.whatsappMonthKey?.trim() ||
        getWhatsAppMonthKey(new Date(params.nowMs), tz);

      const bookingRows = bookingsRes.data ?? [];
      const loyaltyPrograms = (loyaltyProgramsRes.data ?? []).map(mapLoyaltyProgramRow);
      const inventoryRows = inventoryRes.data ?? [];

      const [
        cashRes,
        paymentSplitsRes,
        reviewsRes,
        notificationsRes,
        waitlistRes,
        couponsRes,
        workflowsRes,
        adminUsersRes,
        usageRes,
        templatesRes,
        threadsRes,
        auditLogsRes,
        bookingAddonsRes,
        loyaltyStampsRes,
        movementsRes,
      ] = await Promise.all([
        supabase.from('cash_register_entries').select('*'),
        supabase.from('payment_splits').select('*'),
        supabase.from('booking_reviews').select('*'),
        supabase
          .from('scheduled_notifications')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(60),
        supabase.from('waitlist_entries').select('*'),
        supabase.from('coupons').select('*'),
        supabase.from('notification_workflows').select('*'),
        supabase.from('admin_users').select('*'),
        supabase
          .from('whatsapp_monthly_usage')
          .select('*')
          .eq('month_key', monthKey)
          .maybeSingle(),
        supabase.from('whatsapp_templates').select('*'),
        supabase
          .from('whatsapp_threads')
          .select(
            'id, client_id, phone_e164, unread_count, has_failed_messages, last_inbound_at, assigned_staff_id',
          )
          .eq('is_archived', false),
        isOwner
          ? supabase
              .from('audit_logs')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(40)
          : Promise.resolve({ data: [] as Tables['audit_logs']['Row'][] }),
        bookingRows.length > 0
          ? supabase.from('booking_addons').select('*')
          : Promise.resolve({ data: [] as Tables['booking_addons']['Row'][] }),
        loyaltyPrograms.length > 0
          ? supabase.from('loyalty_stamps').select('*')
          : Promise.resolve({ data: [] as Tables['loyalty_stamps']['Row'][] }),
        inventoryRows.length > 0
          ? supabase
              .from('inventory_movements')
              .select('*')
              .order('created_at', { ascending: false })
              .limit(30)
          : Promise.resolve({ data: [] as Tables['inventory_movements']['Row'][] }),
      ]);

      const staffLinks = staffServicesRes.data ?? [];
      const staff = (staffRes.data ?? []).map((row) => mapStaffRow(row, staffLinks));
      const services = (servicesRes.data ?? []).map(mapServiceRow);
      const clients = (clientsRes.data ?? []).map(mapClientRow);
      const reviews = (reviewsRes.data ?? []).map(mapReviewRow);
      const bookings = hydrateOverviewBookings({
        bookingRows,
        bookingAddonRows: bookingAddonsRes.data ?? [],
        services,
        staff,
        clients,
        reviews,
        defaultCommissionPercent: settings.defaultCommissionPercent,
      });

      const allNotifications = (notificationsRes.data ?? []).map(mapNotificationRow);

      let unreadCount = 0;
      let failedCount = 0;
      let windowOpenCount = 0;
      let totalThreads = 0;
      for (const t of threadsRes.data ?? []) {
        totalThreads += 1;
        unreadCount += t.unread_count;
        if (t.has_failed_messages) failedCount += 1;
        if (computeWhatsAppServiceWindow(t.last_inbound_at, params.nowMs).isOpen) {
          windowOpenCount += 1;
        }
      }
      let failedRemindersCount = 0;
      let pendingRemindersCount = 0;
      for (const n of allNotifications) {
        if (n.status === 'failed') failedRemindersCount += 1;
        if (n.status === 'pending') pendingRemindersCount += 1;
      }

      const mappedTemplates = (templatesRes.data ?? [])
        .map(mapWhatsAppTemplateRow)
        .filter((tpl): tpl is WhatsAppTemplateConfig => tpl !== null);
      const defaultTemplates = createDefaultWhatsAppTemplates(clock.now().toISOString());
      const tplByTrigger = new Map<WhatsAppTemplateTriggerKey, WhatsAppTemplateConfig>();
      for (const tpl of defaultTemplates) tplByTrigger.set(tpl.triggerKey, tpl);
      for (const tpl of mappedTemplates) tplByTrigger.set(tpl.triggerKey, tpl);
      const tplOverrides = getWhatsAppTemplateNameOverrides();
      const whatsappTemplates = Array.from(tplByTrigger.values()).map((tpl) => ({
        ...tpl,
        templateName: tplOverrides[tpl.triggerKey] ?? tpl.templateName,
      }));

      return {
        settings,
        bookings,
        services,
        categories: (categoriesRes.data ?? []).map(mapCategoryRow),
        addons: (addonsRes.data ?? []).map(mapAddonRow),
        staff,
        adminUsers: (adminUsersRes.data ?? []).map(mapAdminUserRow),
        schedules: (schedulesRes.data ?? []).map((row) =>
          mapScheduleRow(row, rulesRes.data ?? []),
        ),
        dateOverrides: (overridesRes.data ?? []).map(mapDateOverrideRow),
        calendarConnections: (calendarsRes.data ?? []).map(mapCalendarConnectionRow),
        clients,
        workflows: (workflowsRes.data ?? []).map(mapWorkflowRow),
        notifications: allNotifications.slice(0, 30),
        gallery: (galleryRes.data ?? []).map(mapGalleryRow),
        coupons: (couponsRes.data ?? []).map(mapCouponRow),
        waitlist: (waitlistRes.data ?? []).map(mapWaitlistRow),
        reviews,
        inventory: inventoryRows.map(mapInventoryItemRow),
        inventoryMovements: (movementsRes.data ?? [])
          .map(mapInventoryMovementRow)
          .slice(0, 30),
        cashEntries: (cashRes.data ?? []).map(mapCashEntryRow),
        paymentSplits: (paymentSplitsRes.data ?? []).map(mapPaymentSplitRow),
        recurringBlocks: (recurringBlocksRes.data ?? []).map(mapRecurringBlockRow),
        loyaltyPrograms,
        loyaltyStamps: (loyaltyStampsRes.data ?? []).map(mapLoyaltyStampRow),
        recentAuditLogs: isOwner
          ? (auditLogsRes.data ?? []).map(mapAuditLogRow).slice(0, 40)
          : [],
        whatsappUsage: buildUsage(settings, monthKey, usageRes.data),
        whatsappTemplates,
        whatsappInboxSummary: {
          unreadCount,
          failedCount,
          failedRemindersCount,
          pendingRemindersCount,
          windowOpenCount,
          totalThreads,
        },
      };
    },

    async getCampaignAudienceData(): Promise<CampaignAudienceData> {
      const supabase = getClient();
      const [settingsRes, clientsRes, bookingsRes, servicesRes] = await Promise.all([
        supabase.from('salon_settings').select('name, timezone').eq('id', 'default').maybeSingle(),
        supabase.from('clients').select('*'),
        supabase
          .from('bookings')
          .select('id, client_id, service_id, staff_id, start_at, end_at, status'),
        supabase.from('services').select('id, name'),
      ]);

      if (!settingsRes.data) {
        throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
      }

      return {
        settings: {
          name: settingsRes.data.name,
          timezone: settingsRes.data.timezone,
        },
        clients: (clientsRes.data ?? []).map(mapClientRow),
        bookings: (bookingsRes.data ?? []).map((row) => ({
          id: row.id,
          bookingCode: '',
          manageToken: '',
          idempotencyKey: null,
          serviceId: row.service_id,
          extraServiceIds: [],
          staffId: row.staff_id,
          clientId: row.client_id,
          startAt: row.start_at,
          endAt: row.end_at,
          occupiedStartAt: row.start_at,
          occupiedEndAt: row.end_at,
          totalDurationMinutes: 0,
          subtotalCents: 0,
          discountCents: 0,
          totalPriceCents: 0,
          depositAmountCents: 0,
          couponCode: null,
          status: row.status,
          source: 'web',
          clientNotes: '',
          internalNotes: '',
          inspoPhotoUrl: null,
          paymentProofUrl: null,
          googleEventId: null,
          cancellationReason: null,
          rescheduledFromId: null,
          addons: [],
          createdAt: row.start_at,
          updatedAt: row.start_at,
        })),
        services: (servicesRes.data ?? []).map((row) => ({
          id: row.id,
          name: row.name,
        })),
      };
    },

    async getWhatsAppRemindersSnapshot(params?: {
      role?: AdminRole;
      staffMemberId?: string | null;
      nowMs?: number;
    }): Promise<WhatsAppRemindersSnapshotData> {
      const supabase = getClient();
      const nowMs = params?.nowMs ?? clock.nowMs();
      const nowIso = new Date(nowMs).toISOString();
      const isSpecialist = params?.role === 'specialist';
      const staffMemberId = params?.staffMemberId ?? null;

      const [workflowsRes, notifsRes, servicesRes, staffRes, outboxSummary] =
        await Promise.all([
          supabase.from('notification_workflows').select('*'),
          supabase
            .from('scheduled_notifications')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(500),
          supabase.from('services').select('id, name'),
          supabase.from('staff_members').select('id, name'),
          countOutboxEventsByStatus(supabase),
        ]);

      const workflows = (workflowsRes.data ?? []).map(mapWorkflowRow);
      const notifications = (notifsRes.data ?? []).map(mapNotificationRow);

      const referencedBookingIds = Array.from(
        new Set(
          notifications
            .map((item) => item.bookingId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const referencedClientIds = Array.from(
        new Set(
          notifications
            .map((item) => item.clientId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const activeStatusList = 'pending_payment,pending_confirmation,confirmed';
      const bookingFilter =
        referencedBookingIds.length > 0
          ? `id.in.(${referencedBookingIds.join(',')}),and(start_at.gt.${nowIso},status.in.(${activeStatusList}))`
          : `and(start_at.gt.${nowIso},status.in.(${activeStatusList}))`;

      let bookingsQuery = supabase
        .from('bookings')
        .select('id, booking_code, client_id, service_id, staff_id, start_at, end_at, status')
        .or(bookingFilter);
      if (isSpecialist && staffMemberId) {
        bookingsQuery = bookingsQuery.eq('staff_id', staffMemberId);
      }

      const bookingsRes = await bookingsQuery;
      const bookings = (bookingsRes.data ?? []).map((row) => ({
        id: row.id,
        bookingCode: row.booking_code,
        manageToken: '',
        idempotencyKey: null,
        serviceId: row.service_id,
        extraServiceIds: [],
        staffId: row.staff_id,
        clientId: row.client_id,
        startAt: row.start_at,
        endAt: row.end_at,
        occupiedStartAt: row.start_at,
        occupiedEndAt: row.end_at,
        totalDurationMinutes: 0,
        subtotalCents: 0,
        discountCents: 0,
        totalPriceCents: 0,
        depositAmountCents: 0,
        couponCode: null,
        status: row.status,
        source: 'web' as const,
        clientNotes: '',
        internalNotes: '',
        inspoPhotoUrl: null,
        paymentProofUrl: null,
        googleEventId: null,
        cancellationReason: null,
        rescheduledFromId: null,
        addons: [],
        createdAt: row.start_at,
        updatedAt: row.start_at,
      }));

      const allClientIds = Array.from(
        new Set([
          ...referencedClientIds,
          ...bookings.map((b) => b.clientId).filter(Boolean),
        ]),
      );
      const clientsRes =
        allClientIds.length > 0
          ? await supabase
              .from('clients')
              .select('id, full_name, phone_e164')
              .in('id', allClientIds)
          : {
              data: [] as Array<{ id: string; full_name: string; phone_e164: string }>,
            };

      const clients = (clientsRes.data ?? []).map((row) => ({
        id: row.id,
        fullName: row.full_name,
        phoneE164: row.phone_e164,
      }));

      const workflowById = new Map(workflows.map((w) => [w.id, w]));
      const bookingById = new Map(bookings.map((b) => [b.id, b]));
      const clientById = new Map(clients.map((c) => [c.id, c]));
      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );
      const staffNameById = new Map(
        (staffRes.data ?? []).map((s) => [s.id, s.name]),
      );

      let pendingCount = 0;
      let sentCount = 0;
      let deliveredCount = 0;
      let readCount = 0;
      let failedCount = 0;
      let canceledCount = 0;
      let skippedCascadeCount = 0;
      const coveredBookingIds = new Set<string>();

      for (const n of notifications) {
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

      const bookingsWithoutRemindersCount = bookings.filter(
        (b) =>
          isActiveBookingStatus(b.status) &&
          Date.parse(b.startAt) > nowMs &&
          !coveredBookingIds.has(b.id),
      ).length;

      const visible = notifications.filter((item) => {
        if (!isSpecialist) return true;
        if (!staffMemberId) return false;
        if (item.bookingId) {
          return bookingById.get(item.bookingId)?.staffId === staffMemberId;
        }
        if (item.clientId) {
          return bookings.some(
            (b) => b.clientId === item.clientId && b.staffId === staffMemberId,
          );
        }
        return false;
      });

      const toReminderItem = (item: ScheduledNotification): WhatsAppReminderItemDTO => {
        const booking = item.bookingId ? bookingById.get(item.bookingId) : undefined;
        const client =
          (booking ? clientById.get(booking.clientId) : undefined) ??
          (item.clientId ? clientById.get(item.clientId) : undefined) ??
          clients.find((c) => phonesMatchE164(c.phoneE164, item.recipient));
        const workflow = item.workflowId ? workflowById.get(item.workflowId) : undefined;
        const deliveryStatus =
          item.deliveryStatus ??
          (item.status === 'sent'
            ? 'sent'
            : item.status === 'failed'
              ? 'failed'
              : item.status === 'pending'
                ? 'queued'
                : null);

        return {
          id: item.id,
          bookingId: item.bookingId,
          bookingCode: booking?.bookingCode ?? null,
          clientId: client?.id ?? item.clientId ?? null,
          clientName: client?.fullName ?? null,
          staffName: booking ? (staffNameById.get(booking.staffId) ?? null) : null,
          serviceName: booking ? (serviceNameById.get(booking.serviceId) ?? null) : null,
          bookingStartAt: booking?.startAt ?? null,
          workflowId: item.workflowId,
          workflowName: workflow?.name ?? null,
          triggerKey: inferReminderTriggerKey(workflow, item, booking),
          channel: item.channel,
          recipient: item.recipient,
          scheduledFor: item.scheduledFor,
          status: item.status,
          deliveryStatus,
          subject: item.subject,
          previewText: item.previewText,
          bodyText: item.bodyText || item.previewText,
          providerMessageId: item.providerMessageId,
          errorMessage: item.errorMessage,
          attempts: item.attempts ?? (item.status === 'pending' ? 0 : 1),
          maxAttempts: item.maxAttempts ?? 3,
          nextRetryAt: item.nextRetryAt ?? null,
          lastAttemptAt: item.lastAttemptAt ?? null,
          sentAt: item.sentAt,
          createdAt: item.createdAt,
        };
      };

      const queue = visible
        .filter((item) => item.status === 'pending')
        .toSorted((a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor))
        .slice(0, 100)
        .map(toReminderItem);

      const history = visible
        .toSorted((a, b) => {
          const aKey = Date.parse(a.sentAt ?? a.scheduledFor ?? a.createdAt);
          const bKey = Date.parse(b.sentAt ?? b.scheduledFor ?? b.createdAt);
          return bKey - aKey;
        })
        .slice(0, 180)
        .filter((item) => item.status !== 'pending')
        .map(toReminderItem);

      return {
        workflows,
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

    async listCashEntries(): Promise<CashRegisterEntry[]> {
      const supabase = getClient();
      const { data } = await supabase.from('cash_register_entries').select('*');
      return (data ?? []).map(mapCashEntryRow);
    },

    async listRecurringBlocks(staffId?: string | null): Promise<RecurringBlock[]> {
      const supabase = getClient();
      const cleanStaffId = staffId?.trim() || null;
      let query = supabase.from('recurring_blocks').select('*');
      if (cleanStaffId) {
        query = query.eq('staff_id', cleanStaffId);
      }
      const { data } = await query;
      const blocks = (data ?? []).map(mapRecurringBlockRow);
      return cleanStaffId ? blocks.filter((b) => b.staffId === cleanStaffId) : blocks;
    },

    async toggleRecurringBlock(id: string, isActive: boolean): Promise<RecurringBlock> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('recurring_blocks')
        .update({ is_active: isActive })
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError('BLOCK_NOT_FOUND', 'Bloqueo recurrente no encontrado.');
      }
      return mapRecurringBlockRow(data);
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
      const bookingsRes = await supabase
        .from('bookings')
        .select('*')
        .eq('client_id', client.id)
        .neq('status', 'canceled')
        .order('start_at', { ascending: false })
        .limit(1);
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
      return { client, latestBooking };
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
      const bookingsRes = await supabase
        .from('bookings')
        .select('*')
        .eq('client_id', client.id)
        .neq('status', 'canceled')
        .order('start_at', { ascending: false })
        .limit(1);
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
      return { client, latestBooking };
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

    async getExecutiveReportData(options?: {
      scopeStaffId?: string | null;
      fromDate?: string | null;
      toDate?: string | null;
    }): Promise<ExecutiveReportData> {
      const supabase = getClient();
      const scopeStaffId = options?.scopeStaffId?.trim() || null;
      const fromDate =
        options?.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(options.fromDate)
          ? options.fromDate
          : null;
      const toDate =
        options?.toDate && /^\d{4}-\d{2}-\d{2}$/.test(options.toDate)
          ? options.toDate
          : null;

      const bufferedFromIso = fromDate
        ? `${shiftMetricDateKey(fromDate, -2)}T00:00:00.000Z`
        : null;
      const bufferedToIso = toDate
        ? `${shiftMetricDateKey(toDate, 2)}T23:59:59.999Z`
        : null;
      const depositLookbackFromIso = fromDate
        ? `${shiftMetricDateKey(fromDate, -46)}T00:00:00.000Z`
        : null;

      const rpcScopeStaffId = normalizeRpcUuid(scopeStaffId);
      if (usePublicRpcBundles && (!scopeStaffId || rpcScopeStaffId)) {
        const rpcRes = await supabase.rpc('get_executive_report_bundle', {
          p_scope_staff_id: rpcScopeStaffId,
          p_buffered_from: bufferedFromIso,
          p_buffered_to: bufferedToIso,
          p_deposit_lookback_from: depositLookbackFromIso,
        });
        const bundle = rpcRes.data;
        if (!rpcRes.error && isRecord(bundle)) {
          const rawSettings = isRecord(bundle.settings) ? bundle.settings : null;
          return assembleExecutiveReportData({
            settingsRow: rawSettings
              ? {
                  timezone:
                    typeof rawSettings.timezone === 'string'
                      ? rawSettings.timezone
                      : null,
                  currency:
                    typeof rawSettings.currency === 'string'
                      ? rawSettings.currency
                      : null,
                }
              : null,
            bookingRows: asBundleRows<ExecutiveReportBookingRow>(bundle.bookings),
            serviceRows: asBundleRows<Tables['services']['Row']>(bundle.services),
            staffRows: asBundleRows<Tables['staff_members']['Row']>(bundle.staff),
            scheduleRows: asBundleRows<Tables['availability_schedules']['Row']>(
              bundle.schedules,
            ),
            ruleRows: asBundleRows<Tables['availability_rules']['Row']>(bundle.rules),
            reviewRows: asBundleRows<Tables['booking_reviews']['Row']>(bundle.reviews),
            paymentSplitRows: asBundleRows<Tables['payment_splits']['Row']>(
              bundle.payment_splits,
            ),
            cashRows: asBundleRows<Tables['cash_register_entries']['Row']>(
              bundle.cash_entries,
            ),
            funnelEventRows: asBundleRows<Tables['funnel_events']['Row']>(
              bundle.funnel_events,
            ),
            scopeStaffId,
          });
        }
      }

      const staffQuery = scopeStaffId
        ? supabase.from('staff_members').select('*').eq('id', scopeStaffId)
        : supabase.from('staff_members').select('*');
      const schedulesQuery = scopeStaffId
        ? supabase.from('availability_schedules').select('*').eq('staff_id', scopeStaffId)
        : supabase.from('availability_schedules').select('*');

      let bookingsQuery = supabase
        .from('bookings')
        .select(
          'id, booking_code, service_id, staff_id, client_id, start_at, end_at, occupied_start_at, occupied_end_at, total_duration_minutes, subtotal_cents, discount_cents, total_price_cents, deposit_amount_cents, status, source, utm_source, utm_medium, utm_campaign, cancellation_reason, created_at, updated_at',
        );
      if (scopeStaffId) bookingsQuery = bookingsQuery.eq('staff_id', scopeStaffId);
      if (bufferedToIso) bookingsQuery = bookingsQuery.lte('start_at', bufferedToIso);

      let reviewsQuery = supabase
        .from('booking_reviews')
        .select('id, booking_id, client_id, staff_id, rating, comment, clicked_google_review, created_at');
      if (bufferedFromIso) reviewsQuery = reviewsQuery.gte('created_at', bufferedFromIso);
      if (bufferedToIso) reviewsQuery = reviewsQuery.lte('created_at', bufferedToIso);

      let splitsQuery = supabase
        .from('payment_splits')
        .select('id, booking_id, method, amount_cents, tip_cents, tip_staff_id, reference, created_at');
      if (depositLookbackFromIso) {
        splitsQuery = splitsQuery.gte('created_at', depositLookbackFromIso);
      }
      if (bufferedToIso) splitsQuery = splitsQuery.lte('created_at', bufferedToIso);

      let cashQuery = supabase
        .from('cash_register_entries')
        .select(
          'id, booking_id, staff_id, entry_type, description, amount_cents, tip_cents, commission_cents, payment_method, occurred_at, recorded_by, created_at',
        );
      if (depositLookbackFromIso) {
        cashQuery = cashQuery.gte('occurred_at', depositLookbackFromIso);
      }
      if (bufferedToIso) cashQuery = cashQuery.lte('occurred_at', bufferedToIso);

      let funnelQuery = supabase
        .from('funnel_events')
        .select('id, session_id, event_type, service_slug, staff_slug, created_at')
        .order('created_at', { ascending: false })
        .limit(5000);
      if (bufferedFromIso) funnelQuery = funnelQuery.gte('created_at', bufferedFromIso);
      if (bufferedToIso) funnelQuery = funnelQuery.lte('created_at', bufferedToIso);

      const [
        settingsRes,
        servicesRes,
        staffRes,
        schedulesRes,
        rulesRes,
        bookingsRes,
        reviewsRes,
        paymentSplitsRes,
        cashRes,
        funnelEventsRes,
      ] = await Promise.all([
        supabase
          .from('salon_settings')
          .select('timezone, currency')
          .eq('id', 'default')
          .maybeSingle(),
        supabase.from('services').select('*'),
        staffQuery,
        schedulesQuery,
        supabase.from('availability_rules').select('*'),
        bookingsQuery,
        reviewsQuery,
        splitsQuery,
        cashQuery,
        scopeStaffId
          ? Promise.resolve({ data: [] as Tables['funnel_events']['Row'][] })
          : funnelQuery,
      ]);

      return assembleExecutiveReportData({
        settingsRow: settingsRes.data,
        bookingRows: (bookingsRes.data ?? []) as ExecutiveReportBookingRow[],
        serviceRows: servicesRes.data ?? [],
        staffRows: staffRes.data ?? [],
        scheduleRows: schedulesRes.data ?? [],
        ruleRows: rulesRes.data ?? [],
        reviewRows: reviewsRes.data ?? [],
        paymentSplitRows: paymentSplitsRes.data ?? [],
        cashRows: cashRes.data ?? [],
        funnelEventRows: funnelEventsRes.data ?? [],
        scopeStaffId,
      });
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

      const slot = resolveBookableSlotOrThrow({
        ctx,
        startAt: params.startAt,
        staffId: params.staffId,
        ignoreHoldSessionToken: params.sessionToken,
        conflictMessage: 'Ese horario acaba de ser apartado hace unos segundos.',
      });

      await supabase.rpc('purge_expired_slot_holds');
      await supabase
        .from('slot_holds')
        .delete()
        .eq('session_token', params.sessionToken);

      const holdMinutes = settings.slotHoldMinutes || 5;
      const expiresAt = new Date(clock.nowMs() + holdMinutes * 60_000).toISOString();
      const heldRange = `[${slot.occupiedStartAt},${slot.occupiedEndAt})`;

      const { data, error } = await supabase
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

    async createBookingAtomic(
      params: CreateBookingAtomicInput,
    ): Promise<BookingWithRelations> {
      const supabase = getClient();

      if (params.idempotencyKey) {
        const existingRes = await supabase
          .from('bookings')
          .select('id')
          .eq('idempotency_key', params.idempotencyKey)
          .maybeSingle();
        if (existingRes.data?.id) {
          return getBookingByIdHydrated(existingRes.data.id);
        }
      }

      const validatedInspo = validateBookingMediaField(params.inspoPhotoUrl, 'inspo');
      const validatedProof = validateBookingMediaField(params.paymentProofUrl, 'proofs');

      const { settings, service, extraServices, addons, ctx } =
        await loadPublicAvailabilityContext({
          serviceId: params.serviceId,
          extraServiceIds: params.extraServiceIds,
          addonIds: params.addonIds,
          sessionToken: params.sessionToken,
          waitlistOfferToken: params.waitlistOfferToken,
          busyRange: computeBusyRangeForSlotIso(params.startAt, clock.nowMs()),
        });

      if (!service.isActive) {
        throw new PolicyError(
          'SERVICE_NOT_FOUND',
          'El servicio seleccionado no está disponible.',
        );
      }

      const computedTotals = computeServiceTotals(service, addons, extraServices);
      const customDuration =
        typeof params.customDurationMinutes === 'number' &&
        params.customDurationMinutes > 0
          ? params.customDurationMinutes
          : null;
      const customPrice =
        typeof params.customPriceCents === 'number' && params.customPriceCents >= 0
          ? params.customPriceCents
          : null;
      const totalDurationMinutes = customDuration ?? computedTotals.totalDurationMinutes;
      const subtotalCents = customPrice ?? computedTotals.subtotalCents;

      const ctxForSlot: AvailabilityContext =
        customDuration !== null
          ? {
              ...ctx,
              service: {
                ...service,
                durationMinutes: customDuration,
                bufferBeforeMinutes: computedTotals.bufferBeforeMinutes,
                bufferAfterMinutes: computedTotals.bufferAfterMinutes,
              },
              extraServices: [],
              addons: [],
            }
          : ctx;

      const phoneE164 = normalizePhoneE164(params.clientPhone);
      const normalizedInstagram = normalizeInstagramHandle(params.clientInstagram) ?? null;
      const nowIso = clock.now().toISOString();
      const existingClientRes = await supabase
        .from('clients')
        .select('*')
        .in('phone_e164', phoneLookupVariants(phoneE164));
      const existingClientRow = (existingClientRes.data ?? []).find((row) =>
        phonesMatchE164(row.phone_e164, phoneE164),
      );

      if (params.enforceMaxActiveBookings && existingClientRow) {
        const maxActive = settings.maxActiveBookingsPerClient ?? 3;
        const clientBookingsRes = await supabase
          .from('bookings')
          .select('id, booking_code, service_id, staff_id, start_at, end_at, status, manage_token')
          .eq('client_id', existingClientRow.id)
          .in('status', ['pending_payment', 'pending_confirmation', 'confirmed'])
          .gt('end_at', nowIso)
          .order('start_at', { ascending: true });
        const activeFutureBookings = (clientBookingsRes.data ?? []).filter(
          (b) => isActiveBookingStatus(b.status) && Date.parse(b.end_at) > clock.nowMs(),
        );
        if (activeFutureBookings.length >= maxActive) {
          const serviceNameMap = new Map<string, string>([
            [service.id, service.name],
            ...extraServices.map((s) => [s.id, s.name] as const),
          ]);
          const missingServiceIds = Array.from(
            new Set(
              activeFutureBookings
                .map((b) => b.service_id)
                .filter((id) => !serviceNameMap.has(id)),
            ),
          );
          if (missingServiceIds.length > 0) {
            const srvRes = await supabase
              .from('services')
              .select('id, name')
              .in('id', missingServiceIds);
            for (const srvRow of srvRes.data ?? []) {
              serviceNameMap.set(srvRow.id, srvRow.name);
            }
          }
          const staffNameMap = new Map(ctx.staffMembers.map((st) => [st.id, st.name] as const));
          const activeBookings: ActiveBookingRecoveryItem[] = activeFutureBookings.map((b) => ({
            bookingCode: b.booking_code,
            serviceName: serviceNameMap.get(b.service_id) ?? 'Servicio',
            staffName: staffNameMap.get(b.staff_id) ?? 'Profesional',
            startAt: b.start_at,
            manageUrl: `/cita/${b.manage_token}`,
          }));
          throw new MaxActiveBookingsError(
            `Ya cuentas con ${activeFutureBookings.length} citas activas (límite máximo: ${maxActive}). Cancela o reagenda una cita existente antes de agendar otra.`,
            activeBookings,
          );
        }
      }

      const slot = resolveBookableSlotOrThrow({
        ctx: ctxForSlot,
        startAt: params.startAt,
        staffId: params.staffId,
        ignoreHoldSessionToken: params.sessionToken ?? undefined,
        conflictMessage:
          'Ese horario acaba de ser reservado hace unos segundos. Elige uno de los horarios más cercanos sin perder tus datos.',
      });

      let discountCents = 0;
      let appliedCouponCode: string | null = null;
      let appliedCouponId: string | null = null;
      if (params.couponCode?.trim()) {
        const couponCheck = await validateCouponCode(
          params.couponCode,
          subtotalCents,
          existingClientRow?.id ?? null,
        );
        if (!couponCheck.valid) {
          throw new PolicyError('COUPON_INVALID', couponCheck.error);
        }
        discountCents = couponCheck.discountCents;
        appliedCouponCode = couponCheck.coupon.code;
        appliedCouponId = couponCheck.coupon.id;
      }

      let clientId = '';
      let clientProfile: ClientProfile | null = null;
      const syncExistingBookingClient = async (
        row: Tables['clients']['Row'],
      ): Promise<{ clientId: string; clientProfile: ClientProfile }> => {
        const clientPatch = buildBookingClientPatch(row, {
          clientName: params.clientName,
          clientEmail: params.clientEmail,
          clientBirthday: params.clientBirthday,
          normalizedInstagram,
          nowIso,
        });
        await supabase.from('clients').update(clientPatch).eq('id', row.id);
        return {
          clientId: row.id,
          clientProfile: applyBookingClientPatchResult(row, clientPatch, nowIso),
        };
      };

      if (existingClientRow) {
        const synced = await syncExistingBookingClient(existingClientRow);
        clientId = synced.clientId;
        clientProfile = synced.clientProfile;
      } else {
        const insertedClient = await supabase
          .from('clients')
          .insert({
            full_name: params.clientName.trim(),
            phone_e164: phoneE164,
            email: params.clientEmail?.trim() || null,
            ...(normalizedInstagram ? { instagram_handle: normalizedInstagram } : {}),
            birthday: params.clientBirthday || null,
            notes: '',
            no_show_count: 0,
          })
          .select('*')
          .single();
        if (!insertedClient.error && insertedClient.data) {
          clientId = insertedClient.data.id;
          clientProfile = mapClientRow(insertedClient.data);
        } else if (isUniqueViolationPgError(insertedClient.error)) {
          const racedClientRes = await supabase
            .from('clients')
            .select('*')
            .in('phone_e164', phoneLookupVariants(phoneE164));
          const racedRow = (racedClientRes.data ?? []).find((row) =>
            phonesMatchE164(row.phone_e164, phoneE164),
          );
          if (racedRow) {
            const synced = await syncExistingBookingClient(racedRow);
            clientId = synced.clientId;
            clientProfile = synced.clientProfile;
          }
        }
        if (!clientId || !clientProfile) {
          throw new PolicyError(
            'CLIENT_UPSERT_FAILED',
            humanizeError(insertedClient.error?.message, 'No se pudo registrar a la clienta.'),
          );
        }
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
        const pkgRes = await supabase
          .from('client_packages')
          .select('*')
          .eq('id', requestedPackageId)
          .eq('client_id', clientId)
          .maybeSingle();
        if (!pkgRes.data) {
          throw new PolicyError(
            'PACKAGE_NOT_FOUND',
            'Paquete de sesiones no encontrado en tu cuenta.',
          );
        }
        const candidatePkg = mapClientPackageRow(pkgRes.data);
        if (candidatePkg.serviceId !== service.id) {
          throw new PolicyError(
            'PACKAGE_SERVICE_MISMATCH',
            'Este paquete solo aplica para su servicio incluido.',
          );
        }
        if (!canRedeemPackageSession(candidatePkg, clock.nowMs())) {
          throw new PolicyError(
            'PACKAGE_NOT_REDEEMABLE',
            'Este paquete ya no tiene sesiones disponibles o expiró.',
          );
        }
        redeemedPackage = candidatePkg;
        const packageDiscountCents = Math.max(
          0,
          Math.min(subtotalCents - discountCents, service.priceCents),
        );
        discountCents += packageDiscountCents;
      }

      const { depositAmountCents, status, noShowPolicy } = resolveInitialBookingPolicy({
        paymentMode: settings.paymentMode,
        settingsDepositAmountCents: settings.depositAmountCents,
        noShowDepositThreshold: settings.noShowDepositThreshold,
        service,
        extraServices,
        clientNoShowCount: clientProfile.noShowCount,
        hasRedeemedPackage: Boolean(redeemedPackage),
        forceConfirmed: params.forceConfirmed,
      });
      let bookingCode = generateBookingCode(clock);
      let manageToken = clock.randomUUID().replace(/-/g, '');
      const totalPriceCents = Math.max(0, subtotalCents - discountCents);

      const initialInspoPhotoUrl =
        validatedInspo.kind === 'url' ? validatedInspo.url : null;
      const initialPaymentProofUrl =
        validatedProof.kind === 'url' ? validatedProof.url : null;

      let createdBookingId: string | null = null;
      let rpcError: { code?: string; message?: string; details?: string; hint?: string } | null =
        null;

      for (let attempt = 0; attempt < MAX_BOOKING_ATOMIC_ATTEMPTS; attempt += 1) {
        const rpcRes = await supabase.rpc('create_booking_atomic', {
          p_booking_code: bookingCode,
          p_manage_token: manageToken,
          p_idempotency_key: params.idempotencyKey || null,
          p_service_id: service.id,
          p_staff_id: slot.staffId,
          p_client_id: clientId,
          p_start_at: slot.startAt,
          p_end_at: slot.endAt,
          p_occupied_start_at: slot.occupiedStartAt,
          p_occupied_end_at: slot.occupiedEndAt,
          p_total_duration_minutes: totalDurationMinutes,
          p_subtotal_cents: subtotalCents,
          p_discount_cents: discountCents,
          p_total_price_cents: totalPriceCents,
          p_deposit_amount_cents: depositAmountCents,
          p_coupon_code: appliedCouponCode,
          p_coupon_id: appliedCouponId,
          p_status: status,
          p_source: params.source ?? 'web',
          p_client_notes: params.clientNotes?.trim() || '',
          p_inspo_photo_url: initialInspoPhotoUrl,
          p_payment_proof_url: initialPaymentProofUrl,
          p_hold_id: params.holdId ?? null,
          p_session_token: params.sessionToken ?? null,
          p_addons: addons.map((addon) => ({
            addon_id: addon.id,
            name_snapshot: addon.name,
            extra_minutes: addon.extraMinutes,
            extra_price_cents: addon.extraPriceCents,
          })),
        });
        createdBookingId = rpcRes.data ?? null;
        rpcError = rpcRes.error;
        if (!rpcError && createdBookingId) {
          break;
        }
        if (isSlotConflictPgError(rpcError)) {
          const suggestions = findNearestAfterConflict(ctxForSlot, slot, slot.staffId);
          throw new SlotConflictError(
            'Ese horario acaba de ser reservado hace unos segundos. Elige uno de los horarios más cercanos sin perder tus datos.',
            suggestions,
          );
        }
        if (!isUniqueViolationPgError(rpcError)) {
          break;
        }
        if (params.idempotencyKey) {
          const existingByKey = await supabase
            .from('bookings')
            .select('id')
            .eq('idempotency_key', params.idempotencyKey)
            .maybeSingle();
          if (existingByKey.data?.id) {
            return getBookingByIdHydrated(existingByKey.data.id);
          }
        }
        if (attempt + 1 < MAX_BOOKING_ATOMIC_ATTEMPTS) {
          bookingCode = generateBookingCode(clock);
          manageToken = clock.randomUUID().replace(/-/g, '');
        }
      }

      if (rpcError || !createdBookingId) {
        const pgErr = extractPgErrorCode(
          rpcError,
          'No se pudo guardar la cita. Intenta de nuevo.',
        );
        throw new PolicyError(pgErr.code || 'BOOKING_FAILED', pgErr.message);
      }

      if (params.idempotencyKey) {
        const postRpcRow = await supabase
          .from('bookings')
          .select('idempotency_key, manage_token')
          .eq('id', createdBookingId)
          .maybeSingle();
        if (
          postRpcRow.data &&
          postRpcRow.data.idempotency_key === params.idempotencyKey &&
          postRpcRow.data.manage_token !== manageToken
        ) {
          return getBookingByIdHydrated(createdBookingId);
        }
      }

      if (redeemedPackage) {
        const nextUsed = redeemedPackage.usedSessions + 1;
        const nextIds = Array.from(
          new Set([...(redeemedPackage.redeemedBookingIds ?? []), createdBookingId]),
        );
        const nextStatus: ClientPackage['status'] =
          nextUsed >= redeemedPackage.totalSessions ? 'exhausted' : 'active';
        const pkgUpdateRes = await supabase
          .from('client_packages')
          .update({
            used_sessions: nextUsed,
            redeemed_booking_ids: nextIds,
            status: nextStatus,
          })
          .eq('id', redeemedPackage.id)
          .eq('used_sessions', redeemedPackage.usedSessions)
          .select('id');
        if (pkgUpdateRes.error || (pkgUpdateRes.data ?? []).length === 0) {
          await supabase
            .from('bookings')
            .update({
              status: 'canceled',
              cancellation_reason: 'Sesión de paquete no disponible',
              updated_at: nowIso,
            })
            .eq('id', createdBookingId);
          throw new PolicyError(
            'PACKAGE_NOT_REDEEMABLE',
            'La sesión de tu paquete ya fue utilizada. Elige otra opción de pago.',
          );
        }
      }

      const uploadedMedia: Array<{
        storagePath: string;
        folder: 'inspo' | 'proofs';
        contentType: string;
        sizeBytes: number;
      }> = [];
      let persistedInspoPhotoUrl = initialInspoPhotoUrl;
      let persistedPaymentProofUrl = initialPaymentProofUrl;

      try {
        if (validatedInspo.kind === 'data_url') {
          const stored = await storeMediaUpload({
            dataUrl: validatedInspo.dataUrl,
            folder: 'inspo',
          });
          persistedInspoPhotoUrl = `/api/media/${stored.storagePath}`;
          uploadedMedia.push({
            storagePath: stored.storagePath,
            folder: 'inspo',
            contentType: stored.contentType,
            sizeBytes: stored.sizeBytes,
          });
        }
        if (validatedProof.kind === 'data_url') {
          const stored = await storeMediaUpload({
            dataUrl: validatedProof.dataUrl,
            folder: 'proofs',
          });
          persistedPaymentProofUrl = `/api/media/${stored.storagePath}`;
          uploadedMedia.push({
            storagePath: stored.storagePath,
            folder: 'proofs',
            contentType: stored.contentType,
            sizeBytes: stored.sizeBytes,
          });
        }
      } catch (err) {
        for (const item of uploadedMedia) {
          await deleteStoredMedia(item.storagePath).catch(() => {});
        }
        if (err instanceof MediaValidationError) {
          throw new PolicyError(err.code, err.message);
        }
        throw err;
      }

      const mediaToLink: Array<{
        url: string | null;
        folder: 'inspo' | 'proofs';
      }> = [
        { url: persistedInspoPhotoUrl, folder: 'inspo' },
        { url: persistedPaymentProofUrl, folder: 'proofs' },
      ];
      for (const item of mediaToLink) {
        if (!item.url) continue;
        if (
          !item.url.startsWith('/api/media/') &&
          !item.url.startsWith('proofs/') &&
          !item.url.startsWith('inspo/')
        ) {
          continue;
        }
        const storagePath = normalizeMediaStoragePath(item.url);
        if (!storagePath || !inferMediaFolder(storagePath)) continue;
        const uploadedMeta = uploadedMedia.find((u) => u.storagePath === storagePath);
        await registerMediaAssetInternal({
          storagePath,
          folder: item.folder,
          bookingId: createdBookingId,
          clientId,
          contentType: uploadedMeta?.contentType ?? inferContentTypeFromPath(storagePath),
          sizeBytes: uploadedMeta?.sizeBytes ?? 0,
        });
      }

      const extraBookingPatch: Tables['bookings']['Update'] = {};
      if (redeemedPackage) {
        extraBookingPatch.package_redemption_id = redeemedPackage.id;
      }
      if (validatedInspo.kind === 'data_url' && persistedInspoPhotoUrl) {
        extraBookingPatch.inspo_photo_url = persistedInspoPhotoUrl;
      }
      if (validatedProof.kind === 'data_url' && persistedPaymentProofUrl) {
        extraBookingPatch.payment_proof_url = persistedPaymentProofUrl;
      }
      if (extraServices.length > 0) {
        extraBookingPatch.extra_service_ids = extraServices.map((s) => s.id);
      }
      if (normalizedInstagram) {
        extraBookingPatch.client_instagram = normalizedInstagram;
      }
      if (customDuration !== null) {
        extraBookingPatch.custom_duration_minutes = customDuration;
      }
      if (customPrice !== null) {
        extraBookingPatch.custom_price_cents = customPrice;
      }
      if (params.internalNotes && params.internalNotes.trim().length > 0) {
        extraBookingPatch.internal_notes = params.internalNotes.trim();
      }
      if (params.proofDeliveryMethod !== undefined) {
        extraBookingPatch.proof_delivery_method = params.proofDeliveryMethod;
      } else if (persistedPaymentProofUrl) {
        extraBookingPatch.proof_delivery_method = persistedPaymentProofUrl.startsWith(
          'https://',
        )
          ? 'web_link'
          : 'web_upload';
      }
      const cleanUtmSource = sanitizeUtmToken(params.utmSource);
      const cleanUtmMedium = sanitizeUtmToken(params.utmMedium);
      const cleanUtmCampaign = sanitizeUtmToken(params.utmCampaign);
      if (cleanUtmSource) {
        extraBookingPatch.utm_source = cleanUtmSource;
      }
      if (cleanUtmMedium) {
        extraBookingPatch.utm_medium = cleanUtmMedium;
      }
      if (cleanUtmCampaign) {
        extraBookingPatch.utm_campaign = cleanUtmCampaign;
      }
      if (Object.keys(extraBookingPatch).length > 0) {
        await supabase
          .from('bookings')
          .update(extraBookingPatch)
          .eq('id', createdBookingId);
      }

      if (params.waitlistOfferToken?.trim()) {
        await supabase
          .from('waitlist_entries')
          .update({ status: 'booked' })
          .eq('priority_offer_token', params.waitlistOfferToken.trim())
          .eq('status', 'notified');
      }

      if (params.privacyConsentAccepted) {
        await supabase.from('consents').insert({
          client_id: clientId,
          booking_id: createdBookingId,
          policy_version: settings.privacyPolicyVersion ?? '2026-11',
          accepted_at: nowIso,
          marketing_opt_in: Boolean(params.marketingOptIn),
        });
      }

      const [createdBookingRes, createdAddonsRes, workflowsRes] = await Promise.all([
        supabase.from('bookings').select('*').eq('id', createdBookingId).maybeSingle(),
        supabase.from('booking_addons').select('*').eq('booking_id', createdBookingId),
        supabase.from('notification_workflows').select('*').eq('is_enabled', true),
      ]);

      if (!createdBookingRes.data) {
        throw new PolicyError('BOOKING_NOT_FOUND', 'No se encontró la cita creada.');
      }

      const createdBooking = mapBookingRow(
        createdBookingRes.data,
        createdAddonsRes.data ?? [],
      );
      if (
        customPrice !== null &&
        customPrice !== computedTotals.subtotalCents &&
        params.actor
      ) {
        await supabase.from('audit_logs').insert({
          actor_id: params.actor.id,
          actor_email: params.actor.email,
          actor_role: params.actor.role,
          action: 'booking_price_override',
          entity_type: 'booking',
          entity_id: createdBooking.id,
          metadata: {
            bookingCode: createdBooking.bookingCode,
            computedSubtotalCents: computedTotals.subtotalCents,
            customPriceCents: customPrice,
          },
        });
      }
      const staffMember =
        ctx.staffMembers.find((member) => member.id === createdBooking.staffId) ??
        buildFallbackStaffForBooking(createdBooking, settings.defaultCommissionPercent);
      const hydrated: BookingWithRelations = {
        ...createdBooking,
        ...(noShowPolicy.requiresMandatoryDeposit ? { noShowPolicyEnforced: true } : {}),
        service,
        staff: staffMember,
        client: clientProfile,
        review: null,
      };
      const connection = ctx.calendarConnections.find(
        (c) => c.staffId === hydrated.staffId && c.isConnected,
      );
      const enabledWorkflows = (workflowsRes.data ?? [])
        .map(mapWorkflowRow)
        .map((wf) => ({
          ...wf,
          channels: wf.channels.filter((ch) => {
            if (ch === 'email' && params.notifyEmail === false) return false;
            if (ch === 'whatsapp' && params.notifyWhatsapp === false) return false;
            return true;
          }),
        }));

      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'slot_changed',
        payload: { staffId: hydrated.staffId, startAt: hydrated.startAt },
      });

      const postCommitTask = (async () => {
        await dispatchOutboxEvent({
          type: 'SyncCalendar',
          booking: hydrated,
          connection,
          settings,
          action: 'create',
          onSynced: async (googleEventId) => {
            if (!googleEventId) return;
            hydrated.googleEventId = googleEventId;
            await supabase
              .from('bookings')
              .update({ google_event_id: googleEventId })
              .eq('id', hydrated.id);
          },
        });

        const activeAdmins = needsSupabaseStaffAdminEmailFallback([hydrated.staff])
          ? await this.listActiveAdminUsers()
          : ([] as AdminUser[]);
        await dispatchOutboxEvent({
          type: 'Notify',
          booking: hydrated,
          workflows: enabledWorkflows,
          settings,
          trigger: 'booking_created',
          adminUsers: activeAdmins,
          onLogs: persistScheduledNotifications,
        });
      })();

      await runPostCommitSideEffects(postCommitTask);

      return hydrated;
    },

    async updateBookingStatus(
      params: UpdateBookingStatusInput,
    ): Promise<BookingWithRelations> {
      const supabase = getClient();
      const [bookingRes, settings] = await Promise.all([
        supabase.from('bookings').select('*').eq('id', params.bookingId).maybeSingle(),
        getSalonSettings(),
      ]);
      if (!bookingRes.data) {
        throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
      }

      const hydratedBefore = await hydrateBookingRowTargeted(bookingRes.data);
      const isPast = new Date(hydratedBefore.endAt).getTime() < clock.nowMs();
      const pastLockActive = settings.lockPastBookings !== false;
      if (pastLockActive && isPast && params.actor && params.actor.role !== 'owner') {
        throw new PolicyError(
          'PAST_BOOKING_LOCKED',
          'Las citas pasadas están bloqueadas; solo la Dueña puede modificarlas.',
        );
      }

      const prevStatus = hydratedBefore.status;
      const transition = transitionBookingStatus(hydratedBefore, params.status);
      if (!transition.ok) {
        throw new PolicyError(transition.code, transition.message);
      }

      const nowIso = clock.now().toISOString();
      const isApprovingDeposit =
        (prevStatus === 'pending_confirmation' || prevStatus === 'pending_payment') &&
        transition.nextStatus === 'confirmed';
      const nextConfirmedVia = isApprovingDeposit
        ? (hydratedBefore.confirmedVia ?? 'manual')
        : hydratedBefore.confirmedVia;

      const updatePatch: Tables['bookings']['Update'] = {
        status: transition.nextStatus,
        updated_at: nowIso,
      };
      if (params.cancellationReason !== undefined) {
        updatePatch.cancellation_reason = params.cancellationReason;
      }
      if (params.internalNotes !== undefined) {
        updatePatch.internal_notes = params.internalNotes;
      }
      if (isApprovingDeposit) {
        updatePatch.confirmed_via = nextConfirmedVia ?? 'manual';
      }
      if (
        transition.nextStatus === 'canceled' &&
        hydratedBefore.packageRedemptionId
      ) {
        updatePatch.package_redemption_id = null;
      }

      const { error: updateError } = await supabase
        .from('bookings')
        .update(updatePatch)
        .eq('id', hydratedBefore.id);
      if (updateError) {
        throw new PolicyError(
          'UPDATE_FAILED',
          humanizeError(updateError.message, 'No se pudo actualizar la cita.'),
        );
      }

      const hydrated: BookingWithRelations = {
        ...hydratedBefore,
        status: transition.nextStatus,
        cancellationReason:
          params.cancellationReason !== undefined
            ? params.cancellationReason
            : hydratedBefore.cancellationReason,
        internalNotes:
          params.internalNotes !== undefined
            ? params.internalNotes
            : hydratedBefore.internalNotes,
        ...(isApprovingDeposit ? { confirmedVia: nextConfirmedVia ?? 'manual' } : {}),
        updatedAt: nowIso,
      };

      if (
        transition.nextStatus === 'canceled' &&
        hydratedBefore.packageRedemptionId
      ) {
        const redeemedPkgRes = await supabase
          .from('client_packages')
          .select('*')
          .eq('id', hydratedBefore.packageRedemptionId)
          .maybeSingle();
        if (redeemedPkgRes.data) {
          const pkg = mapClientPackageRow(redeemedPkgRes.data);
          if ((pkg.redeemedBookingIds ?? []).includes(hydratedBefore.id)) {
            const nextUsed = Math.max(0, pkg.usedSessions - 1);
            const nextIds = (pkg.redeemedBookingIds ?? []).filter(
              (id) => id !== hydratedBefore.id,
            );
            const expMs = pkg.expiresAt ? new Date(pkg.expiresAt).getTime() : null;
            const restoredStatus: ClientPackage['status'] =
              pkg.status === 'exhausted' && nextUsed < pkg.totalSessions
                ? expMs !== null && Number.isFinite(expMs) && expMs <= clock.nowMs()
                  ? 'expired'
                  : 'active'
                : pkg.status;
            await supabase
              .from('client_packages')
              .update({
                used_sessions: nextUsed,
                redeemed_booking_ids: nextIds,
                status: restoredStatus,
              })
              .eq('id', pkg.id);
          }
        }
        hydrated.packageRedemptionId = null;
      }

      const auditRows: Array<Tables['audit_logs']['Insert']> = [];
      if (pastLockActive && isPast && params.actor && params.actor.role === 'owner') {
        auditRows.push({
          actor_id: params.actor.id,
          actor_email: params.actor.email,
          actor_role: params.actor.role,
          action: 'past_booking_override',
          entity_type: 'booking',
          entity_id: hydrated.id,
          metadata: {
            bookingCode: hydrated.bookingCode,
            fromStatus: prevStatus,
            toStatus: transition.nextStatus,
          },
        });
      }

      if (isApprovingDeposit) {
        if (!params.skipDepositEntries && hydrated.depositAmountCents > 0) {
          const [existingSplitRes, existingDepositCashRes] = await Promise.all([
            supabase
              .from('payment_splits')
              .select('id')
              .eq('booking_id', hydrated.id)
              .limit(1),
            supabase
              .from('cash_register_entries')
              .select('id')
              .eq('booking_id', hydrated.id)
              .eq('entry_type', 'deposit')
              .limit(1),
          ]);
          const depositWrites: Array<PromiseLike<unknown>> = [];
          if ((existingSplitRes.data ?? []).length === 0) {
            depositWrites.push(
              supabase.from('payment_splits').insert([
                {
                  booking_id: hydrated.id,
                  method: 'transfer',
                  amount_cents: hydrated.depositAmountCents,
                  tip_cents: 0,
                  tip_staff_id: null,
                  reference: 'Anticipo SPEI aprobado',
                },
              ]),
            );
          }
          if ((existingDepositCashRes.data ?? []).length === 0) {
            depositWrites.push(
              supabase.from('cash_register_entries').insert({
                booking_id: hydrated.id,
                staff_id: hydrated.staffId,
                entry_type: 'deposit',
                description: `Anticipo SPEI ${hydrated.bookingCode} — ${hydrated.client.fullName}`,
                amount_cents: hydrated.depositAmountCents,
                tip_cents: 0,
                commission_cents: 0,
                payment_method: 'transfer',
                occurred_at: nowIso,
                recorded_by: params.recordedBy ?? params.actor?.fullName ?? 'Admin',
              }),
            );
          }
          if (depositWrites.length > 0) {
            await Promise.all(depositWrites);
          }
        }
        if (params.actor) {
          auditRows.push({
            actor_id: params.actor.id,
            actor_email: params.actor.email,
            actor_role: params.actor.role,
            action: 'deposit_approved',
            entity_type: 'booking',
            entity_id: hydrated.id,
            metadata: {
              bookingCode: hydrated.bookingCode,
              depositAmountCents: hydrated.depositAmountCents,
            },
          });
        }
      }

      if (transition.nextStatus === 'canceled' && params.actor) {
        auditRows.push({
          actor_id: params.actor.id,
          actor_email: params.actor.email,
          actor_role: params.actor.role,
          action: 'booking_canceled',
          entity_type: 'booking',
          entity_id: hydrated.id,
          metadata: {
            bookingCode: hydrated.bookingCode,
            reason: hydrated.cancellationReason,
          },
        });
      }

      if (auditRows.length > 0) {
        await supabase.from('audit_logs').insert(auditRows);
      }

      if (transition.nextStatus === 'completed' && !params.skipLoyaltyStamp) {
        const activeProgramRes = await supabase
          .from('loyalty_programs')
          .select('id')
          .eq('is_active', true)
          .limit(1)
          .maybeSingle();
        if (activeProgramRes.data?.id) {
          const stampedDate = getDateKeyInTimezone(
            new Date(hydrated.startAt),
            settings.timezone || 'America/Mexico_City',
          );
          await supabase.from('loyalty_stamps').insert({
            client_id: hydrated.clientId,
            booking_id: hydrated.id,
            program_id: activeProgramRes.data.id,
            stamped_date: stampedDate,
          });
        }
      }

      const calendarEffects: Array<
        Extract<(typeof transition.effects)[number], { type: 'SyncCalendar' }>
      > = [];
      const notifyEffects: Array<
        Extract<(typeof transition.effects)[number], { type: 'Notify' }>
      > = [];

      for (const effect of transition.effects) {
        if (effect.type === 'SyncCalendar') {
          calendarEffects.push(effect);
        } else if (effect.type === 'Notify') {
          if (effect.cancelPending) {
            await supabase
              .from('scheduled_notifications')
              .update({ status: 'canceled' })
              .eq('booking_id', hydrated.id)
              .eq('status', 'pending');
          }
          notifyEffects.push(effect);
        } else if (effect.type === 'RecordCash') {
          if (!params.skipRecordCash) {
            const [existingCashRes, existingSplitsRes] = await Promise.all([
              supabase
                .from('cash_register_entries')
                .select('*')
                .eq('booking_id', effect.bookingId),
              supabase
                .from('payment_splits')
                .select('*')
                .eq('booking_id', effect.bookingId),
            ]);
            const existingCash = (existingCashRes.data ?? []).map(mapCashEntryRow);
            const existingSplits = (existingSplitsRes.data ?? []).map(mapPaymentSplitRow);
            const hasServiceIncome = existingCash.some(
              (entry) => entry.entryType === 'service_income',
            );
            const balance = computeBookingBalance(
              hydrated,
              existingSplits,
              existingCash,
              clock.nowMs(),
            );
            const tipCents = params.tipCents ?? 0;
            const amountToRecord = balance.remainingCents;
            if (!hasServiceIncome && (amountToRecord > 0 || tipCents > 0)) {
              const paymentMethod = params.paymentMethod ?? 'card';
              const splitMethod = paymentMethod === 'gift_card' ? 'giftcard' : paymentMethod;
              const pct =
                hydrated.staff.commissionPercent ?? settings.defaultCommissionPercent;
              const commissionCents = Math.round((amountToRecord * pct) / 100);
              const existingSplitsPaid = existingSplits
                .filter((s) => s.amountCents > 0)
                .reduce((sum, s) => sum + s.amountCents, 0);
              const splitAmountNeeded = Math.max(
                0,
                hydrated.totalPriceCents - existingSplitsPaid,
              );
              const recordWrites: Array<PromiseLike<unknown>> = [
                supabase.from('cash_register_entries').insert({
                  booking_id: effect.bookingId,
                  staff_id: effect.staffId,
                  entry_type: 'service_income',
                  description: `${hydrated.service.name} — ${hydrated.client.fullName}`,
                  amount_cents: amountToRecord,
                  tip_cents: tipCents,
                  commission_cents: commissionCents,
                  payment_method: paymentMethod,
                  occurred_at: nowIso,
                  recorded_by: params.recordedBy ?? 'Admin',
                }),
              ];
              if (splitAmountNeeded > 0 || tipCents > 0) {
                recordWrites.push(
                  supabase.from('payment_splits').insert([
                    {
                      booking_id: effect.bookingId,
                      method: splitMethod,
                      amount_cents: Math.min(amountToRecord, splitAmountNeeded),
                      tip_cents: tipCents,
                      tip_staff_id: tipCents > 0 ? effect.staffId : null,
                      reference: 'Liquidación de cita',
                    },
                  ]),
                );
              }
              await Promise.all(recordWrites);
            }
          }
        } else if (effect.type === 'ReleaseCoupon') {
          const couponRes = await supabase
            .from('coupons')
            .select('*')
            .eq('code', effect.couponCode.toUpperCase())
            .maybeSingle();
          if (couponRes.data) {
            const coupon = mapCouponRow(couponRes.data);
            await supabase
              .from('coupon_redemptions')
              .update({ status: 'released', released_at: nowIso })
              .eq('booking_id', hydrated.id)
              .eq('coupon_id', coupon.id);
            await supabase
              .from('coupons')
              .update({
                used_count: Math.max(0, coupon.usedCount - 1),
                remaining_balance_cents:
                  coupon.kind === 'gift_card'
                    ? Math.min(
                        coupon.discountValue,
                        (coupon.remainingBalanceCents ?? 0) + effect.discountCents,
                      )
                    : coupon.remainingBalanceCents,
              })
              .eq('id', coupon.id);
          }
        } else if (effect.type === 'IncrementNoShow') {
          const nextNoShowCount = hydrated.client.noShowCount + 1;
          hydrated.client = {
            ...hydrated.client,
            noShowCount: nextNoShowCount,
            updatedAt: nowIso,
          };
          await supabase
            .from('clients')
            .update({
              no_show_count: nextNoShowCount,
              updated_at: nowIso,
            })
            .eq('id', effect.clientId);
        }
      }

      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'slot_changed',
        payload: { staffId: hydrated.staffId, startAt: hydrated.startAt },
      });

      if (
        calendarEffects.length > 0 ||
        notifyEffects.length > 0 ||
        transition.nextStatus === 'canceled'
      ) {
        const postCommitTask = (async () => {
          const [calRes, workflowsRes] = await Promise.all([
            calendarEffects.length > 0
              ? supabase
                  .from('calendar_connections')
                  .select('*')
                  .eq('staff_id', hydrated.staffId)
                  .eq('is_connected', true)
                  .limit(1)
                  .maybeSingle()
              : Promise.resolve({ data: null as Tables['calendar_connections']['Row'] | null }),
            notifyEffects.length > 0
              ? supabase
                  .from('notification_workflows')
                  .select('*')
                  .eq('is_enabled', true)
              : Promise.resolve({ data: [] as Tables['notification_workflows']['Row'][] }),
          ]);

          const connection = calRes.data ? mapCalendarConnectionRow(calRes.data) : undefined;
          const enabledWorkflows = (workflowsRes.data ?? []).map(mapWorkflowRow);

          for (const effect of calendarEffects) {
            await dispatchOutboxEvent({
              type: 'SyncCalendar',
              booking: hydrated,
              connection,
              settings,
              action: effect.action,
              onSynced: async (googleEventId) => {
                hydrated.googleEventId = googleEventId;
                await supabase
                  .from('bookings')
                  .update({ google_event_id: googleEventId })
                  .eq('id', hydrated.id);
              },
            });
          }

          const activeAdmins =
            notifyEffects.length > 0 && needsSupabaseStaffAdminEmailFallback([hydrated.staff])
              ? await this.listActiveAdminUsers()
              : ([] as AdminUser[]);
          for (const effect of notifyEffects) {
            await dispatchOutboxEvent({
              type: 'Notify',
              booking: hydrated,
              workflows: enabledWorkflows,
              settings,
              trigger: effect.trigger,
              reason: hydrated.cancellationReason ?? undefined,
              adminUsers: activeAdmins,
              skipContactEmail:
                transition.nextStatus === 'canceled' && params.recordedBy === 'Clienta',
              onLogs: persistScheduledNotifications,
            });
          }

          if (transition.nextStatus === 'canceled') {
            if (params.recordedBy === 'Clienta') {
              await dispatchSalonBookingAlert({
                booking: hydrated,
                settings,
                kind: 'canceled',
                reason: hydrated.cancellationReason ?? undefined,
                onLogs: persistScheduledNotifications,
              });
            }
            await assignAndDispatchSupabaseWaitlistOffer({
              supabase,
              vacatedSlot: {
                id: hydrated.id,
                serviceId: hydrated.serviceId,
                staffId: hydrated.staffId,
                startAt: hydrated.startAt,
              },
              settings,
              nowMs: clock.nowMs(),
            });
          }
        })();

        await runPostCommitSideEffects(postCommitTask);
      }

      return hydrated;
    },

    async manageClientBookingAction(
      params: ManageClientBookingInput,
    ): Promise<BookingWithRelations> {
      const supabase = getClient();
      const bookingRes = await supabase
        .from('bookings')
        .select('*')
        .eq('manage_token', params.token)
        .maybeSingle();
      if (!bookingRes.data) {
        throw new PolicyError('BOOKING_NOT_FOUND', 'No encontramos esta cita.');
      }
      const hydratedBefore = await hydrateBookingRowTargeted(bookingRes.data);
      if (!isActiveBookingStatus(hydratedBefore.status)) {
        throw new PolicyError(
          'INVALID_TRANSITION',
          'Esta cita ya no puede modificarse.',
        );
      }

      if (params.action === 'confirm_attendance') {
        const nowIso = clock.now().toISOString();
        const confirmedVia = params.confirmedVia ?? hydratedBefore.confirmedVia ?? 'email';
        const { error: confirmError } = await supabase
          .from('bookings')
          .update({
            attendance_status: 'confirmed',
            attendance_confirmed_at: nowIso,
            confirmed_via: confirmedVia,
            updated_at: nowIso,
          })
          .eq('id', hydratedBefore.id);
        if (confirmError) {
          throw new Error(
            humanizeError(
              confirmError.message,
              'No se pudo confirmar la asistencia. Intenta de nuevo.',
            ),
          );
        }
        const hydrated: BookingWithRelations = {
          ...hydratedBefore,
          attendanceStatus: 'confirmed',
          attendanceConfirmedAt: nowIso,
          confirmedVia,
          updatedAt: nowIso,
        };
        await dispatchOutboxEvent({
          type: 'Realtime',
          eventType: 'booking_updated',
          payload: { staffId: hydrated.staffId, startAt: hydrated.startAt },
        });
        return hydrated;
      }

      if (params.action === 'upload_proof') {
        const rawProof = params.paymentProofUrl?.trim() ?? '';
        if (!rawProof) {
          throw new PolicyError(
            'MISSING_PROOF',
            'Sube una imagen o pega el enlace de tu comprobante antes de enviar.',
          );
        }
        let persistedProofUrl = rawProof;
        let proofDeliveryMethod: 'web_upload' | 'web_link' = 'web_upload';
        let uploadedProofMeta: {
          storagePath: string;
          contentType: string;
          sizeBytes: number;
        } | null = null;
        if (rawProof.toLowerCase().startsWith('data:')) {
          try {
            const stored = await storeMediaUpload({ dataUrl: rawProof, folder: 'proofs' });
            persistedProofUrl = `/api/media/${stored.storagePath}`;
            uploadedProofMeta = {
              storagePath: stored.storagePath,
              contentType: stored.contentType,
              sizeBytes: stored.sizeBytes,
            };
          } catch (err) {
            if (err instanceof MediaValidationError) {
              throw new PolicyError(err.code, err.message);
            }
            throw err;
          }
        } else if (isSafeExternalProofUrl(rawProof)) {
          persistedProofUrl = rawProof;
          proofDeliveryMethod = 'web_link';
        } else if (isSafeInternalBookingMediaPath(rawProof, 'proofs')) {
          persistedProofUrl = rawProof.startsWith('/api/media/')
            ? rawProof
            : `/api/media/${rawProof}`;
        } else {
          throw new PolicyError(
            'INVALID_MEDIA_URL',
            'Sube una foto desde tu celular o pega un enlace seguro a tu comprobante.',
          );
        }
        const nowIso = clock.now().toISOString();
        const trackingKeyPatch =
          params.speiTrackingKey !== undefined
            ? { spei_tracking_key: params.speiTrackingKey.trim() || null }
            : {};
        const { error: proofError } = await supabase
          .from('bookings')
          .update({
            payment_proof_url: persistedProofUrl,
            proof_delivery_method: proofDeliveryMethod,
            ...trackingKeyPatch,
            proof_rejected_at: null,
            proof_rejection_reason: null,
            updated_at: nowIso,
          })
          .eq('id', hydratedBefore.id);
        if (proofError) {
          throw new Error(
            humanizeError(
              proofError.message,
              'No se pudo guardar el comprobante. Intenta de nuevo.',
            ),
          );
        }
        if (
          uploadedProofMeta ||
          persistedProofUrl.startsWith('/api/media/') ||
          persistedProofUrl.startsWith('proofs/')
        ) {
          const storagePath =
            uploadedProofMeta?.storagePath ?? normalizeMediaStoragePath(persistedProofUrl);
          if (storagePath && inferMediaFolder(storagePath)) {
            await registerMediaAssetInternal({
              storagePath,
              folder: 'proofs',
              bookingId: hydratedBefore.id,
              clientId: hydratedBefore.clientId,
              contentType:
                uploadedProofMeta?.contentType ?? inferContentTypeFromPath(storagePath),
              sizeBytes: uploadedProofMeta?.sizeBytes ?? 0,
            });
          }
        }
        const hydrated: BookingWithRelations = {
          ...hydratedBefore,
          paymentProofUrl: persistedProofUrl,
          proofDeliveryMethod,
          ...(params.speiTrackingKey !== undefined
            ? { speiTrackingKey: params.speiTrackingKey.trim() || null }
            : {}),
          proofRejectedAt: null,
          proofRejectionReason: null,
          updatedAt: nowIso,
        };
        await dispatchOutboxEvent({
          type: 'Realtime',
          eventType: 'booking_updated',
          payload: { staffId: hydrated.staffId, startAt: hydrated.startAt },
        });
        const proofPostCommitTask = (async () => {
          const [proofSettings, activeAdmins] = await Promise.all([
            getSalonSettings(),
            needsSupabaseStaffAdminEmailFallback([hydrated.staff])
              ? this.listActiveAdminUsers()
              : Promise.resolve([] as AdminUser[]),
          ]);
          await dispatchOutboxEvent({
            type: 'Notify',
            booking: hydrated,
            workflows: [],
            settings: proofSettings,
            trigger: 'proof_uploaded',
            adminUsers: activeAdmins,
            onLogs: persistScheduledNotifications,
          });
        })();
        await runPostCommitSideEffects(proofPostCommitTask);
        return hydrated;
      }

      const settings = await getSalonSettings();
      const manageAction = params.action;
      const minHours =
        manageAction === 'cancel'
          ? settings.minCancelHours
          : settings.minRescheduleHours;
      const policyCheck = checkManagePolicyWindow({
        startAtIso: hydratedBefore.startAt,
        nowMs: clock.nowMs(),
        minHours,
        action: manageAction,
      });
      if (!policyCheck.allowed) {
        throw new PolicyError(policyCheck.code, policyCheck.message);
      }

      if (params.action === 'cancel') {
        return this.updateBookingStatus({
          bookingId: hydratedBefore.id,
          status: 'canceled',
          cancellationReason:
            params.reason || 'Cancelada por la clienta desde link personal',
          recordedBy: 'Clienta',
        });
      }

      if (!params.newStartAt) {
        throw new PolicyError('MISSING_SLOT', 'Selecciona un nuevo horario.');
      }

      const { ctx } = await loadPublicAvailabilityContext({
        serviceId: hydratedBefore.serviceId,
        extraServiceIds: hydratedBefore.extraServiceIds,
        addonIds: hydratedBefore.addons.map((a) => a.addonId),
        ignoreBookingId: hydratedBefore.id,
        busyRange: computeBusyRangeForSlotIso(params.newStartAt, clock.nowMs()),
      });
      const slot = resolveBookableSlotOrThrow({
        ctx,
        startAt: params.newStartAt,
        staffId: params.newStaffId || hydratedBefore.staffId,
        ignoreBookingId: hydratedBefore.id,
        conflictMessage:
          'Ese nuevo horario ya fue ocupado. Prueba con uno de los horarios cercanos.',
      });

      const nowIso = clock.now().toISOString();
      const { error: rescheduleError } = await supabase
        .from('bookings')
        .update({
          staff_id: slot.staffId,
          start_at: slot.startAt,
          end_at: slot.endAt,
          occupied_start_at: slot.occupiedStartAt,
          occupied_end_at: slot.occupiedEndAt,
          occupied_range: `[${slot.occupiedStartAt},${slot.occupiedEndAt})`,
          attendance_status: 'rescheduled',
          attendance_confirmed_at: null,
          updated_at: nowIso,
        })
        .eq('id', hydratedBefore.id);

      if (rescheduleError) {
        if (isSlotConflictPgError(rescheduleError)) {
          const suggestions = findNearestAfterConflict(ctx, slot, slot.staffId);
          throw new SlotConflictError(
            'Ese nuevo horario ya fue ocupado. Prueba con uno de los horarios cercanos.',
            suggestions,
          );
        }
        throw new PolicyError(
          'RESCHEDULE_FAILED',
          humanizeError(rescheduleError.message, 'No se pudo reprogramar la cita.'),
        );
      }

      await supabase
        .from('scheduled_notifications')
        .update({ status: 'canceled' })
        .eq('booking_id', hydratedBefore.id)
        .eq('status', 'pending');

      const nextStaff =
        slot.staffId === hydratedBefore.staffId
          ? hydratedBefore.staff
          : (ctx.staffMembers.find((member) => member.id === slot.staffId) ??
            hydratedBefore.staff);
      const hydrated: BookingWithRelations = {
        ...hydratedBefore,
        staffId: slot.staffId,
        staff: nextStaff,
        startAt: slot.startAt,
        endAt: slot.endAt,
        occupiedStartAt: slot.occupiedStartAt,
        occupiedEndAt: slot.occupiedEndAt,
        attendanceStatus: 'rescheduled',
        attendanceConfirmedAt: null,
        updatedAt: nowIso,
      };
      const connection = ctx.calendarConnections.find(
        (c) => c.staffId === hydrated.staffId && c.isConnected,
      );

      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'slot_changed',
        payload: { staffId: hydrated.staffId, startAt: hydrated.startAt },
      });

      const postCommitTask = (async () => {
        const needsAdminFallback = needsSupabaseStaffAdminEmailFallback([
          hydrated.staff,
          hydratedBefore.staffId !== hydrated.staffId ? hydratedBefore.staff : null,
        ]);
        const [workflowsRes, activeAdmins] = await Promise.all([
          supabase.from('notification_workflows').select('*').eq('is_enabled', true),
          needsAdminFallback
            ? this.listActiveAdminUsers()
            : Promise.resolve([] as AdminUser[]),
        ]);
        const enabledWorkflows = (workflowsRes.data ?? []).map(mapWorkflowRow);

        await dispatchOutboxEvent({
          type: 'SyncCalendar',
          booking: hydrated,
          connection,
          settings,
          action: hydrated.googleEventId ? 'update' : 'create',
          onSynced: async (googleEventId) => {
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
          workflows: enabledWorkflows,
          settings,
          trigger: 'booking_rescheduled',
          previousStaff:
            hydratedBefore.staffId !== hydrated.staffId
              ? hydratedBefore.staff
              : undefined,
          adminUsers: activeAdmins,
          skipContactEmail: true,
          onLogs: persistScheduledNotifications,
        });

        await dispatchSalonBookingAlert({
          booking: hydrated,
          settings,
          kind: 'rescheduled',
          onLogs: persistScheduledNotifications,
        });

        await assignAndDispatchSupabaseWaitlistOffer({
          supabase,
          vacatedSlot: {
            id: hydratedBefore.id,
            serviceId: hydratedBefore.serviceId,
            staffId: hydratedBefore.staffId,
            startAt: hydratedBefore.startAt,
          },
          settings,
          nowMs: clock.nowMs(),
        });
      })();

      await runPostCommitSideEffects(postCommitTask);

      return hydrated;
    },

    async processDueScheduledNotifications(
      dispatcher: NotificationDispatcher,
      nowMs = clock.nowMs(),
    ): Promise<ProcessDueNotificationsResult> {
      const supabase = getClient();
      const DUE_NOTIFICATIONS_BATCH_LIMIT = 12;
      const nowIso = new Date(nowMs).toISOString();
      const notificationsRes = await supabase
        .from('scheduled_notifications')
        .select('*')
        .or(
          `and(status.eq.pending,scheduled_for.lte.${nowIso}),and(status.eq.failed,next_retry_at.lte.${nowIso})`,
        )
        .order('scheduled_for', { ascending: true })
        .limit(DUE_NOTIFICATIONS_BATCH_LIMIT);
      const due = (notificationsRes.data ?? [])
        .map(mapNotificationRow)
        .filter((n) => isSupabaseScheduledNotificationDue(n, nowMs))
        .slice(0, DUE_NOTIFICATIONS_BATCH_LIMIT);

      if (due.length === 0) {
        return {
          processed: 0,
          sentCount: 0,
          failedCount: 0,
          canceledCount: 0,
          skippedCount: 0,
          retriedCount: 0,
        };
      }

      const dueBookingIds = Array.from(
        new Set(due.map((item) => item.bookingId).filter((id): id is string => Boolean(id))),
      );
      const waRecipientPhoneVariants = Array.from(
        new Set(
          due
            .filter((item) => item.channel === 'whatsapp')
            .flatMap((item) => {
              const canonical =
                canonicalizeWhatsAppPhoneE164(item.recipient) ||
                normalizePhoneE164(item.recipient);
              return canonical ? phoneLookupVariants(canonical) : [];
            }),
        ),
      );

      const [
        settings,
        workflowsRes,
        bookingsRes,
        bookingAddonsRes,
        sentEmailsRes,
        waThreadsRes,
      ] = await Promise.all([
        getSalonSettings(),
        supabase.from('notification_workflows').select('*'),
        dueBookingIds.length > 0
          ? supabase.from('bookings').select('*').in('id', dueBookingIds)
          : Promise.resolve({ data: [] as Tables['bookings']['Row'][] }),
        dueBookingIds.length > 0
          ? supabase.from('booking_addons').select('*').in('booking_id', dueBookingIds)
          : Promise.resolve({ data: [] as Tables['booking_addons']['Row'][] }),
        dueBookingIds.length > 0
          ? supabase
              .from('scheduled_notifications')
              .select('*')
              .in('booking_id', dueBookingIds)
              .eq('channel', 'email')
              .eq('status', 'sent')
          : Promise.resolve({ data: [] as Tables['scheduled_notifications']['Row'][] }),
        waRecipientPhoneVariants.length > 0
          ? supabase
              .from('whatsapp_threads')
              .select('phone_e164, last_inbound_at')
              .in('phone_e164', waRecipientPhoneVariants)
          : Promise.resolve({
              data: [] as Array<{ phone_e164: string; last_inbound_at: string | null }>,
            }),
      ]);

      const prefetchedWaThreads = waThreadsRes.data ?? [];
      const resolvePrefetchedWaWindow = (
        recipientPhone: string,
      ): WhatsAppServiceWindowDTO => {
        const canonical =
          canonicalizeWhatsAppPhoneE164(recipientPhone) ||
          normalizePhoneE164(recipientPhone);
        const match = prefetchedWaThreads.find(
          (row) =>
            (canonical && canonicalizeWhatsAppPhoneE164(row.phone_e164) === canonical) ||
            phonesMatchE164(row.phone_e164, recipientPhone),
        );
        return computeWhatsAppServiceWindow(match?.last_inbound_at ?? null, nowMs);
      };

      const workflows = (workflowsRes.data ?? []).map(mapWorkflowRow);
      const workflowById = new Map(workflows.map((w) => [w.id, w]));
      const bookingAddonRows = bookingAddonsRes.data ?? [];
      const bookingRows = bookingsRes.data ?? [];
      const bookingById = new Map(
        bookingRows.map((row) => {
          const mapped = mapBookingRow(row, bookingAddonRows);
          return [mapped.id, mapped] as const;
        }),
      );
      const sentEmailNotifications = (sentEmailsRes.data ?? []).map(mapNotificationRow);

      const serviceIds = Array.from(new Set(bookingRows.map((row) => row.service_id)));
      const staffIds = Array.from(new Set(bookingRows.map((row) => row.staff_id)));
      const clientIds = Array.from(new Set(bookingRows.map((row) => row.client_id)));

      const [servicesRes, staffRes, staffServicesRes, clientsRes] = await Promise.all([
        serviceIds.length > 0
          ? supabase.from('services').select('*').in('id', serviceIds)
          : Promise.resolve({ data: [] as Tables['services']['Row'][] }),
        staffIds.length > 0
          ? supabase.from('staff_members').select('*').in('id', staffIds)
          : Promise.resolve({ data: [] as Tables['staff_members']['Row'][] }),
        staffIds.length > 0
          ? supabase.from('staff_services').select('*').in('staff_id', staffIds)
          : Promise.resolve({ data: [] as Tables['staff_services']['Row'][] }),
        clientIds.length > 0
          ? supabase.from('clients').select('*').in('id', clientIds)
          : Promise.resolve({ data: [] as Tables['clients']['Row'][] }),
      ]);

      const serviceById = new Map(
        (servicesRes.data ?? []).map((row) => {
          const mapped = mapServiceRow(row);
          return [mapped.id, mapped] as const;
        }),
      );
      const staffLinks = staffServicesRes.data ?? [];
      const staffById = new Map(
        (staffRes.data ?? []).map((row) => {
          const mapped = mapStaffRow(row, staffLinks);
          return [mapped.id, mapped] as const;
        }),
      );
      const clientById = new Map(
        (clientsRes.data ?? []).map((row) => {
          const mapped = mapClientRow(row);
          return [mapped.id, mapped] as const;
        }),
      );

      let sentCount = 0;
      let failedCount = 0;
      let canceledCount = 0;
      let skippedCount = 0;
      let retriedCount = 0;

      for (const item of due) {
        const isRetry = item.status === 'failed';
        const rawBooking = item.bookingId ? bookingById.get(item.bookingId) : undefined;
        if (
          !rawBooking ||
          rawBooking.status === 'canceled' ||
          rawBooking.status === 'no_show'
        ) {
          await supabase
            .from('scheduled_notifications')
            .update({ status: 'canceled', next_retry_at: null })
            .eq('id', item.id);
          canceledCount += 1;
          continue;
        }

        const wf = item.workflowId ? (workflowById.get(item.workflowId) ?? null) : null;
        const isAfterBooking = wf?.triggerEvent === 'after_booking';

        if (!isAfterBooking && rawBooking.status === 'completed') {
          await supabase
            .from('scheduled_notifications')
            .update({
              status: 'canceled',
              error_message: 'booking_already_completed',
              next_retry_at: null,
            })
            .eq('id', item.id);
          canceledCount += 1;
          continue;
        }

        if (isAfterBooking) {
          if (rawBooking.status !== 'completed') {
            const endMs = Date.parse(rawBooking.endAt);
            if (Number.isFinite(endMs) && nowMs - endMs > 7 * 86_400_000) {
              await supabase
                .from('scheduled_notifications')
                .update({
                  status: 'canceled',
                  error_message: 'booking_not_completed',
                  next_retry_at: null,
                })
                .eq('id', item.id);
              canceledCount += 1;
            }
            continue;
          }
          if ((wf?.offsetMinutes ?? 0) >= 1440 && rawBooking.touchupInvitedAt) {
            await supabase
              .from('scheduled_notifications')
              .update({
                status: 'canceled',
                error_message: 'already_invited_touchup',
                next_retry_at: null,
              })
              .eq('id', item.id);
            canceledCount += 1;
            continue;
          }
        }

        const alreadySentEmail = sentEmailNotifications.some((n) => {
          if (n.bookingId !== rawBooking.id || n.channel !== 'email' || n.status !== 'sent') {
            return false;
          }
          const nWf = n.workflowId ? (workflowById.get(n.workflowId) ?? null) : null;
          return nWf?.triggerEvent === 'before_booking';
        });

        if (
          item.channel === 'whatsapp' &&
          !isAfterBooking &&
          shouldSkipWhatsappCascade(rawBooking, alreadySentEmail)
        ) {
          await supabase
            .from('scheduled_notifications')
            .update({
              status: 'canceled',
              error_message: 'skipped_cascade',
              sent_at: null,
              next_retry_at: null,
            })
            .eq('id', item.id);
          skippedCount += 1;
          canceledCount += 1;
          continue;
        }

        const nextAttempt = (item.attempts ?? 0) + 1;
        const maxAttempts = item.maxAttempts ?? 3;

        const { error: claimError } = await supabase
          .from('webhook_events')
          .insert({
            provider: 'scheduled_notification',
            event_id: `${item.id}:attempt:${nextAttempt}`,
          });
        if (claimError) {
          if (claimError.code !== '23505') {
            failedCount += 1;
          }
          continue;
        }

        const hydrated: BookingWithRelations = {
          ...rawBooking,
          service:
            serviceById.get(rawBooking.serviceId) ??
            buildFallbackServiceForBooking(rawBooking),
          staff:
            staffById.get(rawBooking.staffId) ??
            buildFallbackStaffForBooking(rawBooking, settings.defaultCommissionPercent),
          client:
            clientById.get(rawBooking.clientId) ??
            buildFallbackClientForBooking(rawBooking),
          review: null,
        };
        const res = await dispatcher({
          notification: { ...item, bodyText: item.bodyText || item.previewText },
          booking: hydrated,
          settings,
          whatsappServiceWindow:
            item.channel === 'whatsapp'
              ? resolvePrefetchedWaWindow(item.recipient)
              : undefined,
        });

        const attemptIso = new Date(nowMs).toISOString();
        const nextRetryAt =
          res.status === 'failed' && nextAttempt < maxAttempts
            ? computeNotificationRetryAt(nextAttempt, nowMs)
            : null;

        await supabase
          .from('scheduled_notifications')
          .update({
            status: res.status,
            delivery_status: res.status === 'sent' ? 'sent' : 'failed',
            provider_message_id: res.providerMessageId,
            error_message: res.errorMessage,
            attempts: nextAttempt,
            max_attempts: maxAttempts,
            last_attempt_at: attemptIso,
            next_retry_at: nextRetryAt,
            sent_at: res.status === 'sent' ? attemptIso : null,
          })
          .eq('id', item.id);

        if (res.status === 'sent') {
          if (wf?.triggerEvent === 'before_booking' && wf.offsetMinutes >= 720) {
            await supabase
              .from('bookings')
              .update({ reminder_24h_sent_at: attemptIso, updated_at: attemptIso })
              .eq('id', rawBooking.id);
          }
          if (isAfterBooking && (wf?.offsetMinutes ?? 0) >= 1440) {
            await supabase
              .from('bookings')
              .update({ touchup_invited_at: attemptIso, updated_at: attemptIso })
              .eq('id', rawBooking.id);
          }
          sentCount += 1;
          if (isRetry) retriedCount += 1;
        } else {
          failedCount += 1;
        }
      }

      return {
        processed: due.length,
        sentCount,
        failedCount,
        canceledCount,
        skippedCount,
        retriedCount,
      };
    },

    async enqueueOutboxEvent(
      eventType: string,
      payload: Record<string, unknown>,
      availableAt?: string,
    ): Promise<OutboxEventRecord> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('outbox_events')
        .insert({
          event_type: eventType,
          payload: JSON.parse(JSON.stringify(payload)),
          status: 'pending',
          available_at: availableAt ?? clock.now().toISOString(),
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'OUTBOX_ENQUEUE_FAILED',
          humanizeError(
            error?.message,
            'No pudimos programar el aviso automático en este momento.',
          ),
        );
      }
      return mapOutboxRow(data);
    },

    async dequeueOutboxEvents(
      limit = 20,
      nowMs = clock.nowMs(),
    ): Promise<OutboxEventRecord[]> {
      const supabase = getClient();
      const nowIso = new Date(nowMs).toISOString();
      const { data, error } = await supabase
        .from('outbox_events')
        .select('*')
        .in('status', ['pending', 'failed'])
        .lte('available_at', nowIso)
        .order('available_at', { ascending: true })
        .limit(limit);
      if (error || !data) return [];

      const claimed: OutboxEventRecord[] = [];
      for (const row of data) {
        const updated = await supabase
          .from('outbox_events')
          .update({
            status: 'processing',
            attempts: row.attempts + 1,
          })
          .eq('id', row.id)
          .in('status', ['pending', 'failed'])
          .select('*')
          .maybeSingle();
        if (updated.data) {
          claimed.push(mapOutboxRow(updated.data));
        }
      }
      return claimed;
    },

    async ackOutboxEvent(id: string): Promise<void> {
      const supabase = getClient();
      await supabase
        .from('outbox_events')
        .update({
          status: 'processed',
          processed_at: clock.now().toISOString(),
          last_error: null,
        })
        .eq('id', id);
    },

    async failOutboxEvent(
      id: string,
      errorMessage: string,
      retryAfterMs = 60_000,
    ): Promise<void> {
      const supabase = getClient();
      await supabase
        .from('outbox_events')
        .update({
          status: 'failed',
          last_error: errorMessage,
          available_at: new Date(clock.nowMs() + retryAfterMs).toISOString(),
        })
        .eq('id', id);
    },

    async updateSalonSettings(
      patch: Partial<Omit<SalonSettings, 'landingContent'>> & {
        landingContent?: Partial<SalonSettings['landingContent']>;
      },
    ): Promise<SalonSettings> {
      const supabase = getClient();
      const dbPatch: Tables['salon_settings']['Update'] = {
        updated_at: clock.now().toISOString(),
      };
      if (patch.name !== undefined) dbPatch.name = patch.name;
      if (patch.tagline !== undefined) dbPatch.tagline = patch.tagline;
      if (patch.description !== undefined) dbPatch.description = patch.description;
      if (patch.logoUrl !== undefined) dbPatch.logo_url = patch.logoUrl;
      if (patch.coverImageUrl !== undefined) dbPatch.cover_image_url = patch.coverImageUrl;
      if (patch.address !== undefined) dbPatch.address = patch.address;
      if (patch.mapsUrl !== undefined) dbPatch.maps_url = patch.mapsUrl;
      if (patch.instagramHandle !== undefined) {
        dbPatch.instagram_handle = patch.instagramHandle;
      }
      if (patch.sisterStudioHandle !== undefined) {
        dbPatch.sister_studio_handle = patch.sisterStudioHandle;
      }
      if (patch.whatsappNumber !== undefined) {
        dbPatch.whatsapp_number = patch.whatsappNumber;
      }
      if (patch.contactEmail !== undefined) dbPatch.contact_email = patch.contactEmail;
      if (patch.timezone !== undefined) dbPatch.timezone = patch.timezone;
      if (patch.brandAccentLight !== undefined) {
        dbPatch.brand_accent_light = patch.brandAccentLight;
      }
      if (patch.brandAccentDark !== undefined) {
        dbPatch.brand_accent_dark = patch.brandAccentDark;
      }
      if (patch.defaultPublicMode !== undefined) {
        dbPatch.default_public_mode = patch.defaultPublicMode;
      }
      if (patch.defaultAdminMode !== undefined) {
        dbPatch.default_admin_mode = patch.defaultAdminMode;
      }
      if (patch.cornerStyle !== undefined) dbPatch.corner_style = patch.cornerStyle;
      if (patch.publicPalette !== undefined) dbPatch.public_palette = patch.publicPalette;
      if (patch.defaultBookingLayout !== undefined) {
        dbPatch.default_booking_layout = patch.defaultBookingLayout;
      }
      if (patch.enabledBookingLayouts !== undefined) {
        dbPatch.enabled_booking_layouts = patch.enabledBookingLayouts;
      }
      if (patch.lockTimezone !== undefined) dbPatch.lock_timezone = patch.lockTimezone;
      if (patch.slotIntervalMinutes !== undefined) {
        dbPatch.slot_interval_minutes = patch.slotIntervalMinutes;
      }
      if (patch.enableSlotHold !== undefined) {
        dbPatch.enable_slot_hold = patch.enableSlotHold;
      }
      if (patch.slotHoldMinutes !== undefined) {
        dbPatch.slot_hold_minutes = patch.slotHoldMinutes;
      }
      if (patch.unpaidDepositExpireMinutes !== undefined) {
        dbPatch.unpaid_deposit_expire_minutes = patch.unpaidDepositExpireMinutes;
      }
      if (patch.minBookingNoticeMinutes !== undefined) {
        dbPatch.min_booking_notice_minutes = patch.minBookingNoticeMinutes;
      }
      if (patch.maxBookingDaysAhead !== undefined) {
        dbPatch.max_booking_days_ahead = patch.maxBookingDaysAhead;
      }
      if (patch.minCancelHours !== undefined) {
        dbPatch.min_cancel_hours = patch.minCancelHours;
      }
      if (patch.minRescheduleHours !== undefined) {
        dbPatch.min_reschedule_hours = patch.minRescheduleHours;
      }
      if (patch.cancellationPolicyText !== undefined) {
        dbPatch.cancellation_policy_text = patch.cancellationPolicyText;
      }
      if (patch.bookingInstructionsText !== undefined) {
        dbPatch.booking_instructions_text = patch.bookingInstructionsText;
      }
      if (patch.paymentMode !== undefined) dbPatch.payment_mode = patch.paymentMode;
      if (patch.depositBankName !== undefined) {
        dbPatch.deposit_bank_name = patch.depositBankName;
      }
      if (patch.depositAccountHolder !== undefined) {
        dbPatch.deposit_account_holder = patch.depositAccountHolder;
      }
      if (patch.depositBeneficiary !== undefined) {
        dbPatch.deposit_beneficiary = patch.depositBeneficiary;
      }
      if (patch.depositClabe !== undefined) dbPatch.deposit_clabe = patch.depositClabe;
      if (patch.depositAmountCents !== undefined) {
        dbPatch.deposit_amount_cents = patch.depositAmountCents;
      }
      if (patch.depositInstructions !== undefined) {
        dbPatch.deposit_instructions = patch.depositInstructions;
      }
      if (patch.currency !== undefined) dbPatch.currency = patch.currency;
      if (patch.serviceMode !== undefined) dbPatch.service_mode = patch.serviceMode;
      if (patch.businessType !== undefined) dbPatch.business_type = patch.businessType;
      if (patch.teamSizeTier !== undefined) dbPatch.team_size_tier = patch.teamSizeTier;
      if (patch.onboardingCompleted !== undefined) {
        dbPatch.onboarding_completed = patch.onboardingCompleted;
      }
      if (patch.soundAlertsEnabled !== undefined) {
        dbPatch.sound_alerts_enabled = patch.soundAlertsEnabled;
      }
      if (patch.lockPastBookings !== undefined) {
        dbPatch.lock_past_bookings = patch.lockPastBookings;
      }
      if (patch.maxActiveBookingsPerClient !== undefined) {
        dbPatch.max_active_bookings_per_client = patch.maxActiveBookingsPerClient;
      }
      if (patch.privacyPolicyVersion !== undefined) {
        dbPatch.privacy_policy_version = patch.privacyPolicyVersion;
      }
      if (patch.optimizeContinuousSlots !== undefined) {
        dbPatch.optimize_continuous_slots = patch.optimizeContinuousSlots;
      }
      if (patch.noShowDepositThreshold !== undefined) {
        dbPatch.no_show_deposit_threshold = patch.noShowDepositThreshold;
      }
      if (patch.ownerPinEnabled !== undefined) {
        dbPatch.owner_pin_enabled = patch.ownerPinEnabled;
      }
      if (patch.ownerPinHash !== undefined) {
        dbPatch.owner_pin_hash = patch.ownerPinHash;
      }
      if (patch.landingContent !== undefined) {
        const currentRow = await supabase
          .from('salon_settings')
          .select('landing_content')
          .eq('id', 'default')
          .maybeSingle();
        const existingContent = mapLandingContent(currentRow.data?.landing_content);
        const mergedContent: SalonSettings['landingContent'] = {
          ...existingContent,
          ...patch.landingContent,
          ...(patch.landingContent.sections !== undefined
            ? {
                sections: {
                  ...existingContent.sections,
                  ...patch.landingContent.sections,
                },
              }
            : {}),
        };
        const serializedLanding: Record<string, Database['public']['Tables']['salon_settings']['Update']['landing_content']> = {
          heroEyebrow: mergedContent.heroEyebrow,
          heroTitle: mergedContent.heroTitle,
          heroSubtitle: mergedContent.heroSubtitle,
          aboutTitle: mergedContent.aboutTitle,
          aboutBody: mergedContent.aboutBody,
        };
        if (mergedContent.heroPrimaryCta !== undefined) {
          serializedLanding.heroPrimaryCta = mergedContent.heroPrimaryCta;
        }
        if (mergedContent.heroSecondaryCta !== undefined) {
          serializedLanding.heroSecondaryCta = mergedContent.heroSecondaryCta;
        }
        if (mergedContent.heroImageDesktopUrl !== undefined) {
          serializedLanding.heroImageDesktopUrl = mergedContent.heroImageDesktopUrl;
        }
        if (mergedContent.heroImageMobileUrl !== undefined) {
          serializedLanding.heroImageMobileUrl = mergedContent.heroImageMobileUrl;
        }
        if (mergedContent.marqueeItems !== undefined) {
          serializedLanding.marqueeItems = mergedContent.marqueeItems;
        }
        if (mergedContent.menuTitle !== undefined) {
          serializedLanding.menuTitle = mergedContent.menuTitle;
        }
        if (mergedContent.menuBannerText !== undefined) {
          serializedLanding.menuBannerText = mergedContent.menuBannerText;
        }
        if (mergedContent.creationsTitle !== undefined) {
          serializedLanding.creationsTitle = mergedContent.creationsTitle;
        }
        if (mergedContent.creationsSubtitle !== undefined) {
          serializedLanding.creationsSubtitle = mergedContent.creationsSubtitle;
        }
        if (mergedContent.galleryMode !== undefined) {
          serializedLanding.galleryMode = mergedContent.galleryMode;
        }
        if (mergedContent.reviewsTitle !== undefined) {
          serializedLanding.reviewsTitle = mergedContent.reviewsTitle;
        }
        if (mergedContent.reviewsSubtitle !== undefined) {
          serializedLanding.reviewsSubtitle = mergedContent.reviewsSubtitle;
        }
        if (mergedContent.teamTitle !== undefined) {
          serializedLanding.teamTitle = mergedContent.teamTitle;
        }
        if (mergedContent.teamSubtitle !== undefined) {
          serializedLanding.teamSubtitle = mergedContent.teamSubtitle;
        }
        if (mergedContent.connectTitle !== undefined) {
          serializedLanding.connectTitle = mergedContent.connectTitle;
        }
        if (mergedContent.connectSubtitle !== undefined) {
          serializedLanding.connectSubtitle = mergedContent.connectSubtitle;
        }
        if (mergedContent.faqTitle !== undefined) {
          serializedLanding.faqTitle = mergedContent.faqTitle;
        }
        if (mergedContent.faqSubtitle !== undefined) {
          serializedLanding.faqSubtitle = mergedContent.faqSubtitle;
        }
        if (mergedContent.customFaqs !== undefined) {
          serializedLanding.customFaqs = mergedContent.customFaqs.map((faq) => ({
            id: faq.id,
            question: faq.question,
            answer: faq.answer,
          }));
        }
        if (mergedContent.visitTitle !== undefined) {
          serializedLanding.visitTitle = mergedContent.visitTitle;
        }
        if (mergedContent.visitHoursDays !== undefined) {
          serializedLanding.visitHoursDays = mergedContent.visitHoursDays;
        }
        if (mergedContent.visitHoursText !== undefined) {
          serializedLanding.visitHoursText = mergedContent.visitHoursText;
        }
        if (mergedContent.showBookingQr !== undefined) {
          serializedLanding.showBookingQr = mergedContent.showBookingQr;
        }
        if (mergedContent.touchUpDays !== undefined) {
          serializedLanding.touchUpDays = mergedContent.touchUpDays;
        }
        if (mergedContent.cajaConfig !== undefined) {
          serializedLanding.cajaConfig = {
            openingFloatCents: mergedContent.cajaConfig.openingFloatCents,
            expenseCategories: [...mergedContent.cajaConfig.expenseCategories],
            retailCommissionPercent: mergedContent.cajaConfig.retailCommissionPercent,
            defaultPeriod: mergedContent.cajaConfig.defaultPeriod,
            closeSummary: { ...mergedContent.cajaConfig.closeSummary },
          };
        }
        if (mergedContent.sections !== undefined) {
          serializedLanding.sections = { ...mergedContent.sections };
        }
        dbPatch.landing_content = serializedLanding;
      }
      if (patch.whatsappBookingEnabled !== undefined) {
        dbPatch.whatsapp_booking_enabled = patch.whatsappBookingEnabled;
      }
      if (patch.smsRemindersEnabled !== undefined) {
        dbPatch.sms_reminders_enabled = patch.smsRemindersEnabled;
      }
      if (patch.retentionNoticeEmail !== undefined) {
        dbPatch.retention_notice_email = patch.retentionNoticeEmail;
      }
      if (patch.whatsappMonthlyQuota !== undefined) {
        dbPatch.whatsapp_monthly_quota = patch.whatsappMonthlyQuota;
      }
      if (patch.metaPixelId !== undefined) dbPatch.meta_pixel_id = patch.metaPixelId;
      if (patch.ga4MeasurementId !== undefined) {
        dbPatch.ga4_measurement_id = patch.ga4MeasurementId;
      }
      if (patch.googleReviewUrl !== undefined) {
        dbPatch.google_review_url = patch.googleReviewUrl;
      }
      if (patch.defaultCommissionPercent !== undefined) {
        dbPatch.default_commission_percent = patch.defaultCommissionPercent;
      }

      const { data, error } = await supabase
        .from('salon_settings')
        .update(dbPatch)
        .eq('id', 'default')
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'SETTINGS_UPDATE_FAILED',
          humanizeError(error?.message, 'No se pudo actualizar la configuración.'),
        );
      }

      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'schedule_changed',
      });
      return mapSettingsRow(data);
    },

    async upsertServiceCategory(input: {
      id?: string;
      name: string;
      displayOrder?: number;
    }): Promise<ServiceCategory> {
      const supabase = getClient();
      const name = input.name.trim();
      if (input.id) {
        const { data, error } = await supabase
          .from('service_categories')
          .update({
            name,
            ...(input.displayOrder !== undefined ? { display_order: input.displayOrder } : {}),
          })
          .eq('id', input.id)
          .select('*')
          .single();
        if (error || !data) {
          throw new PolicyError(
            'CATEGORY_UPDATE_FAILED',
            humanizeError(error?.message, 'No se pudo guardar la categoría.'),
          );
        }
        return mapCategoryRow(data);
      }
      let displayOrder = input.displayOrder;
      if (displayOrder === undefined) {
        const { count } = await supabase
          .from('service_categories')
          .select('id', { count: 'exact', head: true });
        displayOrder = count ?? 0;
      }
      const baseSlug = slugify(name) || 'categoria';
      const { data, error } = await supabase
        .from('service_categories')
        .insert({
          name,
          slug: `${baseSlug}-${clock.randomCode(4).toLowerCase()}`,
          display_order: displayOrder,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'CATEGORY_CREATE_FAILED',
          humanizeError(error?.message, 'No se pudo crear la categoría.'),
        );
      }
      return mapCategoryRow(data);
    },

    async upsertService(
      input: Partial<Service> & {
        name: string;
        durationMinutes: number;
        priceCents: number;
      },
    ): Promise<Service> {
      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      if (input.id) {
        const { data, error } = await supabase
          .from('services')
          .update({
            category_id: input.categoryId,
            name: input.name,
            slug: input.slug,
            description: input.description,
            duration_minutes: input.durationMinutes,
            price_cents: input.priceCents,
            ...(input.isStartingPrice !== undefined
              ? { is_starting_price: input.isStartingPrice }
              : {}),
            buffer_before_minutes: input.bufferBeforeMinutes,
            buffer_after_minutes: input.bufferAfterMinutes,
            requires_confirmation: input.requiresConfirmation,
            deposit_required: input.depositRequired,
            deposit_amount_cents: input.depositAmountCents,
            allow_inspo_photo: input.allowInspoPhoto,
            is_active: input.isActive,
            is_featured: input.isFeatured,
            ...(input.isPrivate !== undefined ? { is_private: input.isPrivate } : {}),
            display_order: input.displayOrder,
            image_url: input.imageUrl,
            updated_at: nowIso,
          })
          .eq('id', input.id)
          .select('*')
          .single();
        if (error || !data) {
          throw new PolicyError(
            'SERVICE_UPDATE_FAILED',
            humanizeError(error?.message, 'No se pudo actualizar el servicio.'),
          );
        }
        await dispatchOutboxEvent({ type: 'Realtime', eventType: 'schedule_changed' });
        return mapServiceRow(data);
      }

      const slug = input.slug || `${slugify(input.name)}-${clock.randomCode(4).toLowerCase()}`;
      const { data, error } = await supabase
        .from('services')
        .insert({
          category_id: input.categoryId ?? null,
          name: input.name,
          slug,
          description: input.description ?? '',
          duration_minutes: input.durationMinutes,
          price_cents: input.priceCents,
          is_starting_price: input.isStartingPrice ?? false,
          buffer_before_minutes: input.bufferBeforeMinutes ?? 0,
          buffer_after_minutes: input.bufferAfterMinutes ?? 15,
          requires_confirmation: input.requiresConfirmation ?? false,
          deposit_required: input.depositRequired ?? false,
          deposit_amount_cents: input.depositAmountCents ?? 0,
          allow_inspo_photo: input.allowInspoPhoto ?? true,
          is_active: input.isActive ?? true,
          is_featured: input.isFeatured ?? true,
          is_private: input.isPrivate ?? false,
          display_order: input.displayOrder ?? 0,
          image_url: input.imageUrl ?? null,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'SERVICE_CREATE_FAILED',
          humanizeError(error?.message, 'No se pudo crear el servicio.'),
        );
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'schedule_changed' });
      return mapServiceRow(data);
    },

    async upsertAddon(
      input: Partial<ServiceAddon> & {
        name: string;
        extraMinutes: number;
        extraPriceCents: number;
      },
    ): Promise<ServiceAddon> {
      const supabase = getClient();
      const rowPayload = {
        name: input.name,
        description: input.description ?? '',
        extra_minutes: input.extraMinutes,
        extra_price_cents: input.extraPriceCents,
        applies_to_all: input.appliesToAll ?? true,
        service_ids: input.serviceIds ?? [],
        is_active: input.isActive ?? true,
        display_order: input.displayOrder ?? 0,
      };
      const query = input.id
        ? supabase
            .from('service_addons')
            .update(rowPayload)
            .eq('id', input.id)
            .select('*')
            .single()
        : supabase.from('service_addons').insert(rowPayload).select('*').single();

      const { data, error } = await query;
      if (error || !data) {
        throw new PolicyError(
          'ADDON_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el extra.'),
        );
      }
      return mapAddonRow(data);
    },

    async saveStaffSchedule(
      staffId: string,
      rules: AvailabilityRule[],
    ): Promise<void> {
      const supabase = getClient();
      const existing = await supabase
        .from('availability_schedules')
        .select('id')
        .eq('staff_id', staffId)
        .eq('is_default', true)
        .maybeSingle();

      let scheduleId = existing.data?.id;
      if (!scheduleId) {
        const created = await supabase
          .from('availability_schedules')
          .insert({ staff_id: staffId, name: 'Horario habitual', is_default: true })
          .select('id')
          .single();
        if (created.error || !created.data) {
          throw new PolicyError(
            'SCHEDULE_CREATE_FAILED',
            humanizeError(created.error?.message, 'No se pudo crear el horario.'),
          );
        }
        scheduleId = created.data.id;
      }

      await supabase.from('availability_rules').delete().eq('schedule_id', scheduleId);
      if (rules.length > 0) {
        await supabase.from('availability_rules').insert(
          rules.map((r) => ({
            schedule_id: scheduleId,
            day_of_week: r.dayOfWeek,
            start_time: r.startTime,
            end_time: r.endTime,
            fixed_start_times:
              r.fixedStartTimes && r.fixedStartTimes.length > 0
                ? r.fixedStartTimes
                : null,
          })),
        );
      }

      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'schedule_changed',
        payload: { staffId },
      });
    },

    async addDateOverride(override: Omit<DateOverride, 'id'>): Promise<DateOverride> {
      const supabase = getClient();
      await supabase
        .from('date_overrides')
        .delete()
        .eq('staff_id', override.staffId)
        .eq('override_date', override.overrideDate);

      const { data, error } = await supabase
        .from('date_overrides')
        .insert({
          staff_id: override.staffId,
          override_date: override.overrideDate,
          is_unavailable: override.isUnavailable,
          start_time: override.startTime,
          end_time: override.endTime,
          reason: override.reason,
          public_note: override.publicNote?.trim() || null,
          redirect_staff_id: override.redirectStaffId ?? null,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'OVERRIDE_CREATE_FAILED',
          humanizeError(error?.message, 'No se pudo guardar la excepción de horario.'),
        );
      }
      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'schedule_changed',
        payload: { staffId: override.staffId, date: override.overrideDate },
      });
      return mapDateOverrideRow(data);
    },

    async deleteDateOverride(id: string): Promise<void> {
      const supabase = getClient();
      await supabase.from('date_overrides').delete().eq('id', id);
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'schedule_changed' });
    },

    async upsertStaffMember(
      input: Partial<StaffMember> & { name: string },
    ): Promise<StaffMember> {
      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      const normalizedNotificationEmail =
        input.notificationEmail === undefined
          ? undefined
          : (input.notificationEmail ?? '').trim().toLowerCase() || null;
      const query = input.id
        ? supabase
            .from('staff_members')
            .update({
              name: input.name,
              role_title:
                input.roleTitle === undefined
                  ? undefined
                  : input.roleTitle.trim() || 'Nail Artist',
              bio: input.bio === undefined ? undefined : input.bio.trim(),
              avatar_url: input.avatarUrl,
              booking_slug: input.bookingSlug,
              ...(normalizedNotificationEmail !== undefined
                ? { notification_email: normalizedNotificationEmail }
                : {}),
              commission_percent: input.commissionPercent,
              is_active: input.isActive,
              display_order: input.displayOrder,
              updated_at: nowIso,
            })
            .eq('id', input.id)
            .select('*')
            .single()
        : supabase
            .from('staff_members')
            .insert({
              name: input.name,
              role_title: input.roleTitle?.trim() || 'Nail Artist',
              bio: input.bio?.trim() || '',
              avatar_url: input.avatarUrl ?? null,
              booking_slug: input.bookingSlug || slugify(input.name),
              ...(normalizedNotificationEmail !== undefined
                ? { notification_email: normalizedNotificationEmail }
                : {}),
              commission_percent: input.commissionPercent ?? 30,
              is_active: input.isActive ?? true,
              display_order: input.displayOrder ?? 0,
            })
            .select('*')
            .single();

      const { data, error } = await query;
      if (error || !data) {
        if (input.id && error?.code === 'PGRST116') {
          throw new PolicyError('STAFF_NOT_FOUND', 'Profesional no encontrada.');
        }
        throw new PolicyError(
          'STAFF_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar la profesional.'),
        );
      }

      if (input.serviceIds) {
        await supabase.from('staff_services').delete().eq('staff_id', data.id);
        if (input.serviceIds.length > 0) {
          await supabase.from('staff_services').insert(
            input.serviceIds.map((serviceId) => ({
              staff_id: data.id,
              service_id: serviceId,
            })),
          );
        }
      }

      const links = await supabase
        .from('staff_services')
        .select('*')
        .eq('staff_id', data.id);
      return mapStaffRow(data, links.data ?? []);
    },

    async upsertAdminUser(
      input: Omit<AdminUser, 'id' | 'createdAt'> & { id?: string; password?: string },
    ): Promise<AdminUser> {
      const supabase = getClient();
      const normalizedEmail = input.email.trim().toLowerCase();
      const trimmedName = input.fullName.trim();
      const suppliedPassword =
        typeof input.password === 'string' && input.password.length > 0
          ? input.password
          : undefined;

      let existingRow: { id: string; email: string; auth_user_id: string | null } | null = null;
      if (input.id) {
        const existingRes = await supabase
          .from('admin_users')
          .select('id, email, auth_user_id')
          .eq('id', input.id)
          .maybeSingle();
        if (existingRes.error) {
          throw new PolicyError(
            'ADMIN_USER_UPSERT_FAILED',
            humanizeError(existingRes.error.message, 'No se pudo consultar el acceso al panel.'),
          );
        }
        if (!existingRes.data) {
          throw new PolicyError(
            'ADMIN_USER_NOT_FOUND',
            'No encontramos ese acceso en el equipo.',
          );
        }
        existingRow = existingRes.data;
      } else {
        const duplicateRes = await supabase
          .from('admin_users')
          .select('id')
          .eq('email', normalizedEmail)
          .maybeSingle();
        if (duplicateRes.data) {
          throw new PolicyError(
            'ADMIN_USER_EXISTS',
            'Ya existe un acceso registrado con ese correo. Edítalo en la lista.',
          );
        }
      }

      const serviceRoleConfigured = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
      const authAdmin = serviceRoleConfigured
        ? (clientOverride?.auth?.admin ?? createSupabaseAdminClient().auth.admin)
        : null;
      let resolvedAuthUserId: string | null | undefined = existingRow?.auth_user_id;

      if (authAdmin && (suppliedPassword !== undefined || !input.id)) {
        const targetEmail = existingRow
          ? existingRow.email.trim().toLowerCase()
          : normalizedEmail;
        try {
          if (resolvedAuthUserId) {
            if (suppliedPassword !== undefined) {
              const { error: updateErr } = await authAdmin.updateUserById(
                resolvedAuthUserId,
                {
                  password: suppliedPassword,
                  email_confirm: true,
                  user_metadata: { full_name: trimmedName },
                },
              );
              if (updateErr) {
                throw new PolicyError(
                  'ADMIN_USER_AUTH_SYNC_FAILED',
                  humanizeError(
                    updateErr.message,
                    'No se pudo actualizar la contraseña del acceso.',
                  ),
                );
              }
            }
          } else {
            const { data: createdAuth, error: createAuthErr } =
              await authAdmin.createUser({
                email: targetEmail,
                ...(suppliedPassword !== undefined ? { password: suppliedPassword } : {}),
                email_confirm: true,
                user_metadata: { full_name: trimmedName },
              });
            if (!createAuthErr && createdAuth.user?.id) {
              resolvedAuthUserId = createdAuth.user.id;
            } else if (isAuthUserAlreadyRegisteredError(createAuthErr)) {
              const matchedAuthUserId = await findSupabaseAuthUserIdByEmail(
                authAdmin,
                targetEmail,
              );
              if (!matchedAuthUserId) {
                throw new PolicyError(
                  'ADMIN_USER_AUTH_SYNC_FAILED',
                  'Ya existe una cuenta con ese correo, pero no pudimos vincularla. Intenta de nuevo.',
                );
              }
              if (suppliedPassword !== undefined) {
                const { error: updateErr } = await authAdmin.updateUserById(
                  matchedAuthUserId,
                  {
                    password: suppliedPassword,
                    email_confirm: true,
                    user_metadata: { full_name: trimmedName },
                  },
                );
                if (updateErr) {
                  throw new PolicyError(
                    'ADMIN_USER_AUTH_SYNC_FAILED',
                    humanizeError(
                      updateErr.message,
                      'No se pudo actualizar la contraseña del acceso.',
                    ),
                  );
                }
              }
              resolvedAuthUserId = matchedAuthUserId;
            } else {
              throw new PolicyError(
                'ADMIN_USER_AUTH_SYNC_FAILED',
                humanizeError(
                  createAuthErr?.message,
                  'No se pudo crear el acceso con contraseña.',
                ),
              );
            }
          }
        } catch (err) {
          if (err instanceof PolicyError) {
            throw err;
          }
          throw new PolicyError(
            'ADMIN_USER_AUTH_SYNC_FAILED',
            'No se pudo configurar la contraseña del acceso. Intenta de nuevo.',
          );
        }
      }

      const updatePayload: Tables['admin_users']['Update'] = {
        email: normalizedEmail,
        full_name: trimmedName,
        role: input.role,
        staff_member_id: input.staffMemberId ?? null,
        is_active: input.isActive ?? true,
        updated_at: clock.now().toISOString(),
        ...(resolvedAuthUserId ? { auth_user_id: resolvedAuthUserId } : {}),
      };
      const query = input.id
        ? supabase
            .from('admin_users')
            .update(updatePayload)
            .eq('id', input.id)
            .select('*')
            .single()
        : supabase
            .from('admin_users')
            .insert({
              ...updatePayload,
              email: normalizedEmail,
              full_name: trimmedName,
              role: input.role,
            })
            .select('*')
            .single();

      const { data, error } = await query;
      if (error || !data) {
        if (isUniqueViolationPgError(error)) {
          throw new PolicyError(
            'ADMIN_USER_EXISTS',
            'Ya existe un acceso registrado con ese correo. Edítalo en la lista.',
          );
        }
        throw new PolicyError(
          'ADMIN_USER_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el acceso al panel.'),
        );
      }
      return mapAdminUserRow(data);
    },

    async listClients(): Promise<ClientProfile[]> {
      const supabase = getClient();
      const { data } = await supabase
        .from('clients')
        .select('*')
        .order('created_at', { ascending: false });
      return (data ?? []).map(mapClientRow);
    },

    async getNearRewardClients(): Promise<NearRewardClientRecord[]> {
      const supabase = getClient();
      const programsRes = await supabase
        .from('loyalty_programs')
        .select('*')
        .eq('is_active', true)
        .limit(1);
      const activeProgramRow = (programsRes.data ?? [])[0] ?? null;
      if (!activeProgramRow) return [];
      const activeProgram = mapLoyaltyProgramRow(activeProgramRow);

      const [stampsRes, clientsRes, rewardServiceRes] = await Promise.all([
        supabase.from('loyalty_stamps').select('*').eq('program_id', activeProgram.id),
        supabase.from('clients').select('*'),
        activeProgram.rewardServiceId
          ? supabase
              .from('services')
              .select('name')
              .eq('id', activeProgram.rewardServiceId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      const stamps = (stampsRes.data ?? []).map(mapLoyaltyStampRow);
      const clients = (clientsRes.data ?? []).map(mapClientRow);
      const rewardServiceName = rewardServiceRes.data?.name ?? null;
      const results: NearRewardClientRecord[] = [];
      for (const client of clients) {
        const summary = PublicLoyaltySummarySchema.parse(
          computeClientLoyaltySummary(activeProgram, stamps, client.id, rewardServiceName),
        );
        if (summary.isNearReward || summary.isRewardReady) {
          results.push({
            clientId: client.id,
            fullName: client.fullName,
            phoneE164: client.phoneE164,
            instagramHandle: client.instagramHandle ?? null,
            summary,
          });
        }
      }
      return results.toSorted((a, b) => {
        const diff = a.summary.remainingForReward - b.summary.remainingForReward;
        return diff !== 0 ? diff : b.summary.currentStamps - a.summary.currentStamps;
      });
    },

    async getInactiveClients(inactiveDays: number): Promise<InactiveClientRecord[]> {
      const supabase = getClient();
      const [clientsRes, bookingsRes, servicesRes] = await Promise.all([
        supabase.from('clients').select('*'),
        supabase.from('bookings').select('client_id, service_id, start_at, status'),
        supabase.from('services').select('id, name'),
      ]);

      const nowMs = clock.nowMs();
      const cutoffMs = nowMs - inactiveDays * 86_400_000;
      const clients = (clientsRes.data ?? []).map(mapClientRow);
      const serviceNameById = new Map<string, string>(
        (servicesRes.data ?? []).map((srv) => [srv.id, srv.name]),
      );
      const bookingsByClientId = new Map<
        string,
        Array<{ service_id: string; start_at: string; status: string }>
      >();
      for (const row of bookingsRes.data ?? []) {
        if (row.status === 'canceled' || row.status === 'no_show') continue;
        const list = bookingsByClientId.get(row.client_id) ?? [];
        list.push({
          service_id: row.service_id,
          start_at: row.start_at,
          status: row.status,
        });
        bookingsByClientId.set(row.client_id, list);
      }

      const inactive: InactiveClientRecord[] = [];
      for (const client of clients) {
        const clientBookings = bookingsByClientId.get(client.id) ?? [];
        const hasRecentOrUpcoming = clientBookings.some(
          (b) => new Date(b.start_at).getTime() >= cutoffMs,
        );
        if (hasRecentOrUpcoming) continue;

        let lastVisitMs: number | null = null;
        let lastServiceId: string | null = null;
        let totalVisits = 0;
        for (const b of clientBookings) {
          const startMs = new Date(b.start_at).getTime();
          if (b.status === 'completed' || (b.status === 'confirmed' && startMs <= nowMs)) {
            totalVisits += 1;
            if (lastVisitMs === null || startMs > lastVisitMs) {
              lastVisitMs = startMs;
              lastServiceId = b.service_id;
            }
          }
        }

        inactive.push({
          clientId: client.id,
          fullName: client.fullName,
          phoneE164: client.phoneE164,
          instagramHandle: client.instagramHandle ?? null,
          lastVisitAt: lastVisitMs !== null ? new Date(lastVisitMs).toISOString() : null,
          daysSinceLastVisit:
            lastVisitMs !== null ? Math.floor((nowMs - lastVisitMs) / 86_400_000) : null,
          totalVisits,
          lastServiceId,
          lastServiceName: lastServiceId ? (serviceNameById.get(lastServiceId) ?? null) : null,
        });
      }

      return inactive.toSorted((a, b) => {
        if (a.daysSinceLastVisit === null && b.daysSinceLastVisit === null) return 0;
        if (a.daysSinceLastVisit === null) return 1;
        if (b.daysSinceLastVisit === null) return -1;
        return b.daysSinceLastVisit - a.daysSinceLastVisit;
      });
    },

    async getClientArcoExport(clientId: string): Promise<ClientArcoExport | null> {
      const cleanId = clientId.trim();
      if (!cleanId) return null;
      const supabase = getClient();
      const [clientRes, bookingsRes, consentsRes, programsRes, stampsRes, settingsRes] =
        await Promise.all([
          supabase.from('clients').select('*').eq('id', cleanId).maybeSingle(),
          supabase.from('bookings').select('*').eq('client_id', cleanId),
          supabase.from('consents').select('*').eq('client_id', cleanId),
          supabase.from('loyalty_programs').select('*').eq('is_active', true).limit(1),
          supabase.from('loyalty_stamps').select('*').eq('client_id', cleanId),
          supabase
            .from('salon_settings')
            .select('privacy_policy_version')
            .eq('id', 'default')
            .maybeSingle(),
        ]);

      if (!clientRes.data) return null;

      const client = mapClientRow(clientRes.data);
      const bookingRows = bookingsRes.data ?? [];
      const bookingIds = bookingRows.map((row) => row.id);
      const activeProgramRow = (programsRes.data ?? [])[0] ?? null;
      const activeProgram = activeProgramRow ? mapLoyaltyProgramRow(activeProgramRow) : null;

      const [splitsRes, rewardServiceRes] = await Promise.all([
        bookingIds.length > 0
          ? supabase.from('payment_splits').select('*').in('booking_id', bookingIds)
          : Promise.resolve({ data: [] as Tables['payment_splits']['Row'][] }),
        activeProgram?.rewardServiceId
          ? supabase
              .from('services')
              .select('name')
              .eq('id', activeProgram.rewardServiceId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      const bookings = bookingRows.map((row) => ({
        id: row.id,
        bookingCode: row.booking_code,
        serviceId: row.service_id,
        extraServiceIds: Array.isArray(row.extra_service_ids)
          ? row.extra_service_ids.filter((id): id is string => typeof id === 'string')
          : [],
        staffId: row.staff_id,
        startAt: row.start_at,
        endAt: row.end_at,
        status: row.status,
        source: row.source,
        subtotalCents: row.subtotal_cents,
        discountCents: row.discount_cents,
        totalPriceCents: row.total_price_cents,
        depositAmountCents: row.deposit_amount_cents,
        clientNotes: row.client_notes,
        createdAt: row.created_at,
      }));
      const consents = (consentsRes.data ?? []).map(mapConsentRow);
      const stamps = (stampsRes.data ?? []).map(mapLoyaltyStampRow);
      const loyaltySummary = activeProgram
        ? PublicLoyaltySummarySchema.parse(
            computeClientLoyaltySummary(
              activeProgram,
              stamps,
              client.id,
              rewardServiceRes.data?.name ?? null,
            ),
          )
        : null;
      const paymentSplits = (splitsRes.data ?? []).map(mapPaymentSplitRow);

      return {
        exportedAt: clock.now().toISOString(),
        privacyPolicyVersion: settingsRes.data?.privacy_policy_version ?? '2026-11',
        client,
        bookings,
        consents,
        loyaltySummary,
        paymentSplits,
      };
    },

    async updateClientNotes(params: UpdateClientNotesInput): Promise<ClientProfile> {
      const supabase = getClient();
      const patch: Tables['clients']['Update'] = {
        updated_at: clock.now().toISOString(),
      };
      if (params.fullName !== undefined) {
        const trimmedName = params.fullName.trim();
        if (trimmedName.length < 2) {
          throw new PolicyError('INVALID_CLIENT_NAME', 'Escribe el nombre completo.');
        }
        patch.full_name = trimmedName;
      }
      if (params.phone !== undefined) {
        const normalizedPhone = normalizePhoneE164(params.phone);
        const digits = normalizedPhone.replace(/\D/g, '');
        if (!normalizedPhone.startsWith('+') || digits.length < 8 || digits.length > 15) {
          throw new PolicyError('INVALID_PHONE', 'Escribe un WhatsApp válido de 10 dígitos.');
        }
        const candidates = new Set<string>([normalizedPhone]);
        const mx10 = /^\+52(\d{10})$/.exec(normalizedPhone);
        if (mx10) candidates.add(`+521${mx10[1]}`);
        const mx11 = /^\+521(\d{10})$/.exec(normalizedPhone);
        if (mx11) candidates.add(`+52${mx11[1]}`);

        const dupRes = await supabase
          .from('clients')
          .select('id')
          .in('phone_e164', Array.from(candidates))
          .neq('id', params.clientId)
          .limit(1);
        if ((dupRes.data ?? []).length > 0) {
          throw new PolicyError(
            'CLIENT_EXISTS',
            'Ya existe otra clienta registrada con ese WhatsApp.',
          );
        }
        patch.phone_e164 = normalizedPhone;
      }
      if (params.notes !== undefined) patch.notes = params.notes;
      if (params.birthday !== undefined) patch.birthday = params.birthday;
      if (params.email !== undefined) patch.email = params.email;
      if (params.instagramHandle !== undefined) {
        patch.instagram_handle = normalizeInstagramHandle(params.instagramHandle) ?? null;
      }

      const { data, error } = await supabase
        .from('clients')
        .update(patch)
        .eq('id', params.clientId)
        .select('*')
        .single();
      if (error || !data) {
        if (error?.code === '23505') {
          throw new PolicyError(
            'CLIENT_EXISTS',
            'Ya existe otra clienta registrada con ese WhatsApp.',
          );
        }
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      return mapClientRow(data);
    },

    async deleteClientProfile(clientId: string): Promise<ClientProfile> {
      const cleanId = clientId.trim();
      if (!cleanId) {
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      const supabase = getClient();
      const [clientRes, bookingsRes, redemptionsRes, packagesRes] = await Promise.all([
        supabase.from('clients').select('*').eq('id', cleanId).maybeSingle(),
        supabase.from('bookings').select('id').eq('client_id', cleanId).limit(1),
        supabase.from('coupon_redemptions').select('id').eq('client_id', cleanId).limit(1),
        supabase.from('client_packages').select('id').eq('client_id', cleanId).limit(1),
      ]);
      if (!clientRes.data) {
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      if (
        (bookingsRes.data ?? []).length > 0 ||
        (redemptionsRes.data ?? []).length > 0 ||
        (packagesRes.data ?? []).length > 0
      ) {
        throw new PolicyError(
          'CLIENT_HAS_HISTORY',
          'No se puede eliminar esta clienta porque ya tiene citas o paquetes registrados.',
        );
      }
      const deletedRes = await supabase
        .from('clients')
        .delete()
        .eq('id', cleanId)
        .select('*')
        .maybeSingle();
      if (deletedRes.error) {
        if (deletedRes.error.code === '23503' || deletedRes.error.code === '23001') {
          throw new PolicyError(
            'CLIENT_HAS_HISTORY',
            'No se puede eliminar esta clienta porque ya tiene citas o paquetes registrados.',
          );
        }
        throw new PolicyError(
          'CLIENT_DELETE_FAILED',
          humanizeError(deletedRes.error.message, 'No se pudo eliminar la clienta.'),
        );
      }
      if (!deletedRes.data) {
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      return mapClientRow(deletedRes.data);
    },

    async addWaitlistEntry(
      input: Omit<WaitlistEntry, 'id' | 'status' | 'notifiedAt' | 'createdAt'>,
    ): Promise<WaitlistEntry> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('waitlist_entries')
        .insert({
          service_id: input.serviceId,
          preferred_staff_id: input.preferredStaffId,
          desired_date: input.desiredDate,
          preferred_window: input.preferredWindow,
          client_name: input.clientName,
          client_phone_e164: normalizePhoneE164(input.clientPhoneE164),
          client_email: input.clientEmail,
          notes: input.notes,
          status: 'waiting',
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'WAITLIST_CREATE_FAILED',
          humanizeError(error?.message, 'No se pudo registrar en lista de espera.'),
        );
      }
      return mapWaitlistRow(data);
    },

    async updateWaitlistStatus(
      id: string,
      status: WaitlistEntry['status'],
    ): Promise<WaitlistEntry> {
      const supabase = getClient();
      const patch: Tables['waitlist_entries']['Update'] = { status };
      if (status === 'notified') {
        patch.notified_at = clock.now().toISOString();
      }
      const { data, error } = await supabase
        .from('waitlist_entries')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError('WAITLIST_NOT_FOUND', 'Registro no encontrado.');
      }
      return mapWaitlistRow(data);
    },

    async submitBookingReview(params: SubmitReviewInput): Promise<BookingReview> {
      const supabase = getClient();
      const bookingRes = await supabase
        .from('bookings')
        .select('id, client_id, staff_id, status')
        .eq('manage_token', params.manageToken)
        .maybeSingle();
      if (!bookingRes.data) {
        throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
      }
      if (
        bookingRes.data.status === 'canceled' ||
        bookingRes.data.status === 'no_show'
      ) {
        throw new PolicyError(
          'BOOKING_REVIEW_NOT_ALLOWED',
          'No se puede calificar una cita cancelada o con inasistencia.',
        );
      }
      const existing = await supabase
        .from('booking_reviews')
        .select('id, clicked_google_review')
        .eq('booking_id', bookingRes.data.id)
        .maybeSingle();

      const query = existing.data
        ? supabase
            .from('booking_reviews')
            .update({
              rating: params.rating,
              comment: params.comment,
              clicked_google_review:
                existing.data.clicked_google_review || Boolean(params.clickedGoogleReview),
            })
            .eq('id', existing.data.id)
            .select('*')
            .single()
        : supabase
            .from('booking_reviews')
            .insert({
              booking_id: bookingRes.data.id,
              client_id: bookingRes.data.client_id,
              staff_id: bookingRes.data.staff_id,
              rating: params.rating,
              comment: params.comment,
              clicked_google_review: Boolean(params.clickedGoogleReview),
            })
            .select('*')
            .single();

      const { data, error } = await query;
      if (error || !data) {
        throw new PolicyError(
          'REVIEW_SAVE_FAILED',
          humanizeError(error?.message, 'No se pudo guardar tu reseña.'),
        );
      }
      return mapReviewRow(data);
    },

    async upsertCoupon(
      input: Omit<Coupon, 'id' | 'usedCount' | 'createdAt'> & { id?: string },
    ): Promise<Coupon> {
      const supabase = getClient();
      const normalizedCode = input.code.trim().toUpperCase();
      const duplicateRes = await supabase
        .from('coupons')
        .select('id')
        .eq('code', normalizedCode)
        .maybeSingle();
      if (duplicateRes.data && duplicateRes.data.id !== input.id) {
        throw new PolicyError(
          'COUPON_CODE_EXISTS',
          'Ya existe otro cupón o tarjeta con ese código.',
        );
      }

      const payload = {
        code: normalizedCode,
        kind: input.kind,
        discount_type: input.discountType,
        discount_value: input.discountValue,
        remaining_balance_cents:
          input.kind === 'gift_card'
            ? (input.remainingBalanceCents ?? input.discountValue)
            : null,
        max_uses: input.maxUses,
        min_subtotal_cents: input.minSubtotalCents,
        expires_at: input.expiresAt,
        recipient_name: input.recipientName,
        is_active: input.isActive,
      };
      const { data, error } = input.id
        ? await supabase
            .from('coupons')
            .update(payload)
            .eq('id', input.id)
            .select('*')
            .maybeSingle()
        : await supabase.from('coupons').insert(payload).select('*').single();

      if (error?.code === '23505') {
        throw new PolicyError(
          'COUPON_CODE_EXISTS',
          'Ya existe otro cupón o tarjeta con ese código.',
        );
      }
      if (!error && !data && input.id) {
        throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
      }
      if (error || !data) {
        throw new PolicyError(
          'COUPON_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el cupón.'),
        );
      }
      return mapCouponRow(data);
    },

    async deleteCoupon(id: string): Promise<Coupon> {
      const cleanId = id.trim();
      if (!cleanId) {
        throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
      }
      const supabase = getClient();
      const existingRes = await supabase
        .from('coupons')
        .select('*')
        .eq('id', cleanId)
        .maybeSingle();
      if (!existingRes.data) {
        throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
      }
      const { error: redemptionsError } = await supabase
        .from('coupon_redemptions')
        .delete()
        .eq('coupon_id', cleanId);
      if (redemptionsError) {
        throw new PolicyError(
          'COUPON_DELETE_FAILED',
          humanizeError(redemptionsError.message, 'No se pudieron limpiar los canjes del cupón.'),
        );
      }
      const { error: deleteError } = await supabase
        .from('coupons')
        .delete()
        .eq('id', cleanId);
      if (deleteError) {
        throw new PolicyError(
          'COUPON_DELETE_FAILED',
          humanizeError(deleteError.message, 'No se pudo eliminar el cupón.'),
        );
      }
      return mapCouponRow(existingRes.data);
    },

    async adjustInventoryItem(
      params: AdjustInventoryInput,
    ): Promise<InventoryItem> {
      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      if (params.newItem) {
        const { data, error } = await supabase
          .from('inventory_items')
          .insert({
            sku: params.newItem.sku || null,
            name: params.newItem.name,
            category: params.newItem.category,
            unit: params.newItem.unit,
            stock_quantity: params.newItem.stockQuantity,
            min_stock_alert: params.newItem.minStockAlert,
            cost_cents: params.newItem.costCents,
            retail_price_cents: params.newItem.retailPriceCents,
            is_for_retail: params.newItem.isForRetail,
            is_active: params.newItem.isActive,
            updated_at: nowIso,
          })
          .select('*')
          .single();
        if (error || !data) {
          throw new PolicyError(
            'INVENTORY_CREATE_FAILED',
            'No se pudo crear el producto.',
          );
        }
        return mapInventoryItemRow(data);
      }

      if (params.updateItem) {
        const patch = params.updateItem;
        const existingItemRes = await supabase
          .from('inventory_items')
          .select('id')
          .eq('id', patch.id)
          .maybeSingle();
        if (!existingItemRes.data) {
          throw new PolicyError('ITEM_NOT_FOUND', 'Producto no encontrado.');
        }
        const updatedItemRes = await supabase
          .from('inventory_items')
          .update({
            name: patch.name,
            category: patch.category,
            unit: patch.unit,
            min_stock_alert: patch.minStockAlert,
            cost_cents: patch.costCents,
            retail_price_cents: patch.retailPriceCents,
            is_for_retail: patch.isForRetail,
            updated_at: nowIso,
            ...(patch.sku !== undefined ? { sku: patch.sku || null } : {}),
            ...(patch.isActive !== undefined ? { is_active: patch.isActive } : {}),
          })
          .eq('id', patch.id)
          .select('*')
          .single();
        if (updatedItemRes.error || !updatedItemRes.data) {
          throw new PolicyError(
            'INVENTORY_UPDATE_FAILED',
            'No se pudieron guardar los cambios del producto.',
          );
        }
        return mapInventoryItemRow(updatedItemRes.data);
      }

      if (!params.itemId) {
        throw new PolicyError('ITEM_NOT_FOUND', 'Producto no encontrado.');
      }
      const existingRes = await supabase
        .from('inventory_items')
        .select('*')
        .eq('id', params.itemId)
        .maybeSingle();
      if (!existingRes.data) {
        throw new PolicyError('ITEM_NOT_FOUND', 'Producto no encontrado.');
      }

      const delta = params.delta ?? 0;
      const nextStock = Math.max(
        0,
        Number((Number(existingRes.data.stock_quantity) + delta).toFixed(2)),
      );
      const updatedRes = await supabase
        .from('inventory_items')
        .update({ stock_quantity: nextStock, updated_at: nowIso })
        .eq('id', params.itemId)
        .select('*')
        .single();
      if (updatedRes.error || !updatedRes.data) {
        throw new PolicyError(
          'INVENTORY_UPDATE_FAILED',
          humanizeError(updatedRes.error?.message, 'No se pudo ajustar el inventario.'),
        );
      }

      await supabase.from('inventory_movements').insert({
        item_id: params.itemId,
        delta,
        reason: params.reason ?? 'adjustment',
        notes: params.notes ?? '',
        booking_id: null,
        created_by: params.createdBy ?? 'Admin',
      });

      if (
        params.reason === 'retail_sale' &&
        delta < 0 &&
        existingRes.data.retail_price_cents > 0
      ) {
        const settings = await getSalonSettings();
        const retailCommissionPct = resolveCajaConfig(
          settings.landingContent,
        ).retailCommissionPercent;
        const qty = Math.abs(delta);
        const amountCents = Math.round(existingRes.data.retail_price_cents * qty);
        await supabase.from('cash_register_entries').insert({
          booking_id: null,
          staff_id: params.staffId ?? null,
          entry_type: 'product_sale',
          description: `Venta producto: ${existingRes.data.name} (x${qty})`,
          amount_cents: amountCents,
          tip_cents: 0,
          commission_cents: Math.round((amountCents * retailCommissionPct) / 100),
          payment_method: params.paymentMethod ?? 'cash',
          occurred_at: nowIso,
          recorded_by: params.createdBy ?? 'Admin',
        });
      }

      return mapInventoryItemRow(updatedRes.data);
    },

    async addCashEntry(
      input: Omit<CashRegisterEntry, 'id' | 'occurredAt'>,
    ): Promise<CashRegisterEntry> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('cash_register_entries')
        .insert({
          booking_id: input.bookingId,
          staff_id: input.staffId,
          entry_type: input.entryType,
          description: input.description,
          amount_cents: input.amountCents,
          tip_cents: input.tipCents,
          commission_cents: input.commissionCents,
          payment_method: input.paymentMethod,
          occurred_at: clock.now().toISOString(),
          recorded_by: input.recordedBy,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'CASH_ENTRY_FAILED',
          humanizeError(error?.message, 'No se pudo registrar en caja.'),
        );
      }
      return mapCashEntryRow(data);
    },

    async updateCashEntry(
      id: string,
      patch: UpdateCashEntryInput,
    ): Promise<CashRegisterEntry> {
      const cleanId = id.trim();
      if (!cleanId) {
        throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
      }
      const supabase = getClient();
      const existingRes = await supabase
        .from('cash_register_entries')
        .select('*')
        .eq('id', cleanId)
        .maybeSingle();
      if (!existingRes.data) {
        throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
      }
      if (existingRes.data.booking_id !== null) {
        throw new PolicyError(
          'BOOKING_LINKED_ENTRY_IMMUTABLE',
          'Los cobros vinculados a una cita no se pueden editar ni eliminar manualmente.',
        );
      }

      const dbPatch: Tables['cash_register_entries']['Update'] = {};
      if (patch.staffId !== undefined) dbPatch.staff_id = patch.staffId;
      if (patch.entryType !== undefined) dbPatch.entry_type = patch.entryType;
      if (patch.description !== undefined) dbPatch.description = patch.description.trim();
      if (patch.amountCents !== undefined) dbPatch.amount_cents = patch.amountCents;
      if (patch.tipCents !== undefined) dbPatch.tip_cents = patch.tipCents;
      if (patch.commissionCents !== undefined) {
        dbPatch.commission_cents = patch.commissionCents;
      }
      if (patch.paymentMethod !== undefined) dbPatch.payment_method = patch.paymentMethod;

      const { data, error } = await supabase
        .from('cash_register_entries')
        .update(dbPatch)
        .eq('id', cleanId)
        .is('booking_id', null)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'CASH_ENTRY_UPDATE_FAILED',
          humanizeError(error?.message, 'No se pudo actualizar el movimiento de caja.'),
        );
      }
      return mapCashEntryRow(data);
    },

    async deleteCashEntry(id: string): Promise<CashRegisterEntry> {
      const cleanId = id.trim();
      if (!cleanId) {
        throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
      }
      const supabase = getClient();
      const existingRes = await supabase
        .from('cash_register_entries')
        .select('*')
        .eq('id', cleanId)
        .maybeSingle();
      if (!existingRes.data) {
        throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
      }
      if (existingRes.data.booking_id !== null) {
        throw new PolicyError(
          'BOOKING_LINKED_ENTRY_IMMUTABLE',
          'Los cobros vinculados a una cita no se pueden editar ni eliminar manualmente.',
        );
      }

      const { error } = await supabase
        .from('cash_register_entries')
        .delete()
        .eq('id', cleanId)
        .is('booking_id', null);
      if (error) {
        throw new PolicyError(
          'CASH_ENTRY_DELETE_FAILED',
          humanizeError(error.message, 'No se pudo eliminar el movimiento de caja.'),
        );
      }
      return mapCashEntryRow(existingRes.data);
    },

    async updateWorkflow(
      id: string,
      patch: Partial<NotificationWorkflow>,
    ): Promise<NotificationWorkflow> {
      const supabase = getClient();
      const dbPatch: Tables['notification_workflows']['Update'] = {
        updated_at: clock.now().toISOString(),
      };
      if (patch.name !== undefined) dbPatch.name = patch.name;
      if (patch.triggerEvent !== undefined) dbPatch.trigger_event = patch.triggerEvent;
      if (patch.offsetMinutes !== undefined) dbPatch.offset_minutes = patch.offsetMinutes;
      if (patch.channels !== undefined) dbPatch.channels = patch.channels;
      if (patch.isEnabled !== undefined) dbPatch.is_enabled = patch.isEnabled;
      if (patch.subjectTemplate !== undefined) {
        dbPatch.subject_template = patch.subjectTemplate;
      }
      if (patch.messageTemplate !== undefined) {
        dbPatch.message_template = patch.messageTemplate;
      }

      const { data, error } = await supabase
        .from('notification_workflows')
        .update(dbPatch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError('WORKFLOW_NOT_FOUND', 'Recordatorio automático no encontrado.');
      }
      return mapWorkflowRow(data);
    },

    async updateCalendarConnection(
      staffId: string,
      patch: Partial<CalendarConnection>,
    ): Promise<CalendarConnection> {
      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      const existing = await supabase
        .from('calendar_connections')
        .select('id')
        .eq('staff_id', staffId)
        .maybeSingle();

      const dbPatch: Tables['calendar_connections']['Update'] = {
        last_synced_at: nowIso,
        updated_at: nowIso,
      };
      if (patch.accountEmail !== undefined) dbPatch.account_email = patch.accountEmail;
      if (patch.destinationCalendarId !== undefined) {
        dbPatch.destination_calendar_id = patch.destinationCalendarId;
      }
      if (patch.conflictCalendarIds !== undefined) {
        dbPatch.conflict_calendar_ids = patch.conflictCalendarIds;
      }
      if (patch.availableCalendars !== undefined) {
        dbPatch.available_calendars = patch.availableCalendars;
      }
      if (patch.externalBusyBlocks !== undefined) {
        dbPatch.external_busy_blocks = patch.externalBusyBlocks;
      }
      if (patch.isConnected !== undefined) dbPatch.is_connected = patch.isConnected;
      if (patch.accessTokenEncrypted !== undefined) {
        dbPatch.access_token_encrypted = patch.accessTokenEncrypted;
      }
      if (patch.refreshTokenEncrypted !== undefined) {
        dbPatch.refresh_token_encrypted = patch.refreshTokenEncrypted;
      }
      if (patch.tokenExpiresAt !== undefined) {
        dbPatch.token_expires_at = patch.tokenExpiresAt;
      }
      if (patch.watchChannelId !== undefined) {
        dbPatch.watch_channel_id = patch.watchChannelId;
      }
      if (patch.watchResourceId !== undefined) {
        dbPatch.watch_resource_id = patch.watchResourceId;
      }
      if (patch.watchExpiration !== undefined) {
        dbPatch.watch_expiration = patch.watchExpiration;
      }

      const query = existing.data
        ? supabase
            .from('calendar_connections')
            .update(dbPatch)
            .eq('staff_id', staffId)
            .select('*')
            .single()
        : supabase
            .from('calendar_connections')
            .insert({
              staff_id: staffId,
              account_email: patch.accountEmail ?? 'calendario@nails.studio',
              destination_calendar_id: patch.destinationCalendarId ?? 'primary',
              conflict_calendar_ids: patch.conflictCalendarIds ?? ['primary'],
              is_connected: patch.isConnected ?? false,
              access_token_encrypted: patch.accessTokenEncrypted ?? null,
              refresh_token_encrypted: patch.refreshTokenEncrypted ?? null,
              token_expires_at: patch.tokenExpiresAt ?? null,
              watch_channel_id: patch.watchChannelId ?? null,
              watch_resource_id: patch.watchResourceId ?? null,
              watch_expiration: patch.watchExpiration ?? null,
              last_synced_at: nowIso,
              updated_at: nowIso,
            })
            .select('*')
            .single();

      const { data, error } = await query;
      if (error || !data) {
        throw new PolicyError(
          'CALENDAR_UPDATE_FAILED',
          humanizeError(error?.message, 'No se pudo actualizar la conexión con Google Calendar.'),
        );
      }
      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'schedule_changed',
        payload: { staffId },
      });
      return mapCalendarConnectionRow(data);
    },

    async upsertGalleryItem(
      input: Omit<GalleryItem, 'id' | 'displayOrder'> & { id?: string },
    ): Promise<GalleryItem> {
      const supabase = getClient();
      const payload = {
        title: input.title,
        caption: input.caption,
        category: input.category,
        image_url: input.imageUrl,
        service_id: input.serviceId,
        is_featured: input.isFeatured,
      };
      const query = input.id
        ? supabase
            .from('gallery_items')
            .update(payload)
            .eq('id', input.id)
            .select('*')
            .single()
        : supabase.from('gallery_items').insert(payload).select('*').single();

      const { data, error } = await query;
      if (error || !data) {
        throw new PolicyError(
          'GALLERY_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar la foto en la galería.'),
        );
      }
      return mapGalleryRow(data);
    },

    async deleteGalleryItem(id: string): Promise<void> {
      const supabase = getClient();
      await supabase.from('gallery_items').delete().eq('id', id);
    },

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

    async upsertRecurringBlock(
      input: Omit<RecurringBlock, 'id'> & { id?: string },
    ): Promise<RecurringBlock> {
      const supabase = getClient();
      const payload = {
        staff_id: input.staffId,
        reason: input.reason,
        frequency: input.frequency,
        weekdays: input.weekdays,
        day_of_month: input.dayOfMonth,
        start_time: input.startTime,
        end_time: input.endTime,
        until_date: input.untilDate,
        is_active: input.isActive,
      };
      const query = input.id
        ? supabase
            .from('recurring_blocks')
            .update(payload)
            .eq('id', input.id)
            .select('*')
            .single()
        : supabase.from('recurring_blocks').insert(payload).select('*').single();

      const { data, error } = await query;
      if (error || !data) {
        throw new PolicyError(
          'RECURRING_BLOCK_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el bloqueo recurrente.'),
        );
      }
      await dispatchOutboxEvent({
        type: 'Realtime',
        eventType: 'schedule_changed',
        payload: { staffId: input.staffId },
      });
      return mapRecurringBlockRow(data);
    },

    async deleteRecurringBlock(id: string): Promise<void> {
      const supabase = getClient();
      await supabase.from('recurring_blocks').delete().eq('id', id);
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'schedule_changed' });
    },

    async upsertLoyaltyProgram(
      patch: Partial<LoyaltyProgram>,
    ): Promise<LoyaltyProgram> {
      const supabase = getClient();
      const existingQuery = patch.id
        ? supabase.from('loyalty_programs').select('*').eq('id', patch.id).maybeSingle()
        : supabase
            .from('loyalty_programs')
            .select('*')
            .order('is_active', { ascending: false })
            .limit(1)
            .maybeSingle();
      const existingRes = await existingQuery;
      const existing = existingRes.data ? mapLoyaltyProgramRow(existingRes.data) : null;

      const payload = {
        is_active: patch.isActive ?? existing?.isActive ?? true,
        name: patch.name ?? existing?.name ?? 'Tarjeta de Sellos',
        stamps_required: patch.stampsRequired ?? existing?.stampsRequired ?? 8,
        reward_type: patch.rewardType ?? existing?.rewardType ?? 'percent_discount',
        reward_service_id:
          patch.rewardServiceId !== undefined
            ? patch.rewardServiceId
            : (existing?.rewardServiceId ?? null),
        discount_percent: patch.discountPercent ?? existing?.discountPercent ?? 50,
        max_discount_cents: patch.maxDiscountCents ?? existing?.maxDiscountCents ?? 25000,
        valid_days: patch.validDays ?? existing?.validDays ?? 90,
      };
      const targetId = patch.id ?? existing?.id;
      const query = targetId
        ? supabase
            .from('loyalty_programs')
            .update(payload)
            .eq('id', targetId)
            .select('*')
            .single()
        : supabase.from('loyalty_programs').insert(payload).select('*').single();

      const { data, error } = await query;
      if (error || !data) {
        throw new PolicyError(
          'LOYALTY_PROGRAM_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el programa de lealtad.'),
        );
      }
      return mapLoyaltyProgramRow(data);
    },

    async awardLoyaltyStamp(params: AwardLoyaltyStampInput): Promise<LoyaltyStamp> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('loyalty_stamps')
        .insert({
          client_id: params.clientId,
          booking_id: params.bookingId,
          program_id: params.programId,
          stamped_date: params.stampedDate,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          error?.code === '23505' ? 'STAMP_ALREADY_AWARDED' : 'LOYALTY_STAMP_FAILED',
          error?.code === '23505'
            ? 'La clienta ya recibió su sello del día.'
            : humanizeError(error?.message, 'No se pudo registrar el sello de lealtad.'),
        );
      }
      return mapLoyaltyStampRow(data);
    },

    async recordConsent(params: RecordConsentInput): Promise<ConsentRecord> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('consents')
        .insert({
          client_id: params.clientId,
          booking_id: params.bookingId ?? null,
          policy_version: params.policyVersion,
          accepted_at: clock.now().toISOString(),
          marketing_opt_in: Boolean(params.marketingOptIn),
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'CONSENT_RECORD_FAILED',
          humanizeError(error?.message, 'No se pudo registrar el consentimiento de privacidad.'),
        );
      }
      return mapConsentRow(data);
    },

    async writeAuditLog(params: WriteAuditLogInput): Promise<AuditLogEntry> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('audit_logs')
        .insert({
          actor_id: params.actorId,
          actor_email: params.actorEmail,
          actor_role: params.actorRole,
          action: params.action,
          entity_type: params.entityType,
          entity_id: params.entityId,
          metadata: params.metadata ?? {},
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'AUDIT_LOG_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el historial del cambio.'),
        );
      }
      return mapAuditLogRow(data);
    },

    async listAuditLogsForEntity(params): Promise<AuditLogEntry[]> {
      const supabase = getClient();
      const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('entity_type', params.entityType)
        .eq('entity_id', params.entityId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) {
        throw new PolicyError(
          'AUDIT_LOG_READ_FAILED',
          humanizeError(error.message, 'No se pudo leer el historial de la cita.'),
        );
      }
      return (data ?? []).map(mapAuditLogRow);
    },

    registerMediaAsset: registerMediaAssetInternal,

    async getMediaAccessOwner(rawStoragePath: string): Promise<MediaAccessOwner | null> {
      const supabase = getClient();
      const storagePath = normalizeMediaStoragePath(rawStoragePath);
      if (!storagePath) return null;

      const mediaRes = await supabase
        .from('media_assets')
        .select('*')
        .eq('storage_path', storagePath)
        .maybeSingle();

      if (mediaRes.data) {
        const asset = mediaRes.data;
        let bookingRow: {
          id: string;
          staff_id: string;
          client_id: string;
          manage_token: string;
        } | null = null;

        if (asset.booking_id) {
          const bookingRes = await supabase
            .from('bookings')
            .select('id, staff_id, client_id, manage_token')
            .eq('id', asset.booking_id)
            .maybeSingle();
          bookingRow = bookingRes.data ?? null;
        }

        const effectiveClientId = asset.client_id ?? bookingRow?.client_id ?? null;
        let clientPhoneE164: string | null = null;
        if (effectiveClientId) {
          const clientRes = await supabase
            .from('clients')
            .select('phone_e164')
            .eq('id', effectiveClientId)
            .maybeSingle();
          clientPhoneE164 = clientRes.data?.phone_e164 ?? null;
        }

        return {
          storagePath,
          folder: asset.folder,
          bookingId: bookingRow?.id ?? asset.booking_id,
          staffId: bookingRow?.staff_id ?? null,
          manageToken: bookingRow?.manage_token ?? null,
          clientPhoneE164,
        };
      }

      const apiMediaPath = `/api/media/${storagePath}`;
      const [proofMatch, inspoMatch, resultMatch] = await Promise.all([
        supabase
          .from('bookings')
          .select('id, staff_id, client_id, manage_token')
          .in('payment_proof_url', [storagePath, apiMediaPath])
          .limit(1)
          .maybeSingle(),
        supabase
          .from('bookings')
          .select('id, staff_id, client_id, manage_token')
          .in('inspo_photo_url', [storagePath, apiMediaPath])
          .limit(1)
          .maybeSingle(),
        supabase
          .from('bookings')
          .select('id, staff_id, client_id, manage_token')
          .in('result_photo_url', [storagePath, apiMediaPath])
          .limit(1)
          .maybeSingle(),
      ]);

      const booking = proofMatch.data ?? inspoMatch.data ?? resultMatch.data ?? null;
      if (!booking) return null;

      const clientRes = await supabase
        .from('clients')
        .select('phone_e164')
        .eq('id', booking.client_id)
        .maybeSingle();

      const folder: MediaAssetFolder =
        inferMediaFolder(storagePath) ??
        (inspoMatch.data || resultMatch.data ? 'inspo' : 'proofs');

      return {
        storagePath,
        folder,
        bookingId: booking.id,
        staffId: booking.staff_id,
        manageToken: booking.manage_token,
        clientPhoneE164: clientRes.data?.phone_e164 ?? null,
      };
    },

    async listMediaAssetsForRetention(): Promise<MediaAssetRecord[]> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('media_assets')
        .select('*')
        .is('purged_at', null)
        .order('created_at', { ascending: true });
      if (error || !data) {
        return [];
      }
      return data.map(mapMediaAssetRow);
    },

    async markMediaRetentionWarned(
      id: string,
      stage: '30d' | '7d',
      atIso = clock.now().toISOString(),
    ): Promise<MediaAssetRecord | null> {
      const supabase = getClient();
      const existingRes = await supabase
        .from('media_assets')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!existingRes.data || existingRes.data.purged_at !== null) {
        return null;
      }

      const existing = existingRes.data;
      if (stage === '30d' && existing.retention_warned_30d_at !== null) {
        return mapMediaAssetRow(existing);
      }
      if (stage === '7d' && existing.retention_warned_7d_at !== null) {
        return mapMediaAssetRow(existing);
      }

      const updatePatch: Tables['media_assets']['Update'] =
        stage === '30d'
          ? { retention_warned_30d_at: atIso }
          : { retention_warned_7d_at: atIso };

      const colToGuard =
        stage === '30d' ? 'retention_warned_30d_at' : 'retention_warned_7d_at';

      const updated = await supabase
        .from('media_assets')
        .update(updatePatch)
        .eq('id', id)
        .is(colToGuard, null)
        .is('purged_at', null)
        .select('*')
        .maybeSingle();

      if (!updated.data) {
        const refreshed = await supabase
          .from('media_assets')
          .select('*')
          .eq('id', id)
          .maybeSingle();
        return refreshed.data ? mapMediaAssetRow(refreshed.data) : null;
      }

      await supabase.from('audit_logs').insert({
        actor_id: 'system-retention-cron',
        actor_email: 'cron@laikonanails.mx',
        actor_role: 'owner',
        action: 'media_retention_warned',
        entity_type: 'media_asset',
        entity_id: updated.data.id,
        metadata: {
          stage,
          storagePath: updated.data.storage_path,
          folder: updated.data.folder,
          bookingId: updated.data.booking_id,
        },
      });

      return mapMediaAssetRow(updated.data);
    },

    async markMediaAssetPurged(
      id: string,
      atIso = clock.now().toISOString(),
    ): Promise<MediaAssetRecord | null> {
      const supabase = getClient();
      const existingRes = await supabase
        .from('media_assets')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!existingRes.data) {
        return null;
      }
      if (existingRes.data.purged_at !== null) {
        return mapMediaAssetRow(existingRes.data);
      }

      const updated = await supabase
        .from('media_assets')
        .update({ purged_at: atIso })
        .eq('id', id)
        .is('purged_at', null)
        .select('*')
        .maybeSingle();

      if (!updated.data) {
        const refreshed = await supabase
          .from('media_assets')
          .select('*')
          .eq('id', id)
          .maybeSingle();
        return refreshed.data ? mapMediaAssetRow(refreshed.data) : null;
      }

      const asset = updated.data;
      const apiMediaPath = `/api/media/${asset.storage_path}`;

      if (asset.folder === 'proofs') {
        await supabase
          .from('bookings')
          .update({ payment_proof_url: null, updated_at: atIso })
          .in('payment_proof_url', [asset.storage_path, apiMediaPath]);
      } else if (asset.folder === 'inspo') {
        await Promise.all([
          supabase
            .from('bookings')
            .update({ inspo_photo_url: null, updated_at: atIso })
            .in('inspo_photo_url', [asset.storage_path, apiMediaPath]),
          supabase
            .from('bookings')
            .update({ result_photo_url: null, updated_at: atIso })
            .in('result_photo_url', [asset.storage_path, apiMediaPath]),
        ]);
      }

      await supabase.from('audit_logs').insert({
        actor_id: 'system-retention-cron',
        actor_email: 'cron@laikonanails.mx',
        actor_role: 'owner',
        action: 'media_retention_purged',
        entity_type: 'media_asset',
        entity_id: asset.id,
        metadata: {
          storagePath: asset.storage_path,
          folder: asset.folder,
          bookingId: asset.booking_id,
        },
      });

      return mapMediaAssetRow(asset);
    },

    async getWhatsAppTemplates(): Promise<WhatsAppTemplateConfig[]> {
      const supabase = getClient();
      const { data } = await supabase.from('whatsapp_templates').select('*');
      const mapped = (data ?? [])
        .map(mapWhatsAppTemplateRow)
        .filter((tpl): tpl is WhatsAppTemplateConfig => tpl !== null);
      const defaults = createDefaultWhatsAppTemplates(clock.now().toISOString());
      const byTrigger = new Map<WhatsAppTemplateTriggerKey, WhatsAppTemplateConfig>();
      for (const tpl of defaults) {
        byTrigger.set(tpl.triggerKey, tpl);
      }
      for (const tpl of mapped) {
        byTrigger.set(tpl.triggerKey, tpl);
      }
      const overrides = getWhatsAppTemplateNameOverrides();
      return Array.from(byTrigger.values()).map((tpl) => ({
        ...tpl,
        templateName: overrides[tpl.triggerKey] ?? tpl.templateName,
      }));
    },

    async updateWhatsAppTemplate(
      triggerKey: WhatsAppTemplateTriggerKey,
      patch: { templateName?: string; isActive?: boolean },
    ): Promise<WhatsAppTemplateConfig> {
      const supabase = getClient();
      const spec = getOfficialWhatsAppTemplateSpec(triggerKey);
      const nowIso = clock.now().toISOString();
      const { data: existing } = await supabase
        .from('whatsapp_templates')
        .select('*')
        .eq('trigger_key', triggerKey)
        .maybeSingle();

      const nextName =
        patch.templateName !== undefined
          ? sanitizeWhatsAppTemplateName(patch.templateName, triggerKey)
          : existing?.template_name ?? spec.defaultTemplateName;
      const nextActive =
        patch.isActive !== undefined ? patch.isActive : existing?.is_active ?? true;

      const { data, error } = await supabase
        .from('whatsapp_templates')
        .upsert(
          {
            ...(existing?.id ? { id: existing.id } : {}),
            trigger_key: triggerKey,
            template_name: nextName,
            category: existing?.category ?? spec.category,
            language_code: existing?.language_code ?? spec.languageCode,
            is_active: nextActive,
            updated_at: nowIso,
          },
          { onConflict: 'trigger_key' },
        )
        .select('*')
        .single();

      if (error || !data) {
        throw new PolicyError(
          'WHATSAPP_TEMPLATE_UPDATE_FAILED',
          humanizeError(
            error?.message,
            'No se pudo actualizar el mensaje preaprobado de WhatsApp.',
          ),
        );
      }

      const mapped = mapWhatsAppTemplateRow(data);
      if (!mapped) {
        throw new PolicyError(
          'WHATSAPP_TEMPLATE_UPDATE_FAILED',
          'El mensaje preaprobado de WhatsApp no es válido.',
        );
      }
      return mapped;
    },

    async updateNotificationDeliveryByProviderId(
      providerMessageId: string,
      status: 'sent' | 'failed',
      errorMessage: string | null = null,
    ): Promise<boolean> {
      const cleanId = providerMessageId.trim();
      if (!cleanId) return false;
      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      const { data, error } = await supabase
        .from('scheduled_notifications')
        .update({
          status,
          delivery_status: status === 'sent' ? 'sent' : 'failed',
          error_message: errorMessage,
          ...(status === 'sent' ? { sent_at: nowIso } : {}),
        })
        .eq('provider_message_id', cleanId)
        .select('id');
      return !error && Boolean(data && data.length > 0);
    },

    async getWhatsAppMonthlyUsage(
      monthKey?: string,
    ): Promise<WhatsAppMonthlyUsageSummary> {
      const supabase = getClient();
      const { targetMonthKey, quotaLimit } = await resolveQuotaAndMonth(monthKey);
      const { data } = await supabase
        .from('whatsapp_monthly_usage')
        .select('*')
        .eq('month_key', targetMonthKey)
        .maybeSingle();

      return buildWhatsAppUsageSummary({
        monthKey: targetMonthKey,
        sentCount: data?.sent_count ?? 0,
        quotaLimit: data?.quota_limit ?? quotaLimit,
        warned80At: data?.warned_80_at ?? null,
        warned100At: data?.warned_100_at ?? null,
      });
    },

    async incrementWhatsAppMonthlyUsage(
      monthKey?: string,
      count = 1,
    ): Promise<WhatsAppMonthlyUsageSummary> {
      const supabase = getClient();
      const { targetMonthKey, quotaLimit } = await resolveQuotaAndMonth(monthKey);
      const increment = Math.max(0, Math.floor(count));

      const { data, error } = await supabase.rpc('increment_whatsapp_usage', {
        p_month_key: targetMonthKey,
        p_quota_limit: quotaLimit,
        p_increment: increment,
      });
      if (error) {
        throw new PolicyError(
          'WHATSAPP_USAGE_INCREMENT_FAILED',
          humanizeError(error.message, 'No se pudo actualizar el contador mensual de WhatsApp.'),
        );
      }

      const row = Array.isArray(data) ? data[0] : data;
      if (!row) {
        return buildWhatsAppUsageSummary({
          monthKey: targetMonthKey,
          sentCount: increment,
          quotaLimit,
          warned80At: null,
          warned100At: null,
        });
      }

      return buildWhatsAppUsageSummary({
        monthKey: row.month_key,
        sentCount: row.sent_count,
        quotaLimit: row.quota_limit,
        warned80At: row.warned_80_at,
        warned100At: row.warned_100_at,
      });
    },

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

    async listWhatsAppThreads(
      params?: ListWhatsAppThreadsParams,
    ): Promise<{ threads: WhatsAppThreadSummaryDTO[]; summary: WhatsAppInboxSummaryDTO }> {
      const supabase = getClient();
      const nowMs = params?.nowMs ?? clock.nowMs();
      const role = params?.role;
      const staffMemberId = params?.staffMemberId ?? null;
      const isSpecialist = role === 'specialist';

      const [threadsRes, servicesRes, staffRes, notifsRes] = await Promise.all([
        supabase
          .from('whatsapp_threads')
          .select('*')
          .eq('is_archived', false)
          .order('last_message_at', { ascending: false, nullsFirst: false })
          .limit(150),
        supabase.from('services').select('id, name'),
        supabase.from('staff_members').select('id, name'),
        supabase
          .from('scheduled_notifications')
          .select('id, booking_id, client_id, status')
          .in('status', ['pending', 'failed'])
          .limit(500),
      ]);

      const threads = (threadsRes.data ?? []).map(mapWhatsAppThreadRow);
      const threadIds = threads.map((t) => t.id);
      const threadClientIds = Array.from(
        new Set(
          threads
            .map((t) => t.clientId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const unlinkedPhoneVariants = Array.from(
        new Set(
          threads
            .filter((t) => !t.clientId)
            .flatMap((t) => {
              const canonical =
                canonicalizeWhatsAppPhoneE164(t.phoneE164) ||
                normalizePhoneE164(t.phoneE164);
              return canonical ? phoneLookupVariants(canonical) : [];
            }),
        ),
      );

      type ProjectedThreadClientRow = {
        id: string;
        full_name: string;
        phone_e164: string;
        email: string | null;
        instagram_handle?: string | null;
      };

      const [messagesRes, clientsByIdRes, clientsByPhoneRes] = await Promise.all([
        threadIds.length > 0
          ? supabase
              .from('whatsapp_messages')
              .select('thread_id, delivery_status, sender_kind, created_at')
              .in('thread_id', threadIds)
              .order('created_at', { ascending: false })
              .limit(Math.min(1000, threadIds.length * 4))
          : Promise.resolve({
              data: [] as Array<{
                thread_id: string;
                delivery_status: WhatsAppMessage['deliveryStatus'];
                sender_kind: WhatsAppMessage['senderKind'];
                created_at: string;
              }>,
            }),
        threadClientIds.length > 0
          ? supabase
              .from('clients')
              .select('id, full_name, phone_e164, email, instagram_handle')
              .in('id', threadClientIds)
          : Promise.resolve({ data: [] as ProjectedThreadClientRow[] }),
        unlinkedPhoneVariants.length > 0
          ? supabase
              .from('clients')
              .select('id, full_name, phone_e164, email, instagram_handle')
              .in('phone_e164', unlinkedPhoneVariants)
          : Promise.resolve({ data: [] as ProjectedThreadClientRow[] }),
      ]);

      const clientRowById = new Map<string, ProjectedThreadClientRow>();
      for (const row of [...(clientsByIdRes.data ?? []), ...(clientsByPhoneRes.data ?? [])]) {
        clientRowById.set(row.id, row);
      }
      const clients = Array.from(clientRowById.values()).map((row) => ({
        id: row.id,
        fullName: row.full_name,
        phoneE164: row.phone_e164,
        email: row.email,
        instagramHandle: row.instagram_handle ?? null,
      }));

      const allReferencedClientIds = Array.from(
        new Set([...threadClientIds, ...clients.map((c) => c.id)]),
      );
      const notifBookingIds = Array.from(
        new Set(
          (notifsRes.data ?? [])
            .map((n) => n.booking_id)
            .filter((id): id is string => Boolean(id)),
        ),
      );

      type ProjectedThreadBookingRow = {
        id: string;
        booking_code: string;
        client_id: string;
        service_id: string;
        staff_id: string;
        start_at: string;
        end_at: string;
        status: Booking['status'];
        attendance_status?: Booking['attendanceStatus'];
        total_price_cents: number;
        deposit_amount_cents: number;
        manage_token: string;
      };

      const bookingColumns =
        'id, booking_code, client_id, service_id, staff_id, start_at, end_at, status, attendance_status, total_price_cents, deposit_amount_cents, manage_token';
      const bookingQueries: Array<PromiseLike<{ data: ProjectedThreadBookingRow[] | null }>> = [];
      if (allReferencedClientIds.length > 0) {
        bookingQueries.push(
          supabase
            .from('bookings')
            .select(bookingColumns)
            .in('client_id', allReferencedClientIds),
        );
      }
      if (isSpecialist && staffMemberId && notifBookingIds.length > 0) {
        bookingQueries.push(
          supabase
            .from('bookings')
            .select(bookingColumns)
            .eq('staff_id', staffMemberId)
            .in('id', notifBookingIds),
        );
      }
      const bookingQueryResults = await Promise.all(bookingQueries);
      const bookingRowById = new Map<string, ProjectedThreadBookingRow>();
      for (const res of bookingQueryResults) {
        for (const row of res.data ?? []) {
          bookingRowById.set(row.id, row);
        }
      }

      const bookings = Array.from(bookingRowById.values()).map((row) => ({
        id: row.id,
        bookingCode: row.booking_code,
        manageToken: row.manage_token,
        serviceId: row.service_id,
        staffId: row.staff_id,
        clientId: row.client_id,
        startAt: row.start_at,
        endAt: row.end_at,
        status: row.status,
        attendanceStatus: row.attendance_status ?? 'pending',
        totalPriceCents: row.total_price_cents,
        depositAmountCents: row.deposit_amount_cents,
      }));
      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );
      const staffNameById = new Map(
        (staffRes.data ?? []).map((s) => [s.id, s.name]),
      );

      const latestMsgByThread = new Map<
        string,
        {
          deliveryStatus: WhatsAppMessage['deliveryStatus'];
          senderKind: WhatsAppMessage['senderKind'];
        }
      >();
      const failedThreadIds = new Set<string>();
      for (const m of messagesRes.data ?? []) {
        if (!latestMsgByThread.has(m.thread_id)) {
          latestMsgByThread.set(m.thread_id, {
            deliveryStatus: m.delivery_status,
            senderKind: m.sender_kind,
          });
        }
        if (m.delivery_status === 'failed') {
          failedThreadIds.add(m.thread_id);
        }
      }

      type ProjectedThreadClient = (typeof clients)[number];
      type ProjectedThreadBooking = (typeof bookings)[number];

      const findClientForThread = (thread: WhatsAppThread): ProjectedThreadClient | null => {
        if (thread.clientId) {
          const byId = clients.find((c) => c.id === thread.clientId);
          if (byId) return byId;
        }
        return clients.find((c) => phonesMatchE164(c.phoneE164, thread.phoneE164)) ?? null;
      };

      const isVisibleThread = (
        thread: WhatsAppThread,
        client: ProjectedThreadClient | null,
      ): boolean => {
        if (!isSpecialist) return true;
        if (!staffMemberId) return false;
        if (thread.assignedStaffId === staffMemberId) return true;
        if (!client) return false;
        return bookings.some(
          (b) => b.clientId === client.id && b.staffId === staffMemberId,
        );
      };

      const toContext = (b: ProjectedThreadBooking): WhatsAppThreadBookingContextDTO => ({
        bookingId: b.id,
        bookingCode: b.bookingCode,
        serviceName: serviceNameById.get(b.serviceId) ?? 'Servicio',
        staffId: b.staffId,
        staffName: staffNameById.get(b.staffId) ?? 'Profesional',
        startAt: b.startAt,
        endAt: b.endAt,
        status: b.status,
        attendanceStatus: b.attendanceStatus ?? 'pending',
        totalPriceCents: b.totalPriceCents,
        depositAmountCents: b.depositAmountCents,
        manageToken: b.manageToken,
      });

      const allSummaries: WhatsAppThreadSummaryDTO[] = [];
      for (const thread of threads) {
        const client = findClientForThread(thread);
        if (!isVisibleThread(thread, client)) continue;
        const clientIds = new Set<string>();
        if (thread.clientId) clientIds.add(thread.clientId);
        if (client) clientIds.add(client.id);
        const clientBookings = bookings.filter((b) => clientIds.has(b.clientId));
        const upcomingActive = clientBookings
          .filter((b) => isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs)
          .toSorted((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
        const otherBookings = clientBookings
          .filter((b) => !(isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs))
          .toSorted((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));
        const nextRaw = upcomingActive[0] ?? otherBookings[0] ?? null;
        const latestMsg = latestMsgByThread.get(thread.id) ?? null;

        allSummaries.push({
          id: thread.id,
          phoneE164: thread.phoneE164,
          clientId: client?.id ?? thread.clientId,
          contactName: thread.contactName || client?.fullName || thread.phoneE164,
          clientEmail: client?.email ?? null,
          clientInstagram: client?.instagramHandle ?? null,
          lastMessageAt: thread.lastMessageAt,
          lastMessagePreview: thread.lastMessagePreview,
          lastMessageDirection: thread.lastMessageDirection,
          lastInboundAt: thread.lastInboundAt,
          unreadCount: thread.unreadCount,
          lastReadAt: thread.lastReadAt,
          hasFailedMessages: thread.hasFailedMessages || failedThreadIds.has(thread.id),
          isArchived: thread.isArchived,
          assignedStaffId: thread.assignedStaffId,
          serviceWindow: computeWhatsAppServiceWindow(thread.lastInboundAt, nowMs),
          nextBooking: nextRaw ? toContext(nextRaw) : null,
          lastDeliveryStatus: latestMsg?.deliveryStatus ?? null,
          lastSenderKind: latestMsg?.senderKind ?? null,
        });
      }

      let unreadCount = 0;
      let failedCount = 0;
      let windowOpenCount = 0;
      for (const item of allSummaries) {
        unreadCount += item.unreadCount;
        if (item.hasFailedMessages) failedCount += 1;
        if (item.serviceWindow.isOpen) windowOpenCount += 1;
      }

      const bookingById = new Map(bookings.map((b) => [b.id, b]));
      let failedRemindersCount = 0;
      let pendingRemindersCount = 0;
      for (const n of notifsRes.data ?? []) {
        if (isSpecialist) {
          if (!staffMemberId) continue;
          const b = n.booking_id ? bookingById.get(n.booking_id) : undefined;
          const visible = b
            ? b.staffId === staffMemberId
            : Boolean(
                n.client_id &&
                  bookings.some(
                    (bk) => bk.clientId === n.client_id && bk.staffId === staffMemberId,
                  ),
              );
          if (!visible) continue;
        }
        if (n.status === 'failed') failedRemindersCount += 1;
        if (n.status === 'pending') pendingRemindersCount += 1;
      }

      const summary: WhatsAppInboxSummaryDTO = {
        unreadCount,
        failedCount,
        failedRemindersCount,
        pendingRemindersCount,
        windowOpenCount,
        totalThreads: allSummaries.length,
      };

      const filter = params?.filter ?? 'all';
      const query = params?.q?.trim().toLowerCase() ?? '';
      const phoneFilter = params?.phone?.trim() ?? '';
      const clientIdFilter = params?.clientId?.trim() ?? '';
      const limit = Math.max(1, Math.min(200, params?.limit ?? 50));

      const filtered = allSummaries
        .filter((item) => {
          if (filter === 'unread' && item.unreadCount <= 0) return false;
          if (filter === 'window_open' && !item.serviceWindow.isOpen) return false;
          if (filter === 'failed' && !item.hasFailedMessages) return false;
          if (phoneFilter && !phonesMatchE164(item.phoneE164, phoneFilter)) {
            return false;
          }
          if (clientIdFilter && item.clientId !== clientIdFilter) return false;
          if (query) {
            const haystack = [
              item.contactName,
              item.phoneE164,
              item.lastMessagePreview,
              item.clientEmail ?? '',
              item.clientInstagram ?? '',
              item.nextBooking?.bookingCode ?? '',
              item.nextBooking?.serviceName ?? '',
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(query)) return false;
          }
          return true;
        })
        .toSorted((a, b) => {
          const aMs = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
          const bMs = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
          return bMs - aMs;
        })
        .slice(0, limit);

      return { threads: filtered, summary };
    },

    async getWhatsAppThreadDetail(
      params: GetWhatsAppThreadDetailParams,
    ): Promise<WhatsAppThreadDetailData | null> {
      const supabase = getClient();
      const nowMs = params.nowMs ?? clock.nowMs();
      let threadRow: Tables['whatsapp_threads']['Row'] | null = null;

      if (params.threadId) {
        const res = await supabase
          .from('whatsapp_threads')
          .select('*')
          .eq('id', params.threadId)
          .maybeSingle();
        threadRow = res.data ?? null;
      } else if (params.phoneE164) {
        const canonical =
          canonicalizeWhatsAppPhoneE164(params.phoneE164) ||
          normalizePhoneE164(params.phoneE164);
        if (canonical) {
          const variants = phoneLookupVariants(canonical);
          const res = await supabase
            .from('whatsapp_threads')
            .select('*')
            .in('phone_e164', variants)
            .limit(1)
            .maybeSingle();
          threadRow = res.data ?? null;
        }
      } else if (params.clientId) {
        const res = await supabase
          .from('whatsapp_threads')
          .select('*')
          .eq('client_id', params.clientId)
          .order('last_message_at', { ascending: false, nullsFirst: false })
          .limit(1)
          .maybeSingle();
        threadRow = res.data ?? null;
      }

      if (!threadRow) return null;
      const thread = mapWhatsAppThreadRow(threadRow);
      const limit = Math.max(1, Math.min(500, params.limit ?? 200));

      const phoneVariants = phoneLookupVariants(thread.phoneE164);
      const [messagesRes, clientByIdRes, clientByPhoneRes, servicesRes, staffRes] =
        await Promise.all([
          supabase
            .from('whatsapp_messages')
            .select('*')
            .eq('thread_id', thread.id)
            .order('created_at', { ascending: false })
            .limit(limit),
          thread.clientId
            ? supabase.from('clients').select('*').eq('id', thread.clientId).maybeSingle()
            : Promise.resolve({ data: null as Tables['clients']['Row'] | null }),
          supabase
            .from('clients')
            .select('*')
            .in('phone_e164', phoneVariants)
            .limit(1)
            .maybeSingle(),
          supabase.from('services').select('id, name'),
          supabase.from('staff_members').select('id, name'),
        ]);

      const clientRow = clientByIdRes.data ?? clientByPhoneRes.data ?? null;
      const client = clientRow ? mapClientRow(clientRow) : null;

      let bookings: Booking[] = [];
      if (client) {
        const bookingsRes = await supabase
          .from('bookings')
          .select('*')
          .eq('client_id', client.id);
        bookings = (bookingsRes.data ?? []).map((row) => mapBookingRow(row, []));
      }

      if (params.role === 'specialist') {
        const staffId = params.staffMemberId ?? null;
        if (!staffId) return null;
        const allowed =
          thread.assignedStaffId === staffId ||
          bookings.some((b) => b.staffId === staffId);
        if (!allowed) return null;
      }

      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );
      const staffNameById = new Map(
        (staffRes.data ?? []).map((s) => [s.id, s.name]),
      );

      const upcomingActive = bookings
        .filter((b) => isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs)
        .toSorted((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
      const otherBookings = bookings
        .filter((b) => !(isActiveBookingStatus(b.status) && Date.parse(b.endAt) >= nowMs))
        .toSorted((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt));

      const bookingContexts: WhatsAppThreadBookingContextDTO[] = [
        ...upcomingActive,
        ...otherBookings,
      ].map((b) => ({
        bookingId: b.id,
        bookingCode: b.bookingCode,
        serviceName: serviceNameById.get(b.serviceId) ?? 'Servicio',
        staffId: b.staffId,
        staffName: staffNameById.get(b.staffId) ?? 'Profesional',
        startAt: b.startAt,
        endAt: b.endAt,
        status: b.status,
        attendanceStatus: b.attendanceStatus ?? 'pending',
        totalPriceCents: b.totalPriceCents,
        depositAmountCents: b.depositAmountCents,
        manageToken: b.manageToken,
      }));

      const messagesDesc = (messagesRes.data ?? []).map(mapWhatsAppMessageRow);
      const messagesAsc = messagesDesc.toReversed();
      const latestMsg = messagesDesc[0] ?? null;

      const summary: WhatsAppThreadSummaryDTO = {
        id: thread.id,
        phoneE164: thread.phoneE164,
        clientId: client?.id ?? thread.clientId,
        contactName: thread.contactName || client?.fullName || thread.phoneE164,
        clientEmail: client?.email ?? null,
        clientInstagram: client?.instagramHandle ?? null,
        lastMessageAt: thread.lastMessageAt,
        lastMessagePreview: thread.lastMessagePreview,
        lastMessageDirection: thread.lastMessageDirection,
        lastInboundAt: thread.lastInboundAt,
        unreadCount: thread.unreadCount,
        lastReadAt: thread.lastReadAt,
        hasFailedMessages:
          thread.hasFailedMessages ||
          messagesAsc.some((m) => m.deliveryStatus === 'failed'),
        isArchived: thread.isArchived,
        assignedStaffId: thread.assignedStaffId,
        serviceWindow: computeWhatsAppServiceWindow(thread.lastInboundAt, nowMs),
        nextBooking: bookingContexts[0] ?? null,
        lastDeliveryStatus: latestMsg?.deliveryStatus ?? null,
        lastSenderKind: latestMsg?.senderKind ?? null,
      };

      return {
        thread: summary,
        messages: messagesAsc,
        client,
        bookings: bookingContexts,
      };
    },

    async getWhatsAppMessageById(messageId: string): Promise<WhatsAppMessage | null> {
      const validId = toUuidOrNull(messageId);
      if (!validId) return null;
      const supabase = getClient();
      const { data } = await supabase
        .from('whatsapp_messages')
        .select('*')
        .eq('id', validId)
        .maybeSingle();
      return data ? mapWhatsAppMessageRow(data) : null;
    },

    async recordWhatsAppMessage(
      input: RecordWhatsAppMessageInput,
    ): Promise<{ thread: WhatsAppThread; message: WhatsAppMessage }> {
      const supabase = getClient();
      const canonicalPhone =
        canonicalizeWhatsAppPhoneE164(input.phoneE164) ||
        normalizePhoneE164(input.phoneE164);
      if (!canonicalPhone) {
        throw new PolicyError('INVALID_PHONE', 'Número de WhatsApp inválido.');
      }
      const nowIso = input.createdAt ?? clock.now().toISOString();
      const cleanProviderId = input.providerMessageId?.trim() || null;
      const validInputClientId = toUuidOrNull(input.clientId);
      const validBookingId = toUuidOrNull(input.bookingId);
      const validNotificationId = toUuidOrNull(input.notificationId);
      const validAssignedStaffId = toUuidOrNull(input.assignedStaffId);

      if (cleanProviderId) {
        const existingMsgRes = await supabase
          .from('whatsapp_messages')
          .select('*')
          .eq('provider_message_id', cleanProviderId)
          .maybeSingle();
        if (existingMsgRes.data) {
          const existingThreadRes = await supabase
            .from('whatsapp_threads')
            .select('*')
            .eq('id', existingMsgRes.data.thread_id)
            .single();
          if (existingThreadRes.data) {
            return {
              thread: mapWhatsAppThreadRow(existingThreadRes.data),
              message: mapWhatsAppMessageRow(existingMsgRes.data),
            };
          }
        }
      }

      const phoneVariants = phoneLookupVariants(canonicalPhone);
      const [existingThreadRes, matchedClientRes] = await Promise.all([
        supabase
          .from('whatsapp_threads')
          .select('*')
          .in('phone_e164', phoneVariants)
          .limit(1)
          .maybeSingle(),
        validInputClientId
          ? supabase.from('clients').select('*').eq('id', validInputClientId).maybeSingle()
          : supabase
              .from('clients')
              .select('*')
              .in('phone_e164', phoneVariants)
              .limit(1)
              .maybeSingle(),
      ]);

      const matchedClient = matchedClientRes.data
        ? mapClientRow(matchedClientRes.data)
        : null;
      const resolvedClientId = matchedClient?.id ?? validInputClientId;
      let threadRow = existingThreadRes.data ?? null;

      if (!threadRow) {
        const insertThreadRes = await supabase
          .from('whatsapp_threads')
          .insert({
            phone_e164: canonicalPhone,
            client_id: resolvedClientId,
            contact_name:
              input.contactName?.trim() || matchedClient?.fullName || canonicalPhone,
            assigned_staff_id: validAssignedStaffId,
            created_at: nowIso,
            updated_at: nowIso,
          })
          .select('*')
          .single();

        if (insertThreadRes.error) {
          if (insertThreadRes.error.code === '23505') {
            const retryRes = await supabase
              .from('whatsapp_threads')
              .select('*')
              .eq('phone_e164', canonicalPhone)
              .single();
            threadRow = retryRes.data ?? null;
          }
          if (!threadRow) {
            throw new PolicyError(
              'WHATSAPP_THREAD_CREATE_FAILED',
              humanizeError(insertThreadRes.error.message, 'No se pudo crear la conversación.'),
            );
          }
        } else {
          threadRow = insertThreadRes.data;
        }
      }

      const isSentOrBeyond =
        input.deliveryStatus === 'sent' ||
        input.deliveryStatus === 'delivered' ||
        input.deliveryStatus === 'read';
      const isDeliveredOrRead =
        input.deliveryStatus === 'delivered' || input.deliveryStatus === 'read';

      const insertMsgRes = await supabase
        .from('whatsapp_messages')
        .insert({
          thread_id: threadRow.id,
          phone_e164: canonicalPhone,
          client_id: threadRow.client_id ?? resolvedClientId,
          booking_id: validBookingId,
          notification_id: validNotificationId,
          direction: input.direction,
          sender_kind: input.senderKind,
          sender_name: input.senderName?.trim() || null,
          message_type: input.messageType ?? 'text',
          body_text: input.bodyText,
          template_name: input.templateName ?? null,
          template_trigger_key: input.templateTriggerKey ?? null,
          template_params: [...(input.templateParams ?? [])],
          delivery_status: input.deliveryStatus,
          delivery_mode: input.deliveryMode,
          provider_message_id: cleanProviderId,
          error_code: input.errorCode ?? null,
          error_message: input.errorMessage ?? null,
          sent_at: isSentOrBeyond ? nowIso : null,
          delivered_at: isDeliveredOrRead ? nowIso : null,
          read_at: input.deliveryStatus === 'read' ? nowIso : null,
          failed_at: input.deliveryStatus === 'failed' ? nowIso : null,
          created_at: nowIso,
        })
        .select('*')
        .single();

      if (insertMsgRes.error || !insertMsgRes.data) {
        if (insertMsgRes.error?.code === '23505' && cleanProviderId) {
          const dupMsgRes = await supabase
            .from('whatsapp_messages')
            .select('*')
            .eq('provider_message_id', cleanProviderId)
            .single();
          if (dupMsgRes.data) {
            return {
              thread: mapWhatsAppThreadRow(threadRow),
              message: mapWhatsAppMessageRow(dupMsgRes.data),
            };
          }
        }
        throw new PolicyError(
          'WHATSAPP_MESSAGE_RECORD_FAILED',
          humanizeError(
            insertMsgRes.error?.message,
            'No se pudo registrar el mensaje de WhatsApp.',
          ),
        );
      }

      const msgMs = Date.parse(nowIso);
      const currentLastMs = threadRow.last_message_at
        ? Date.parse(threadRow.last_message_at)
        : -Infinity;
      const threadPatch: Tables['whatsapp_threads']['Update'] = {
        updated_at: nowIso,
      };
      if (threadRow.phone_e164 !== canonicalPhone) {
        threadPatch.phone_e164 = canonicalPhone;
      }
      if (!threadRow.client_id && resolvedClientId) {
        threadPatch.client_id = resolvedClientId;
      }
      if (
        input.contactName?.trim() &&
        (!threadRow.contact_name || threadRow.contact_name === threadRow.phone_e164)
      ) {
        threadPatch.contact_name = input.contactName.trim();
      }
      if (validAssignedStaffId) {
        threadPatch.assigned_staff_id = validAssignedStaffId;
      }
      if (!threadRow.last_message_at || msgMs >= currentLastMs) {
        threadPatch.last_message_at = nowIso;
        threadPatch.last_message_preview = input.bodyText.trim().slice(0, 180);
        threadPatch.last_message_direction = input.direction;
      }
      if (input.direction === 'inbound') {
        const currentInboundMs = threadRow.last_inbound_at
          ? Date.parse(threadRow.last_inbound_at)
          : -Infinity;
        if (!threadRow.last_inbound_at || msgMs >= currentInboundMs) {
          threadPatch.last_inbound_at = nowIso;
        }
        threadPatch.unread_count = threadRow.unread_count + 1;
        threadPatch.is_archived = false;
      }
      if (input.deliveryStatus === 'failed') {
        threadPatch.has_failed_messages = true;
      }

      const updatedThreadRes = await supabase
        .from('whatsapp_threads')
        .update(threadPatch)
        .eq('id', threadRow.id)
        .select('*')
        .single();

      return {
        thread: mapWhatsAppThreadRow(updatedThreadRes.data ?? threadRow),
        message: mapWhatsAppMessageRow(insertMsgRes.data),
      };
    },

    async resolveRetriedWhatsAppMessage(
      input: ResolveRetriedWhatsAppMessageInput,
    ): Promise<{ thread: WhatsAppThread; message: WhatsAppMessage } | null> {
      const validId = toUuidOrNull(input.messageId);
      if (!validId) return null;
      const supabase = getClient();
      const atIso = input.atIso ?? clock.now().toISOString();
      const cleanProviderId = input.providerMessageId?.trim() || null;

      const msgPatch: Tables['whatsapp_messages']['Update'] = {
        delivery_status: input.deliveryStatus,
        delivery_mode: input.deliveryMode,
        sender_kind: 'staff',
        ...(input.senderName?.trim() ? { sender_name: input.senderName.trim() } : {}),
        ...(cleanProviderId ? { provider_message_id: cleanProviderId } : {}),
        ...(input.deliveryStatus === 'sent'
          ? {
              sent_at: atIso,
              error_code: null,
              error_message: null,
              failed_at: null,
            }
          : {
              failed_at: atIso,
              error_code: input.errorCode ?? null,
              error_message: input.errorMessage ?? null,
            }),
      };

      const updatedMsgRes = await supabase
        .from('whatsapp_messages')
        .update(msgPatch)
        .eq('id', validId)
        .select('*')
        .maybeSingle();

      if (!updatedMsgRes.data) return null;

      const failedCheckRes = await supabase
        .from('whatsapp_messages')
        .select('id')
        .eq('thread_id', updatedMsgRes.data.thread_id)
        .eq('delivery_status', 'failed')
        .limit(1);

      const updatedThreadRes = await supabase
        .from('whatsapp_threads')
        .update({
          has_failed_messages: Boolean(
            failedCheckRes.data && failedCheckRes.data.length > 0,
          ),
          updated_at: atIso,
        })
        .eq('id', updatedMsgRes.data.thread_id)
        .select('*')
        .single();

      if (!updatedThreadRes.data) return null;

      return {
        thread: mapWhatsAppThreadRow(updatedThreadRes.data),
        message: mapWhatsAppMessageRow(updatedMsgRes.data),
      };
    },

    async updateWhatsAppMessageStatusByProviderId(
      params: UpdateWhatsAppMessageStatusInput,
    ): Promise<{ updated: boolean; message: WhatsAppMessage | null; threadId: string | null }> {
      const supabase = getClient();
      const cleanProviderId = params.providerMessageId?.trim() || null;
      const validMessageId = toUuidOrNull(params.messageId);
      if (!cleanProviderId && !validMessageId) {
        return { updated: false, message: null, threadId: null };
      }
      const atIso = params.atIso ?? clock.now().toISOString();

      let msgRow: Tables['whatsapp_messages']['Row'] | null = null;
      if (cleanProviderId) {
        const res = await supabase
          .from('whatsapp_messages')
          .select('*')
          .eq('provider_message_id', cleanProviderId)
          .maybeSingle();
        msgRow = res.data ?? null;
      }
      if (!msgRow && validMessageId) {
        const res = await supabase
          .from('whatsapp_messages')
          .select('*')
          .eq('id', validMessageId)
          .maybeSingle();
        msgRow = res.data ?? null;
      }

      if (!msgRow) {
        if (!cleanProviderId) {
          return { updated: false, message: null, threadId: null };
        }
        const notifRes = await supabase
          .from('scheduled_notifications')
          .select('id, status, delivery_status, sent_at')
          .eq('provider_message_id', cleanProviderId);
        let updatedNotif = false;
        for (const n of notifRes.data ?? []) {
          const cur =
            n.delivery_status ??
            (n.status === 'sent'
              ? 'sent'
              : n.status === 'failed'
                ? 'failed'
                : 'queued');
          const nextStatus = resolveNextDeliveryStatus(cur, params.status);
          if (nextStatus === 'failed') {
            await supabase
              .from('scheduled_notifications')
              .update({
                status: 'failed',
                delivery_status: 'failed',
                error_message: params.errorMessage ?? null,
              })
              .eq('id', n.id);
            updatedNotif = true;
          } else if (
            nextStatus === 'sent' ||
            nextStatus === 'delivered' ||
            nextStatus === 'read'
          ) {
            await supabase
              .from('scheduled_notifications')
              .update({
                status: 'sent',
                delivery_status: nextStatus,
                sent_at: n.sent_at ?? atIso,
                error_message: null,
                next_retry_at: null,
              })
              .eq('id', n.id);
            updatedNotif = true;
          }
        }
        return { updated: updatedNotif, message: null, threadId: null };
      }

      const nextStatus = resolveNextDeliveryStatus(
        msgRow.delivery_status,
        params.status,
      );
      const changed =
        nextStatus !== msgRow.delivery_status ||
        (nextStatus === 'failed' &&
          (Boolean(params.errorCode && params.errorCode !== msgRow.error_code) ||
            Boolean(params.errorMessage && params.errorMessage !== msgRow.error_message)));

      if (!changed) {
        return {
          updated: false,
          message: mapWhatsAppMessageRow(msgRow),
          threadId: msgRow.thread_id,
        };
      }

      const msgPatch: Tables['whatsapp_messages']['Update'] = {
        delivery_status: nextStatus,
      };
      if (nextStatus === 'sent') {
        if (!msgRow.sent_at) msgPatch.sent_at = atIso;
      } else if (nextStatus === 'delivered') {
        if (!msgRow.sent_at) msgPatch.sent_at = atIso;
        if (!msgRow.delivered_at) msgPatch.delivered_at = atIso;
        msgPatch.error_code = null;
        msgPatch.error_message = null;
        msgPatch.failed_at = null;
      } else if (nextStatus === 'read') {
        if (!msgRow.sent_at) msgPatch.sent_at = atIso;
        if (!msgRow.delivered_at) msgPatch.delivered_at = atIso;
        if (!msgRow.read_at) msgPatch.read_at = atIso;
        msgPatch.error_code = null;
        msgPatch.error_message = null;
        msgPatch.failed_at = null;
      } else if (nextStatus === 'failed') {
        msgPatch.failed_at = atIso;
        msgPatch.error_code = params.errorCode ?? msgRow.error_code;
        msgPatch.error_message = params.errorMessage ?? msgRow.error_message;
      }

      const updatedMsgRes = await supabase
        .from('whatsapp_messages')
        .update(msgPatch)
        .eq('id', msgRow.id)
        .select('*')
        .single();

      const failedCheckRes = await supabase
        .from('whatsapp_messages')
        .select('id')
        .eq('thread_id', msgRow.thread_id)
        .eq('delivery_status', 'failed')
        .limit(1);

      await supabase
        .from('whatsapp_threads')
        .update({
          has_failed_messages: Boolean(
            failedCheckRes.data && failedCheckRes.data.length > 0,
          ),
          updated_at: atIso,
        })
        .eq('id', msgRow.thread_id);

      const notifPatch: Tables['scheduled_notifications']['Update'] | null =
        nextStatus === 'failed'
          ? {
              status: 'failed',
              delivery_status: 'failed',
              error_message: params.errorMessage ?? msgRow.error_message ?? null,
            }
          : nextStatus === 'sent' || nextStatus === 'delivered' || nextStatus === 'read'
            ? {
                status: 'sent',
                delivery_status: nextStatus,
                error_message: null,
                next_retry_at: null,
              }
            : null;

      if (notifPatch) {
        if (msgRow.notification_id) {
          await supabase
            .from('scheduled_notifications')
            .update(notifPatch)
            .eq('id', msgRow.notification_id);
        } else if (msgRow.provider_message_id) {
          await supabase
            .from('scheduled_notifications')
            .update(notifPatch)
            .eq('provider_message_id', msgRow.provider_message_id);
        }
      }

      return {
        updated: true,
        message: mapWhatsAppMessageRow(updatedMsgRes.data ?? msgRow),
        threadId: msgRow.thread_id,
      };
    },

    async markWhatsAppThreadRead(
      threadId: string,
      atIso?: string,
    ): Promise<WhatsAppThread | null> {
      const supabase = getClient();
      const readAt = atIso ?? clock.now().toISOString();
      const { data } = await supabase
        .from('whatsapp_threads')
        .update({
          unread_count: 0,
          last_read_at: readAt,
          updated_at: readAt,
        })
        .eq('id', threadId)
        .select('*')
        .maybeSingle();
      return data ? mapWhatsAppThreadRow(data) : null;
    },

    async getWhatsAppThreadWindow(
      lookup: { threadId?: string; phoneE164?: string },
      nowMs = clock.nowMs(),
    ): Promise<WhatsAppServiceWindowDTO> {
      const supabase = getClient();
      let lastInboundAt: string | null = null;
      if (lookup.threadId) {
        const { data } = await supabase
          .from('whatsapp_threads')
          .select('last_inbound_at')
          .eq('id', lookup.threadId)
          .maybeSingle();
        lastInboundAt = data?.last_inbound_at ?? null;
      } else if (lookup.phoneE164) {
        const canonical =
          canonicalizeWhatsAppPhoneE164(lookup.phoneE164) ||
          normalizePhoneE164(lookup.phoneE164);
        if (canonical) {
          const { data } = await supabase
            .from('whatsapp_threads')
            .select('last_inbound_at')
            .in('phone_e164', phoneLookupVariants(canonical))
            .limit(1)
            .maybeSingle();
          lastInboundAt = data?.last_inbound_at ?? null;
        }
      }
      return computeWhatsAppServiceWindow(lastInboundAt, nowMs);
    },

    async getWhatsAppUnreadSummary(params?: {
      role?: AdminRole;
      staffMemberId?: string | null;
      nowMs?: number;
    }): Promise<WhatsAppInboxSummaryDTO> {
      const supabase = getClient();
      const nowMs = params?.nowMs ?? clock.nowMs();
      const isSpecialist = params?.role === 'specialist';
      const staffId = params?.staffMemberId ?? null;

      const [threadsRes, notifsRes, clientsRes, bookingsRes] = await Promise.all([
        supabase
          .from('whatsapp_threads')
          .select('id, client_id, phone_e164, unread_count, has_failed_messages, last_inbound_at, assigned_staff_id')
          .eq('is_archived', false),
        supabase
          .from('scheduled_notifications')
          .select('booking_id, client_id, status')
          .in('status', ['pending', 'failed']),
        isSpecialist
          ? supabase.from('clients').select('id, phone_e164')
          : Promise.resolve({ data: [] as Array<{ id: string; phone_e164: string }> }),
        isSpecialist && staffId
          ? supabase.from('bookings').select('id, client_id, staff_id').eq('staff_id', staffId)
          : Promise.resolve({
              data: [] as Array<{ id: string; client_id: string; staff_id: string }>,
            }),
      ]);

      const staffBookingIds = new Set((bookingsRes.data ?? []).map((b) => b.id));
      const staffClientIds = new Set((bookingsRes.data ?? []).map((b) => b.client_id));
      const staffPhones = (clientsRes.data ?? [])
        .filter((c) => staffClientIds.has(c.id))
        .map((c) => c.phone_e164);

      let unreadCount = 0;
      let failedCount = 0;
      let windowOpenCount = 0;
      let totalThreads = 0;

      for (const t of threadsRes.data ?? []) {
        if (isSpecialist) {
          if (!staffId) continue;
          const visible =
            t.assigned_staff_id === staffId ||
            (t.client_id !== null && staffClientIds.has(t.client_id)) ||
            staffPhones.some((p) => phonesMatchE164(p, t.phone_e164));
          if (!visible) continue;
        }
        totalThreads += 1;
        unreadCount += t.unread_count;
        if (t.has_failed_messages) failedCount += 1;
        if (computeWhatsAppServiceWindow(t.last_inbound_at, nowMs).isOpen) {
          windowOpenCount += 1;
        }
      }

      let failedRemindersCount = 0;
      let pendingRemindersCount = 0;
      for (const n of notifsRes.data ?? []) {
        if (isSpecialist) {
          if (!staffId) continue;
          const visible =
            (n.booking_id !== null && staffBookingIds.has(n.booking_id)) ||
            (n.client_id !== null && staffClientIds.has(n.client_id));
          if (!visible) continue;
        }
        if (n.status === 'failed') failedRemindersCount += 1;
        if (n.status === 'pending') pendingRemindersCount += 1;
      }

      return {
        unreadCount,
        failedCount,
        failedRemindersCount,
        pendingRemindersCount,
        windowOpenCount,
        totalThreads,
      };
    },

    async listScheduledNotifications(
      params?: ListScheduledNotificationsParams,
    ): Promise<WhatsAppReminderItemDTO[]> {
      const supabase = getClient();
      const limit = Math.max(1, Math.min(200, params?.limit ?? 100));

      let notifQuery = supabase.from('scheduled_notifications').select('*');
      if (params?.status) notifQuery = notifQuery.eq('status', params.status);
      if (params?.channel) notifQuery = notifQuery.eq('channel', params.channel);
      if (params?.bookingId) notifQuery = notifQuery.eq('booking_id', params.bookingId);
      notifQuery = notifQuery
        .order('scheduled_for', { ascending: params?.status === 'pending' })
        .limit(limit * 2);

      const [notifsRes, workflowsRes, servicesRes, staffRes] = await Promise.all([
        notifQuery,
        supabase.from('notification_workflows').select('*'),
        supabase.from('services').select('id, name'),
        supabase.from('staff_members').select('id, name'),
      ]);

      const notifications = (notifsRes.data ?? []).map(mapNotificationRow);
      const workflows = (workflowsRes.data ?? []).map(mapWorkflowRow);

      const isSpecialist = params?.role === 'specialist';
      const staffMemberId = params?.staffMemberId ?? null;

      const referencedBookingIds = Array.from(
        new Set(
          notifications
            .map((item) => item.bookingId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const referencedClientIds = Array.from(
        new Set(
          notifications
            .map((item) => item.clientId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const clientOnlyNotifClientIds = Array.from(
        new Set(
          notifications
            .filter((item) => !item.bookingId && Boolean(item.clientId))
            .map((item) => item.clientId)
            .filter((id): id is string => Boolean(id)),
        ),
      );

      type ProjectedReminderBookingRow = {
        id: string;
        booking_code: string;
        client_id: string;
        service_id: string;
        staff_id: string;
        start_at: string;
        end_at: string;
        status: Booking['status'];
      };

      const [bookingsRes, specialistClientBookingsRes] = await Promise.all([
        referencedBookingIds.length > 0
          ? supabase
              .from('bookings')
              .select('id, booking_code, client_id, service_id, staff_id, start_at, end_at, status')
              .in('id', referencedBookingIds)
          : Promise.resolve({ data: [] as ProjectedReminderBookingRow[] }),
        isSpecialist && staffMemberId && clientOnlyNotifClientIds.length > 0
          ? supabase
              .from('bookings')
              .select('client_id')
              .eq('staff_id', staffMemberId)
              .in('client_id', clientOnlyNotifClientIds)
          : Promise.resolve({ data: [] as Array<{ client_id: string }> }),
      ]);

      const bookings = (bookingsRes.data ?? []).map((row) => ({
        id: row.id,
        bookingCode: row.booking_code,
        manageToken: '',
        idempotencyKey: null,
        serviceId: row.service_id,
        extraServiceIds: [],
        staffId: row.staff_id,
        clientId: row.client_id,
        startAt: row.start_at,
        endAt: row.end_at,
        occupiedStartAt: row.start_at,
        occupiedEndAt: row.end_at,
        totalDurationMinutes: 0,
        subtotalCents: 0,
        discountCents: 0,
        totalPriceCents: 0,
        depositAmountCents: 0,
        couponCode: null,
        status: row.status,
        source: 'web' as const,
        clientNotes: '',
        internalNotes: '',
        inspoPhotoUrl: null,
        paymentProofUrl: null,
        googleEventId: null,
        cancellationReason: null,
        rescheduledFromId: null,
        addons: [],
        createdAt: row.start_at,
        updatedAt: row.start_at,
      }));
      const specialistClientIds = new Set(
        (specialistClientBookingsRes.data ?? []).map((row) => row.client_id),
      );
      for (const b of bookings) {
        if (isSpecialist && staffMemberId && b.staffId === staffMemberId) {
          specialistClientIds.add(b.clientId);
        }
      }

      const allClientIds = Array.from(
        new Set([
          ...referencedClientIds,
          ...bookings.map((b) => b.clientId).filter(Boolean),
        ]),
      );
      const clientsRes =
        allClientIds.length > 0
          ? await supabase
              .from('clients')
              .select('id, full_name, phone_e164')
              .in('id', allClientIds)
          : { data: [] as Array<{ id: string; full_name: string; phone_e164: string }> };

      const clients = (clientsRes.data ?? []).map((row) => ({
        id: row.id,
        fullName: row.full_name,
        phoneE164: row.phone_e164,
      }));

      const workflowById = new Map(workflows.map((w) => [w.id, w]));
      const bookingById = new Map(bookings.map((b) => [b.id, b]));
      const clientById = new Map(clients.map((c) => [c.id, c]));
      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );
      const staffNameById = new Map(
        (staffRes.data ?? []).map((s) => [s.id, s.name]),
      );

      const visible = notifications.filter((item) => {
        if (!isSpecialist) return true;
        if (!staffMemberId) return false;
        if (item.bookingId) {
          return bookingById.get(item.bookingId)?.staffId === staffMemberId;
        }
        if (item.clientId) {
          return specialistClientIds.has(item.clientId);
        }
        return false;
      });

      const sorted =
        params?.status === 'pending'
          ? visible.toSorted(
              (a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor),
            )
          : visible.toSorted((a, b) => {
              const aKey = Date.parse(a.sentAt ?? a.scheduledFor ?? a.createdAt);
              const bKey = Date.parse(b.sentAt ?? b.scheduledFor ?? b.createdAt);
              return bKey - aKey;
            });

      return sorted.slice(0, limit).map((item) => {
        const booking = item.bookingId ? bookingById.get(item.bookingId) : undefined;
        const client =
          (booking ? clientById.get(booking.clientId) : undefined) ??
          (item.clientId ? clientById.get(item.clientId) : undefined) ??
          clients.find((c) => phonesMatchE164(c.phoneE164, item.recipient));
        const workflow = item.workflowId ? workflowById.get(item.workflowId) : undefined;

        const deliveryStatus =
          item.deliveryStatus ??
          (item.status === 'sent'
            ? 'sent'
            : item.status === 'failed'
              ? 'failed'
              : item.status === 'pending'
                ? 'queued'
                : null);

        return {
          id: item.id,
          bookingId: item.bookingId,
          bookingCode: booking?.bookingCode ?? null,
          clientId: client?.id ?? item.clientId ?? null,
          clientName: client?.fullName ?? null,
          staffName: booking ? (staffNameById.get(booking.staffId) ?? null) : null,
          serviceName: booking ? (serviceNameById.get(booking.serviceId) ?? null) : null,
          bookingStartAt: booking?.startAt ?? null,
          workflowId: item.workflowId,
          workflowName: workflow?.name ?? null,
          triggerKey: inferReminderTriggerKey(workflow, item, booking),
          channel: item.channel,
          recipient: item.recipient,
          scheduledFor: item.scheduledFor,
          status: item.status,
          deliveryStatus,
          subject: item.subject,
          previewText: item.previewText,
          bodyText: item.bodyText || item.previewText,
          providerMessageId: item.providerMessageId,
          errorMessage: item.errorMessage,
          attempts: item.attempts ?? (item.status === 'pending' ? 0 : 1),
          maxAttempts: item.maxAttempts ?? 3,
          nextRetryAt: item.nextRetryAt ?? null,
          lastAttemptAt: item.lastAttemptAt ?? null,
          sentAt: item.sentAt,
          createdAt: item.createdAt,
        };
      });
    },

    async getScheduledNotificationById(
      id: string,
    ): Promise<ScheduledNotification | null> {
      const supabase = getClient();
      const { data } = await supabase
        .from('scheduled_notifications')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      return data ? mapNotificationRow(data) : null;
    },

    async retryScheduledNotification(
      id: string,
      atIso?: string,
    ): Promise<ScheduledNotification> {
      const supabase = getClient();
      const existingRes = await supabase
        .from('scheduled_notifications')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!existingRes.data) {
        throw new PolicyError('NOTIFICATION_NOT_FOUND', 'Recordatorio no encontrado.');
      }
      const nextMaxAttempts = Math.max(
        existingRes.data.max_attempts ?? 3,
        (existingRes.data.attempts ?? 0) + 1,
      );
      const scheduledAt = atIso ?? clock.now().toISOString();
      const { data, error } = await supabase
        .from('scheduled_notifications')
        .update({
          status: 'pending',
          delivery_status: 'queued',
          error_message: null,
          scheduled_for: scheduledAt,
          next_retry_at: null,
          max_attempts: nextMaxAttempts,
        })
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'NOTIFICATION_RETRY_FAILED',
          humanizeError(error?.message, 'No se pudo reprogramar el recordatorio.'),
        );
      }
      return mapNotificationRow(data);
    },

    async cancelScheduledNotification(
      id: string,
      reason?: string,
    ): Promise<ScheduledNotification> {
      const supabase = getClient();
      const patch: Tables['scheduled_notifications']['Update'] = {
        status: 'canceled',
        next_retry_at: null,
      };
      if (reason?.trim()) {
        patch.error_message = reason.trim();
      }
      const { data, error } = await supabase
        .from('scheduled_notifications')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError('NOTIFICATION_NOT_FOUND', 'Recordatorio no encontrado.');
      }
      return mapNotificationRow(data);
    },

    async updateScheduledNotificationStatus(
      id: string,
      patch: UpdateScheduledNotificationStatusInput,
    ): Promise<ScheduledNotification | null> {
      const supabase = getClient();
      const dbPatch: Tables['scheduled_notifications']['Update'] = {
        status: patch.status,
      };
      if (patch.deliveryStatus !== undefined) {
        dbPatch.delivery_status = patch.deliveryStatus;
      }
      if (patch.providerMessageId !== undefined) {
        dbPatch.provider_message_id = patch.providerMessageId;
      }
      if (patch.errorMessage !== undefined) {
        dbPatch.error_message = patch.errorMessage;
      }
      if (patch.sentAt !== undefined) {
        dbPatch.sent_at = patch.sentAt;
      }
      if (patch.attempts !== undefined) {
        dbPatch.attempts = patch.attempts;
      }
      if (patch.nextRetryAt !== undefined) {
        dbPatch.next_retry_at = patch.nextRetryAt;
      }
      if (patch.lastAttemptAt !== undefined) {
        dbPatch.last_attempt_at = patch.lastAttemptAt;
      }
      const { data } = await supabase
        .from('scheduled_notifications')
        .update(dbPatch)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      return data ? mapNotificationRow(data) : null;
    },

    async updateNotificationWorkflow(
      id: string,
      patch: Partial<NotificationWorkflow>,
    ): Promise<NotificationWorkflow> {
      const supabase = getClient();
      const dbPatch: Tables['notification_workflows']['Update'] = {
        updated_at: clock.now().toISOString(),
      };
      if (patch.name !== undefined) dbPatch.name = patch.name;
      if (patch.triggerEvent !== undefined) dbPatch.trigger_event = patch.triggerEvent;
      if (patch.offsetMinutes !== undefined) dbPatch.offset_minutes = patch.offsetMinutes;
      if (patch.channels !== undefined) dbPatch.channels = patch.channels;
      if (patch.isEnabled !== undefined) dbPatch.is_enabled = patch.isEnabled;
      if (patch.subjectTemplate !== undefined) {
        dbPatch.subject_template = patch.subjectTemplate;
      }
      if (patch.messageTemplate !== undefined) {
        dbPatch.message_template = patch.messageTemplate;
      }

      const { data, error } = await supabase
        .from('notification_workflows')
        .update(dbPatch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError('WORKFLOW_NOT_FOUND', 'Recordatorio automático no encontrado.');
      }
      return mapWorkflowRow(data);
    },

    async getOutboxSummary(): Promise<OutboxSummary> {
      return countOutboxEventsByStatus(getClient());
    },

    async drainStaleOutboxEvents(
      olderThanMs = 5 * 60_000,
      nowMs = clock.nowMs(),
    ): Promise<{ drainedCount: number }> {
      const supabase = getClient();
      const nowIso = new Date(nowMs).toISOString();
      const cutoffIso = new Date(nowMs - Math.max(0, olderThanMs)).toISOString();
      const { data } = await supabase
        .from('outbox_events')
        .update({
          status: 'pending',
          available_at: nowIso,
        })
        .eq('status', 'processing')
        .lte('available_at', cutoffIso)
        .select('id');
      return { drainedCount: data?.length ?? 0 };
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

    async listServicePackages(): Promise<ServicePackage[]> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('service_packages')
        .select('*')
        .order('created_at', { ascending: false });
      if (error || !data) return [];
      return data.map(mapServicePackageRow);
    },

    async upsertServicePackage(input: {
      id?: string;
      name: string;
      description?: string;
      serviceId: string;
      totalSessions: number;
      priceCents: number;
      validDays: number | null;
      isActive?: boolean;
    }): Promise<ServicePackage> {
      const supabase = getClient();
      const serviceRes = await supabase
        .from('services')
        .select('id')
        .eq('id', input.serviceId)
        .maybeSingle();
      if (!serviceRes.data) {
        throw new PolicyError(
          'SERVICE_NOT_FOUND',
          'Servicio no encontrado para este paquete.',
        );
      }

      if (input.id) {
        const updatePayload: Tables['service_packages']['Update'] = {
          name: input.name.trim(),
          service_id: input.serviceId,
          total_sessions: input.totalSessions,
          price_cents: input.priceCents,
          valid_days: input.validDays,
          ...(input.description !== undefined
            ? { description: input.description.trim() }
            : {}),
          ...(input.isActive !== undefined ? { is_active: input.isActive } : {}),
        };
        const { data, error } = await supabase
          .from('service_packages')
          .update(updatePayload)
          .eq('id', input.id)
          .select('*')
          .maybeSingle();
        if (error || !data) {
          throw new PolicyError('PACKAGE_NOT_FOUND', 'Paquete no encontrado.');
        }
        await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
        return mapServicePackageRow(data);
      }

      const { data, error } = await supabase
        .from('service_packages')
        .insert({
          name: input.name.trim(),
          description: input.description?.trim() ?? '',
          service_id: input.serviceId,
          total_sessions: input.totalSessions,
          price_cents: input.priceCents,
          valid_days: input.validDays,
          is_active: input.isActive ?? true,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'PACKAGE_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el paquete.'),
        );
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapServicePackageRow(data);
    },

    async toggleServicePackage(
      packageId: string,
      isActive: boolean,
    ): Promise<ServicePackage> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('service_packages')
        .update({ is_active: isActive })
        .eq('id', packageId)
        .select('*')
        .maybeSingle();
      if (error || !data) {
        throw new PolicyError('PACKAGE_NOT_FOUND', 'Paquete no encontrado.');
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapServicePackageRow(data);
    },

    async listClientPackages(clientId?: string) {
      const supabase = getClient();
      const nowMs = clock.nowMs();
      const baseQuery = supabase
        .from('client_packages')
        .select('*')
        .order('purchased_at', { ascending: false });
      const pkgRes = clientId
        ? await baseQuery.eq('client_id', clientId)
        : await baseQuery;
      const pkgRows = pkgRes.data ?? [];
      if (pkgRows.length === 0) return [];

      const clientIds = Array.from(new Set(pkgRows.map((r) => r.client_id)));
      const serviceIds = Array.from(new Set(pkgRows.map((r) => r.service_id)));
      const [clientsRes, servicesRes] = await Promise.all([
        supabase.from('clients').select('id, full_name').in('id', clientIds),
        supabase.from('services').select('id, name').in('id', serviceIds),
      ]);
      const clientNameById = new Map(
        (clientsRes.data ?? []).map((c) => [c.id, c.full_name]),
      );
      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );

      return pkgRows.map((row) => {
        const mapped = mapClientPackageRow(row);
        const balance = computeClientPackageBalance(mapped, nowMs);
        return {
          ...mapped,
          status: balance.effectiveStatus,
          clientName: clientNameById.get(mapped.clientId) ?? 'Clienta',
          serviceName: serviceNameById.get(mapped.serviceId) ?? 'Servicio',
          remainingSessions: balance.remainingSessions,
          isExpired: balance.isExpired,
        };
      });
    },

    async assignClientPackage(params: {
      clientId: string;
      packageId: string;
      notes?: string;
    }): Promise<ClientPackage> {
      const supabase = getClient();
      const [clientRes, pkgRes] = await Promise.all([
        supabase.from('clients').select('id').eq('id', params.clientId).maybeSingle(),
        supabase
          .from('service_packages')
          .select('*')
          .eq('id', params.packageId)
          .eq('is_active', true)
          .maybeSingle(),
      ]);
      if (!clientRes.data) {
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      if (!pkgRes.data) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'Paquete no encontrado o inactivo.',
        );
      }
      const pkgDef = mapServicePackageRow(pkgRes.data);
      const nowMs = clock.nowMs();
      const purchasedAt = new Date(nowMs).toISOString();
      const expiresAt =
        pkgDef.validDays !== null
          ? new Date(nowMs + pkgDef.validDays * 86_400_000).toISOString()
          : null;
      const { data, error } = await supabase
        .from('client_packages')
        .insert({
          client_id: clientRes.data.id,
          package_id: pkgDef.id,
          package_name: pkgDef.name,
          service_id: pkgDef.serviceId,
          total_sessions: pkgDef.totalSessions,
          used_sessions: 0,
          purchased_at: purchasedAt,
          expires_at: expiresAt,
          status: 'active',
          notes: params.notes?.trim() ?? '',
          redeemed_booking_ids: [],
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'PACKAGE_ASSIGN_FAILED',
          humanizeError(error?.message, 'No se pudo asignar el paquete.'),
        );
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapClientPackageRow(data);
    },

    async redeemClientPackageSession(params: {
      clientPackageId: string;
      bookingId?: string | null;
    }): Promise<ClientPackage> {
      const supabase = getClient();
      const { data: row } = await supabase
        .from('client_packages')
        .select('*')
        .eq('id', params.clientPackageId)
        .maybeSingle();
      if (!row) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'Paquete de clienta no encontrado.',
        );
      }
      const pkg = mapClientPackageRow(row);
      const bookingId = params.bookingId?.trim() || null;
      if (bookingId && (pkg.redeemedBookingIds ?? []).includes(bookingId)) {
        throw new PolicyError(
          'PACKAGE_ALREADY_REDEEMED',
          'Esta cita ya descontó una sesión de este paquete.',
        );
      }
      if (!canRedeemPackageSession(pkg, clock.nowMs())) {
        throw new PolicyError(
          'PACKAGE_NOT_REDEEMABLE',
          'Este paquete ya no tiene sesiones disponibles o expiró.',
        );
      }

      const nextUsed = pkg.usedSessions + 1;
      const nextIds = bookingId
        ? [...(pkg.redeemedBookingIds ?? []), bookingId]
        : [...(pkg.redeemedBookingIds ?? [])];
      const nextStatus: ClientPackage['status'] =
        nextUsed >= pkg.totalSessions ? 'exhausted' : pkg.status;
      const { data: updated, error } = await supabase
        .from('client_packages')
        .update({
          used_sessions: nextUsed,
          redeemed_booking_ids: nextIds,
          status: nextStatus,
        })
        .eq('id', pkg.id)
        .eq('used_sessions', pkg.usedSessions)
        .select('*')
        .maybeSingle();
      if (error || !updated) {
        throw new PolicyError(
          'PACKAGE_NOT_REDEEMABLE',
          'No se pudo descontar la sesión del paquete; verifica el saldo.',
        );
      }
      if (bookingId) {
        await supabase
          .from('bookings')
          .update({
            package_redemption_id: pkg.id,
            updated_at: clock.now().toISOString(),
          })
          .eq('id', bookingId);
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapClientPackageRow(updated);
    },

    async cancelClientPackage(clientPackageId: string): Promise<ClientPackage> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('client_packages')
        .update({ status: 'canceled' })
        .eq('id', clientPackageId)
        .select('*')
        .maybeSingle();
      if (error || !data) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'Paquete de clienta no encontrado.',
        );
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapClientPackageRow(data);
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
          'id, deposit_amount_cents, payment_proof_url, package_redemption_id',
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

      const candidateIds = (candidates ?? []).map((row) => row.id);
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

    async listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('*')
        .order('created_at', { ascending: false });
      if (error || !data) return [];
      return data.map(mapPushSubscriptionRow);
    },

    async hasPushSubscriptionForAdmin(adminEmail: string): Promise<boolean> {
      const normalized = adminEmail.trim().toLowerCase();
      if (!normalized) return false;
      const supabase = getClient();
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('id')
        .ilike('admin_email', normalized)
        .limit(1);
      if (error || !data) return false;
      return data.length > 0;
    },

    async upsertPushSubscription(
      input: Omit<PushSubscriptionRecord, 'id' | 'createdAt' | 'lastNotifiedAt'>,
    ): Promise<PushSubscriptionRecord> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('push_subscriptions')
        .upsert(
          {
            admin_email: input.adminEmail.trim().toLowerCase(),
            admin_role: input.adminRole,
            staff_member_id: toUuidOrNull(input.staffMemberId),
            endpoint: input.endpoint.trim(),
            p256dh: input.p256dh.trim(),
            auth: input.auth.trim(),
            user_agent: input.userAgent?.trim() || null,
          },
          { onConflict: 'endpoint' },
        )
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'PUSH_SUBSCRIPTION_FAILED',
          humanizeError(error?.message, 'No se pudo activar la suscripción de alertas.'),
        );
      }
      return mapPushSubscriptionRow(data);
    },

    async deletePushSubscription(
      endpoint: string,
      adminEmail?: string,
    ): Promise<boolean> {
      const supabase = getClient();
      const baseQuery = supabase
        .from('push_subscriptions')
        .delete()
        .eq('endpoint', endpoint.trim());
      const res = adminEmail?.trim()
        ? await baseQuery.ilike('admin_email', adminEmail.trim().toLowerCase()).select('id')
        : await baseQuery.select('id');
      if (res.error) return false;
      return (res.data ?? []).length > 0;
    },
  };
}

export async function fetchSupabaseServicesByIds(
  serviceIds: readonly string[],
  clientOverride?: SupabaseClient<Database>,
): Promise<Service[]> {
  const uniqueIds = Array.from(
    new Set(serviceIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  );
  if (uniqueIds.length === 0) return [];
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const { data } = await supabase.from('services').select('*').in('id', uniqueIds);
  return (data ?? []).map(mapServiceRow);
}

export async function fetchSupabaseAddonsByIds(
  addonIds: readonly string[],
  clientOverride?: SupabaseClient<Database>,
): Promise<ServiceAddon[]> {
  const uniqueIds = Array.from(
    new Set(addonIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  );
  if (uniqueIds.length === 0) return [];
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const { data } = await supabase
    .from('service_addons')
    .select('*')
    .in('id', uniqueIds)
    .eq('is_active', true);
  return (data ?? []).map(mapAddonRow);
}

export async function fetchSupabaseBookingById(
  bookingId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<BookingWithRelations | null> {
  const cleanId = bookingId.trim();
  if (!cleanId) return null;
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const bookingRes = await supabase
    .from('bookings')
    .select('*')
    .eq('id', cleanId)
    .maybeSingle();
  if (!bookingRes.data) return null;
  return hydrateBookingRowWithClient(supabase, bookingRes.data);
}

export async function fetchSupabaseBookingStaffId(
  bookingId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<string | null> {
  const cleanId = bookingId.trim();
  if (!cleanId) return null;
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const res = await supabase
    .from('bookings')
    .select('staff_id')
    .eq('id', cleanId)
    .maybeSingle();
  return res.data?.staff_id ?? null;
}

export async function fetchSupabaseBookingPaymentSplits(
  bookingId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<PaymentSplit[]> {
  const cleanId = bookingId.trim();
  if (!cleanId) return [];
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const { data } = await supabase
    .from('payment_splits')
    .select('*')
    .eq('booking_id', cleanId);
  return (data ?? []).map(mapPaymentSplitRow);
}

export async function fetchSupabaseRecurringBlockStaffId(
  blockId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<string | null> {
  const cleanId = blockId.trim();
  if (!cleanId) return null;
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const res = await supabase
    .from('recurring_blocks')
    .select('staff_id')
    .eq('id', cleanId)
    .maybeSingle();
  return res.data?.staff_id ?? null;
}

export async function fetchSupabaseDateOverrideStaffId(
  overrideId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<string | null> {
  const cleanId = overrideId.trim();
  if (!cleanId) return null;
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const res = await supabase
    .from('date_overrides')
    .select('staff_id')
    .eq('id', cleanId)
    .maybeSingle();
  return res.data?.staff_id ?? null;
}

export async function fetchSupabaseActiveInventoryItemById(
  itemId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<InventoryItem | null> {
  const cleanId = itemId.trim();
  if (!cleanId) return null;
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const res = await supabase
    .from('inventory_items')
    .select('*')
    .eq('id', cleanId)
    .eq('is_active', true)
    .maybeSingle();
  return res.data ? mapInventoryItemRow(res.data) : null;
}

export async function fetchSupabaseStaffMemberById(
  staffId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<StaffMember | null> {
  const cleanId = staffId.trim();
  if (!cleanId) return null;
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const [staffRes, linksRes] = await Promise.all([
    supabase.from('staff_members').select('*').eq('id', cleanId).maybeSingle(),
    supabase.from('staff_services').select('*').eq('staff_id', cleanId),
  ]);
  if (!staffRes.data) return null;
  return mapStaffRow(staffRes.data, linksRes.data ?? []);
}

export async function fetchSupabaseStaffCalendarConnection(
  staffId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<CalendarConnection | null> {
  const cleanId = staffId.trim();
  if (!cleanId) return null;
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const res = await supabase
    .from('calendar_connections')
    .select('*')
    .eq('staff_id', cleanId)
    .eq('is_connected', true)
    .limit(1)
    .maybeSingle();
  return res.data ? mapCalendarConnectionRow(res.data) : null;
}

export async function fetchSupabaseActiveLoyaltyProgram(
  clientOverride?: SupabaseClient<Database>,
): Promise<LoyaltyProgram | null> {
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const res = await supabase
    .from('loyalty_programs')
    .select('*')
    .eq('is_active', true)
    .limit(1)
    .maybeSingle();
  return res.data ? mapLoyaltyProgramRow(res.data) : null;
}

export async function fetchSupabaseClientLoyaltyStamps(
  clientId: string,
  programId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<LoyaltyStamp[]> {
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const { data } = await supabase
    .from('loyalty_stamps')
    .select('*')
    .eq('client_id', clientId)
    .eq('program_id', programId);
  return (data ?? []).map(mapLoyaltyStampRow);
}

export async function fetchSupabaseHasOverlappingBooking(
  params: {
    staffId: string;
    excludeBookingId: string;
    occStartIso: string;
    occEndIso: string;
  },
  clientOverride?: SupabaseClient<Database>,
): Promise<boolean> {
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const { data } = await supabase
    .from('bookings')
    .select('id')
    .eq('staff_id', params.staffId)
    .neq('id', params.excludeBookingId)
    .in('status', ['pending_payment', 'pending_confirmation', 'confirmed'])
    .lt('occupied_start_at', params.occEndIso)
    .gt('occupied_end_at', params.occStartIso)
    .limit(1);
  return (data ?? []).length > 0;
}

export async function fetchSupabaseClientLoyaltySummary(
  clientId: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<PublicLoyaltySummaryDTO | null> {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) return null;
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const [programsRes, stampsRes] = await Promise.all([
    supabase.from('loyalty_programs').select('*').eq('is_active', true),
    supabase.from('loyalty_stamps').select('*').eq('client_id', cleanClientId),
  ]);
  const activeProgramRow = (programsRes.data ?? [])[0] ?? null;
  if (!activeProgramRow) return null;
  const activeProgram = mapLoyaltyProgramRow(activeProgramRow);
  const stamps = (stampsRes.data ?? []).map(mapLoyaltyStampRow);
  let rewardServiceName: string | null = null;
  if (activeProgram.rewardServiceId) {
    const rewardRes = await supabase
      .from('services')
      .select('name')
      .eq('id', activeProgram.rewardServiceId)
      .maybeSingle();
    rewardServiceName = rewardRes.data?.name ?? null;
  }
  return PublicLoyaltySummarySchema.parse(
    computeClientLoyaltySummary(activeProgram, stamps, cleanClientId, rewardServiceName),
  );
}

export async function fetchSupabaseClientIdsByPhone(
  phoneE164: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<string[]> {
  const normalized = normalizePhoneE164(phoneE164);
  if (!normalized) return [];
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const { data } = await supabase
    .from('clients')
    .select('id, phone_e164')
    .in('phone_e164', phoneLookupVariants(normalized));
  return (data ?? [])
    .filter((row) => phonesMatchE164(row.phone_e164, normalized))
    .map((row) => row.id);
}

export interface SupabaseOverdueWaitlistContext {
  settings: SalonSettings;
  overdue: WaitlistEntry[];
  waiting: WaitlistEntry[];
  services: Service[];
  staff: StaffMember[];
  activeBookings: Array<{
    staffId: string;
    status: Booking['status'];
    occupiedStartAt: string;
    occupiedEndAt: string;
  }>;
  clients: ClientProfile[];
}

export async function fetchSupabaseOverdueWaitlistContext(
  nowIso: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<SupabaseOverdueWaitlistContext | null> {
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const overdueRes = await supabase
    .from('waitlist_entries')
    .select('*')
    .eq('status', 'notified')
    .lte('priority_offer_expires_at', nowIso);
  const overdue = (overdueRes.data ?? []).map(mapWaitlistRow);
  if (overdue.length === 0) {
    return null;
  }

  const [settingsRes, waitingRes, servicesRes, staffRes, activeBookingsRes] =
    await Promise.all([
      supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
      supabase.from('waitlist_entries').select('*').eq('status', 'waiting'),
      supabase.from('services').select('*'),
      supabase.from('staff_members').select('*'),
      supabase
        .from('bookings')
        .select('staff_id, status, occupied_start_at, occupied_end_at')
        .in('status', ['pending_payment', 'pending_confirmation', 'confirmed'])
        .gte('occupied_end_at', nowIso),
    ]);

  if (!settingsRes.data) {
    throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
  }

  const waiting = (waitingRes.data ?? []).map(mapWaitlistRow);
  const waitingPhoneVariants = Array.from(
    new Set(
      waiting.flatMap((entry) => {
        const normalized = normalizePhoneE164(entry.clientPhoneE164);
        return normalized ? phoneLookupVariants(normalized) : [];
      }),
    ),
  );
  const clientsRes =
    waitingPhoneVariants.length > 0
      ? await supabase
          .from('clients')
          .select('*')
          .in('phone_e164', waitingPhoneVariants)
      : { data: [] as Tables['clients']['Row'][] };

  return {
    settings: mapSettingsRow(settingsRes.data),
    overdue,
    waiting,
    services: (servicesRes.data ?? []).map(mapServiceRow),
    staff: (staffRes.data ?? []).map((row) => mapStaffRow(row, [])),
    activeBookings: (activeBookingsRes.data ?? []).map((row) => ({
      staffId: row.staff_id,
      status: row.status,
      occupiedStartAt: row.occupied_start_at,
      occupiedEndAt: row.occupied_end_at,
    })),
    clients: (clientsRes.data ?? []).map(mapClientRow),
  };
}

export interface SupabaseTouchUpContext {
  workflowId: string;
  settings: SalonSettings;
  candidates: BookingWithRelations[];
  newerBookings: Array<{
    id: string;
    clientId: string;
    status: Booking['status'];
    startAt: string;
  }>;
}

export async function fetchSupabaseTouchUpContext(
  minEndIso: string,
  maxEndIso: string,
  clientOverride?: SupabaseClient<Database>,
): Promise<SupabaseTouchUpContext | null> {
  const supabase = clientOverride ?? createSupabaseAdminClient();
  const workflowsRes = await supabase
    .from('notification_workflows')
    .select('*')
    .eq('trigger_event', 'after_booking')
    .eq('is_enabled', true);
  const touchUpWorkflow = (workflowsRes.data ?? [])
    .map(mapWorkflowRow)
    .find((w) => w.offsetMinutes >= 1440);
  if (!touchUpWorkflow) {
    return null;
  }

  const candidatesRes = await supabase
    .from('bookings')
    .select('*')
    .eq('status', 'completed')
    .is('touchup_invited_at', null)
    .gte('end_at', minEndIso)
    .lte('end_at', maxEndIso)
    .order('end_at', { ascending: false });
  const candidateRows = candidatesRes.data ?? [];
  if (candidateRows.length === 0) {
    return null;
  }

  const candidateBookingIds = candidateRows.map((row) => row.id);
  const candidateClientIds = Array.from(new Set(candidateRows.map((row) => row.client_id)));
  const candidateServiceIds = Array.from(new Set(candidateRows.map((row) => row.service_id)));
  const candidateStaffIds = Array.from(new Set(candidateRows.map((row) => row.staff_id)));

  const [
    settingsRes,
    newerRes,
    addonsRes,
    servicesRes,
    staffRes,
    staffServicesRes,
    clientsRes,
  ] = await Promise.all([
    supabase.from('salon_settings').select('*').eq('id', 'default').maybeSingle(),
    supabase
      .from('bookings')
      .select('id, client_id, status, start_at')
      .in('client_id', candidateClientIds)
      .gt('start_at', minEndIso),
    supabase.from('booking_addons').select('*').in('booking_id', candidateBookingIds),
    supabase.from('services').select('*').in('id', candidateServiceIds),
    supabase.from('staff_members').select('*').in('id', candidateStaffIds),
    supabase.from('staff_services').select('*').in('staff_id', candidateStaffIds),
    supabase.from('clients').select('*').in('id', candidateClientIds),
  ]);

  if (!settingsRes.data) {
    throw new PolicyError('SETTINGS_NOT_FOUND', 'Configuración del salón no encontrada.');
  }

  const settings = mapSettingsRow(settingsRes.data);
  const addonRows = addonsRes.data ?? [];
  const serviceById = new Map(
    (servicesRes.data ?? []).map((row) => {
      const mapped = mapServiceRow(row);
      return [mapped.id, mapped] as const;
    }),
  );
  const staffLinks = staffServicesRes.data ?? [];
  const staffById = new Map(
    (staffRes.data ?? []).map((row) => {
      const mapped = mapStaffRow(row, staffLinks);
      return [mapped.id, mapped] as const;
    }),
  );
  const clientById = new Map(
    (clientsRes.data ?? []).map((row) => {
      const mapped = mapClientRow(row);
      return [mapped.id, mapped] as const;
    }),
  );

  const candidates: BookingWithRelations[] = candidateRows.map((row) => {
    const mapped = mapBookingRow(row, addonRows);
    return {
      ...mapped,
      service: serviceById.get(mapped.serviceId) ?? buildFallbackServiceForBooking(mapped),
      staff:
        staffById.get(mapped.staffId) ??
        buildFallbackStaffForBooking(mapped, settings.defaultCommissionPercent),
      client: clientById.get(mapped.clientId) ?? buildFallbackClientForBooking(mapped),
      review: null,
    };
  });

  return {
    workflowId: touchUpWorkflow.id,
    settings,
    candidates,
    newerBookings: (newerRes.data ?? []).map((row) => ({
      id: row.id,
      clientId: row.client_id,
      status: row.status,
      startAt: row.start_at,
    })),
  };
}
