import type {
  SupabaseClient,
} from '@supabase/supabase-js';
import {
  sanitizeUtmToken,
} from '../attribution';
import {
  computeServiceTotals,
  type AvailabilityContext,
} from '../availability/engine';
import {
  checkManagePolicyWindow,
} from '../availability/policy';
import {
  resolveInitialBookingPolicy,
} from '../booking/no-show-policy';
import {
  isActiveBookingStatus,
  transitionBookingStatus,
} from '../booking/state-machine';
import {
  isManageLinkExpired,
} from '../cita/manage-link';
import {
  computeBookingBalance,
} from '../booking/balance';
import {
  generateBookingCode,
  generateId,
  type Clock,
} from '../clock';
import {
  isSafeExternalProofUrl,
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
  canRedeemPackageSession,
} from '../loyalty/packages';
import {
  selectNextWaitlistCandidate,
  shouldSkipWhatsappCascade,
  WAITLIST_OFFER_TTL_MINUTES,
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
  dispatchOutboxEvent,
} from '../use-cases/outbox';
import {
  deleteStoredMedia,
  MediaValidationError,
  storeMediaUpload,
} from '../storage/media';
import {
  findNearestAfterConflict,
  resolveBookableSlotFromContext,
  validateBookingMediaField,
} from './booking-slot-helpers';
import type {
  AdminUser,
  BookingWithRelations,
  ClientPackage,
  ClientProfile,
  Coupon,
  MediaAssetRecord,
  SalonSettings,
  ScheduledNotification,
  Service,
  ServiceAddon,
  StaffMember,
} from '../types';
import {
  dispatchSalonBookingAlert,
  dispatchWaitlistPriorityOffer,
} from './booking-alerts';
import type {
  Database,
} from './database.types';
import {
  MaxActiveBookingsError,
  normalizeInstagramHandle,
  PolicyError,
  SlotConflictError,
  type ActiveBookingRecoveryItem,
  type CreateBookingAtomicInput,
  type ManageClientBookingInput,
  type NotificationDispatcher,
  type ProcessDueNotificationsResult,
  type RegisterMediaAssetInput,
  type UpdateBookingStatusInput,
} from './port';
import {
  indexBookingAddonsByBookingId,
  indexStaffServicesByStaffId,
  mapStaffRow,
  mapServiceRow,
  mapCalendarConnectionRow,
  mapClientRow,
  mapBookingRow,
  mapWorkflowRow,
  mapNotificationRow,
  mapCouponRow,
  mapWaitlistRow,
  mapCashEntryRow,
  mapPaymentSplitRow,
  normalizeMediaStoragePath,
  inferMediaFolder,
  inferContentTypeFromPath,
  mapClientPackageRow,
  needsSupabaseStaffAdminEmailFallback,
  type Tables,
  isUniqueViolationPgError,
  computeBusyRangeForSlotIso,
  extractPgErrorCode,
  isSlotConflictPgError,
} from './supabase-mappers';
import {
  buildFallbackServiceForBooking,
  buildFallbackStaffForBooking,
  buildFallbackClientForBooking,
} from './supabase-assemblers';
import {
  phoneLookupVariants,
} from './supabase-lookups';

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


async function assignAndDispatchSupabaseWaitlistOffer(params: {
  supabase: SupabaseClient<Database>;
  vacatedSlot: { id: string | null; serviceId: string; staffId: string; startAt: string };
  settings: SalonSettings;
  persistLogs: (
    logs: ScheduledNotification[],
    client?: SupabaseClient<Database>,
  ) => Promise<void>;
  nowMs?: number;
}): Promise<void> {
  const { supabase, vacatedSlot, settings, persistLogs } = params;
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
    (log) => persistLogs([log], supabase),
  );
}


