import {
  humanizeError,
} from '../errors/humanize';
import {
  createInitialDemoDatabase,
} from '../demo-seed';
import {
  computeBookingPaymentSummary,
  type BookingPaymentSummary,
} from '../payments/splits';
import {
  generateId,
} from '../clock';
import {
  isSafeExternalProofUrl,
  isSafeInternalBookingMediaPath,
} from '../contracts';
import {
  isSafeBrandMediaPath,
} from '../landing-config';
import {
  deleteStoredMedia,
  MediaValidationError,
  storeMediaUpload,
} from '../storage/media';
import {
  dispatchOutboxEvent,
} from '../use-cases/outbox';
import {
  createSupabaseAdminClient,
  isSupabaseEnabled,
} from './supabase-client';
import {
  createSupabaseRepository,
} from './supabase-repo';
import {
  fetchSupabaseAddonsByIds,
  fetchSupabaseBookingPaymentSplits,
  fetchSupabaseBookingStaffId,
  fetchSupabaseDateOverrideStaffId,
  fetchSupabaseRecurringBlockStaffId,
} from './supabase-lookups';
import {
  PolicyError,
  type CleanupExpiredSlotHoldsResult,
  type OutboxEventRecord,
  type OutboxSummary,
  type RegisterMediaAssetInput,
  type ResetClientDataResult,
} from './port';
import {
  withWriteLock,
  getSnapshot,
  ensurePhase3Collections,
  appendAuditLog,
  hydrateBooking,
  inferMediaFolder,
  linkMediaAssetToBookingInLock,
  normalizeMediaStoragePath,
  type AuditActor,
} from './demo-store';
import {
  updateWorkflow,
} from './db-workflows-calendar';
import type {
  BookingWithRelations,
  FunnelEventRecord,
  FunnelEventType,
  MediaAccessOwner,
  MediaAssetFolder,
  MediaAssetRecord,
  NotificationWorkflow,
  ServiceAddon,
} from '../types';

export async function persistBookingMediaField(
  value: string | null | undefined,
  folder: 'inspo' | 'proofs',
  context?: { bookingId?: string | null; clientId?: string | null },
): Promise<string | null> {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith('data:')) {
    try {
      const stored = await storeMediaUpload({ dataUrl: trimmed, folder });
      await registerMediaAsset({
        storagePath: stored.storagePath,
        folder,
        bookingId: context?.bookingId ?? null,
        clientId: context?.clientId ?? null,
        contentType: stored.contentType,
        sizeBytes: stored.sizeBytes,
      });
      return `/api/media/${stored.storagePath}`;
    } catch (err) {
      if (err instanceof MediaValidationError) {
        throw new PolicyError(err.code, err.message);
      }
      throw err;
    }
  }
  if (folder === 'proofs' && isSafeExternalProofUrl(trimmed)) {
    return trimmed;
  }
  if (isSafeInternalBookingMediaPath(trimmed, folder)) {
    return trimmed.startsWith('/api/media/') ? trimmed : `/api/media/${trimmed}`;
  }
  throw new PolicyError(
    'INVALID_MEDIA_URL',
    folder === 'proofs'
      ? 'Sube una foto desde tu celular o pega un enlace seguro a tu comprobante.'
      : 'Sube una foto directamente desde tu galería o cámara. No se permiten enlaces externos.',
  );
}

export async function persistBrandMediaField(
  value: string | null | undefined,
): Promise<string | null> {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith('data:')) {
    try {
      const stored = await storeMediaUpload({ dataUrl: trimmed, folder: 'gallery' });
      return `/api/media/${stored.storagePath}`;
    } catch (err) {
      if (err instanceof MediaValidationError) {
        throw new PolicyError(err.code, err.message);
      }
      throw err;
    }
  }
  if (isSafeBrandMediaPath(trimmed)) {
    return trimmed;
  }
  throw new PolicyError(
    'INVALID_MEDIA_URL',
    'Sube una imagen desde tu dispositivo o elige una foto del estudio.',
  );
}

