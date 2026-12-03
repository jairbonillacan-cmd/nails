import { generateId } from '../clock';
import {
  canRedeemPackageSession,
  computeClientPackageBalance,
} from '../loyalty/packages';
import { publishRealtimeEvent } from '../realtime';
import type { ClientPackage, DemoDatabase, ServicePackage } from '../types';
import { ensurePhase3Collections, getSnapshot, withWriteLock } from './demo-store';
import { PolicyError } from './port';
import { isSupabaseEnabled } from './supabase-client';
import { createSupabaseRepository } from './supabase-repo';
export function listServicePackages(): ServicePackage[] {
  const db = getSnapshot();
  return [...(db.servicePackages ?? [])];
}

export async function listServicePackagesAsync(): Promise<ServicePackage[]> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().listServicePackages();
  }
  return [...(getSnapshot().servicePackages ?? [])];
}

export async function upsertServicePackage(input: {
  id?: string;
  name: string;
  description?: string;
  serviceId: string;
  totalSessions: number;
  priceCents: number;
  validDays: number | null;
  isActive?: boolean;
}): Promise<ServicePackage> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertServicePackage(input);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const service = db.services.find((s) => s.id === input.serviceId);
    if (!service) {
      throw new PolicyError('SERVICE_NOT_FOUND', 'Servicio no encontrado para este paquete.');
    }
    if (input.id) {
      const existing = cols.servicePackages.find((p) => p.id === input.id);
      if (!existing) {
        throw new PolicyError('PACKAGE_NOT_FOUND', 'Paquete no encontrado.');
      }
      existing.name = input.name.trim();
      existing.description = input.description?.trim() ?? existing.description;
      existing.serviceId = input.serviceId;
      existing.totalSessions = input.totalSessions;
      existing.priceCents = input.priceCents;
      existing.validDays = input.validDays;
      if (input.isActive !== undefined) existing.isActive = input.isActive;
      publishRealtimeEvent('settings_updated');
      return { ...existing };
    }
    const created: ServicePackage = {
      id: generateId('pkg'),
      name: input.name.trim(),
      description: input.description?.trim() ?? '',
      serviceId: input.serviceId,
      totalSessions: input.totalSessions,
      priceCents: input.priceCents,
      validDays: input.validDays,
      isActive: input.isActive ?? true,
      createdAt: new Date().toISOString(),
    };
    cols.servicePackages.unshift(created);
    publishRealtimeEvent('settings_updated');
    return { ...created };
  });
}

export async function toggleServicePackage(
  packageId: string,
  isActive: boolean,
): Promise<ServicePackage> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().toggleServicePackage(packageId, isActive);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const target = cols.servicePackages.find((p) => p.id === packageId);
    if (!target) {
      throw new PolicyError('PACKAGE_NOT_FOUND', 'Paquete no encontrado.');
    }
    target.isActive = isActive;
    publishRealtimeEvent('settings_updated');
    return { ...target };
  });
}

function listClientPackagesFromDb(
  db: Readonly<DemoDatabase>,
  clientId?: string,
): Array<
  ClientPackage & {
    clientName: string;
    serviceName: string;
    remainingSessions: number;
    isExpired: boolean;
  }
> {
  const nowMs = Date.now();
  const clientById = new Map(db.clients.map((c) => [c.id, c]));
  const serviceById = new Map(db.services.map((s) => [s.id, s]));

  return (db.clientPackages ?? [])
    .filter((p) => (clientId ? p.clientId === clientId : true))
    .toSorted(
      (a, b) => new Date(b.purchasedAt).getTime() - new Date(a.purchasedAt).getTime(),
    )
    .map((p) => {
      const balance = computeClientPackageBalance(p, nowMs);
      return {
        ...p,
        status: balance.effectiveStatus,
        clientName: clientById.get(p.clientId)?.fullName ?? 'Clienta',
        serviceName: serviceById.get(p.serviceId)?.name ?? 'Servicio',
        remainingSessions: balance.remainingSessions,
        isExpired: balance.isExpired,
      };
    });
}

