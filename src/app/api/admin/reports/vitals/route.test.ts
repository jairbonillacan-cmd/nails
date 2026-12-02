import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_SESSION_COOKIE, createAdminSessionToken } from '@/lib/auth/admin-session';
import type { WebVitalsSummary } from '@/lib/analytics/web-vitals';
import * as dbModule from '@/lib/repositories/db';
import { seedWebVitalSamplesForTests } from '@/lib/repositories/web-vitals';
import { resetRateLimiterForTests } from '@/lib/security/rate-limit';
import type { AdminRole } from '@/lib/types';
import { GET } from './route';

const TEMP_DB_PATH = path.join(
  os.tmpdir(),
  `nails-admin-vitals-test-${process.pid}-${crypto.randomUUID()}.json`,
);

function cookieFor(role: AdminRole): string {
  const user = dbModule.getSnapshot().adminUsers.find((u) => u.role === role && u.isActive);
  if (!user) throw new Error(`Missing seed user ${role}`);
  const token = createAdminSessionToken(user);
  if (!token) throw new Error('Expected signed token');
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

function vitalsRequest(cookie?: string): NextRequest {
  return new NextRequest('http://localhost:3000/api/admin/reports/vitals', {
    method: 'GET',
    headers: cookie ? { cookie } : {},
  });
}

function resetIsolatedDb(): void {
  globalThis.nailsDbCache = undefined;
  globalThis.nailsDbCachePath = undefined;
  if (fs.existsSync(TEMP_DB_PATH)) fs.unlinkSync(TEMP_DB_PATH);
}

beforeAll(() => {
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
});

beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-vitals-secret');
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
  resetIsolatedDb();
  resetRateLimiterForTests();
  seedWebVitalSamplesForTests([]);
});

afterAll(() => {
  resetIsolatedDb();
  vi.unstubAllEnvs();
});

describe('GET /api/admin/reports/vitals', () => {
  it('requires an admin session', async () => {
    const response = await GET(vitalsRequest());
    expect(response.status).toBe(401);
  });

  it('is hidden from specialists', async () => {
    const response = await GET(vitalsRequest(cookieFor('specialist')));
    expect(response.status).toBe(403);
  });

  it('summarizes only the samples inside the 28-day window for the owner', async () => {
    const now = Date.now();
    const recent = new Date(now - 2 * 86_400_000).toISOString();
    const old = new Date(now - 40 * 86_400_000).toISOString();
    seedWebVitalSamplesForTests([
      { metric: 'LCP', value: 1800, rating: 'good', path: '/', createdAt: recent },
      { metric: 'LCP', value: 3200, rating: 'needs-improvement', path: '/', createdAt: recent },
      { metric: 'LCP', value: 9000, rating: 'poor', path: '/', createdAt: old },
    ]);

    const response = await GET(vitalsRequest(cookieFor('owner')));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const body = (await response.json()) as WebVitalsSummary & { isAvailable: boolean };
    expect(body.isAvailable).toBe(true);
    expect(body.totalSamples).toBe(2);
    const lcp = body.metrics.find((metric) => metric.metric === 'LCP');
    expect(lcp?.p75).toBe(3200);
    expect(lcp?.rating).toBe('needs-improvement');
  });
});
