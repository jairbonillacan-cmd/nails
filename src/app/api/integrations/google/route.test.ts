import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
  createGoogleOAuthState,
  GOOGLE_OAUTH_STATE_COOKIE,
} from '@/lib/auth/admin-session';
import { getSnapshot } from '@/lib/repositories/db';
import { GET as getGoogleOAuthCallback } from './callback/route';
import { GET as getGoogleOAuth } from './route';

const TEMP_DB_PATH = path.join(
  os.tmpdir(),
  `nails-google-oauth-test-${process.pid}-${crypto.randomUUID()}.json`,
);

let originalDbPathEnv: string | undefined;

function resetIsolatedDb(): void {
  globalThis.nailsDbCache = undefined;
  globalThis.nailsDbCachePath = undefined;
  globalThis.nailsDbPersistedToDisk = undefined;
  if (fs.existsSync(TEMP_DB_PATH)) {
    fs.unlinkSync(TEMP_DB_PATH);
  }
}

function getAdminUserForRole(role: 'owner' | 'admin' | 'specialist') {
  const user = getSnapshot().adminUsers.find((u) => u.role === role && u.isActive);
  if (!user) {
    throw new Error(`Missing admin user for role ${role}`);
  }
  return user;
}

function makeCookie(role: 'owner' | 'admin' | 'specialist'): string {
  const user = getAdminUserForRole(role);
  const token = createAdminSessionToken(user);
  if (!token) {
    throw new Error('Expected signed session token');
  }
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

describe('/api/integrations/google RBAC (owner + own specialist only)', () => {
  beforeAll(() => {
    originalDbPathEnv = process.env.NAILS_DEMO_DB_PATH;
    process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
    resetIsolatedDb();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('ADMIN_SESSION_SECRET', 'google-oauth-rbac-test-secret');
    resetIsolatedDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterAll(() => {
    resetIsolatedDb();
    if (originalDbPathEnv === undefined) {
      delete process.env.NAILS_DEMO_DB_PATH;
    } else {
      process.env.NAILS_DEMO_DB_PATH = originalDbPathEnv;
    }
  });

  it('returns 403 for admin (Recepcion) on init and callback while allowing owner and own specialist', async () => {
    const adminUser = getAdminUserForRole('admin');
    const specialistUser = getAdminUserForRole('specialist');
    const ownerCookie = makeCookie('owner');
    const adminCookie = makeCookie('admin');
    const specialistCookie = makeCookie('specialist');

    const unauthRes = await getGoogleOAuth(
      new NextRequest('http://localhost:3000/api/integrations/google?staffId=staff-karla'),
    );
    expect(unauthRes.status).toBe(401);

    const adminInitRes = await getGoogleOAuth(
      new NextRequest('http://localhost:3000/api/integrations/google?staffId=staff-karla', {
        headers: { cookie: adminCookie },
      }),
    );
    expect(adminInitRes.status).toBe(403);
    expect(adminInitRes.headers.get('cache-control')).toBe('private, no-store');

    const adminSignedState = createGoogleOAuthState({
      staffId: 'staff-karla',
      adminId: adminUser.id,
    });
    expect(adminSignedState).not.toBeNull();
    if (!adminSignedState) return;

    const adminCallbackRes = await getGoogleOAuthCallback(
      new NextRequest(
        `http://localhost:3000/api/integrations/google/callback?code=test-code&state=${encodeURIComponent(adminSignedState.state)}`,
        {
          headers: {
            cookie: `${adminCookie}; ${GOOGLE_OAUTH_STATE_COOKIE}=${adminSignedState.nonce}`,
          },
        },
      ),
    );
    expect(adminCallbackRes.status).toBe(403);
    expect(adminCallbackRes.headers.get('cache-control')).toBe('private, no-store');

    const specialistCrossRes = await getGoogleOAuth(
      new NextRequest('http://localhost:3000/api/integrations/google?staffId=staff-karla', {
        headers: { cookie: specialistCookie },
      }),
    );
    expect(specialistCrossRes.status).toBe(403);

    const specialistOwnId = specialistUser.staffMemberId ?? '';
    expect(specialistOwnId.length).toBeGreaterThan(0);

    const specialistOwnInitRes = await getGoogleOAuth(
      new NextRequest(
        `http://localhost:3000/api/integrations/google?staffId=${encodeURIComponent(specialistOwnId)}`,
        {
          headers: { cookie: specialistCookie },
        },
      ),
    );
    expect(specialistOwnInitRes.status).toBe(200);

    const ownerInitRes = await getGoogleOAuth(
      new NextRequest('http://localhost:3000/api/integrations/google?staffId=staff-karla', {
        headers: { cookie: ownerCookie },
      }),
    );
    expect(ownerInitRes.status).toBe(200);
  });
});