export function listClientPackages(clientId?: string): Array<
  ClientPackage & {
    clientName: string;
    serviceName: string;
    remainingSessions: number;
    isExpired: boolean;
  }
> {
  return listClientPackagesFromDb(getSnapshot(), clientId);
}

export async function listClientPackagesAsync(clientId?: string): Promise<
  Array<
    ClientPackage & {
      clientName: string;
      serviceName: string;
      remainingSessions: number;
      isExpired: boolean;
    }
  >
> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().listClientPackages(clientId);
  }
  return listClientPackagesFromDb(getSnapshot(), clientId);
}

export async function assignClientPackage(params: {
  clientId: string;
  packageId: string;
  notes?: string;
}): Promise<ClientPackage> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().assignClientPackage(params);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const client = db.clients.find((c) => c.id === params.clientId);
    if (!client) {
      throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
    }
    const pkgDef = cols.servicePackages.find(
      (p) => p.id === params.packageId && p.isActive,
    );
    if (!pkgDef) {
      throw new PolicyError(
        'PACKAGE_NOT_FOUND',
        'Paquete no encontrado o inactivo.',
      );
    }
    const now = new Date();
    const expiresAt =
      pkgDef.validDays !== null
        ? new Date(now.getTime() + pkgDef.validDays * 86_400_000).toISOString()
        : null;
    const assigned: ClientPackage = {
      id: generateId('cpkg'),
      clientId: client.id,
      packageId: pkgDef.id,
      packageName: pkgDef.name,
      serviceId: pkgDef.serviceId,
      totalSessions: pkgDef.totalSessions,
      usedSessions: 0,
      purchasedAt: now.toISOString(),
      expiresAt,
      status: 'active',
      notes: params.notes?.trim() ?? '',
      redeemedBookingIds: [],
    };
    cols.clientPackages.unshift(assigned);
    publishRealtimeEvent('settings_updated');
    return { ...assigned };
  });
}

export async function redeemClientPackageSession(params: {
  clientPackageId: string;
  bookingId?: string | null;
}): Promise<ClientPackage> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().redeemClientPackageSession(params);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const pkg = cols.clientPackages.find((p) => p.id === params.clientPackageId);
    if (!pkg) {
      throw new PolicyError('PACKAGE_NOT_FOUND', 'Paquete de clienta no encontrado.');
    }
    const bookingId = params.bookingId?.trim() || null;
    if (bookingId && (pkg.redeemedBookingIds ?? []).includes(bookingId)) {
      throw new PolicyError(
        'PACKAGE_ALREADY_REDEEMED',
        'Esta cita ya descontó una sesión de este paquete.',
      );
    }
    if (!canRedeemPackageSession(pkg)) {
      throw new PolicyError(
        'PACKAGE_NOT_REDEEMABLE',
        'Este paquete ya no tiene sesiones disponibles o expiró.',
      );
    }
    pkg.usedSessions += 1;
    if (bookingId) {
      pkg.redeemedBookingIds = [...(pkg.redeemedBookingIds ?? []), bookingId];
      const booking = db.bookings.find((b) => b.id === bookingId);
      if (booking) {
        booking.packageRedemptionId = pkg.id;
      }
    }
    if (pkg.usedSessions >= pkg.totalSessions) {
      pkg.status = 'exhausted';
    }
    publishRealtimeEvent('settings_updated');
    return { ...pkg };
  });
}

export async function cancelClientPackage(
  clientPackageId: string,
): Promise<ClientPackage> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().cancelClientPackage(clientPackageId);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const pkg = cols.clientPackages.find((p) => p.id === clientPackageId);
    if (!pkg) {
      throw new PolicyError('PACKAGE_NOT_FOUND', 'Paquete de clienta no encontrado.');
    }
    pkg.status = 'canceled';
    publishRealtimeEvent('settings_updated');
    return { ...pkg };
  });
}
