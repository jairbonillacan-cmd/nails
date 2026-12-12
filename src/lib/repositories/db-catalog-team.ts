import crypto from 'node:crypto';
import {
  humanizeError,
} from '../errors/humanize';
import {
  expandPlainDateRange,
  getMexicoOfficialHolidays,
} from '../availability/holidays-mx';
import {
  computeClientLoyaltySummary,
} from '../loyalty/stamps';
import {
  isManageLinkExpired,
} from '../cita/manage-link';
import {
  resolveCajaConfig,
} from '../caja/caja-config';
import {
  generateId,
} from '../clock';
import {
  phonesMatchE164,
  getDateKeyInTimezone,
  normalizePhoneE164,
  slugify,
} from '../format';
import {
  PublicLoyaltySummarySchema,
  type PublicLoyaltySummaryDTO,
} from '../public-dto';
import {
  publishRealtimeEvent,
} from '../realtime';
import {
  createSupabaseAdminClient,
  isSupabaseEnabled,
} from './supabase-client';
import {
  createSupabaseRepository,
} from './supabase-repo';
import {
  fetchSupabaseServicesByIds,
} from './supabase-lookups';
import {
  PolicyError,
  type ClientArcoExport,
  type InactiveClientRecord,
  type NearRewardClientRecord,
  type UpdateClientNotesInput,
  normalizeInstagramHandle,
} from './port';
import {
  applySafeSettingsShape,
  withWriteLock,
  getSnapshot,
} from './demo-store';
import type {
  AdminUser,
  AvailabilityRule,
  Booking,
  BookingReview,
  ClientProfile,
  Coupon,
  DateOverride,
  DemoDatabase,
  InventoryItem,
  LoyaltyStamp,
  PaymentMethod,
  SalonSettings,
  Service,
  ServiceCategory,
  ServiceAddon,
  StaffMember,
  WaitlistEntry,
} from '../types';

export async function saveOnboardingSetup(params: {
  businessType?: string;
  teamSizeTier?: string;
  salonName?: string;
  serviceMode?: 'studio' | 'home' | 'online';
  address?: string;
  soundAlertsEnabled?: boolean;
  onboardingCompleted?: boolean;
  starterService?: {
    id?: string;
    name: string;
    priceCents: number;
    durationMinutes: number;
    isStartingPrice?: boolean;
  };
}): Promise<{ settings: SalonSettings; starterService: Service | null }> {
  if (isSupabaseEnabled()) {
    const repo = createSupabaseRepository();
    const settings = await repo.updateSalonSettings({
      ...(params.salonName?.trim() ? { name: params.salonName.trim() } : {}),
      ...(params.businessType !== undefined ? { businessType: params.businessType } : {}),
      ...(params.teamSizeTier !== undefined ? { teamSizeTier: params.teamSizeTier } : {}),
      ...(params.serviceMode !== undefined ? { serviceMode: params.serviceMode } : {}),
      ...(params.address !== undefined ? { address: params.address } : {}),
      ...(params.soundAlertsEnabled !== undefined
        ? { soundAlertsEnabled: params.soundAlertsEnabled }
        : {}),
      ...(params.onboardingCompleted !== undefined
        ? { onboardingCompleted: params.onboardingCompleted }
        : {}),
    });
    let starterService: Service | null = null;
    if (params.starterService) {
      const depositCents = settings.depositAmountCents ?? 20000;
      starterService = await repo.upsertService({
        ...(params.starterService.id ? { id: params.starterService.id } : {}),
        name: params.starterService.name,
        priceCents: params.starterService.priceCents,
        durationMinutes: params.starterService.durationMinutes,
        isStartingPrice: params.starterService.isStartingPrice ?? false,
        requiresConfirmation: depositCents > 0,
        depositRequired: depositCents > 0,
        depositAmountCents: depositCents,
        allowInspoPhoto: true,
        isActive: true,
        isFeatured: true,
      });
    }
    return { settings, starterService };
  }
  return withWriteLock((db) => {
    const nowIso = new Date().toISOString();
    const existingHash = db.settings.ownerPinHash ?? null;
    db.settings = applySafeSettingsShape(
      {
        ...db.settings,
        ...(params.salonName?.trim() ? { name: params.salonName.trim() } : {}),
        ...(params.businessType !== undefined ? { businessType: params.businessType } : {}),
        ...(params.teamSizeTier !== undefined ? { teamSizeTier: params.teamSizeTier } : {}),
        ...(params.serviceMode !== undefined ? { serviceMode: params.serviceMode } : {}),
        ...(params.address !== undefined ? { address: params.address } : {}),
        ...(params.soundAlertsEnabled !== undefined
          ? { soundAlertsEnabled: params.soundAlertsEnabled }
          : {}),
        ...(params.onboardingCompleted !== undefined
          ? { onboardingCompleted: params.onboardingCompleted }
          : {}),
        updatedAt: nowIso,
      },
      existingHash,
    );

    let starterService: Service | null = null;
    if (params.starterService) {
      const existing = params.starterService.id
        ? db.services.find((s) => s.id === params.starterService?.id)
        : null;
      if (existing) {
        existing.name = params.starterService.name;
        existing.priceCents = params.starterService.priceCents;
        existing.durationMinutes = params.starterService.durationMinutes;
        if (params.starterService.isStartingPrice !== undefined) {
          existing.isStartingPrice = params.starterService.isStartingPrice;
        }
        starterService = existing;
      } else {
        const depositCents = db.settings.depositAmountCents ?? 20000;
        const created: Service = {
          id: generateId('srv'),
          categoryId: db.categories[0]?.id ?? null,
          name: params.starterService.name,
          slug: `${slugify(params.starterService.name)}-${generateId().slice(0, 6)}`,
          description: '',
          durationMinutes: params.starterService.durationMinutes,
          priceCents: params.starterService.priceCents,
          isStartingPrice: params.starterService.isStartingPrice ?? false,
          bufferBeforeMinutes: 0,
          bufferAfterMinutes: 0,
          requiresConfirmation: depositCents > 0,
          depositRequired: depositCents > 0,
          depositAmountCents: depositCents,
          allowInspoPhoto: true,
          isActive: true,
          isFeatured: true,
          displayOrder: db.services.length,
          imageUrl: null,
        };
        db.services.push(created);
        for (const st of db.staff) {
          if (!st.serviceIds.includes(created.id)) {
            st.serviceIds.push(created.id);
          }
        }
        starterService = created;
      }
      publishRealtimeEvent('availability_updated');
    }

    publishRealtimeEvent('settings_updated');
    return { settings: db.settings, starterService };
  });
}

