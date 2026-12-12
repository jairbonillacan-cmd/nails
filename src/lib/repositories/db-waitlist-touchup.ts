import {
  isActiveBookingStatus,
} from '../booking/state-machine';
import {
  buildTouchUpBookingUrl,
  computeSuggestedTouchUpDateKey,
  normalizeTouchUpDays,
} from '../booking/recurrence';
import {
  selectNextWaitlistCandidate,
  WAITLIST_OFFER_TTL_MINUTES,
} from '../notifications/cascade';
import {
  generateId,
} from '../clock';
import {
  getRuntimeIntegrationStatus,
} from '../env';
import {
  phonesMatchE164,
  getDateKeyInTimezone,
} from '../format';
import {
  dispatchTouchUpInviteNotification,
} from '../integrations/notifications';
import {
  dispatchOutboxEvent,
} from '../use-cases/outbox';
import {
  dispatchWaitlistPriorityOffer as dispatchSharedWaitlistPriorityOffer,
  type WaitlistOfferDispatchPayload,
} from './booking-alerts';
import {
  createSupabaseAdminClient,
  isSupabaseEnabled,
} from './supabase-client';
import {
  persistSupabaseScheduledNotifications,
} from './supabase-repo';
import {
  fetchSupabaseBookingById,
  fetchSupabaseOverdueWaitlistContext,
  fetchSupabaseTouchUpContext,
} from './supabase-lookups';
import {
  PolicyError,
} from './port';
import {
  withWriteLock,
  getSnapshot,
  hydrateBooking,
  type AuditActor,
} from './demo-store';
import type {
  BookingWithRelations,
  DemoDatabase,
  SalonSettings,
} from '../types';

export function assignWaitlistPriorityOfferInLock(
  db: DemoDatabase,
  vacatedSlot: { id: string | null; serviceId: string; staffId: string; startAt: string },
  nowMs = Date.now(),
): WaitlistOfferDispatchPayload | null {
  const tz = db.settings.timezone || 'America/Mexico_City';
  const dateKey = getDateKeyInTimezone(new Date(vacatedSlot.startAt), tz);
  const candidate = selectNextWaitlistCandidate(db.waitlist, {
    serviceId: vacatedSlot.serviceId,
    staffId: vacatedSlot.staffId,
    dateKey,
    nowMs,
  });
  if (!candidate) return null;

  const nowIso = new Date(nowMs).toISOString();
  const offerToken = generateId('wlo');
  const offerExpiresAt = new Date(
    nowMs + WAITLIST_OFFER_TTL_MINUTES * 60_000,
  ).toISOString();

  candidate.status = 'notified';
  candidate.notifiedAt = nowIso;
  candidate.priorityOfferToken = offerToken;
  candidate.priorityOfferExpiresAt = offerExpiresAt;
  candidate.priorityOfferSlotStartAt = vacatedSlot.startAt;
  candidate.priorityOfferStaffId = vacatedSlot.staffId;

  const service = db.services.find((s) => s.id === vacatedSlot.serviceId);
  const staff = db.staff.find((s) => s.id === vacatedSlot.staffId);
  const matchedClient = db.clients.find(
    (c) => phonesMatchE164(c.phoneE164, candidate.clientPhoneE164),
  );
  return {
    entryId: candidate.id,
    bookingId: vacatedSlot.id,
    clientId: matchedClient?.id ?? null,
    clientName: candidate.clientName,
    clientPhoneE164: candidate.clientPhoneE164,
    clientEmail: candidate.clientEmail ?? matchedClient?.email ?? null,
    serviceName: service?.name ?? 'Servicio',
    serviceSlug: service?.slug ?? 'servicio',
    staffName: staff?.name ?? 'Profesional',
    slotStartAt: vacatedSlot.startAt,
    dateKey,
    offerToken,
    offerExpiresAt,
    settings: { ...db.settings },
  };
}

export async function dispatchWaitlistPriorityOffer(
  offer: WaitlistOfferDispatchPayload,
): Promise<void> {
  await dispatchSharedWaitlistPriorityOffer(offer, async (log) => {
    if (isSupabaseEnabled()) {
      await persistSupabaseScheduledNotifications([log]);
    } else {
      await withWriteLock((liveDb) => {
        liveDb.notifications.unshift(log);
      });
    }
  });
}

