import fs from 'node:fs';
import path from 'node:path';

import { createInitialDemoDatabase } from '../demo-seed';
import { DEFAULT_NO_SHOW_DEPOSIT_THRESHOLD } from '../booking/no-show-policy';
import { generateId } from '../clock';
import {
  logError,
  logWarn,
} from '../logger';
import { parseDemoDatabase } from './schema';
import { PolicyError, type OutboxEventRecord } from './port';
import type {
  AdminRole,
  AuditAction,
  AuditLogEntry,
  Booking,
  BookingPayment,
  BookingWithRelations,
  CampaignDispatchLog,
  PushSubscriptionRecord,
  ClientPackage,
  ConsentRecord,
  CouponRedemption,
  DemoDatabase,
  LoyaltyProgram,
  LoyaltyStamp,
  MediaAssetFolder,
  MediaAssetRecord,
  PaymentSplit,
  RecurringBlock,
  SalonSettings,
  Service,
  ServicePackage,
  StaffMember,
  WebhookEventRecord,
  WhatsAppMessage,
  WhatsAppMonthlyUsage,
  WhatsAppTemplateConfig,
  WhatsAppThread,
} from '../types';

const DEFAULT_DEMO_DB_PATH = path.join(process.cwd(), '.nails-demo-db.json');

function getActiveTestDbPath(): string | null {
  if (process.env.NODE_ENV === 'test') {
    const configured = process.env.NAILS_DEMO_DB_PATH?.trim();
    if (configured) return configured;
  }
  return null;
}

function demoDbFileExists(testDbPath: string | null): boolean {
  if (process.env.NODE_ENV === 'test' && testDbPath) {
    return fs.existsSync(testDbPath);
  }
  return fs.existsSync(DEFAULT_DEMO_DB_PATH);
}

function readRawDemoDb(testDbPath: string | null): string | null {
  if (process.env.NODE_ENV === 'test' && testDbPath) {
    return fs.existsSync(testDbPath) ? fs.readFileSync(testDbPath, 'utf-8') : null;
  }
  return fs.existsSync(DEFAULT_DEMO_DB_PATH)
    ? fs.readFileSync(DEFAULT_DEMO_DB_PATH, 'utf-8')
    : null;
}

function writeRawDemoDb(testDbPath: string | null, serialized: string): void {
  if (process.env.NODE_ENV === 'test' && testDbPath) {
    fs.writeFileSync(testDbPath, serialized, 'utf-8');
    return;
  }
  fs.writeFileSync(DEFAULT_DEMO_DB_PATH, serialized, 'utf-8');
}

declare global {
  var nailsDbCache: DemoDatabase | undefined;
  var nailsDbCachePath: string | undefined;
  var nailsDbPersistedToDisk: boolean | undefined;
  var nailsWriteMutex: Promise<void> | undefined;
  var nailsDemoOutbox: OutboxEventRecord[] | undefined;
}

export function applySafeSettingsShape(
  rawSettings: SalonSettings,
  overridePinHash?: string | null,
): SalonSettings {
  const effectiveHash =
    overridePinHash !== undefined
      ? overridePinHash
      : (rawSettings.ownerPinHash ?? null);
  const { ownerPinHash: _ignoredHash, ...publicSafeRest } = rawSettings;
  const safe: SalonSettings = {
    ...publicSafeRest,
    noShowDepositThreshold:
      rawSettings.noShowDepositThreshold ?? DEFAULT_NO_SHOW_DEPOSIT_THRESHOLD,
    ownerPinEnabled: Boolean(rawSettings.ownerPinEnabled && effectiveHash),
    hasOwnerPin: Boolean(effectiveHash),
  };
  Object.defineProperty(safe, 'ownerPinHash', {
    value: effectiveHash,
    enumerable: false,
    writable: true,
    configurable: true,
  });
  return safe;
}

