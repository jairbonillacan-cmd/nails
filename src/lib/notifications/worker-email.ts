import type { AdminUser, SalonSettings, StaffMember } from '../types';

const SYNTHETIC_DEMO_EMAIL_DOMAINS = new Set([
  'nails.studio',
  'laikona.nails',
  'laikonanails.mx',
  'ejemplo.mx',
]);

const DELIVERABLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function normalizeDeliverableEmail(raw: string | null | undefined): string | null {
  const cleaned = (raw ?? '').trim().toLowerCase();
  if (!cleaned || !DELIVERABLE_EMAIL_RE.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function isSyntheticSeedEmail(email: string): boolean {
  const atIdx = email.lastIndexOf('@');
  if (atIdx < 0) return true;
  return SYNTHETIC_DEMO_EMAIL_DOMAINS.has(email.slice(atIdx + 1).toLowerCase());
}

export function resolveClientDeliveryEmail(raw: string | null | undefined): string | null {
  const email = normalizeDeliverableEmail(raw);
  if (!email || isSyntheticSeedEmail(email)) return null;
  return email;
}

export function resolveSalonContactEmail(
  settings: Pick<SalonSettings, 'contactEmail'>,
): string | null {
  const contactEmail = normalizeDeliverableEmail(settings.contactEmail);
  if (!contactEmail || isSyntheticSeedEmail(contactEmail)) return null;
  return contactEmail;
}

interface WorkerNotificationEmailResolution {
  readonly email: string | null;
  readonly source: 'profile' | 'access' | 'none';
}

export function describeWorkerNotificationEmail(
  staff: Pick<StaffMember, 'id' | 'notificationEmail'>,
  adminUsers?: ReadonlyArray<Pick<AdminUser, 'email' | 'isActive' | 'staffMemberId'>>,
): WorkerNotificationEmailResolution {
  const direct = normalizeDeliverableEmail(staff.notificationEmail);
  if (direct) return { email: direct, source: 'profile' };
  for (const user of adminUsers ?? []) {
    if (!user.isActive || user.staffMemberId !== staff.id) continue;
    const candidate = normalizeDeliverableEmail(user.email);
    if (candidate && !isSyntheticSeedEmail(candidate)) {
      return { email: candidate, source: 'access' };
    }
  }
  return { email: null, source: 'none' };
}

export function resolveWorkerNotificationEmail(
  staff: Pick<StaffMember, 'id' | 'notificationEmail'>,
  adminUsers?: ReadonlyArray<Pick<AdminUser, 'email' | 'isActive' | 'staffMemberId'>>,
): string | null {
  return describeWorkerNotificationEmail(staff, adminUsers).email;
}