export async function processExpiredWaitlistOffers(
  nowMs = Date.now(),
): Promise<{ expiredCount: number; rolledOverCount: number }> {
  const nowIso = new Date(nowMs).toISOString();
  const dispatches: WaitlistOfferDispatchPayload[] = [];
  let expiredCount = 0;

  if (isSupabaseEnabled()) {
    const supabase = createSupabaseAdminClient();
    const context = await fetchSupabaseOverdueWaitlistContext(nowIso, supabase);
    if (!context) {
      return { expiredCount: 0, rolledOverCount: 0 };
    }

    const mutableWaitlist = [
      ...context.overdue.map((w) => ({ ...w })),
      ...context.waiting.map((w) => ({ ...w })),
    ];
    for (const entry of context.overdue) {
      const expireClaimRes = await supabase
        .from('waitlist_entries')
        .update({ status: 'expired' })
        .eq('id', entry.id)
        .eq('status', 'notified')
        .select('id')
        .maybeSingle();
      if (expireClaimRes.error || !expireClaimRes.data) continue;
      const localEntry = mutableWaitlist.find((w) => w.id === entry.id);
      if (localEntry) localEntry.status = 'expired';
      expiredCount += 1;

      const slotStartAt = entry.priorityOfferSlotStartAt;
      if (!slotStartAt || new Date(slotStartAt).getTime() <= nowMs) continue;
      const service = context.services.find((s) => s.id === entry.serviceId);
      if (!service) continue;
      const staffId = entry.priorityOfferStaffId ?? entry.preferredStaffId ?? null;
      const slotStartMs = new Date(slotStartAt).getTime();
      const slotEndMs = slotStartMs + service.durationMinutes * 60_000;
      const slotOccupied = context.activeBookings.some(
        (b) =>
          isActiveBookingStatus(b.status) &&
          (!staffId || b.staffId === staffId) &&
          new Date(b.occupiedStartAt).getTime() < slotEndMs &&
          new Date(b.occupiedEndAt).getTime() > slotStartMs,
      );
      if (slotOccupied) continue;

      const tz = context.settings.timezone || 'America/Mexico_City';
      const dateKey = getDateKeyInTimezone(new Date(slotStartAt), tz);
      const nextCandidate = selectNextWaitlistCandidate(mutableWaitlist, {
        serviceId: entry.serviceId,
        staffId,
        dateKey,
        nowMs,
      });
      if (!nextCandidate) continue;

      const offerToken = generateId('wlo');
      const offerExpiresAt = new Date(
        nowMs + WAITLIST_OFFER_TTL_MINUTES * 60_000,
      ).toISOString();
      const resolvedStaffId =
        staffId ??
        nextCandidate.preferredStaffId ??
        context.staff.find((s) => s.isActive)?.id ??
        '';
      const claimNextRes = await supabase
        .from('waitlist_entries')
        .update({
          status: 'notified',
          notified_at: nowIso,
          priority_offer_token: offerToken,
          priority_offer_expires_at: offerExpiresAt,
          priority_offer_slot_start_at: slotStartAt,
          priority_offer_staff_id: resolvedStaffId || null,
        })
        .eq('id', nextCandidate.id)
        .eq('status', 'waiting')
        .select('id')
        .maybeSingle();
      if (claimNextRes.error || !claimNextRes.data) continue;

      nextCandidate.status = 'notified';
      nextCandidate.notifiedAt = nowIso;
      nextCandidate.priorityOfferToken = offerToken;
      nextCandidate.priorityOfferExpiresAt = offerExpiresAt;
      nextCandidate.priorityOfferSlotStartAt = slotStartAt;
      nextCandidate.priorityOfferStaffId = resolvedStaffId || null;

      const staff = context.staff.find((s) => s.id === resolvedStaffId);
      const matchedClient = context.clients.find((c) =>
        phonesMatchE164(c.phoneE164, nextCandidate.clientPhoneE164),
      );
      dispatches.push({
        entryId: nextCandidate.id,
        bookingId: null,
        clientId: matchedClient?.id ?? null,
        clientName: nextCandidate.clientName,
        clientPhoneE164: nextCandidate.clientPhoneE164,
        clientEmail: nextCandidate.clientEmail ?? matchedClient?.email ?? null,
        serviceName: service.name,
        serviceSlug: service.slug,
        staffName: staff?.name ?? 'Profesional',
        slotStartAt,
        dateKey,
        offerToken,
        offerExpiresAt,
        settings: { ...context.settings },
      });
    }

    for (const offer of dispatches) {
      await dispatchWaitlistPriorityOffer(offer);
    }
    return { expiredCount, rolledOverCount: dispatches.length };
  }

  await withWriteLock((db) => {
    const overdue = db.waitlist.filter((entry) => {
      if (entry.status !== 'notified' || !entry.priorityOfferExpiresAt) return false;
      const expMs = new Date(entry.priorityOfferExpiresAt).getTime();
      return Number.isFinite(expMs) && expMs <= nowMs;
    });

    for (const entry of overdue) {
      entry.status = 'expired';
      expiredCount += 1;

      const slotStartAt = entry.priorityOfferSlotStartAt;
      if (!slotStartAt || new Date(slotStartAt).getTime() <= nowMs) continue;
      const service = db.services.find((s) => s.id === entry.serviceId);
      if (!service) continue;
      const staffId =
        entry.priorityOfferStaffId ??
        entry.preferredStaffId ??
        db.staff.find((s) => s.isActive)?.id;
      if (!staffId) continue;

      const slotStartMs = new Date(slotStartAt).getTime();
      const slotEndMs = slotStartMs + service.durationMinutes * 60_000;
      const slotOccupied = db.bookings.some(
        (b) =>
          isActiveBookingStatus(b.status) &&
          b.staffId === staffId &&
          new Date(b.occupiedStartAt).getTime() < slotEndMs &&
          new Date(b.occupiedEndAt).getTime() > slotStartMs,
      );
      if (slotOccupied) continue;

      const nextOffer = assignWaitlistPriorityOfferInLock(
        db,
        {
          id: null,
          serviceId: entry.serviceId,
          staffId,
          startAt: slotStartAt,
        },
        nowMs,
      );
      if (nextOffer) {
        dispatches.push(nextOffer);
      }
    }
  });

  for (const offer of dispatches) {
    await dispatchWaitlistPriorityOffer(offer);
  }
  return { expiredCount, rolledOverCount: dispatches.length };
}

