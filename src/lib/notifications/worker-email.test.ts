import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { AdminUser } from '../types';
import {
  describeWorkerNotificationEmail,
  isSyntheticSeedEmail,
  normalizeDeliverableEmail,
  resolveSalonContactEmail,
  resolveWorkerNotificationEmail,
} from './worker-email';

function adminUser(overrides: Partial<AdminUser>): AdminUser {
  return {
    id: 'adm-1',
    email: 'karla@laikona.nails',
    fullName: 'Karla',
    role: 'specialist',
    staffMemberId: 'staff-karla',
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('worker notification email resolution', () => {
  it('prefers the profile email over any admin access email', () => {
    const result = describeWorkerNotificationEmail(
      { id: 'staff-karla', notificationEmail: '  Karla.Avisos@Gmail.com ' },
      [adminUser({ email: 'karlaaa.rodriguez20@gmail.com' })],
    );
    expect(result).toEqual({ email: 'karla.avisos@gmail.com', source: 'profile' });
  });

  it('falls back to the linked access email when the profile email is cleared to null', () => {
    const result = describeWorkerNotificationEmail(
      { id: 'staff-karla', notificationEmail: null },
      [
        adminUser({ id: 'adm-seed', email: 'karla@laikona.nails' }),
        adminUser({ id: 'adm-real', email: 'karlaaa.rodriguez20@gmail.com' }),
      ],
    );
    expect(result).toEqual({ email: 'karlaaa.rodriguez20@gmail.com', source: 'access' });
  });

  it('ignores synthetic seed domains, inactive access and access linked to other staff', () => {
    expect(
      resolveWorkerNotificationEmail({ id: 'staff-karla', notificationEmail: '' }, [
        adminUser({ email: 'karla@laikona.nails' }),
        adminUser({ email: 'karla@nails.studio' }),
        adminUser({ email: 'karla.real@gmail.com', isActive: false }),
        adminUser({ email: 'otra@gmail.com', staffMemberId: 'staff-otra' }),
      ]),
    ).toBeNull();
    expect(
      describeWorkerNotificationEmail({ id: 'staff-karla', notificationEmail: undefined }),
    ).toEqual({ email: null, source: 'none' });
  });

  it('rejects malformed addresses and synthetic salon contact emails', () => {
    expect(normalizeDeliverableEmail('sin-arroba')).toBeNull();
    expect(normalizeDeliverableEmail('a b@gmail.com')).toBeNull();
    expect(normalizeDeliverableEmail('<x>@gmail.com')).toBeNull();
    expect(resolveSalonContactEmail({ contactEmail: 'hola@laikona.nails' })).toBeNull();
    expect(resolveSalonContactEmail({ contactEmail: ' Recepcion@Outlook.com ' })).toBe(
      'recepcion@outlook.com',
    );
  });

  it('never resolves to a synthetic seed domain for any input', () => {
    fc.assert(
      fc.property(
        fc.option(fc.emailAddress(), { nil: null }),
        fc.array(fc.emailAddress(), { maxLength: 4 }),
        (profileEmail, accessEmails) => {
          const users = accessEmails.map((email, idx) =>
            adminUser({ id: `adm-${idx}`, email }),
          );
          const result = describeWorkerNotificationEmail(
            { id: 'staff-karla', notificationEmail: profileEmail },
            users,
          );
          if (result.source === 'access' && result.email) {
            expect(isSyntheticSeedEmail(result.email)).toBe(false);
          }
          if (result.email) {
            expect(result.email).toBe(result.email.trim().toLowerCase());
          }
        },
      ),
    );
  });
});