export function readDbFromDisk(): DemoDatabase {
  const testDbPath = getActiveTestDbPath();
  const cacheKey = testDbPath ?? DEFAULT_DEMO_DB_PATH;
  if (
    globalThis.nailsDbCache &&
    globalThis.nailsDbCachePath === cacheKey &&
    (globalThis.nailsDbPersistedToDisk === false || demoDbFileExists(testDbPath))
  ) {
    return globalThis.nailsDbCache;
  }
  globalThis.nailsDbCache = undefined;
  globalThis.nailsDbCachePath = undefined;
  globalThis.nailsDbPersistedToDisk = undefined;
  try {
    const raw = readRawDemoDb(testDbPath);
    if (raw !== null) {
      const parsed = parseDemoDatabase(JSON.parse(raw) as unknown);
      parsed.settings = applySafeSettingsShape(parsed.settings);
      globalThis.nailsDbCache = parsed;
      globalThis.nailsDbCachePath = cacheKey;
      globalThis.nailsDbPersistedToDisk = true;
      return parsed;
    }
  } catch (err) {
    logWarn('demo_db_read_failed', { error: err });
    globalThis.nailsDbCache = undefined;
    globalThis.nailsDbCachePath = undefined;
    globalThis.nailsDbPersistedToDisk = undefined;
  }
  const seeded = createInitialDemoDatabase();
  seeded.settings = applySafeSettingsShape(seeded.settings);
  globalThis.nailsDbCache = seeded;
  globalThis.nailsDbCachePath = cacheKey;
  writeDbToDisk(seeded);
  return seeded;
}

function writeDbToDisk(db: DemoDatabase): void {
  const testDbPath = getActiveTestDbPath();
  const cacheKey = testDbPath ?? DEFAULT_DEMO_DB_PATH;
  globalThis.nailsDbCache = db;
  globalThis.nailsDbCachePath = cacheKey;
  try {
    const diskPayload = {
      ...db,
      settings: {
        ...db.settings,
        ownerPinHash: db.settings.ownerPinHash ?? null,
      },
    };
    writeRawDemoDb(
      testDbPath,
      JSON.stringify(
        diskPayload,
        null,
        process.env.NODE_ENV === 'test' ? undefined : 2,
      ),
    );
    globalThis.nailsDbPersistedToDisk = true;
  } catch (err) {
    logError('demo_db_write_failed', { error: err });
    globalThis.nailsDbPersistedToDisk = false;
    return;
  }
}

export async function withWriteLock<T>(
  fn: (db: DemoDatabase) => Promise<T> | T,
  options?: { skipPruneHolds?: boolean },
): Promise<T> {
  const prev = globalThis.nailsWriteMutex ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.nailsWriteMutex = prev.then(() => next);
  await prev;

  try {
    const db = readDbFromDisk();
    if (!options?.skipPruneHolds) {
      pruneExpiredHolds(db);
    }
    const result = await fn(db);
    writeDbToDisk(db);
    return result;
  } finally {
    release();
  }
}

function pruneExpiredHolds(db: DemoDatabase): void {
  const nowMs = Date.now();
  db.slotHolds = db.slotHolds.filter((h) => new Date(h.expiresAt).getTime() > nowMs);
}

export function getSnapshot(): DemoDatabase {
  const db = readDbFromDisk();
  pruneExpiredHolds(db);
  return db;
}

interface Phase3Collections {
  paymentSplits: PaymentSplit[];
  recurringBlocks: RecurringBlock[];
  loyaltyPrograms: LoyaltyProgram[];
  loyaltyStamps: LoyaltyStamp[];
  couponRedemptions: CouponRedemption[];
  consents: ConsentRecord[];
  auditLogs: AuditLogEntry[];
  bookingPayments: BookingPayment[];
  servicePackages: ServicePackage[];
  clientPackages: ClientPackage[];
  campaignDispatches: CampaignDispatchLog[];
  mediaAssets: MediaAssetRecord[];
  whatsappTemplates: WhatsAppTemplateConfig[];
  whatsappMonthlyUsage: WhatsAppMonthlyUsage[];
  whatsappThreads: WhatsAppThread[];
  whatsappMessages: WhatsAppMessage[];
  webhookEvents: WebhookEventRecord[];
  pushSubscriptions: PushSubscriptionRecord[];
}