export async function registerMediaAsset(
  input: RegisterMediaAssetInput,
): Promise<MediaAssetRecord> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().registerMediaAsset(input);
  }
  const storagePath = normalizeMediaStoragePath(input.storagePath);
  if (!storagePath) {
    throw new PolicyError(
      'INVALID_MEDIA_URL',
      'No pudimos abrir el archivo solicitado. Vuelve a subir la imagen.',
    );
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const existing = cols.mediaAssets.find((a) => a.storagePath === storagePath);
    if (existing) {
      if (input.bookingId !== undefined && input.bookingId !== null) {
        existing.bookingId = input.bookingId;
      }
      if (input.clientId !== undefined && input.clientId !== null) {
        existing.clientId = input.clientId;
      }
      if (input.contentType) {
        existing.contentType = input.contentType;
      }
      if (input.sizeBytes > 0) {
        existing.sizeBytes = input.sizeBytes;
      }
      return { ...existing };
    }
    const created: MediaAssetRecord = {
      id: generateId('med'),
      storagePath,
      folder: input.folder,
      bookingId: input.bookingId ?? null,
      clientId: input.clientId ?? null,
      contentType: input.contentType,
      sizeBytes: Math.max(0, Math.floor(input.sizeBytes)),
      createdAt: input.createdAt ?? new Date().toISOString(),
      retentionWarned30dAt: null,
      retentionWarned7dAt: null,
      purgedAt: null,
    };
    cols.mediaAssets.push(created);
    return { ...created };
  });
}

export async function getMediaAccessOwner(
  rawStoragePath: string,
): Promise<MediaAccessOwner | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getMediaAccessOwner(rawStoragePath);
  }
  const storagePath = normalizeMediaStoragePath(rawStoragePath);
  if (!storagePath) return null;
  const db = getSnapshot();
  const mediaRecord = (db.mediaAssets ?? []).find((a) => a.storagePath === storagePath);

  if (mediaRecord) {
    const booking = mediaRecord.bookingId
      ? db.bookings.find((b) => b.id === mediaRecord.bookingId) ?? null
      : db.bookings.find(
          (b) =>
            (b.paymentProofUrl &&
              normalizeMediaStoragePath(b.paymentProofUrl) === storagePath) ||
            (b.inspoPhotoUrl &&
              normalizeMediaStoragePath(b.inspoPhotoUrl) === storagePath) ||
            (b.resultPhotoUrl &&
              normalizeMediaStoragePath(b.resultPhotoUrl) === storagePath),
        ) ?? null;
    const clientId = mediaRecord.clientId ?? booking?.clientId ?? null;
    const client = clientId ? db.clients.find((c) => c.id === clientId) ?? null : null;
    return {
      storagePath,
      folder: mediaRecord.folder,
      bookingId: booking?.id ?? mediaRecord.bookingId ?? null,
      staffId: booking?.staffId ?? null,
      manageToken: booking?.manageToken ?? null,
      clientPhoneE164: client?.phoneE164 ?? null,
    };
  }

  const booking = db.bookings.find(
    (b) =>
      (b.paymentProofUrl &&
        normalizeMediaStoragePath(b.paymentProofUrl) === storagePath) ||
      (b.inspoPhotoUrl &&
        normalizeMediaStoragePath(b.inspoPhotoUrl) === storagePath) ||
      (b.resultPhotoUrl &&
        normalizeMediaStoragePath(b.resultPhotoUrl) === storagePath),
  );
  if (!booking) return null;

  const folder: MediaAssetFolder =
    inferMediaFolder(storagePath) ??
    ((booking.inspoPhotoUrl &&
      normalizeMediaStoragePath(booking.inspoPhotoUrl) === storagePath) ||
    (booking.resultPhotoUrl &&
      normalizeMediaStoragePath(booking.resultPhotoUrl) === storagePath)
      ? 'inspo'
      : 'proofs');
  const client = db.clients.find((c) => c.id === booking.clientId) ?? null;
  return {
    storagePath,
    folder,
    bookingId: booking.id,
    staffId: booking.staffId,
    manageToken: booking.manageToken,
    clientPhoneE164: client?.phoneE164 ?? null,
  };
}

export async function listMediaAssetsForRetention(): Promise<MediaAssetRecord[]> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().listMediaAssetsForRetention();
  }
  const db = getSnapshot();
  return (db.mediaAssets ?? [])
    .filter((a) => a.purgedAt === null)
    .map((a) => ({ ...a }))
    .toSorted(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );
}

