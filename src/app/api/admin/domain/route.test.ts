import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_SESSION_COOKIE, createAdminSessionToken } from '@/lib/auth/admin-session';
import { getSnapshot } from '@/lib/repositories/db';
import type { AdminRole } from '@/lib/types';
import { GET as getAdminOverview } from '@/app/api/admin/overview/route';
import { GET as getAdminCash } from '@/app/api/admin/cash/route';
import { GET as getAdminInventory } from '@/app/api/admin/inventory/route';
import { GET as getAdminDomain } from '@/app/api/admin/domain/route';

const TEMP_DB_PATH = path.join(
  os.tmpdir(),
  `nails-admin-domain-test-${process.pid}-${crypto.randomUUID()}.json`,
);

let originalDbPathEnv: string | undefined;

function cookieFor(role: AdminRole): string {
  const user = getSnapshot().adminUsers.find((u) => u.role === role && u.isActive);
  if (!user) throw new Error(`Missing seed user ${role}`);
  const token = createAdminSessionToken(user);
  if (!token) throw new Error('Expected signed token');
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

function makeGet(url: string, role?: AdminRole): NextRequest {
  return new NextRequest(url, {
    method: 'GET',
    headers: role ? { cookie: cookieFor(role) } : {},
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
  vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-domain-secret');
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
  resetIsolatedDb();
});

afterAll(() => {
  resetIsolatedDb();
  vi.unstubAllEnvs();
  if (originalDbPathEnv === undefined) delete process.env.NAILS_DEMO_DB_PATH;
  else process.env.NAILS_DEMO_DB_PATH = originalDbPathEnv;
});

describe('Admin decoupled domain endpoints and slim overview', () => {
  it('returns slimmed payload for ?scope=lite while keeping full overview backwards compatible', async () => {
    const liteRes = await getAdminOverview(
      makeGet('http://localhost:3000/api/admin/overview?scope=lite', 'owner'),
    );
    expect(liteRes.status).toBe(200);
    expect(liteRes.headers.get('cache-control')).toContain('private');
    expect(liteRes.headers.get('cache-control')).toContain('no-store');
    const liteJson = (await liteRes.json()) as {
      recentAuditLogs: unknown[];
      gallery: unknown[];
      workflows: unknown[];
      notifications: unknown[];
      coupons: unknown[];
      reviews: unknown[];
      inventoryMovements: unknown[];
      bookings: unknown[];
    };
    expect(liteJson.recentAuditLogs).toEqual([]);
    expect(liteJson.gallery).toEqual([]);
    expect(liteJson.workflows).toEqual([]);
    expect(liteJson.notifications).toEqual([]);
    expect(liteJson.coupons).toEqual([]);
    expect(liteJson.reviews).toEqual([]);
    expect(liteJson.inventoryMovements).toEqual([]);
    expect(liteJson.bookings.length).toBeGreaterThan(0);

    const invalidRes = await getAdminOverview(
      makeGet('http://localhost:3000/api/admin/overview?scope=invalid', 'owner'),
    );
    expect(invalidRes.status).toBe(400);
  });

  it('enforces auth and specialist scoping on GET /api/admin/cash', async () => {
    const unauth = await getAdminCash(makeGet('http://localhost:3000/api/admin/cash'));
    expect(unauth.status).toBe(401);

    const ownerRes = await getAdminCash(makeGet('http://localhost:3000/api/admin/cash', 'owner'));
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.headers.get('cache-control')).toContain('no-store');
    const ownerData = (await ownerRes.json()) as {
      cashEntries: Array<{ staffId: string | null }>;
      paymentSplits: unknown[];
    };
    expect(Array.isArray(ownerData.cashEntries)).toBe(true);
    expect(Array.isArray(ownerData.paymentSplits)).toBe(true);

    const specUser = getSnapshot().adminUsers.find((u) => u.role === 'specialist');
    const specRes = await getAdminCash(
      makeGet('http://localhost:3000/api/admin/cash', 'specialist'),
    );
    expect(specRes.status).toBe(200);
    const specData = (await specRes.json()) as {
      cashEntries: Array<{ staffId: string | null }>;
    };
    for (const entry of specData.cashEntries) {
      expect(entry.staffId).toBe(specUser?.staffMemberId ?? null);
    }
  });

  it('enforces RBAC on GET /api/admin/inventory', async () => {
    const unauth = await getAdminInventory(makeGet('http://localhost:3000/api/admin/inventory'));
    expect(unauth.status).toBe(401);

    const specRes = await getAdminInventory(
      makeGet('http://localhost:3000/api/admin/inventory', 'specialist'),
    );
    expect(specRes.status).toBe(403);

    const ownerRes = await getAdminInventory(
      makeGet('http://localhost:3000/api/admin/inventory', 'owner'),
    );
    expect(ownerRes.status).toBe(200);
    const json = (await ownerRes.json()) as {
      inventory: unknown[];
      inventoryMovements: unknown[];
    };
    expect(json.inventory.length).toBeGreaterThan(0);
    expect(Array.isArray(json.inventoryMovements)).toBe(true);
  });

  it('enforces RBAC, Zod scope validation, owner-only audit logs, and DTO sanitization on GET /api/admin/domain', async () => {
    const unauth = await getAdminDomain(
      makeGet('http://localhost:3000/api/admin/domain?scope=loyalty'),
    );
    expect(unauth.status).toBe(401);

    const badScope = await getAdminDomain(
      makeGet('http://localhost:3000/api/admin/domain?scope=secret', 'owner'),
    );
    expect(badScope.status).toBe(400);

    for (const scope of ['loyalty', 'brand', 'settings', 'integrations'] as const) {
      const forbidden = await getAdminDomain(
        makeGet(`http://localhost:3000/api/admin/domain?scope=${scope}`, 'specialist'),
      );
      expect(forbidden.status).toBe(403);
    }

    const loyaltyRes = await getAdminDomain(
      makeGet('http://localhost:3000/api/admin/domain?scope=loyalty', 'owner'),
    );
    expect(loyaltyRes.status).toBe(200);
    const loyaltyJson = (await loyaltyRes.json()) as {
      loyaltyProgram: { id: string } | null;
      coupons: unknown[];
    };
    expect(loyaltyJson.loyaltyProgram?.id).toBeTruthy();
    expect(loyaltyJson.coupons.length).toBeGreaterThan(0);

    const brandRes = await getAdminDomain(
      makeGet('http://localhost:3000/api/admin/domain?scope=brand', 'owner'),
    );
    expect(brandRes.status).toBe(200);
    const brandJson = (await brandRes.json()) as { gallery: unknown[] };
    expect(brandJson.gallery.length).toBeGreaterThan(0);

    const adminSettingsRes = await getAdminDomain(
      makeGet('http://localhost:3000/api/admin/domain?scope=settings', 'admin'),
    );
    expect(adminSettingsRes.status).toBe(403);

    const adminBrandRes = await getAdminDomain(
      makeGet('http://localhost:3000/api/admin/domain?scope=brand', 'admin'),
    );
    expect(adminBrandRes.status).toBe(403);

    const adminIntegrationsRes = await getAdminDomain(
      makeGet('http://localhost:3000/api/admin/domain?scope=integrations', 'admin'),
    );
    expect(adminIntegrationsRes.status).toBe(403);

    const ownerSettingsRes = await getAdminDomain(
      makeGet('http://localhost:3000/api/admin/domain?scope=settings', 'owner'),
    );
    expect(ownerSettingsRes.status).toBe(200);
    const ownerSettingsJson = (await ownerSettingsRes.json()) as { recentAuditLogs: unknown[] };
    expect(Array.isArray(ownerSettingsJson.recentAuditLogs)).toBe(true);

    const integrationsRes = await getAdminDomain(
      makeGet('http://localhost:3000/api/admin/domain?scope=integrations', 'owner'),
    );
    expect(integrationsRes.status).toBe(200);
    const integrationsRaw = await integrationsRes.text();
    expect(integrationsRaw).not.toContain('accessTokenEncrypted');
    expect(integrationsRaw).not.toContain('refreshTokenEncrypted');
  });
});