export async function upsertServiceCategory(input: {
  id?: string;
  name: string;
  displayOrder?: number;
}): Promise<ServiceCategory> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertServiceCategory(input);
  }
  return withWriteLock((db) => {
    const name = input.name.trim();
    const existing = input.id ? db.categories.find((c) => c.id === input.id) : null;
    if (existing) {
      existing.name = name;
      if (input.displayOrder !== undefined) existing.displayOrder = input.displayOrder;
      publishRealtimeEvent('availability_updated');
      return existing;
    }
    if (input.id) {
      throw new PolicyError('CATEGORY_UPDATE_FAILED', 'No se encontró la categoría.');
    }
    const baseSlug = slugify(name) || 'categoria';
    const created: ServiceCategory = {
      id: generateId('cat'),
      name,
      slug: `${baseSlug}-${generateId().slice(0, 6)}`,
      displayOrder: input.displayOrder ?? db.categories.length,
    };
    db.categories.push(created);
    publishRealtimeEvent('availability_updated');
    return created;
  });
}

export async function upsertService(
  input: Partial<Service> & { name: string; durationMinutes: number; priceCents: number },
): Promise<Service> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertService(input);
  }
  return withWriteLock((db) => {
    const existing = input.id ? db.services.find((s) => s.id === input.id) : null;
    if (existing) {
      Object.assign(existing, input);
      publishRealtimeEvent('availability_updated');
      return existing;
    }
    const created: Service = {
      id: generateId('srv'),
      categoryId: input.categoryId ?? db.categories[0]?.id ?? null,
      name: input.name,
      slug: input.slug || `${slugify(input.name)}-${generateId().slice(0, 6)}`,
      description: input.description ?? '',
      durationMinutes: input.durationMinutes,
      priceCents: input.priceCents,
      isStartingPrice: input.isStartingPrice ?? false,
      bufferBeforeMinutes: input.bufferBeforeMinutes ?? 0,
      bufferAfterMinutes: input.bufferAfterMinutes ?? 15,
      requiresConfirmation: input.requiresConfirmation ?? false,
      depositRequired: input.depositRequired ?? false,
      depositAmountCents: input.depositAmountCents ?? 0,
      allowInspoPhoto: input.allowInspoPhoto ?? true,
      isActive: input.isActive ?? true,
      isFeatured: input.isFeatured ?? true,
      isPrivate: input.isPrivate ?? false,
      displayOrder: db.services.length,
      imageUrl: input.imageUrl ?? null,
    };
    db.services.push(created);
    for (const st of db.staff) {
      if (!st.serviceIds.includes(created.id)) st.serviceIds.push(created.id);
    }
    publishRealtimeEvent('availability_updated');
    return created;
  });
}