export async function markMediaRetentionWarned(
  id: string,
  stage: '30d' | '7d',
  atIso = new Date().toISOString(),
): Promise<MediaAssetRecord | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().markMediaRetentionWarned(id, stage, atIso);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const asset = cols.mediaAssets.find((a) => a.id === id);
    if (!asset || asset.purgedAt !== null) return null;

    if (stage === '30d') {
      if (asset.retentionWarned30dAt !== null) {
        return { ...asset };
      }
      asset.retentionWarned30dAt = atIso;
    } else {
      if (asset.retentionWarned7dAt !== null) {
        return { ...asset };
      }
      asset.retentionWarned7dAt = atIso;
    }

    appendAuditLog(db, {
      actor: {
        id: 'system-retention-cron',
        email: 'cron@laikonanails.mx',
        role: 'owner',
      },
      action: 'media_retention_warned',
      entityType: 'media_asset',
      entityId: asset.id,
      metadata: {
        stage,
        storagePath: asset.storagePath,
        folder: asset.folder,
        bookingId: asset.bookingId,
      },
    });
    return { ...asset };
  });
}

export async function markMediaAssetPurged(
  id: string,
  atIso = new Date().toISOString(),
): Promise<MediaAssetRecord | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().markMediaAssetPurged(id, atIso);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const asset = cols.mediaAssets.find((a) => a.id === id);
    if (!asset) return null;
    if (asset.purgedAt !== null) {
      return { ...asset };
    }

    asset.purgedAt = atIso;
    const normalizedPath = normalizeMediaStoragePath(asset.storagePath);

    for (const booking of db.bookings) {
      const matchesBooking = asset.bookingId !== null && booking.id === asset.bookingId;
      const matchesProof =
        Boolean(booking.paymentProofUrl) &&
        normalizeMediaStoragePath(booking.paymentProofUrl ?? '') === normalizedPath;
      const matchesInspo =
        Boolean(booking.inspoPhotoUrl) &&
        normalizeMediaStoragePath(booking.inspoPhotoUrl ?? '') === normalizedPath;
      const matchesResult =
        Boolean(booking.resultPhotoUrl) &&
        normalizeMediaStoragePath(booking.resultPhotoUrl ?? '') === normalizedPath;

      if (matchesProof || (matchesBooking && asset.folder === 'proofs')) {
        booking.paymentProofUrl = null;
        booking.updatedAt = atIso;
      }
      if (matchesInspo || (matchesBooking && asset.folder === 'inspo' && !matchesResult)) {
        booking.inspoPhotoUrl = null;
        booking.updatedAt = atIso;
      }
      if (matchesResult) {
        booking.resultPhotoUrl = null;
        booking.updatedAt = atIso;
      }
    }

    appendAuditLog(db, {
      actor: {
        id: 'system-retention-cron',
        email: 'cron@laikonanails.mx',
        role: 'owner',
      },
      action: 'media_retention_purged',
      entityType: 'media_asset',
      entityId: asset.id,
      metadata: {
        storagePath: asset.storagePath,
        folder: asset.folder,
        bookingId: asset.bookingId,
      },
    });
    return { ...asset };
  });
}

export async function claimWebhookEventIdempotent(
  provider: string,
  eventId: string,
): Promise<boolean> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().claimWebhookEventIdempotent(provider, eventId);
  }
  const cleanProvider = provider.trim().toLowerCase();
  const cleanEventId = eventId.trim();
  if (!cleanProvider || !cleanEventId) return false;

  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const exists = cols.webhookEvents.some(
      (e) => e.provider === cleanProvider && e.eventId === cleanEventId,
    );
    if (exists) {
      return false;
    }
    cols.webhookEvents.push({
      provider: cleanProvider,
      eventId: cleanEventId,
      receivedAt: new Date().toISOString(),
    });
    if (cols.webhookEvents.length > 2000) {
      cols.webhookEvents.splice(0, cols.webhookEvents.length - 2000);
    }
    return true;
  });
}

export async function cleanupExpiredSlotHolds(
  nowMs = Date.now(),
): Promise<CleanupExpiredSlotHoldsResult> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().cleanupExpiredSlotHolds(nowMs);
  }
  return withWriteLock(
    (db) => {
      const before = db.slotHolds.length;
      db.slotHolds = db.slotHolds.filter(
        (h) => new Date(h.expiresAt).getTime() > nowMs,
      );
      return {
        cleanedCount: Math.max(0, before - db.slotHolds.length),
        dbAlive: true,
      };
    },
    { skipPruneHolds: true },
  );
}

