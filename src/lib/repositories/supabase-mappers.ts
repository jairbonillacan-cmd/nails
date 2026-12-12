import { DEFAULT_NO_SHOW_DEPOSIT_THRESHOLD } from '../booking/no-show-policy';
import { LandingContentSchema } from '../contracts';
import { getRuntimeIntegrationStatus } from '../env';
import { humanizeError } from '../errors/humanize';
import type {
  AdminUser,
  AuditLogEntry,
  AvailabilitySchedule,
  Booking,
  BookingLayoutView,
  BookingPayment,
  BookingReview,
  CalendarConnection,
  CashRegisterEntry,
  ClientPackage,
  ClientProfile,
  ConsentRecord,
  Coupon,
  CouponRedemption,
  DateOverride,
  FunnelEventRecord,
  GalleryItem,
  InventoryItem,
  InventoryMovement,
  LoyaltyProgram,
  LoyaltyStamp,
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
  WhatsAppTemplateConfig,
  WhatsAppTemplateTriggerKey,
  WhatsAppThread,
} from '../types';
import type { Database } from './database.types';
import type { OutboxEventRecord } from './port';

export type Tables = Database['public']['Tables'];
export type Views = Database['public']['Views'];

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asString(value: unknown, fallback = ''): string {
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

export function mapLandingContent(raw: unknown): SalonSettings['landingContent'] {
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

type SalonSettingsRowWithPinFlag = Tables['salon_settings']['Row'] & {
  has_owner_pin?: boolean;
};

function mapSettingsRowBase(row: SalonSettingsRowWithPinFlag): SalonSettings {
  const hasOwnerPin = Boolean(row.owner_pin_hash) || row.has_owner_pin === true;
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
          ownerPinEnabled: row.owner_pin_enabled && hasOwnerPin,
        }
      : { ownerPinEnabled: false }),
    hasOwnerPin,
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

export function mapSettingsRow(row: Tables['salon_settings']['Row']): SalonSettings {
  return attachNonEnumerableOwnerPinHash(mapSettingsRowBase(row), row.owner_pin_hash);
}

export function needsSupabaseStaffAdminEmailFallback(
  staff: ReadonlyArray<Pick<StaffMember, 'notificationEmail'> | null | undefined>,
): boolean {
  if (!getRuntimeIntegrationStatus().resendConfigured) return false;
  return staff.some((member) => member != null && !member.notificationEmail);
}

export function indexStaffServicesByStaffId(
  rows: readonly Tables['staff_services']['Row'][],
): Map<string, Tables['staff_services']['Row'][]> {
  const map = new Map<string, Tables['staff_services']['Row'][]>();
  for (const row of rows) {
    const list = map.get(row.staff_id);
    if (list) list.push(row);
    else map.set(row.staff_id, [row]);
  }
  return map;
}

export function indexRulesByScheduleId(
  rows: readonly Tables['availability_rules']['Row'][],
): Map<string, Tables['availability_rules']['Row'][]> {
  const map = new Map<string, Tables['availability_rules']['Row'][]>();
  for (const row of rows) {
    const list = map.get(row.schedule_id);
    if (list) list.push(row);
    else map.set(row.schedule_id, [row]);
  }
  return map;
}

export function indexBookingAddonsByBookingId(
  rows: readonly Tables['booking_addons']['Row'][],
): Map<string, Tables['booking_addons']['Row'][]> {
  const map = new Map<string, Tables['booking_addons']['Row'][]>();
  for (const row of rows) {
    const list = map.get(row.booking_id);
    if (list) list.push(row);
    else map.set(row.booking_id, [row]);
  }
  return map;
}

export function mapStaffRow(
  row: Tables['staff_members']['Row'],
  staffServices:
    | readonly Tables['staff_services']['Row'][]
    | ReadonlyMap<string, readonly Tables['staff_services']['Row'][]>,
): StaffMember {
  const links = 'get' in staffServices
    ? (staffServices.get(row.id) ?? [])
    : staffServices.filter((link) => link.staff_id === row.id);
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
    serviceIds: links.map((link) => link.service_id),
  };
}

export function mapAdminUserRow(row: Tables['admin_users']['Row']): AdminUser {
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

export function mapCategoryRow(row: Tables['service_categories']['Row']): ServiceCategory {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    displayOrder: row.display_order,
  };
}

