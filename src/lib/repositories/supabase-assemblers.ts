import {
  buildTouchUpBookingUrl,
  computeSuggestedTouchUpDateKey,
  normalizeTouchUpDays,
} from '../booking/recurrence';
import { getDateKeyInTimezone } from '../format';
import { computeClientPackageBalance } from '../loyalty/packages';
import { computeClientLoyaltySummary } from '../loyalty/stamps';
import {
  ClientPortalSnapshotDTOSchema,
  PublicLoyaltySummarySchema,
  toPublicClientPackageDTO,
  type ClientPortalBookingDTO,
  type ClientPortalSnapshotDTO,
} from '../public-dto';
import type {
  Booking,
  BookingWithRelations,
  ClientProfile,
  Service,
  StaffMember,
} from '../types';
import type { Database } from './database.types';
import {
  type AdminBookingsRangeData,
  type ExecutiveReportData,
} from './port';
import {
  indexBookingAddonsByBookingId,
  indexRulesByScheduleId,
  indexStaffServicesByStaffId,
  mapStaffRow,
  mapServiceRow,
  mapScheduleRow,
  mapClientRow,
  mapBookingRow,
  mapFunnelEventRow,
  mapReviewRow,
  mapCashEntryRow,
  mapPaymentSplitRow,
  mapLoyaltyProgramRow,
  mapLoyaltyStampRow,
  mapClientPackageRow,
  type Tables,
} from './supabase-mappers';
export function buildFallbackServiceForBooking(booking: Booking): Service {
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

export function buildFallbackStaffForBooking(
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

export function buildFallbackClientForBooking(booking: Booking): ClientProfile {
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

export interface ExecutiveReportBookingRow {
  id: string;
  booking_code: string;
  service_id: string;
  extra_service_ids?: string[] | null;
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

export function buildEmptyClientPortalSnapshot(phoneE164: string): ClientPortalSnapshotDTO {
  return ClientPortalSnapshotDTOSchema.parse({
    phoneE164,
    clientId: null,
    clientName: null,
    bookings: [],
    loyaltySummary: null,
    packages: [],
  });
}

export function assembleClientPortalSnapshot(params: {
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

  const addonsByBookingId = indexBookingAddonsByBookingId(params.bookingAddonRows);
  const portalBookings: ClientPortalBookingDTO[] = params.bookingRows
    .map((row) => mapBookingRow(row, addonsByBookingId))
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

export function assembleAdminBookingsRangeResult(params: {
  timezone: string;
  defaultCommissionPercent: number;
  bookingRows: Tables['bookings']['Row'][];
  bookingAddonRows: Tables['booking_addons']['Row'][];
  serviceRows: Tables['services']['Row'][];
  staffRows: Tables['staff_members']['Row'][];
  staffServiceRows?: Tables['staff_services']['Row'][];
  clientRows: Tables['clients']['Row'][];
  reviewRows?: Tables['booking_reviews']['Row'][];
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
  const staffLinksByStaffId = indexStaffServicesByStaffId(params.staffServiceRows ?? []);
  const staffById = new Map<string, StaffMember>(
    params.staffRows.map((row) => {
      const mapped = mapStaffRow(row, staffLinksByStaffId);
      return [mapped.id, mapped];
    }),
  );
  const clientsById = new Map<string, ClientProfile>(
    params.clientRows.map((row) => {
      const mapped = mapClientRow(row);
      return [mapped.id, mapped];
    }),
  );
  const reviewsByBookingId = new Map(
    (params.reviewRows ?? []).map((row) => {
      const mapped = mapReviewRow(row);
      return [mapped.bookingId, mapped] as const;
    }),
  );

  const addonsByBookingId = indexBookingAddonsByBookingId(params.bookingAddonRows);
  const bookingIdSet = new Set(params.bookingRows.map((row) => row.id));
  const bookings: BookingWithRelations[] = params.bookingRows
    .map((row) => {
      const mapped = mapBookingRow(row, addonsByBookingId);
      const service =
        servicesById.get(mapped.serviceId) ?? buildFallbackServiceForBooking(mapped);
      const staff =
        staffById.get(mapped.staffId) ??
        buildFallbackStaffForBooking(mapped, params.defaultCommissionPercent);
      const client =
        clientsById.get(mapped.clientId) ?? buildFallbackClientForBooking(mapped);
      const review = reviewsByBookingId.get(mapped.id) ?? null;
      return { ...mapped, service, staff, client, review };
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

export function assembleExecutiveReportData(params: {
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
    extraServiceIds: Array.isArray(row.extra_service_ids)
      ? row.extra_service_ids.filter((id): id is string => typeof id === 'string')
      : [],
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
  const rulesByScheduleId = indexRulesByScheduleId(params.ruleRows);
  const allSchedules = params.scheduleRows.map((row) =>
    mapScheduleRow(row, rulesByScheduleId),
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