export async function upsertAddon(
  input: Partial<ServiceAddon> & { name: string; extraMinutes: number; extraPriceCents: number },
): Promise<ServiceAddon> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertAddon(input);
  }
  return withWriteLock((db) => {
    const existing = input.id ? db.addons.find((a) => a.id === input.id) : null;
    if (existing) {
      Object.assign(existing, input);
      return existing;
    }
    const created: ServiceAddon = {
      id: `addon-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name,
      description: input.description ?? '',
      extraMinutes: input.extraMinutes,
      extraPriceCents: input.extraPriceCents,
      appliesToAll: input.appliesToAll ?? true,
      serviceIds: input.serviceIds ?? [],
      isActive: input.isActive ?? true,
      displayOrder: db.addons.length,
    };
    db.addons.push(created);
    return created;
  });
}

export async function saveStaffSchedule(
  staffId: string,
  rules: AvailabilityRule[],
): Promise<void> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().saveStaffSchedule(staffId, rules);
  }
  await withWriteLock((db) => {
    let sched = db.schedules.find((s) => s.staffId === staffId && s.isDefault);
    if (!sched) {
      sched = {
        id: `sched-${crypto.randomUUID().slice(0, 6)}`,
        staffId,
        name: 'Horario habitual',
        timezone: db.settings.timezone,
        isDefault: true,
        rules: [],
      };
      db.schedules.push(sched);
    }
    sched.rules = rules;
    publishRealtimeEvent('availability_updated', { staffId });
  });
}

function validateOverrideStaffAndRedirect(
  db: DemoDatabase,
  staffId: string,
  redirectStaffId?: string | null,
): string | null {
  if (!db.staff.some((s) => s.id === staffId)) {
    throw new PolicyError('STAFF_NOT_FOUND', 'Profesional no encontrada.');
  }
  const cleanRedirect = redirectStaffId?.trim() || null;
  if (!cleanRedirect) return null;
  if (cleanRedirect === staffId) {
    throw new PolicyError(
      'INVALID_REDIRECT_STAFF',
      'La profesional de redirección debe ser distinta a la profesional bloqueada.',
    );
  }
  if (!db.staff.some((s) => s.id === cleanRedirect && s.isActive)) {
    throw new PolicyError(
      'REDIRECT_STAFF_NOT_FOUND',
      'La profesional de redirección no existe o está inactiva.',
    );
  }
  return cleanRedirect;
}

export async function addDateOverride(
  override: Omit<DateOverride, 'id'>,
): Promise<DateOverride> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().addDateOverride(override);
  }
  return withWriteLock((db) => {
    const validatedRedirect = validateOverrideStaffAndRedirect(
      db,
      override.staffId,
      override.redirectStaffId,
    );
    const cleanPublicNote = override.publicNote?.trim();
    db.dateOverrides = db.dateOverrides.filter(
      (o) => !(o.staffId === override.staffId && o.overrideDate === override.overrideDate),
    );
    const created: DateOverride = {
      staffId: override.staffId,
      overrideDate: override.overrideDate,
      isUnavailable: override.isUnavailable,
      startTime: override.startTime,
      endTime: override.endTime,
      reason: override.reason,
      ...(cleanPublicNote ? { publicNote: cleanPublicNote } : {}),
      redirectStaffId: validatedRedirect,
      id: `ovr-${crypto.randomUUID().slice(0, 8)}`,
    };
    db.dateOverrides.push(created);
    publishRealtimeEvent('availability_updated', { staffId: override.staffId });
    return created;
  });
}

export async function addDateOverrideRange(params: {
  staffId: string;
  startDate: string;
  endDate: string;
  isUnavailable: boolean;
  startTime: string | null;
  endTime: string | null;
  reason: string;
  publicNote?: string;
  redirectStaffId?: string | null;
}): Promise<DateOverride[]> {
  let dates: string[];
  try {
    dates = expandPlainDateRange(params.startDate, params.endDate, 31);
  } catch (err) {
    throw new PolicyError(
      'INVALID_DATE_RANGE',
      err instanceof Error ? err.message : 'Rango de fechas inválido.',
    );
  }

  if (isSupabaseEnabled()) {
    const repo = createSupabaseRepository();
    const cleanPublicNote = params.publicNote?.trim();
    const created: DateOverride[] = [];
    for (const overrideDate of dates) {
      const record = await repo.addDateOverride({
        staffId: params.staffId,
        overrideDate,
        isUnavailable: params.isUnavailable,
        startTime: params.isUnavailable ? null : params.startTime,
        endTime: params.isUnavailable ? null : params.endTime,
        reason: params.reason,
        ...(cleanPublicNote ? { publicNote: cleanPublicNote } : {}),
        redirectStaffId: params.redirectStaffId ?? null,
      });
      created.push(record);
    }
    return created;
  }

  return withWriteLock((db) => {
    const validatedRedirect = validateOverrideStaffAndRedirect(
      db,
      params.staffId,
      params.redirectStaffId,
    );
    const cleanPublicNote = params.publicNote?.trim();
    const dateSet = new Set(dates);
    db.dateOverrides = db.dateOverrides.filter(
      (o) => !(o.staffId === params.staffId && dateSet.has(o.overrideDate)),
    );

    const created: DateOverride[] = dates.map((overrideDate) => ({
      id: `ovr-${crypto.randomUUID().slice(0, 8)}`,
      staffId: params.staffId,
      overrideDate,
      isUnavailable: params.isUnavailable,
      startTime: params.isUnavailable ? null : params.startTime,
      endTime: params.isUnavailable ? null : params.endTime,
      reason: params.reason,
      ...(cleanPublicNote ? { publicNote: cleanPublicNote } : {}),
      redirectStaffId: validatedRedirect,
    }));

    db.dateOverrides.push(...created);
    publishRealtimeEvent('availability_updated', { staffId: params.staffId });
    return created;
  });
}

export async function preloadMexicoHolidays(params: {
  year: number;
  staffId: string;
  publicNote?: string;
  redirectStaffId?: string | null;
}): Promise<{ created: DateOverride[]; skippedDates: string[]; year: number }> {
  let holidays: ReturnType<typeof getMexicoOfficialHolidays>;
  try {
    holidays = getMexicoOfficialHolidays(params.year);
  } catch (err) {
    throw new PolicyError(
      'INVALID_YEAR',
      err instanceof Error ? err.message : 'Año inválido.',
    );
  }

  if (isSupabaseEnabled()) {
    const repo = createSupabaseRepository();
    const [settings, existingDates] = await Promise.all([
      repo.getSalonSettings(),
      repo.listStaffOverrideDates(params.staffId),
    ]);
    const existingDateSet = new Set(existingDates);
    const tz = settings.timezone || 'America/Mexico_City';
    const todayKey = getDateKeyInTimezone(new Date(), tz);
    const created: DateOverride[] = [];
    const skippedDates: string[] = [];

    for (const holiday of holidays) {
      if (holiday.date < todayKey) continue;
      if (existingDateSet.has(holiday.date)) {
        skippedDates.push(holiday.date);
        continue;
      }
      const cleanNote = params.publicNote?.trim() || `Cerrado por ${holiday.name}`;
      const record = await repo.addDateOverride({
        staffId: params.staffId,
        overrideDate: holiday.date,
        isUnavailable: true,
        startTime: null,
        endTime: null,
        reason: `Festivo MX: ${holiday.name}`,
        publicNote: cleanNote,
        redirectStaffId: params.redirectStaffId ?? null,
      });
      created.push(record);
    }

    return {
      created,
      skippedDates,
      year: params.year,
    };
  }

  return withWriteLock((db) => {
    const validatedRedirect = validateOverrideStaffAndRedirect(
      db,
      params.staffId,
      params.redirectStaffId,
    );
    const tz = db.settings.timezone || 'America/Mexico_City';
    const todayKey = getDateKeyInTimezone(new Date(), tz);
    const created: DateOverride[] = [];
    const skippedDates: string[] = [];

    for (const holiday of holidays) {
      if (holiday.date < todayKey) continue;
      const alreadyExists = db.dateOverrides.some(
        (o) => o.staffId === params.staffId && o.overrideDate === holiday.date,
      );
      if (alreadyExists) {
        skippedDates.push(holiday.date);
        continue;
      }
      const cleanNote = params.publicNote?.trim() || `Cerrado por ${holiday.name}`;
      const record: DateOverride = {
        id: `ovr-${crypto.randomUUID().slice(0, 8)}`,
        staffId: params.staffId,
        overrideDate: holiday.date,
        isUnavailable: true,
        startTime: null,
        endTime: null,
        reason: `Festivo MX: ${holiday.name}`,
        publicNote: cleanNote,
        redirectStaffId: validatedRedirect,
      };
      db.dateOverrides.push(record);
      created.push(record);
    }

    if (created.length > 0) {
      publishRealtimeEvent('availability_updated', { staffId: params.staffId });
    }

    return {
      created,
      skippedDates,
      year: params.year,
    };
  });
}

export async function deleteDateOverride(id: string): Promise<void> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().deleteDateOverride(id);
  }
  await withWriteLock((db) => {
    db.dateOverrides = db.dateOverrides.filter((o) => o.id !== id);
    publishRealtimeEvent('availability_updated');
  });
}

export function computeClientLoyaltySummaryFromDb(
  db: Readonly<DemoDatabase>,
  clientId: string,
): PublicLoyaltySummaryDTO | null {
  const activeProgram = (db.loyaltyPrograms ?? []).find((p) => p.isActive);
  if (!activeProgram) return null;
  const rewardServiceName = activeProgram.rewardServiceId
    ? db.services.find((s) => s.id === activeProgram.rewardServiceId)?.name ?? null
    : null;
  const summary = computeClientLoyaltySummary(
    activeProgram,
    db.loyaltyStamps ?? [],
    clientId,
    rewardServiceName,
  );
  return PublicLoyaltySummarySchema.parse(summary);
}

export function getClientLoyaltySummary(clientId: string): PublicLoyaltySummaryDTO | null {
  return computeClientLoyaltySummaryFromDb(getSnapshot(), clientId);
}

export async function getServicesByIdsAsync(
  serviceIds: readonly string[],
): Promise<Service[]> {
  const uniqueIds = Array.from(
    new Set(serviceIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  );
  if (uniqueIds.length === 0) return [];
  if (isSupabaseEnabled()) {
    return fetchSupabaseServicesByIds(uniqueIds);
  }
  const db = getSnapshot();
  const idSet = new Set(uniqueIds);
  return db.services.filter((srv) => idSet.has(srv.id));
}

export function computeNearRewardClientsFromDb(db: Readonly<DemoDatabase>): Array<{
  clientId: string;
  fullName: string;
  phoneE164: string;
  instagramHandle: string | null;
  summary: PublicLoyaltySummaryDTO;
}> {
  const activeProgram = (db.loyaltyPrograms ?? []).find((p) => p.isActive);
  if (!activeProgram) return [];
  const rewardServiceName = activeProgram.rewardServiceId
    ? db.services.find((s) => s.id === activeProgram.rewardServiceId)?.name ?? null
    : null;
  const stamps = db.loyaltyStamps ?? [];
  const stampsByClientId = new Map<string, LoyaltyStamp[]>();
  for (const stamp of stamps) {
    const list = stampsByClientId.get(stamp.clientId);
    if (list) list.push(stamp);
    else stampsByClientId.set(stamp.clientId, [stamp]);
  }

  const results: Array<{
    clientId: string;
    fullName: string;
    phoneE164: string;
    instagramHandle: string | null;
    summary: PublicLoyaltySummaryDTO;
  }> = [];

  for (const client of db.clients) {
    const summary = PublicLoyaltySummarySchema.parse(
      computeClientLoyaltySummary(
        activeProgram,
        stampsByClientId.get(client.id) ?? [],
        client.id,
        rewardServiceName,
      ),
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
}

export async function listClientsAsync(): Promise<ClientProfile[]> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().listClients();
  }
  return getSnapshot().clients;
}

export function getNearRewardClients(): NearRewardClientRecord[] {
  return computeNearRewardClientsFromDb(getSnapshot());
}

export async function getNearRewardClientsAsync(
  snapshot?: Readonly<DemoDatabase>,
): Promise<NearRewardClientRecord[]> {
  if (snapshot) {
    return computeNearRewardClientsFromDb(snapshot);
  }
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getNearRewardClients();
  }
  return getNearRewardClients();
}

export function computeInactiveClientsFromDb(
  db: Readonly<DemoDatabase>,
  inactiveDays: number,
  nowMs = Date.now(),
): InactiveClientRecord[] {
  const cutoffMs = nowMs - inactiveDays * 86_400_000;
  const serviceNameById = new Map<string, string>(
    db.services.map((srv) => [srv.id, srv.name]),
  );

  const bookingsByClientId = new Map<string, Booking[]>();
  for (const booking of db.bookings) {
    if (booking.status === 'canceled' || booking.status === 'no_show') continue;
    const list = bookingsByClientId.get(booking.clientId);
    if (list) list.push(booking);
    else bookingsByClientId.set(booking.clientId, [booking]);
  }

  const inactive: InactiveClientRecord[] = [];

  for (const client of db.clients) {
    const clientBookings = bookingsByClientId.get(client.id) ?? [];
    const hasRecentOrUpcoming = clientBookings.some(
      (b) => new Date(b.startAt).getTime() >= cutoffMs,
    );
    if (hasRecentOrUpcoming) continue;

    let lastVisitMs: number | null = null;
    let lastServiceId: string | null = null;
    let totalVisits = 0;
    for (const b of clientBookings) {
      const startMs = new Date(b.startAt).getTime();
      if (b.status === 'completed' || (b.status === 'confirmed' && startMs <= nowMs)) {
        totalVisits += 1;
        if (lastVisitMs === null || startMs > lastVisitMs) {
          lastVisitMs = startMs;
          lastServiceId = b.serviceId;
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
}

export function getInactiveClients(inactiveDays: number): InactiveClientRecord[] {
  return computeInactiveClientsFromDb(getSnapshot(), inactiveDays);
}

export async function getInactiveClientsAsync(
  inactiveDays: number,
  snapshot?: Readonly<DemoDatabase>,
): Promise<InactiveClientRecord[]> {
  if (snapshot) {
    return computeInactiveClientsFromDb(snapshot, inactiveDays);
  }
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getInactiveClients(inactiveDays);
  }
  return getInactiveClients(inactiveDays);
}

export function computeClientArcoExportFromDb(
  db: Readonly<DemoDatabase>,
  clientId: string,
  exportedAtIso = new Date().toISOString(),
): ClientArcoExport | null {
  const client = db.clients.find((c) => c.id === clientId);
  if (!client) return null;

  const bookings = db.bookings
    .filter((b) => b.clientId === client.id)
    .map((b) => ({
      id: b.id,
      bookingCode: b.bookingCode,
      serviceId: b.serviceId,
      extraServiceIds: b.extraServiceIds ?? [],
      staffId: b.staffId,
      startAt: b.startAt,
      endAt: b.endAt,
      status: b.status,
      source: b.source,
      subtotalCents: b.subtotalCents,
      discountCents: b.discountCents,
      totalPriceCents: b.totalPriceCents,
      depositAmountCents: b.depositAmountCents,
      clientNotes: b.clientNotes,
      createdAt: b.createdAt,
    }));
  const bookingIds = new Set(bookings.map((b) => b.id));
  const consents = (db.consents ?? []).filter((c) => c.clientId === client.id);
  const loyaltySummary = computeClientLoyaltySummaryFromDb(db, client.id);
  const paymentSplits = (db.paymentSplits ?? []).filter((s) =>
    bookingIds.has(s.bookingId),
  );

  return {
    exportedAt: exportedAtIso,
    privacyPolicyVersion: db.settings.privacyPolicyVersion ?? '2026-11',
    client,
    bookings,
    consents,
    loyaltySummary,
    paymentSplits,
  };
}

export function getClientArcoExport(clientId: string): ClientArcoExport | null {
  return computeClientArcoExportFromDb(getSnapshot(), clientId);
}

export async function getClientArcoExportAsync(
  clientId: string,
): Promise<ClientArcoExport | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getClientArcoExport(clientId);
  }
  return getClientArcoExport(clientId);
}

export async function upsertStaffMember(
  input: Partial<StaffMember> & { name: string },
): Promise<StaffMember> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertStaffMember(input);
  }
  return withWriteLock((db) => {
    if (input.id) {
      const existing = db.staff.find((s) => s.id === input.id);
      if (!existing) {
        throw new PolicyError('STAFF_NOT_FOUND', 'Profesional no encontrada.');
      }
      if (input.name !== undefined) existing.name = input.name.trim();
      if (input.roleTitle !== undefined) {
        existing.roleTitle = input.roleTitle.trim() || 'Nail Artist';
      }
      if (input.bio !== undefined) existing.bio = input.bio.trim();
      if (input.avatarUrl !== undefined) existing.avatarUrl = input.avatarUrl;
      if (input.bookingSlug !== undefined) existing.bookingSlug = input.bookingSlug;
      if (input.notificationEmail !== undefined) {
        const cleanedEmail = (input.notificationEmail ?? '').trim().toLowerCase();
        existing.notificationEmail = cleanedEmail || null;
      }
      if (input.commissionPercent !== undefined) {
        existing.commissionPercent = input.commissionPercent;
      }
      if (input.isActive !== undefined) existing.isActive = input.isActive;
      if (input.displayOrder !== undefined) existing.displayOrder = input.displayOrder;
      if (input.serviceIds !== undefined) existing.serviceIds = [...input.serviceIds];
      return { ...existing, serviceIds: [...existing.serviceIds] };
    }
    const cleanedCreatedEmail = (input.notificationEmail ?? '').trim().toLowerCase();
    const created: StaffMember = {
      id: `staff-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name,
      roleTitle: input.roleTitle?.trim() || 'Nail Artist',
      bio: input.bio?.trim() || '',
      avatarUrl: input.avatarUrl ?? null,
      bookingSlug: input.bookingSlug || slugify(input.name),
      notificationEmail: cleanedCreatedEmail || null,
      commissionPercent: input.commissionPercent ?? db.settings.defaultCommissionPercent,
      isActive: input.isActive ?? true,
      displayOrder: db.staff.length,
      serviceIds: input.serviceIds ?? db.services.map((s) => s.id),
    };
    db.staff.push(created);
    db.schedules.push({
      id: `sched-${created.id}`,
      staffId: created.id,
      name: 'Horario habitual',
      timezone: db.settings.timezone,
      isDefault: true,
      rules: [
        { id: `r-${created.id}-1`, dayOfWeek: 1, startTime: '10:00', endTime: '18:00' },
        { id: `r-${created.id}-2`, dayOfWeek: 2, startTime: '10:00', endTime: '18:00' },
        { id: `r-${created.id}-3`, dayOfWeek: 3, startTime: '10:00', endTime: '18:00' },
        { id: `r-${created.id}-4`, dayOfWeek: 4, startTime: '10:00', endTime: '18:00' },
        { id: `r-${created.id}-5`, dayOfWeek: 5, startTime: '10:00', endTime: '18:00' },
        { id: `r-${created.id}-6`, dayOfWeek: 6, startTime: '10:00', endTime: '16:00' },
      ],
    });
    return created;
  });
}