export function mapServiceRow(row: Tables['services']['Row']): Service {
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

export function mapAddonRow(row: Tables['service_addons']['Row']): ServiceAddon {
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

export function mapScheduleRow(
  row: Tables['availability_schedules']['Row'],
  rules:
    | readonly Tables['availability_rules']['Row'][]
    | ReadonlyMap<string, readonly Tables['availability_rules']['Row'][]>,
): AvailabilitySchedule {
  const matched = 'get' in rules
    ? (rules.get(row.id) ?? [])
    : rules.filter((r) => r.schedule_id === row.id);
  return {
    id: row.id,
    staffId: row.staff_id,
    name: row.name,
    timezone: row.timezone,
    isDefault: row.is_default,
    rules: matched.map((r) => ({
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

export function mapDateOverrideRow(row: Tables['date_overrides']['Row']): DateOverride {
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

export function mapPublicOverrideRow(row: Views['public_busy_overrides']['Row']): DateOverride {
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

export function mapCalendarConnectionRow(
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

export function mapClientRow(row: Tables['clients']['Row']): ClientProfile {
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

export function mapSlotHoldRow(row: Tables['slot_holds']['Row']): SlotHold {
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

export function mapBookingRow(
  row: Tables['bookings']['Row'],
  bookingAddons:
    | readonly Tables['booking_addons']['Row'][]
    | ReadonlyMap<string, readonly Tables['booking_addons']['Row'][]>,
): Booking {
  const matchedAddons = 'get' in bookingAddons
    ? (bookingAddons.get(row.id) ?? [])
    : bookingAddons.filter((a) => a.booking_id === row.id);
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
    addons: matchedAddons.map((a) => ({
      addonId: a.addon_id ?? a.id,
      name: a.name_snapshot,
      extraMinutes: a.extra_minutes,
      extraPriceCents: a.extra_price_cents,
    })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapWorkflowRow(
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

export function mapNotificationRow(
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

export function mapGalleryRow(row: Tables['gallery_items']['Row']): GalleryItem {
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

export function mapCouponRow(row: Tables['coupons']['Row']): Coupon {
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

export function mapWaitlistRow(row: Tables['waitlist_entries']['Row']): WaitlistEntry {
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

export function mapFunnelEventRow(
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

export function mapBookingPaymentRow(row: Tables['booking_payments']['Row']): BookingPayment {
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

export function mapReviewRow(row: Tables['booking_reviews']['Row']): BookingReview {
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

export function mapInventoryItemRow(row: Tables['inventory_items']['Row']): InventoryItem {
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

export function mapInventoryMovementRow(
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

export function mapCashEntryRow(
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

export function mapOutboxRow(row: Tables['outbox_events']['Row']): OutboxEventRecord {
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

export function mapPaymentSplitRow(row: Tables['payment_splits']['Row']): PaymentSplit {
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

export function mapRecurringBlockRow(row: Tables['recurring_blocks']['Row']): RecurringBlock {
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

export function mapLoyaltyProgramRow(row: Tables['loyalty_programs']['Row']): LoyaltyProgram {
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

export function mapLoyaltyStampRow(row: Tables['loyalty_stamps']['Row']): LoyaltyStamp {
  return {
    id: row.id,
    clientId: row.client_id,
    bookingId: row.booking_id,
    programId: row.program_id,
    stampedDate: row.stamped_date,
    createdAt: row.created_at,
  };
}

export function mapCouponRedemptionRow(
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

export function mapConsentRow(row: Tables['consents']['Row']): ConsentRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    bookingId: row.booking_id,
    policyVersion: row.policy_version,
    acceptedAt: row.accepted_at,
    marketingOptIn: row.marketing_opt_in,
  };
}

export function mapAuditLogRow(row: Tables['audit_logs']['Row']): AuditLogEntry {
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

export const MONTH_KEY_RE = /^\d{4}-\d{2}$/;
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toUuidOrNull(value: string | null | undefined): string | null {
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

export function normalizeMediaStoragePath(raw: string): string {
  const withoutQuery = raw.trim().split(/[?#]/)[0] ?? '';
  return withoutQuery.replace(/^\/+/, '').replace(/^api\/media\/+/, '');
}

export function inferMediaFolder(storagePath: string): MediaAssetFolder | null {
  if (storagePath.startsWith('proofs/')) return 'proofs';
  if (storagePath.startsWith('inspo/')) return 'inspo';
  if (storagePath.startsWith('gallery/')) return 'gallery';
  return null;
}

export function inferContentTypeFromPath(storagePath: string): string {
  const lower = storagePath.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

export function mapMediaAssetRow(row: Tables['media_assets']['Row']): MediaAssetRecord {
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

export function mapWhatsAppTemplateRow(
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

export function mapWhatsAppMonthlyUsageRow(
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

export function mapServicePackageRow(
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

export function mapClientPackageRow(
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

export function mapPushSubscriptionRow(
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

export function isTypedRow<T>(value: unknown): value is T {
  return isRecord(value);
}

export function asBundleRows<T>(value: unknown): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const item of value) {
    if (isTypedRow<T>(item)) {
      out.push(item);
    }
  }
  return out;
}

export function mapWhatsAppThreadRow(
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

export function mapWhatsAppMessageRow(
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

const RPC_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeRpcUuid(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return RPC_UUID_RE.test(trimmed) ? trimmed : null;
}

export function isUniqueViolationPgError(
  error: { code?: string; message?: string; details?: string } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === '23505') return true;
  const combined = `${error.message ?? ''} ${error.details ?? ''}`.toLowerCase();
  return combined.includes('duplicate key value violates unique constraint');
}

export function extractPgErrorCode(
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

export function isSlotConflictPgError(
  error: { code?: string; message?: string } | null,
): boolean {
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

export function computeBusyRangeForSlotIso(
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