export async function processProactiveTouchUpInvites(
  nowMs = Date.now(),
): Promise<{ eligibleCount: number; sentCount: number }> {
  const resolveTouchUpWindowMs = (touchUpDaysValue: number) => ({
    touchUpDays: touchUpDaysValue,
    minAgeMs: Math.max(7, touchUpDaysValue - 3) * 86_400_000,
    maxAgeMs: (touchUpDaysValue + 4) * 86_400_000,
  });
  const nowIso = new Date(nowMs).toISOString();
  const env = getRuntimeIntegrationStatus();

  interface TouchUpTarget {
    hydrated: BookingWithRelations;
    touchUpUrl: string;
    settings: SalonSettings;
  }

  const collectEligible = (db: Readonly<DemoDatabase>): TouchUpTarget[] => {
    const touchUpEnabled = db.workflows.some(
      (w) =>
        w.triggerEvent === 'after_booking' &&
        w.offsetMinutes >= 1440 &&
        w.isEnabled,
    );
    if (!touchUpEnabled) return [];

    const tz = db.settings.timezone || 'America/Mexico_City';
    const { touchUpDays, minAgeMs, maxAgeMs } = resolveTouchUpWindowMs(
      normalizeTouchUpDays(db.settings.landingContent?.touchUpDays),
    );
    const targets: TouchUpTarget[] = [];
    const seenClientIds = new Set<string>();

    const candidates = db.bookings
      .filter((b) => {
        if (b.status !== 'completed' || b.touchupInvitedAt) return false;
        const endMs = new Date(b.endAt).getTime();
        if (!Number.isFinite(endMs)) return false;
        const ageMs = nowMs - endMs;
        return ageMs >= minAgeMs && ageMs <= maxAgeMs;
      })
      .toSorted((a, b) => new Date(b.endAt).getTime() - new Date(a.endAt).getTime());

    for (const booking of candidates) {
      if (seenClientIds.has(booking.clientId)) continue;
      const bookingEndMs = new Date(booking.endAt).getTime();
      const hasNewerBooking = db.bookings.some(
        (other) =>
          other.id !== booking.id &&
          other.clientId === booking.clientId &&
          other.status !== 'canceled' &&
          other.status !== 'no_show' &&
          new Date(other.startAt).getTime() > bookingEndMs,
      );
      if (hasNewerBooking) continue;

      seenClientIds.add(booking.clientId);
      const hydrated = hydrateBooking(db, booking);
      const suggestedDateKey = computeSuggestedTouchUpDateKey({
        startAt: booking.endAt,
        touchUpDays,
        timezone: tz,
      });
      const touchUpUrl = buildTouchUpBookingUrl({
        serviceSlug: hydrated.service.slug,
        staffSlug: hydrated.staff.bookingSlug,
        suggestedDateKey,
      });
      targets.push({
        hydrated,
        touchUpUrl,
        settings: { ...db.settings },
      });
    }
    return targets;
  };

  if (isSupabaseEnabled()) {
    const supabase = createSupabaseAdminClient();
    const { data: settingsRow } = await supabase
      .from('salon_settings')
      .select('landing_content')
      .eq('id', 'default')
      .maybeSingle();
    const rawLanding =
      settingsRow && typeof settingsRow.landing_content === 'object' && settingsRow.landing_content !== null
        ? (settingsRow.landing_content as { touchUpDays?: number })
        : undefined;
    const { touchUpDays, minAgeMs, maxAgeMs } = resolveTouchUpWindowMs(
      normalizeTouchUpDays(rawLanding?.touchUpDays),
    );
    const minEndIso = new Date(nowMs - maxAgeMs).toISOString();
    const maxEndIso = new Date(nowMs - minAgeMs).toISOString();
    const context = await fetchSupabaseTouchUpContext(minEndIso, maxEndIso, supabase);
    if (!context) {
      return { eligibleCount: 0, sentCount: 0 };
    }

    const tz = context.settings.timezone || 'America/Mexico_City';
    const seenClientIds = new Set<string>();
    const targets: TouchUpTarget[] = [];
    for (const hydrated of context.candidates) {
      if (seenClientIds.has(hydrated.clientId)) continue;
      const bookingEndMs = new Date(hydrated.endAt).getTime();
      const hasNewerBooking = context.newerBookings.some(
        (other) =>
          other.id !== hydrated.id &&
          other.clientId === hydrated.clientId &&
          other.status !== 'canceled' &&
          other.status !== 'no_show' &&
          new Date(other.startAt).getTime() > bookingEndMs,
      );
      if (hasNewerBooking) continue;

      seenClientIds.add(hydrated.clientId);
      const suggestedDateKey = computeSuggestedTouchUpDateKey({
        startAt: hydrated.endAt,
        touchUpDays,
        timezone: tz,
      });
      const touchUpUrl = buildTouchUpBookingUrl({
        serviceSlug: hydrated.service.slug,
        staffSlug: hydrated.staff.bookingSlug,
        suggestedDateKey,
      });
      targets.push({
        hydrated,
        touchUpUrl,
        settings: { ...context.settings },
      });
    }

    let sentCount = 0;
    for (const target of targets) {
      const claimRes = await supabase
        .from('bookings')
        .update({ touchup_invited_at: nowIso, updated_at: nowIso })
        .eq('id', target.hydrated.id)
        .is('touchup_invited_at', null)
        .select('id')
        .maybeSingle();
      if (claimRes.error || !claimRes.data) continue;

      const dispatch = await dispatchTouchUpInviteNotification({
        booking: target.hydrated,
        settings: target.settings,
        appUrl: env.appUrl,
        touchUpUrl: target.touchUpUrl,
      });
      const delivered =
        dispatch.whatsapp.status === 'sent' || dispatch.email?.status === 'sent';
      if (delivered) {
        const bodyText = `Link sugerido: ${target.touchUpUrl}`;
        await supabase.from('scheduled_notifications').insert({
          booking_id: target.hydrated.id,
          client_id: target.hydrated.clientId,
          workflow_id: context.workflowId,
          trigger_key: 'touchup_invite',
          channel: 'whatsapp',
          recipient: target.hydrated.client.phoneE164,
          scheduled_for: nowIso,
          status: dispatch.whatsapp.status,
          delivery_status: dispatch.whatsapp.status === 'sent' ? 'sent' : 'failed',
          subject: `Invitación de retoque (${target.hydrated.service.name})`,
          preview_text: bodyText.slice(0, 160),
          body_text: bodyText,
          provider_message_id: dispatch.whatsapp.providerMessageId,
          error_message: dispatch.whatsapp.errorMessage,
          attempts: 1,
          max_attempts: 3,
          next_retry_at: null,
          last_attempt_at: nowIso,
          sent_at: dispatch.whatsapp.status === 'sent' ? nowIso : null,
        });
        sentCount += 1;
      } else {
        await supabase
          .from('bookings')
          .update({ touchup_invited_at: null })
          .eq('id', target.hydrated.id)
          .eq('touchup_invited_at', nowIso);
      }
    }
    return { eligibleCount: targets.length, sentCount };
  }

  const snapshot = getSnapshot();
  const targets = collectEligible(snapshot);
  let sentCount = 0;

  for (const target of targets) {
    const dispatch = await dispatchTouchUpInviteNotification({
      booking: target.hydrated,
      settings: target.settings,
      appUrl: env.appUrl,
      touchUpUrl: target.touchUpUrl,
    });
    const delivered =
      dispatch.whatsapp.status === 'sent' || dispatch.email?.status === 'sent';
    if (delivered) {
      sentCount += 1;
      await withWriteLock((liveDb) => {
        const raw = liveDb.bookings.find((b) => b.id === target.hydrated.id);
        if (raw && !raw.touchupInvitedAt) {
          raw.touchupInvitedAt = nowIso;
          raw.updatedAt = nowIso;
        }
        const bodyText = `Link sugerido: ${target.touchUpUrl}`;
        liveDb.notifications.unshift({
          id: generateId('ntf'),
          bookingId: target.hydrated.id,
          clientId: target.hydrated.clientId,
          workflowId: 'wf-retoque',
          triggerKey: 'touchup_invite',
          channel: 'whatsapp',
          recipient: target.hydrated.client.phoneE164,
          scheduledFor: nowIso,
          status: dispatch.whatsapp.status,
          deliveryStatus: dispatch.whatsapp.status === 'sent' ? 'sent' : 'failed',
          subject: `Invitación de retoque (${target.hydrated.service.name})`,
          previewText: bodyText.slice(0, 160),
          bodyText,
          providerMessageId: dispatch.whatsapp.providerMessageId,
          errorMessage: dispatch.whatsapp.errorMessage,
          attempts: 1,
          maxAttempts: 3,
          nextRetryAt: null,
          lastAttemptAt: nowIso,
          sentAt: dispatch.whatsapp.status === 'sent' ? nowIso : null,
          createdAt: nowIso,
        });
      });
    }
  }

  return { eligibleCount: targets.length, sentCount };
}