export async function upsertAdminUser(
  input: Omit<AdminUser, 'id' | 'createdAt'> & { id?: string; password?: string },
): Promise<AdminUser> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertAdminUser(input);
  }
  const safeInput = {
    ...(input.id ? { id: input.id } : {}),
    email: input.email.trim().toLowerCase(),
    fullName: input.fullName.trim(),
    role: input.role,
    staffMemberId: input.staffMemberId ?? null,
    isActive: input.isActive ?? true,
  };
  return withWriteLock((db) => {
    const duplicateEmail = db.adminUsers.find(
      (u) => u.email.toLowerCase() === safeInput.email && u.id !== safeInput.id,
    );
    if (duplicateEmail) {
      throw new PolicyError(
        'ADMIN_EMAIL_EXISTS',
        'Ya existe un usuario con ese correo electrónico.',
      );
    }
    const existing = safeInput.id
      ? db.adminUsers.find((u) => u.id === safeInput.id)
      : undefined;
    if (existing) {
      Object.assign(existing, {
        email: safeInput.email,
        fullName: safeInput.fullName,
        role: safeInput.role,
        staffMemberId: safeInput.staffMemberId,
        isActive: safeInput.isActive,
      });
      return existing;
    }
    const created: AdminUser = {
      id: `adm-${crypto.randomUUID().slice(0, 8)}`,
      email: safeInput.email,
      fullName: safeInput.fullName,
      role: safeInput.role,
      staffMemberId: safeInput.staffMemberId,
      isActive: safeInput.isActive,
      createdAt: new Date().toISOString(),
    };
    db.adminUsers.push(created);
    return created;
  });
}