export async function attachBookingResultPhoto(params: {
  bookingId: string;
  resultPhotoUrl: string | null;
  publishToGallery?: boolean;
  actor?: AuditActor;
}): Promise<BookingWithRelations> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().attachBookingResultPhoto(params);
  }
  const rawInput = params.resultPhotoUrl?.trim() || null;
  let storedResultUrl: string | null = null;
  let galleryUploadUrl: string | null = null;
  if (rawInput) {
    storedResultUrl = await persistBookingMediaField(rawInput, 'inspo');
    if (
      params.publishToGallery &&
      (params.actor?.role === 'owner' || params.actor?.role === 'admin')
    ) {
      if (rawInput.toLowerCase().startsWith('data:')) {
        galleryUploadUrl = await persistBrandMediaField(rawInput);
      } else {
        galleryUploadUrl = storedResultUrl;
      }
    }
  }

  const committed = await withWriteLock((db) => {
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) {
      throw new PolicyError('BOOKING_NOT_FOUND', 'Cita no encontrada.');
    }
    const nowIso = new Date().toISOString();
    booking.resultPhotoUrl = storedResultUrl;
    booking.updatedAt = nowIso;
    if (storedResultUrl) {
      linkMediaAssetToBookingInLock(
        db,
        storedResultUrl,
        'inspo',
        booking.id,
        booking.clientId,
        nowIso,
      );
    }
    if (galleryUploadUrl) {
      const service = db.services.find((s) => s.id === booking.serviceId);
      db.gallery.push({
        id: generateId('gal'),
        title: service?.name ?? 'Resultado en estudio',
        caption: 'Set realizado en LAIKONA NAILS',
        category: 'Resultados',
        imageUrl: galleryUploadUrl,
        serviceId: booking.serviceId,
        isFeatured: true,
        displayOrder: db.gallery.length,
      });
    }
    return { hydrated: hydrateBooking(db, booking) };
  });

  await dispatchOutboxEvent({
    type: 'Realtime',
    eventType: 'booking_updated',
    payload: {
      staffId: committed.hydrated.staffId,
      startAt: committed.hydrated.startAt,
    },
  });
  return committed.hydrated;
}

export function getDemoOutboxStore(): OutboxEventRecord[] {
  if (!globalThis.nailsDemoOutbox) {
    globalThis.nailsDemoOutbox = [];
  }
  return globalThis.nailsDemoOutbox;
}

export async function updateNotificationWorkflow(
  id: string,
  patch: Partial<NotificationWorkflow>,
): Promise<NotificationWorkflow> {
  return updateWorkflow(id, patch);
}

export async function getOutboxSummary(): Promise<OutboxSummary> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getOutboxSummary();
  }
  const store = getDemoOutboxStore();
  let pendingCount = 0;
  let processingCount = 0;
  let failedCount = 0;
  let processedCount = 0;
  for (const ev of store) {
    if (ev.status === 'pending') pendingCount += 1;
    else if (ev.status === 'processing') processingCount += 1;
    else if (ev.status === 'failed') failedCount += 1;
    else if (ev.status === 'processed') processedCount += 1;
  }
  return { pendingCount, processingCount, failedCount, processedCount };
}

export async function drainStaleOutboxEvents(
  olderThanMs = 5 * 60_000,
  nowMs = Date.now(),
): Promise<{ drainedCount: number }> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().drainStaleOutboxEvents(olderThanMs, nowMs);
  }
  const cutoffMs = nowMs - Math.max(0, olderThanMs);
  const nowIso = new Date(nowMs).toISOString();
  let drainedCount = 0;
  for (const ev of getDemoOutboxStore()) {
    if (ev.status !== 'processing') continue;
    const refMs = Date.parse(ev.availableAt || ev.createdAt);
    if (Number.isFinite(refMs) && refMs <= cutoffMs) {
      ev.status = 'pending';
      ev.availableAt = nowIso;
      drainedCount += 1;
    }
  }
  return { drainedCount };
}