export function ensurePhase3Collections(db: DemoDatabase): Phase3Collections {
  if (!db.paymentSplits) db.paymentSplits = [];
  if (!db.recurringBlocks) db.recurringBlocks = [];
  if (!db.loyaltyPrograms) db.loyaltyPrograms = [];
  if (!db.loyaltyStamps) db.loyaltyStamps = [];
  if (!db.couponRedemptions) db.couponRedemptions = [];
  if (!db.consents) db.consents = [];
  if (!db.auditLogs) db.auditLogs = [];
  if (!db.bookingPayments) db.bookingPayments = [];
  if (!db.servicePackages) db.servicePackages = [];
  if (!db.clientPackages) db.clientPackages = [];
  if (!db.campaignDispatches) db.campaignDispatches = [];
  if (!db.mediaAssets) db.mediaAssets = [];
  if (!db.whatsappTemplates) db.whatsappTemplates = [];
  if (!db.whatsappMonthlyUsage) db.whatsappMonthlyUsage = [];
  if (!db.whatsappThreads) db.whatsappThreads = [];
  if (!db.whatsappMessages) db.whatsappMessages = [];
  if (!db.webhookEvents) db.webhookEvents = [];
  if (!db.pushSubscriptions) db.pushSubscriptions = [];
  return {
    paymentSplits: db.paymentSplits,
    recurringBlocks: db.recurringBlocks,
    loyaltyPrograms: db.loyaltyPrograms,
    loyaltyStamps: db.loyaltyStamps,
    couponRedemptions: db.couponRedemptions,
    consents: db.consents,
    auditLogs: db.auditLogs,
    bookingPayments: db.bookingPayments,
    servicePackages: db.servicePackages,
    clientPackages: db.clientPackages,
    campaignDispatches: db.campaignDispatches,
    mediaAssets: db.mediaAssets,
    whatsappTemplates: db.whatsappTemplates,
    whatsappMonthlyUsage: db.whatsappMonthlyUsage,
    whatsappThreads: db.whatsappThreads,
    whatsappMessages: db.whatsappMessages,
    webhookEvents: db.webhookEvents,
    pushSubscriptions: db.pushSubscriptions,
  };
}

export interface AuditActor {
  id: string;
  email: string;
  role: AdminRole;
  fullName?: string;
}

export function hydrateBooking(
  db: Readonly<DemoDatabase>,
  booking: Booking,
): BookingWithRelations {
  const service: Service = db.services.find((s) => s.id === booking.serviceId) ??
    db.services[0] ?? {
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
  const staff: StaffMember = db.staff.find((s) => s.id === booking.staffId) ??
    db.staff[0] ?? {
      id: booking.staffId,
      name: 'Profesional',
      roleTitle: 'Nail Artist',
      bio: '',
      avatarUrl: null,
      bookingSlug: 'especialista',
      commissionPercent: db.settings.defaultCommissionPercent,
      isActive: true,
      displayOrder: 0,
      serviceIds: [],
    };
  const client =
    db.clients.find((c) => c.id === booking.clientId) ?? {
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
  const review = db.reviews.find((r) => r.bookingId === booking.id) ?? null;
  return { ...booking, service, staff, client, review };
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

function inferContentTypeFromPath(storagePath: string): string {
  const lower = storagePath.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

export function linkMediaAssetToBookingInLock(
  db: DemoDatabase,
  mediaUrl: string | null | undefined,
  folder: 'inspo' | 'proofs',
  bookingId: string,
  clientId: string,
  nowIso: string,
): void {
  if (!mediaUrl) return;
  const trimmed = mediaUrl.trim();
  if (
    !trimmed.startsWith('/api/media/') &&
    !trimmed.startsWith('proofs/') &&
    !trimmed.startsWith('inspo/')
  ) {
    return;
  }
  const storagePath = normalizeMediaStoragePath(trimmed);
  if (!storagePath || !inferMediaFolder(storagePath)) return;
  const cols = ensurePhase3Collections(db);
  const existing = cols.mediaAssets.find((a) => a.storagePath === storagePath);
  if (existing) {
    if (existing.bookingId && existing.bookingId !== bookingId) {
      throw new PolicyError(
        'INVALID_MEDIA_URL',
        'Este archivo ya pertenece a otra cita. Sube una imagen nueva.',
      );
    }
    if (existing.clientId && existing.clientId !== clientId) {
      throw new PolicyError(
        'INVALID_MEDIA_URL',
        'Este archivo pertenece a otra clienta. Sube una imagen nueva.',
      );
    }
    existing.bookingId = bookingId;
    existing.clientId = clientId;
    return;
  }
  cols.mediaAssets.push({
    id: generateId('med'),
    storagePath,
    folder,
    bookingId,
    clientId,
    contentType: inferContentTypeFromPath(storagePath),
    sizeBytes: 0,
    createdAt: nowIso,
    retentionWarned30dAt: null,
    retentionWarned7dAt: null,
    purgedAt: null,
  });
}

export function appendAuditLog(
  db: DemoDatabase,
  params: {
    actor: AuditActor;
    action: AuditAction;
    entityType: string;
    entityId: string;
    metadata?: Record<string, string | number | boolean | null>;
  },
): AuditLogEntry {
  const cols = ensurePhase3Collections(db);
  const entry: AuditLogEntry = {
    id: generateId('aud'),
    actorId: params.actor.id,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    metadata: params.metadata ?? {},
    createdAt: new Date().toISOString(),
  };
  cols.auditLogs.unshift(entry);
  if (cols.auditLogs.length > 500) {
    cols.auditLogs.length = 500;
  }
  return entry;
}
