import { generateId } from '../clock';
import type { PushSubscriptionRecord } from '../types';
import { ensurePhase3Collections, getSnapshot, withWriteLock } from './demo-store';
import { isSupabaseEnabled } from './supabase-client';
import { createSupabaseRepository } from './supabase-repo';
export async function listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().listPushSubscriptions();
  }
  return [...(getSnapshot().pushSubscriptions ?? [])];
}

export async function hasPushSubscriptionForAdmin(
  adminEmail: string,
): Promise<boolean> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().hasPushSubscriptionForAdmin(adminEmail);
  }
  const normalized = adminEmail.trim().toLowerCase();
  if (!normalized) return false;
  return (getSnapshot().pushSubscriptions ?? []).some(
    (s) => s.adminEmail.trim().toLowerCase() === normalized,
  );
}

const MAX_PUSH_SUBSCRIPTIONS_PER_ADMIN = 8;

export async function upsertPushSubscription(
  input: Omit<PushSubscriptionRecord, 'id' | 'createdAt' | 'lastNotifiedAt'>,
): Promise<PushSubscriptionRecord> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertPushSubscription(input);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const normalizedEmail = input.adminEmail.trim().toLowerCase();
    const existing = cols.pushSubscriptions.find(
      (s) => s.endpoint === input.endpoint,
    );
    if (existing) {
      existing.adminEmail = normalizedEmail;
      existing.adminRole = input.adminRole;
      existing.staffMemberId = input.staffMemberId;
      existing.p256dh = input.p256dh;
      existing.auth = input.auth;
      existing.userAgent = input.userAgent;
      return { ...existing };
    }
    const created: PushSubscriptionRecord = {
      id: generateId('psh'),
      adminEmail: normalizedEmail,
      adminRole: input.adminRole,
      staffMemberId: input.staffMemberId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      userAgent: input.userAgent,
      createdAt: new Date().toISOString(),
      lastNotifiedAt: null,
    };
    cols.pushSubscriptions.push(created);
    const sameAdmin = cols.pushSubscriptions
      .filter((s) => s.adminEmail.trim().toLowerCase() === normalizedEmail)
      .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    if (sameAdmin.length > MAX_PUSH_SUBSCRIPTIONS_PER_ADMIN) {
      const dropIds = new Set(
        sameAdmin.slice(MAX_PUSH_SUBSCRIPTIONS_PER_ADMIN).map((s) => s.id),
      );
      cols.pushSubscriptions = cols.pushSubscriptions.filter((s) => !dropIds.has(s.id));
    }
    return { ...created };
  });
}

export async function deletePushSubscription(
  endpoint: string,
  adminEmail?: string,
): Promise<boolean> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().deletePushSubscription(endpoint, adminEmail);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const normalizedEmail = adminEmail?.trim().toLowerCase();
    const before = cols.pushSubscriptions.length;
    cols.pushSubscriptions = cols.pushSubscriptions.filter((sub) => {
      if (sub.endpoint !== endpoint) return true;
      if (normalizedEmail && sub.adminEmail.trim().toLowerCase() !== normalizedEmail) {
        return true;
      }
      return false;
    });
    return cols.pushSubscriptions.length !== before;
  });
}