export async function pruneOldFunnelEvents(olderThanIso: string): Promise<number> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().pruneOldFunnelEvents(olderThanIso);
  }
  const cutoffMs = Date.parse(olderThanIso);
  if (!Number.isFinite(cutoffMs)) return 0;
  return withWriteLock((db) => {
    const existing = db.funnelEvents ?? [];
    if (existing.length === 0) return 0;
    const kept = existing.filter((event) => {
      const ts = Date.parse(event.createdAt);
      return !Number.isFinite(ts) || ts >= cutoffMs;
    });
    const removedCount = existing.length - kept.length;
    if (removedCount > 0) {
      db.funnelEvents = kept;
    }
    return removedCount;
  });
}

export async function resetClientOperationalData(): Promise<ResetClientDataResult> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().resetClientOperationalData();
  }

  const pathsToDelete: string[] = [];
  const resetAt = new Date().toISOString();

  const result = await withWriteLock((db) => {
    for (const asset of db.mediaAssets ?? []) {
      if (asset.folder === 'proofs' || asset.folder === 'inspo') {
        pathsToDelete.push(asset.storagePath);
      }
    }

    db.clients = [];
    db.slotHolds = [];
    db.bookings = [];
    db.notifications = [];
    db.waitlist = [];
    db.reviews = [];
    db.inventoryMovements = [];
    db.cashEntries = [];
    db.dateOverrides = [];
    db.paymentSplits = [];
    db.loyaltyStamps = [];
    db.couponRedemptions = [];
    db.consents = [];
    db.auditLogs = [];
    db.bookingPayments = [];
    db.clientPackages = [];
    db.campaignDispatches = [];
    db.mediaAssets = [];
    db.whatsappThreads = [];
    db.whatsappMessages = [];
    db.webhookEvents = [];
    db.funnelEvents = [];

    const existingLunchBlock = (db.recurringBlocks ?? []).find(
      (b) => b.id === 'rblk-karla-lunch',
    );
    db.recurringBlocks = existingLunchBlock
      ? [existingLunchBlock]
      : (createInitialDemoDatabase().recurringBlocks ?? []);

    db.inventory = [
      {
        id: 'inv-1',
        sku: 'RB-MILKY-04',
        name: 'Rubber Base Milky #04 (15ml)',
        category: 'Gel / Esmalte',
        unit: 'frasco',
        stockQuantity: 6,
        minStockAlert: 3,
        costCents: 18500,
        retailPriceCents: 0,
        isForRetail: false,
        isActive: true,
        updatedAt: resetAt,
      },
      {
        id: 'inv-2',
        sku: 'GEL-CHERRY-08',
        name: 'Gel Color Cherry Lacquer #08',
        category: 'Gel / Esmalte',
        unit: 'frasco',
        stockQuantity: 8,
        minStockAlert: 2,
        costCents: 14000,
        retailPriceCents: 0,
        isForRetail: false,
        isActive: true,
        updatedAt: resetAt,
      },
      {
        id: 'inv-3',
        sku: 'OIL-CUT-BOT',
        name: 'Aceite de Cutícula Botánico (Reventa)',
        category: 'Reventa',
        unit: 'pza',
        stockQuantity: 10,
        minStockAlert: 4,
        costCents: 9500,
        retailPriceCents: 24000,
        isForRetail: true,
        isActive: true,
        updatedAt: resetAt,
      },
      {
        id: 'inv-4',
        sku: 'TIP-SOFT-ALM',
        name: 'Tips Softgel Almendra Corta (Caja 240)',
        category: 'Insumo',
        unit: 'caja',
        stockQuantity: 4,
        minStockAlert: 2,
        costCents: 26000,
        retailPriceCents: 0,
        isForRetail: false,
        isActive: true,
        updatedAt: resetAt,
      },
    ];

    for (const coupon of db.coupons) {
      coupon.usedCount = 0;
      coupon.isActive = true;
      if (coupon.kind === 'gift_card') {
        coupon.remainingBalanceCents = coupon.discountValue;
      }
    }

    for (const usage of db.whatsappMonthlyUsage ?? []) {
      usage.sentCount = 0;
      usage.warned80At = null;
      usage.warned100At = null;
      usage.updatedAt = resetAt;
    }

    return {
      clearedClients: true,
      restoredInventoryCount: db.inventory.length,
      resetAt,
    };
  });

  for (const storagePath of pathsToDelete) {
    await deleteStoredMedia(storagePath).catch(() => {});
  }

  return result;
}