function buildBookingClientPatch(
  existing: Tables['clients']['Row'],
  params: {
    clientName: string;
    clientEmail?: string | null;
    clientBirthday?: string | null;
    normalizedInstagram: string | null;
    nowIso: string;
    allowOverwrite: boolean;
  },
): Tables['clients']['Update'] {
  if (params.allowOverwrite) {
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
  const patch: Tables['clients']['Update'] = {
    updated_at: params.nowIso,
  };
  if (!existing.email && params.clientEmail?.trim()) {
    patch.email = params.clientEmail.trim();
  }
  if (!existing.birthday && params.clientBirthday) {
    patch.birthday = params.clientBirthday;
  }
  if (!existing.instagram_handle && params.normalizedInstagram) {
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


export interface SupabaseBookingsWriteDeps {
  loadPublicAvailabilityContext: (params: {
    serviceId: string;
    extraServiceIds?: string[];
    addonIds: string[];
    sessionToken?: string | null;
    ignoreBookingId?: string | null;
    waitlistOfferToken?: string | null;
    busyRange?: { fromIso: string; toIso: string };
  }) => Promise<{
    ctx: AvailabilityContext;
    settings: SalonSettings;
    service: Service;
    extraServices: Service[];
    addons: ServiceAddon[];
    eligibleStaff: StaffMember[];
  }>;
  getSalonSettings: () => Promise<SalonSettings>;
  registerMediaAssetInternal: (input: RegisterMediaAssetInput) => Promise<MediaAssetRecord>;
  persistScheduledNotifications: (logs: ScheduledNotification[]) => Promise<void>;
  validateCouponCode: (
    code: string,
    subtotalCents: number,
    clientId?: string | null,
  ) => Promise<
    | { valid: true; coupon: Coupon; discountCents: number }
    | { valid: false; error: string }
  >;
  hydrateBookingRowTargeted: (bookingRow: Tables['bookings']['Row']) => Promise<BookingWithRelations>;
  getBookingByIdHydrated: (bookingId: string) => Promise<BookingWithRelations>;
  listActiveAdminUsers: () => Promise<AdminUser[]>;
  runPostCommitSideEffects: (task: Promise<void>, maxWaitMs?: number) => Promise<void>;
  persistSupabaseScheduledNotifications: (
    logs: ScheduledNotification[],
    client?: SupabaseClient<Database>,
  ) => Promise<void>;
}

export function createSupabaseBookingWriteMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
  deps: SupabaseBookingsWriteDeps,
) {
  const {
    loadPublicAvailabilityContext,
    getSalonSettings,
    registerMediaAssetInternal,
    persistScheduledNotifications,
    validateCouponCode,
    hydrateBookingRowTargeted,
    getBookingByIdHydrated,
    listActiveAdminUsers,
    runPostCommitSideEffects,
    persistSupabaseScheduledNotifications,
  } = deps;
  const methods = {
    async createBookingAtomic(
      params: CreateBookingAtomicInput,
    ): Promise<BookingWithRelations> {
      const supabase = getClient();
      const phoneE164 = normalizePhoneE164(params.clientPhone);

      const assertCompatibleIdempotentBooking = (
        existing: BookingWithRelations,
      ): BookingWithRelations => {
        const sameService = existing.serviceId === params.serviceId;
        const sameStart =
          Date.parse(existing.startAt) === Date.parse(params.startAt);
        const sameClient = phonesMatchE164(existing.client.phoneE164, phoneE164);
        if (!sameService || !sameStart || !sameClient) {
          throw new PolicyError(
            'IDEMPOTENCY_CONFLICT',
            'La clave de confirmación ya corresponde a otra cita. Actualiza la página e intenta de nuevo.',
          );
        }
        return existing;
      };

      if (params.idempotencyKey) {
        const existingRes = await supabase
          .from('bookings')
          .select('id')
          .eq('idempotency_key', params.idempotencyKey)
          .maybeSingle();
        if (existingRes.data?.id) {
          const existing = await getBookingByIdHydrated(existingRes.data.id);
          return assertCompatibleIdempotentBooking(existing);
        }
      }

      if (params.couponCode?.trim() && params.redeemClientPackageId?.trim()) {
        throw new PolicyError(
          'DISCOUNT_STACKING_NOT_ALLOWED',
          'No es posible combinar un cupón o tarjeta de regalo con un paquete de sesiones en la misma cita.',
        );
      }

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

      const normalizedInstagram = normalizeInstagramHandle(params.clientInstagram) ?? null;
      const nowIso = clock.now().toISOString();
      const existingClientRes = await supabase
        .from('clients')
        .select('*')
        .in('phone_e164', phoneLookupVariants(phoneE164));
      const existingClientRow = (existingClientRes.data ?? []).find((row) =>
        phonesMatchE164(row.phone_e164, phoneE164),
      );

      const callerOwnsClient =
        params.source === 'manual' ||
        params.source === 'walk_in' ||
        Boolean(
          params.authenticatedClientPhoneE164 &&
            phonesMatchE164(params.authenticatedClientPhoneE164, phoneE164),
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
          let activeBookings: ActiveBookingRecoveryItem[] = [];
          if (callerOwnsClient) {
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
            activeBookings = activeFutureBookings.map((b) => ({
              bookingCode: b.booking_code,
              serviceName: serviceNameMap.get(b.service_id) ?? 'Servicio',
              staffName: staffNameMap.get(b.staff_id) ?? 'Profesional',
              startAt: b.start_at,
              manageUrl: `/cita/${b.manage_token}`,
            }));
          }
          const limitMessage = callerOwnsClient
            ? `Ya cuentas con ${activeFutureBookings.length} citas activas (límite máximo: ${maxActive}). Cancela o reagenda una cita existente antes de agendar otra.`
            : `Ya cuentas con ${activeFutureBookings.length} citas activas (límite máximo: ${maxActive}). Verifica tu WhatsApp en "Mis citas" para reprogramar o cancelar una cita existente.`;
          throw new MaxActiveBookingsError(limitMessage, activeBookings);
        }
      }

      const { slot } = resolveBookableSlotFromContext({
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
          allowOverwrite: callerOwnsClient,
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

      const totalPriceCents = Math.max(0, subtotalCents - discountCents);
      const { depositAmountCents, status, noShowPolicy } = resolveInitialBookingPolicy({
        paymentMode: settings.paymentMode,
        settingsDepositAmountCents: settings.depositAmountCents,
        noShowDepositThreshold: settings.noShowDepositThreshold,
        service,
        extraServices,
        clientNoShowCount: clientProfile.noShowCount,
        hasRedeemedPackage: Boolean(redeemedPackage),
        totalPriceCents,
        forceConfirmed: params.forceConfirmed,
      });
      let bookingCode = generateBookingCode(clock);
      let manageToken = clock.randomUUID().replace(/-/g, '');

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
          if (params.idempotencyKey) {
            const racedByKey = await supabase
              .from('bookings')
              .select('id')
              .eq('idempotency_key', params.idempotencyKey)
              .maybeSingle();
            if (racedByKey.data?.id) {
              const existing = await getBookingByIdHydrated(racedByKey.data.id);
              return assertCompatibleIdempotentBooking(existing);
            }
          }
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
            const existing = await getBookingByIdHydrated(existingByKey.data.id);
            return assertCompatibleIdempotentBooking(existing);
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
          const existing = await getBookingByIdHydrated(createdBookingId);
          return assertCompatibleIdempotentBooking(existing);
        }
      }

      let packageSessionRedeemed = false;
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
              idempotency_key: null,
              cancellation_reason: 'Sesión de paquete no disponible',
              updated_at: nowIso,
            })
            .eq('id', createdBookingId);
          throw new PolicyError(
            'PACKAGE_NOT_REDEEMABLE',
            'La sesión de tu paquete ya fue utilizada. Elige otra opción de pago.',
          );
        }
        packageSessionRedeemed = true;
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
        await supabase
          .from('bookings')
          .update({
            status: 'canceled',
            idempotency_key: null,
            package_redemption_id: null,
            cancellation_reason: 'Error al subir archivo adjunto',
            updated_at: nowIso,
          })
          .eq('id', createdBookingId);
        if (packageSessionRedeemed && redeemedPackage) {
          await supabase
            .from('client_packages')
            .update({
              used_sessions: redeemedPackage.usedSessions,
              redeemed_booking_ids: redeemedPackage.redeemedBookingIds ?? [],
              status: redeemedPackage.status,
            })
            .eq('id', redeemedPackage.id)
            .eq('used_sessions', redeemedPackage.usedSessions + 1);
        }
        if (appliedCouponId && discountCents > 0) {
          const releasedRes = await supabase
            .from('coupon_redemptions')
            .update({ status: 'released', released_at: nowIso })
            .eq('booking_id', createdBookingId)
            .eq('coupon_id', appliedCouponId)
            .eq('status', 'active')
            .select('id, amount_cents');
          const releasedRows = releasedRes.data ?? [];
          if (releasedRows.length > 0) {
            const couponRowRes = await supabase
              .from('coupons')
              .select('*')
              .eq('id', appliedCouponId)
              .maybeSingle();
            if (couponRowRes.data) {
              const coupon = mapCouponRow(couponRowRes.data);
              const releasedAmount = releasedRows.reduce((s, r) => s + r.amount_cents, 0);
              await supabase
                .from('coupons')
                .update({
                  used_count: Math.max(0, coupon.usedCount - 1),
                  remaining_balance_cents:
                    coupon.kind === 'gift_card'
                      ? Math.min(
                          coupon.discountValue,
                          (coupon.remainingBalanceCents ?? 0) + releasedAmount,
                        )
                      : coupon.remainingBalanceCents,
                })
                .eq('id', coupon.id);
            }
          }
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
          ? await listActiveAdminUsers()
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

      const { data: updatedRow, error: updateError } = await supabase
        .from('bookings')
        .update(updatePatch)
        .eq('id', hydratedBefore.id)
        .eq('status', prevStatus)
        .select('id')
        .maybeSingle();
      if (updateError) {
        throw new PolicyError(
          'UPDATE_FAILED',
          humanizeError(updateError.message, 'No se pudo actualizar la cita.'),
        );
      }
      if (!updatedRow) {
        throw new PolicyError(
          'INVALID_TRANSITION',
          'El estado de la cita cambió hace un momento. Actualiza la vista e intenta de nuevo.',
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
              .eq('id', pkg.id)
              .eq('used_sessions', pkg.usedSessions);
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
            const pct =
              hydrated.staff.commissionPercent ?? settings.defaultCommissionPercent;
            const unsettledDeposits = existingCash.filter(
              (entry) =>
                entry.entryType === 'deposit' &&
                entry.amountCents > 0 &&
                entry.commissionCents === 0,
            );
            const recordWrites: Array<PromiseLike<unknown>> = [];
            for (const dep of unsettledDeposits) {
              const depCommission = Math.round((dep.amountCents * pct) / 100);
              if (depCommission > 0) {
                recordWrites.push(
                  supabase
                    .from('cash_register_entries')
                    .update({
                      commission_cents: depCommission,
                      staff_id: dep.staffId ?? effect.staffId,
                    })
                    .eq('id', dep.id)
                    .eq('commission_cents', 0),
                );
              }
            }
            if (!hasServiceIncome && (amountToRecord > 0 || tipCents > 0)) {
              const paymentMethod = params.paymentMethod ?? 'card';
              const splitMethod = paymentMethod === 'gift_card' ? 'giftcard' : paymentMethod;
              const commissionCents = Math.round((amountToRecord * pct) / 100);
              const existingSplitsPaid = existingSplits
                .filter((s) => s.amountCents > 0)
                .reduce((sum, s) => sum + s.amountCents, 0);
              const splitAmountNeeded = Math.max(
                0,
                hydrated.totalPriceCents - existingSplitsPaid,
              );
              recordWrites.push(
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
              );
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
            }
            if (recordWrites.length > 0) {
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
            const releasedRes = await supabase
              .from('coupon_redemptions')
              .update({ status: 'released', released_at: nowIso })
              .eq('booking_id', hydrated.id)
              .eq('coupon_id', coupon.id)
              .eq('status', 'active')
              .select('id, amount_cents');
            const releasedRows = releasedRes.data ?? [];
            if (releasedRows.length > 0) {
              const releasedAmount = releasedRows.reduce(
                (sum, row) => sum + Math.max(0, row.amount_cents),
                0,
              );
              await supabase
                .from('coupons')
                .update({
                  used_count: Math.max(0, coupon.usedCount - 1),
                  remaining_balance_cents:
                    coupon.kind === 'gift_card'
                      ? Math.min(
                          coupon.discountValue,
                          (coupon.remainingBalanceCents ?? 0) + releasedAmount,
                        )
                      : coupon.remainingBalanceCents,
                })
                .eq('id', coupon.id);
            }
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
              ? await listActiveAdminUsers()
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
              persistLogs: persistSupabaseScheduledNotifications,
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
      if (!bookingRes.data || isManageLinkExpired(bookingRes.data.end_at, clock.nowMs())) {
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
          const normalizedPath = normalizeMediaStoragePath(rawProof);
          const ownerCheck = normalizedPath
            ? await supabase
                .from('media_assets')
                .select('booking_id')
                .eq('storage_path', normalizedPath)
                .maybeSingle()
            : { data: null };
          if (!ownerCheck.data || ownerCheck.data.booking_id !== hydratedBefore.id) {
            throw new PolicyError(
              'INVALID_MEDIA_URL',
              'Sube una foto desde tu celular o pega un enlace seguro a tu comprobante.',
            );
          }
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
              ? listActiveAdminUsers()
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
        return methods.updateBookingStatus({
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
      const { slot } = resolveBookableSlotFromContext({
        ctx,
        startAt: params.newStartAt,
        staffId: params.newStaffId || hydratedBefore.staffId,
        ignoreBookingId: hydratedBefore.id,
        conflictMessage:
          'Ese nuevo horario ya fue ocupado. Prueba con uno de los horarios cercanos.',
      });

      const nowIso = clock.now().toISOString();
      const staffChanged = slot.staffId !== hydratedBefore.staffId;
      const { data: rescheduledRow, error: rescheduleError } = await supabase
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
          ...(staffChanged ? { google_event_id: null } : {}),
          updated_at: nowIso,
        })
        .eq('id', hydratedBefore.id)
        .in('status', ['pending_payment', 'pending_confirmation', 'confirmed'])
        .select('id')
        .maybeSingle();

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
      if (!rescheduledRow) {
        throw new PolicyError(
          'INVALID_STATE',
          'Esta cita ya cambió de estado y no puede reprogramarse.',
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
        googleEventId: staffChanged ? null : hydratedBefore.googleEventId,
        updatedAt: nowIso,
      };
      const prevConnection = staffChanged
        ? ctx.calendarConnections.find(
            (c) => c.staffId === hydratedBefore.staffId && c.isConnected,
          )
        : undefined;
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
            ? listActiveAdminUsers()
            : Promise.resolve([] as AdminUser[]),
        ]);
        const enabledWorkflows = (workflowsRes.data ?? []).map(mapWorkflowRow);

        if (staffChanged && hydratedBefore.googleEventId && prevConnection) {
          await dispatchOutboxEvent({
            type: 'SyncCalendar',
            booking: hydratedBefore,
            connection: prevConnection,
            settings,
            action: 'delete',
          });
        }

        await dispatchOutboxEvent({
          type: 'SyncCalendar',
          booking: hydrated,
          connection,
          settings,
          action: !staffChanged && hydrated.googleEventId ? 'update' : 'create',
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
          persistLogs: persistSupabaseScheduledNotifications,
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
      const bookingAddonRows = indexBookingAddonsByBookingId(
        bookingAddonsRes.data ?? [],
      );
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
      const staffLinks = indexStaffServicesByStaffId(staffServicesRes.data ?? []);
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
        let res: {
          status: 'sent' | 'failed';
          providerMessageId: string | null;
          errorMessage: string | null;
        };
        try {
          res = await dispatcher({
            notification: { ...item, bodyText: item.bodyText || item.previewText },
            booking: hydrated,
            settings,
            whatsappServiceWindow:
              item.channel === 'whatsapp'
                ? resolvePrefetchedWaWindow(item.recipient)
                : undefined,
          });
        } catch (dispatchErr) {
          res = {
            status: 'failed',
            providerMessageId: null,
            errorMessage:
              dispatchErr instanceof Error
                ? dispatchErr.message
                : String(dispatchErr),
          };
        }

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

  };
  return methods;
}
