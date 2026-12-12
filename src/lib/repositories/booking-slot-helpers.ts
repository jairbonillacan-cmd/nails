import {
  assertSlotBookable,
  findNearestAvailableSlots,
  type AvailabilityContext,
  type AvailableSlot,
} from '../availability/engine';
import { isActiveBookingStatus } from '../booking/state-machine';
import {
  isSafeExternalProofUrl,
  isSafeInternalBookingMediaPath,
} from '../contracts';
import { getDateKeyInTimezone } from '../format';
import { MediaValidationError, validateMediaDataUrl } from '../storage/media';
import type {
  Booking,
  Service,
  SlotHold,
  StaffMember,
  WaitlistEntry,
} from '../types';
import { PolicyError, SlotConflictError } from './port';

export type ValidatedBookingMediaField =
  | { kind: 'none' }
  | { kind: 'url'; url: string }
  | { kind: 'data_url'; dataUrl: string };

export function isStaffEligibleForAllServices(
  staff: StaffMember,
  requiredServiceIds: readonly string[],
): boolean {
  return (
    staff.isActive &&
    (staff.serviceIds.length === 0 ||
      requiredServiceIds.every((id) => staff.serviceIds.includes(id)))
  );
}

export function validateBookingMediaField(
  value: string | null | undefined,
  folder: 'inspo' | 'proofs',
  allowInternalMediaPath = false,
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
  if (allowInternalMediaPath && isSafeInternalBookingMediaPath(trimmed, folder)) {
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

export function buildWaitlistOfferSlotHolds(
  waitlist: readonly WaitlistEntry[],
  services: readonly Service[] | ReadonlyMap<string, Service>,
  nowMs: number,
  callerOfferToken?: string | null,
): SlotHold[] {
  const trimmedToken = callerOfferToken?.trim() || null;
  const serviceLookup: ReadonlyMap<string, Service> = Array.isArray(services)
    ? new Map(services.map((srv) => [srv.id, srv]))
    : (services as ReadonlyMap<string, Service>);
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
    const matchedService = serviceLookup.get(entry.serviceId);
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

export function findNearestAfterConflict(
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

function countActiveBookingsOnDate(
  bookings: readonly Booking[],
  staffId: string,
  dateKey: string,
  tz: string,
): number {
  let count = 0;
  for (const b of bookings) {
    if (b.staffId !== staffId) continue;
    if (!isActiveBookingStatus(b.status)) continue;
    if (getDateKeyInTimezone(new Date(b.startAt), tz) === dateKey) {
      count += 1;
    }
  }
  return count;
}

export function resolveBookableSlotFromContext(params: {
  ctx: AvailabilityContext;
  startAt: string;
  staffId?: string | null;
  requiredServiceIds?: readonly string[];
  now?: Date;
  ignoreBookingId?: string;
  ignoreHoldSessionToken?: string;
  conflictMessage: string;
}): { slot: AvailableSlot; staff: StaffMember } {
  const {
    ctx,
    startAt,
    staffId,
    ignoreBookingId,
    ignoreHoldSessionToken,
    conflictMessage,
  } = params;
  const now = params.now ?? ctx.now ?? new Date();
  const requiredServiceIds = params.requiredServiceIds ?? [
    ctx.service.id,
    ...(ctx.extraServices ?? []).map((s) => s.id),
  ];

  if (staffId) {
    const requestedStaff = ctx.staffMembers.find((s) => s.id === staffId);
    if (
      !requestedStaff ||
      !isStaffEligibleForAllServices(requestedStaff, requiredServiceIds)
    ) {
      throw new PolicyError(
        'STAFF_INELIGIBLE',
        'La profesional seleccionada no está disponible para todos los servicios elegidos.',
      );
    }

    const check = assertSlotBookable(ctx, {
      startAt,
      staffId,
      now,
      ignoreBookingId,
      ignoreHoldSessionToken,
    });
    if (!check.ok) {
      if (check.code === 'SLOT_TAKEN') {
        throw new SlotConflictError(conflictMessage, check.suggestedSlots);
      }
      throw new PolicyError(check.code, check.message, check.suggestedSlots);
    }
    return { slot: check.slot, staff: requestedStaff };
  }

  const eligibleStaff = ctx.staffMembers.filter((st) =>
    isStaffEligibleForAllServices(st, requiredServiceIds),
  );
  if (eligibleStaff.length === 0) {
    throw new PolicyError(
      'STAFF_INELIGIBLE',
      'No hay profesionales disponibles para este servicio.',
      [],
    );
  }

  const parsedStartMs = new Date(startAt).getTime();
  const tz = ctx.settings.timezone || 'America/Mexico_City';
  const targetDateKey = Number.isNaN(parsedStartMs)
    ? getDateKeyInTimezone(now, tz)
    : getDateKeyInTimezone(new Date(parsedStartMs), tz);

  const rankedStaff = eligibleStaff.toSorted((a, b) => {
    const diff =
      countActiveBookingsOnDate(ctx.bookings, a.id, targetDateKey, tz) -
      countActiveBookingsOnDate(ctx.bookings, b.id, targetDateKey, tz);
    return diff !== 0 ? diff : a.displayOrder - b.displayOrder;
  });

  let sawSlotTaken = false;
  let firstFailure: Extract<ReturnType<typeof assertSlotBookable>, { ok: false }> | null =
    null;

  for (const candidate of rankedStaff) {
    const check = assertSlotBookable(ctx, {
      startAt,
      staffId: candidate.id,
      now,
      ignoreBookingId,
      ignoreHoldSessionToken,
    });
    if (check.ok) {
      return { slot: check.slot, staff: candidate };
    }
    if (check.code === 'SLOT_TAKEN') {
      sawSlotTaken = true;
    }
    if (!firstFailure) {
      firstFailure = check;
    }
  }

  const anchorIso =
    Number.isNaN(parsedStartMs) || parsedStartMs < now.getTime()
      ? now.toISOString()
      : new Date(parsedStartMs).toISOString();
  const suggestions = findNearestAvailableSlots(ctx, anchorIso, null, 3);

  if (sawSlotTaken) {
    throw new SlotConflictError(conflictMessage, suggestions);
  }
  if (firstFailure) {
    throw new PolicyError(firstFailure.code, firstFailure.message, suggestions);
  }
  throw new PolicyError(
    'OUTSIDE_HOURS',
    'No hay horarios disponibles para esta fecha.',
    suggestions,
  );
}