export async function recordFunnelEvent(params: {
  sessionId: string;
  eventType: FunnelEventType;
  serviceSlug?: string | null;
  staffSlug?: string | null;
}): Promise<FunnelEventRecord> {
  const nowIso = new Date().toISOString();
  const serviceSlug = params.serviceSlug?.trim() || null;
  const staffSlug = params.staffSlug?.trim() || null;

  if (isSupabaseEnabled()) {
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('funnel_events')
      .insert({
        session_id: params.sessionId,
        event_type: params.eventType,
        service_slug: serviceSlug,
        staff_slug: staffSlug,
        created_at: nowIso,
      })
      .select('*')
      .single();
    if (error || !data) {
      throw new PolicyError(
        'FUNNEL_EVENT_FAILED',
        humanizeError(error?.message, 'No se pudo registrar el evento.'),
      );
    }
    return {
      id: data.id,
      sessionId: data.session_id,
      eventType: data.event_type,
      serviceSlug: data.service_slug,
      staffSlug: data.staff_slug,
      createdAt: data.created_at,
    };
  }

  return withWriteLock((db) => {
    if (!db.funnelEvents) db.funnelEvents = [];
    const record: FunnelEventRecord = {
      id: generateId('fnl'),
      sessionId: params.sessionId,
      eventType: params.eventType,
      serviceSlug,
      staffSlug,
      createdAt: nowIso,
    };
    db.funnelEvents.unshift(record);
    if (db.funnelEvents.length > 5000) {
      db.funnelEvents.length = 5000;
    }
    return record;
  });
}

export async function getBookingPaymentSummaryAsync(
  bookingId: string,
  totalPriceCents: number,
): Promise<BookingPaymentSummary> {
  const cleanId = bookingId.trim();
  if (!cleanId) {
    return computeBookingPaymentSummary(totalPriceCents, []);
  }
  if (isSupabaseEnabled()) {
    const splits = await fetchSupabaseBookingPaymentSplits(cleanId);
    return computeBookingPaymentSummary(totalPriceCents, splits);
  }
  const db = getSnapshot();
  const splits = (db.paymentSplits ?? []).filter((s) => s.bookingId === cleanId);
  return computeBookingPaymentSummary(totalPriceCents, splits);
}

export async function getBookingStaffOwnerAsync(bookingId: string): Promise<string | null> {
  const cleanId = bookingId.trim();
  if (!cleanId) return null;
  if (isSupabaseEnabled()) {
    return fetchSupabaseBookingStaffId(cleanId);
  }
  const db = getSnapshot();
  return db.bookings.find((b) => b.id === cleanId)?.staffId ?? null;
}

export async function getAddonsByIdsAsync(
  addonIds: readonly string[],
): Promise<ServiceAddon[]> {
  const uniqueIds = Array.from(
    new Set(addonIds.map((id) => id.trim()).filter((id) => id.length > 0)),
  );
  if (uniqueIds.length === 0) return [];
  if (isSupabaseEnabled()) {
    return fetchSupabaseAddonsByIds(uniqueIds);
  }
  const db = getSnapshot();
  return db.addons.filter((a) => uniqueIds.includes(a.id) && a.isActive);
}

export async function getRecurringBlockStaffOwnerAsync(
  blockId: string,
): Promise<string | null> {
  const cleanId = blockId.trim();
  if (!cleanId) return null;
  if (isSupabaseEnabled()) {
    return fetchSupabaseRecurringBlockStaffId(cleanId);
  }
  const db = getSnapshot();
  return (db.recurringBlocks ?? []).find((b) => b.id === cleanId)?.staffId ?? null;
}

export async function getDateOverrideStaffOwnerAsync(
  overrideId: string,
): Promise<string | null> {
  const cleanId = overrideId.trim();
  if (!cleanId) return null;
  if (isSupabaseEnabled()) {
    return fetchSupabaseDateOverrideStaffId(cleanId);
  }
  const db = getSnapshot();
  return db.dateOverrides.find((o) => o.id === cleanId)?.staffId ?? null;
}