export async function createClientProfile(params: {
  fullName: string;
  phone: string;
  email?: string | null;
  instagramHandle?: string | null;
  birthday?: string | null;
  notes?: string;
}): Promise<ClientProfile> {
  const normalizedInstagram = normalizeInstagramHandle(params.instagramHandle);
  if (isSupabaseEnabled()) {
    const supabase = createSupabaseAdminClient();
    const phoneE164 = normalizePhoneE164(params.phone);
    const { data, error } = await supabase
      .from('clients')
      .insert({
        full_name: params.fullName.trim(),
        phone_e164: phoneE164,
        email: params.email?.trim() || null,
        ...(normalizedInstagram ? { instagram_handle: normalizedInstagram } : {}),
        birthday: params.birthday?.trim() || null,
        notes: params.notes?.trim() || '',
        no_show_count: 0,
      })
      .select('*')
      .single();
    if (error || !data) {
      if (error?.code === '23505') {
        throw new PolicyError(
          'CLIENT_EXISTS',
          'Ya existe una clienta registrada con ese número de teléfono.',
        );
      }
      throw new PolicyError(
        'CLIENT_CREATE_FAILED',
        humanizeError(error?.message, 'No se pudo registrar a la clienta.'),
      );
    }
    return {
      id: data.id,
      fullName: data.full_name,
      phoneE164: data.phone_e164,
      email: data.email,
      ...(data.instagram_handle ? { instagramHandle: data.instagram_handle } : {}),
      birthday: data.birthday,
      notes: data.notes,
      noShowCount: data.no_show_count,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  }
  return withWriteLock((db) => {
    const phoneE164 = normalizePhoneE164(params.phone);
    const existing = db.clients.find((c) => phonesMatchE164(c.phoneE164, phoneE164));
    if (existing) {
      throw new PolicyError(
        'CLIENT_EXISTS',
        'Ya existe una clienta registrada con ese número de teléfono.',
      );
    }
    const nowIso = new Date().toISOString();
    const created: ClientProfile = {
      id: generateId('cli'),
      fullName: params.fullName.trim(),
      phoneE164,
      email: params.email?.trim() || null,
      ...(normalizedInstagram ? { instagramHandle: normalizedInstagram } : {}),
      birthday: params.birthday?.trim() || null,
      notes: params.notes?.trim() || '',
      noShowCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.clients.unshift(created);
    return created;
  });
}

export async function updateClientNotes(
  params: UpdateClientNotesInput,
): Promise<ClientProfile> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateClientNotes(params);
  }
  const hasInstagramUpdate = params.instagramHandle !== undefined;
  const normalizedInstagram = hasInstagramUpdate
    ? normalizeInstagramHandle(params.instagramHandle)
    : undefined;
  return withWriteLock((db) => {
    const client = db.clients.find((c) => c.id === params.clientId);
    if (!client) throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
    if (params.fullName !== undefined) {
      const trimmedName = params.fullName.trim();
      if (trimmedName.length < 2) {
        throw new PolicyError('INVALID_CLIENT_NAME', 'Escribe el nombre completo.');
      }
      client.fullName = trimmedName;
    }
    if (params.phone !== undefined) {
      const normalizedPhone = normalizePhoneE164(params.phone);
      const digits = normalizedPhone.replace(/\D/g, '');
      if (!normalizedPhone.startsWith('+') || digits.length < 8 || digits.length > 15) {
        throw new PolicyError('INVALID_PHONE', 'Escribe un WhatsApp válido de 10 dígitos.');
      }
      const duplicate = db.clients.find(
        (c) => c.id !== params.clientId && phonesMatchE164(c.phoneE164, normalizedPhone),
      );
      if (duplicate) {
        throw new PolicyError(
          'CLIENT_EXISTS',
          'Ya existe otra clienta registrada con ese WhatsApp.',
        );
      }
      client.phoneE164 = normalizedPhone;
    }
    if (params.notes !== undefined) client.notes = params.notes;
    if (params.birthday !== undefined) client.birthday = params.birthday;
    if (params.email !== undefined) client.email = params.email;
    if (hasInstagramUpdate) {
      client.instagramHandle = normalizedInstagram;
    }
    client.updatedAt = new Date().toISOString();
    return { ...client };
  });
}

