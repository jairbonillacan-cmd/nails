import type { SupabaseClient } from '@supabase/supabase-js';
import {
  normalizePhoneE164,
  phonesMatchE164,
} from '../format';
import { computeClientLoyaltySummary } from '../loyalty/stamps';
import {
  PublicLoyaltySummarySchema,
  type PublicLoyaltySummaryDTO,
} from '../public-dto';
import type {
  Booking,
  BookingWithRelations,
  CalendarConnection,
  ClientProfile,
  InventoryItem,
  LoyaltyProgram,
  LoyaltyStamp,
  PaymentSplit,
  SalonSettings,
  Service,
  ServiceAddon,
  StaffMember,
  WaitlistEntry,
} from '../types';
import type { Database } from './database.types';
import { createSupabaseAdminClient } from './supabase-client';
import { PolicyError } from './port';
import {
  mapSettingsRow,
  mapStaffRow,
  mapServiceRow,
  mapAddonRow,
  mapCalendarConnectionRow,
  mapClientRow,
  mapBookingRow,
  mapWorkflowRow,
  mapWaitlistRow,
  mapInventoryItemRow,
  mapPaymentSplitRow,
  mapLoyaltyProgramRow,
  mapLoyaltyStampRow,
  mapReviewRow,
  type Tables,
} from './supabase-mappers';
import {
  buildFallbackServiceForBooking,
  buildFallbackStaffForBooking,
  buildFallbackClientForBooking,
} from './supabase-assemblers';
export function phoneLookupVariants(canonicalPhone: string): string[] {
  const variants = new Set<string>([canonicalPhone]);
  const digits = canonicalPhone.replace(/\D/g, '');
  if (digits.startsWith('52') && digits.length === 12) {
    variants.add(`+521${digits.slice(2)}`);
  } else if (digits.startsWith('521') && digits.length === 13) {
    variants.add(`+52${digits.slice(3)}`);
  }
  return Array.from(variants);
}

export async function hydrateBookingRowWithClient(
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