export async function checkInBookingAdmin(params: {
  bookingId: string;
  actor: AuditActor;
}): Promise<BookingWithRelations> {
  const nowIso = new Date().toISOString();

  if (isSupabaseEnabled()) {
    const supabase = createSupabaseAdminClient();
    const booking = await fetchSupabaseBookingById(params.bookingId);
    if (!booking) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    if (booking.status === 'canceled' || booking.status === 'no_show') {
      throw new PolicyError(
        'INVALID_STATE',
        'No se puede registrar llegada en una cita cancelada o a la que la clienta no llegó.',
      );
    }
    if (booking.attendanceStatus === 'confirmed' && booking.attendanceConfirmedAt) {
      return booking;
    }
    const nextConfirmedVia = booking.confirmedVia ?? 'manual';
    const { error } = await supabase
      .from('bookings')
      .update({
        attendance_status: 'confirmed',
        attendance_confirmed_at: nowIso,
        confirmed_via: nextConfirmedVia,
        updated_at: nowIso,
      })
      .eq('id', booking.id);
    if (error) {
      throw new PolicyError(
        'CHECK_IN_FAILED',
        'No pudimos registrar la llegada de la clienta. Intenta de nuevo.',
      );
    }
    const hydrated: BookingWithRelations = {
      ...booking,
      attendanceStatus: 'confirmed',
      attendanceConfirmedAt: nowIso,
      confirmedVia: nextConfirmedVia,
      updatedAt: nowIso,
    };
    await dispatchOutboxEvent({
      type: 'Realtime',
      eventType: 'booking_updated',
      payload: { staffId: hydrated.staffId, startAt: hydrated.startAt },
    });
    return hydrated;
  }

  const hydrated = await withWriteLock((db) => {
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    if (booking.status === 'canceled' || booking.status === 'no_show') {
      throw new PolicyError(
        'INVALID_STATE',
        'No se puede registrar llegada en una cita cancelada o a la que la clienta no llegó.',
      );
    }
    if (booking.attendanceStatus === 'confirmed' && booking.attendanceConfirmedAt) {
      return hydrateBooking(db, booking);
    }
    booking.attendanceStatus = 'confirmed';
    booking.attendanceConfirmedAt = nowIso;
    booking.confirmedVia = booking.confirmedVia ?? 'manual';
    booking.updatedAt = nowIso;
    return hydrateBooking(db, booking);
  });

  await dispatchOutboxEvent({
    type: 'Realtime',
    eventType: 'booking_updated',
    payload: { staffId: hydrated.staffId, startAt: hydrated.startAt },
  });
  return hydrated;
}