export async function deleteClientProfile(clientId: string): Promise<ClientProfile> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().deleteClientProfile(clientId);
  }
  const cleanId = clientId.trim();
  if (!cleanId) {
    throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
  }
  return withWriteLock((db) => {
    const idx = db.clients.findIndex((c) => c.id === cleanId);
    const target = idx === -1 ? undefined : db.clients[idx];
    if (!target) {
      throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
    }
    const hasBookings = db.bookings.some((b) => b.clientId === cleanId);
    const hasPackages = (db.clientPackages ?? []).some((p) => p.clientId === cleanId);
    const hasRedemptions = (db.couponRedemptions ?? []).some((r) => r.clientId === cleanId);
    if (hasBookings || hasPackages || hasRedemptions) {
      throw new PolicyError(
        'CLIENT_HAS_HISTORY',
        'No se puede eliminar esta clienta porque ya tiene citas o paquetes registrados.',
      );
    }
    const removed: ClientProfile = { ...target };
    db.clients.splice(idx, 1);
    if (db.consents) {
      db.consents = db.consents.filter((c) => c.clientId !== cleanId);
    }
    if (db.loyaltyStamps) {
      db.loyaltyStamps = db.loyaltyStamps.filter((s) => s.clientId !== cleanId);
    }
    if (db.campaignDispatches) {
      db.campaignDispatches = db.campaignDispatches.filter((d) => d.clientId !== cleanId);
    }
    if (db.mediaAssets) {
      for (const asset of db.mediaAssets) {
        if (asset.clientId === cleanId) asset.clientId = null;
      }
    }
    for (const review of db.reviews) {
      if (review.clientId === cleanId) review.clientId = null;
    }
    return removed;
  });
}

