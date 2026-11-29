import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_SESSION_COOKIE, createAdminSessionToken } from '@/lib/auth/admin-session';
import { getSnapshot } from '@/lib/repositories/db';
import type { AdminRole } from '@/lib/types';
import { POST as postAdminOperations } from '@/app/api/admin/operations/route';

const TEMP_DB_PATH = path.join(
  os.tmpdir(),
  `nails-operations-test-${process.pid}-${crypto.randomUUID()}.json`,
);

let originalDbPathEnv: string | undefined;

function cookieFor(role: AdminRole): string {
  const user = getSnapshot().adminUsers.find((u) => u.role === role && u.isActive);
  if (!user) throw new Error(`Missing seed user ${role}`);
  const token = createAdminSessionToken(user);
  if (!token) throw new Error('Expected signed token');
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

function calendarRequest(role: AdminRole, staffId: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/admin/operations', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: cookieFor(role) },
    body: JSON.stringify({
      kind: 'calendar',
      staffId,
      patch: { isConnected: false },
    }),
  });
}

function resetIsolatedDb(): void {
  globalThis.nailsDbCache = undefined;
  globalThis.nailsDbCachePath = undefined;
  if (fs.existsSync(TEMP_DB_PATH)) fs.unlinkSync(TEMP_DB_PATH);
}

beforeAll(() => {
  originalDbPathEnv = process.env.NAILS_DEMO_DB_PATH;
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
});

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv('ADMIN_SESSION_SECRET', 'test-operations-rbac-secret');
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
  resetIsolatedDb();
});

afterAll(() => {
  resetIsolatedDb();
  vi.unstubAllEnvs();
  if (originalDbPathEnv === undefined) delete process.env.NAILS_DEMO_DB_PATH;
  else process.env.NAILS_DEMO_DB_PATH = originalDbPathEnv;
});

describe('POST /api/admin/operations calendar RBAC', () => {
  it('blocks admin role and cross-staff specialist updates while allowing owner and own specialist', async () => {
    const snap = getSnapshot();
    const specialistUser = snap.adminUsers.find((u) => u.role === 'specialist' && u.isActive);
    const ownStaffId = specialistUser?.staffMemberId;
    if (!ownStaffId) throw new Error('Missing seed specialist staffMemberId');
    const otherStaff = snap.staff.find((s) => s.id !== ownStaffId);
    if (!otherStaff) throw new Error('Missing secondary staff member');

    const adminRes = await postAdminOperations(calendarRequest('admin', ownStaffId));
    expect(adminRes.status).toBe(403);

    const crossSpecialistRes = await postAdminOperations(
      calendarRequest('specialist', otherStaff.id),
    );
    expect(crossSpecialistRes.status).toBe(403);

    const selfSpecialistRes = await postAdminOperations(calendarRequest('specialist', ownStaffId));
    expect(selfSpecialistRes.status).toBe(200);

    const ownerRes = await postAdminOperations(calendarRequest('owner', otherStaff.id));
    expect(ownerRes.status).toBe(200);
  });
});