export async function addWaitlistEntry(
  input: Omit<WaitlistEntry, 'id' | 'status' | 'notifiedAt' | 'createdAt'>,
): Promise<WaitlistEntry> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().addWaitlistEntry(input);
  }
  return withWriteLock((db) => {
    const maxExistingMs = db.waitlist.reduce((max, item) => {
      const ts = Date.parse(item.createdAt);
      return Number.isFinite(ts) && ts > max ? ts : max;
    }, 0);
    const nowMs = Date.now();
    const createdAtMs = nowMs > maxExistingMs ? nowMs : maxExistingMs + 1;
    const entry: WaitlistEntry = {
      ...input,
      clientPhoneE164: normalizePhoneE164(input.clientPhoneE164),
      id: `wl-${crypto.randomUUID().slice(0, 8)}`,
      status: 'waiting',
      notifiedAt: null,
      createdAt: new Date(createdAtMs).toISOString(),
    };
    db.waitlist.unshift(entry);
    publishRealtimeEvent('waitlist_updated');
    return entry;
  });
}

export async function updateWaitlistStatus(
  id: string,
  status: WaitlistEntry['status'],
): Promise<WaitlistEntry> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateWaitlistStatus(id, status);
  }
  return withWriteLock((db) => {
    const entry = db.waitlist.find((w) => w.id === id);
    if (!entry) throw new PolicyError('WAITLIST_NOT_FOUND', 'Registro no encontrado.');
    entry.status = status;
    if (status === 'notified') entry.notifiedAt = new Date().toISOString();
    publishRealtimeEvent('waitlist_updated');
    return entry;
  });
}

export async function submitBookingReview(params: {
  manageToken: string;
  rating: 1 | 2 | 3 | 4 | 5;
  comment: string;
  clickedGoogleReview?: boolean;
}): Promise<BookingReview> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().submitBookingReview(params);
  }
  return withWriteLock((db) => {
    const booking = db.bookings.find((b) => b.manageToken === params.manageToken);
    if (!booking || isManageLinkExpired(booking.endAt, Date.now())) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    if (booking.status === 'canceled' || booking.status === 'no_show') {
      throw new PolicyError(
        'BOOKING_REVIEW_NOT_ALLOWED',
        'No se puede calificar una cita cancelada o con inasistencia.',
      );
    }
    const existing = db.reviews.find((r) => r.bookingId === booking.id);
    if (existing) {
      existing.rating = params.rating;
      existing.comment = params.comment;
      if (params.clickedGoogleReview) existing.clickedGoogleReview = true;
      return existing;
    }
    const review: BookingReview = {
      id: `rev-${crypto.randomUUID().slice(0, 8)}`,
      bookingId: booking.id,
      clientId: booking.clientId,
      staffId: booking.staffId,
      rating: params.rating,
      comment: params.comment,
      clickedGoogleReview: Boolean(params.clickedGoogleReview),
      createdAt: new Date().toISOString(),
    };
    db.reviews.unshift(review);
    return review;
  });
}

export async function upsertCoupon(
  input: Omit<Coupon, 'id' | 'usedCount' | 'createdAt'> & { id?: string },
): Promise<Coupon> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertCoupon(input);
  }
  return withWriteLock((db) => {
    const normalizedCode = input.code.trim().toUpperCase();
    const duplicate = db.coupons.find(
      (c) => c.code.toUpperCase() === normalizedCode && c.id !== input.id,
    );
    if (duplicate) {
      throw new PolicyError(
        'COUPON_CODE_EXISTS',
        'Ya existe otro cupón o tarjeta con ese código.',
      );
    }

    if (input.id) {
      const existing = db.coupons.find((c) => c.id === input.id);
      if (!existing) {
        throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
      }
      existing.code = normalizedCode;
      existing.kind = input.kind;
      existing.discountType = input.discountType;
      existing.discountValue = input.discountValue;
      existing.remainingBalanceCents =
        input.kind === 'gift_card'
          ? (input.remainingBalanceCents ??
            existing.remainingBalanceCents ??
            input.discountValue)
          : null;
      existing.maxUses = input.maxUses;
      existing.minSubtotalCents = input.minSubtotalCents;
      existing.expiresAt = input.expiresAt;
      existing.recipientName = input.recipientName;
      existing.isActive = input.isActive;
      publishRealtimeEvent('settings_updated');
      return { ...existing };
    }

    const created: Coupon = {
      ...input,
      id: `cp-${crypto.randomUUID().slice(0, 8)}`,
      code: normalizedCode,
      usedCount: 0,
      remainingBalanceCents:
        input.kind === 'gift_card'
          ? (input.remainingBalanceCents ?? input.discountValue)
          : null,
      createdAt: new Date().toISOString(),
    };
    db.coupons.unshift(created);
    publishRealtimeEvent('settings_updated');
    return { ...created };
  });
}

export async function deleteCoupon(id: string): Promise<Coupon> {
  const cleanId = id.trim();
  if (!cleanId) {
    throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
  }
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().deleteCoupon(cleanId);
  }
  return withWriteLock((db) => {
    const idx = db.coupons.findIndex((c) => c.id === cleanId);
    if (idx === -1) {
      throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
    }
    const [removed] = db.coupons.splice(idx, 1);
    if (!removed) {
      throw new PolicyError('COUPON_NOT_FOUND', 'Cupón no encontrado.');
    }
    if (db.couponRedemptions) {
      db.couponRedemptions = db.couponRedemptions.filter((r) => r.couponId !== cleanId);
    }
    publishRealtimeEvent('settings_updated');
    return { ...removed };
  });
}

export async function adjustInventoryItem(params: {
  itemId?: string;
  newItem?: Omit<InventoryItem, 'id' | 'updatedAt'>;
  updateItem?: {
    id: string;
    sku?: string;
    name: string;
    category: InventoryItem['category'];
    unit: string;
    minStockAlert: number;
    costCents: number;
    retailPriceCents: number;
    isForRetail: boolean;
    isActive?: boolean;
  };
  delta?: number;
  reason?: 'restock' | 'service_usage' | 'retail_sale' | 'adjustment';
  notes?: string;
  paymentMethod?: PaymentMethod;
  staffId?: string | null;
  bookingId?: string | null;
  skipCashEntry?: boolean;
  createdBy?: string;
}): Promise<InventoryItem> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().adjustInventoryItem(params);
  }
  return withWriteLock((db) => {
    const nowIso = new Date().toISOString();
    if (params.newItem) {
      const created: InventoryItem = {
        ...params.newItem,
        id: `inv-${crypto.randomUUID().slice(0, 8)}`,
        updatedAt: nowIso,
      };
      db.inventory.unshift(created);
      return created;
    }

    if (params.updateItem) {
      const patch = params.updateItem;
      const target = db.inventory.find((i) => i.id === patch.id);
      if (!target) throw new PolicyError('ITEM_NOT_FOUND', 'Producto no encontrado.');
      if (patch.sku !== undefined) target.sku = patch.sku;
      target.name = patch.name;
      target.category = patch.category;
      target.unit = patch.unit;
      target.minStockAlert = patch.minStockAlert;
      target.costCents = patch.costCents;
      target.retailPriceCents = patch.retailPriceCents;
      target.isForRetail = patch.isForRetail;
      if (patch.isActive !== undefined) target.isActive = patch.isActive;
      target.updatedAt = nowIso;
      return target;
    }

    const item = db.inventory.find((i) => i.id === params.itemId);
    if (!item) throw new PolicyError('ITEM_NOT_FOUND', 'Producto no encontrado.');
    const delta = params.delta ?? 0;
    item.stockQuantity = Math.max(0, Number((item.stockQuantity + delta).toFixed(2)));
    item.updatedAt = nowIso;

    db.inventoryMovements.unshift({
      id: `imv-${crypto.randomUUID().slice(0, 8)}`,
      itemId: item.id,
      delta,
      reason: params.reason ?? 'adjustment',
      notes: params.notes ?? '',
      bookingId: params.bookingId ?? null,
      createdBy: params.createdBy ?? 'Admin',
      createdAt: nowIso,
    });

    if (
      !params.skipCashEntry &&
      params.reason === 'retail_sale' &&
      delta < 0 &&
      item.retailPriceCents > 0
    ) {
      const qty = Math.abs(delta);
      const retailAmountCents = Math.round(item.retailPriceCents * qty);
      const retailPct = resolveCajaConfig(db.settings.landingContent).retailCommissionPercent;
      db.cashEntries.unshift({
        id: `cash-${crypto.randomUUID().slice(0, 8)}`,
        bookingId: params.bookingId ?? null,
        staffId: params.staffId ?? null,
        entryType: 'product_sale',
        description: `Venta producto: ${item.name} (x${qty})`,
        amountCents: retailAmountCents,
        tipCents: 0,
        commissionCents: Math.round((retailAmountCents * retailPct) / 100),
        paymentMethod: params.paymentMethod ?? 'cash',
        occurredAt: nowIso,
        recordedBy: params.createdBy ?? 'Admin',
      });
    }

    return item;
  });
}

