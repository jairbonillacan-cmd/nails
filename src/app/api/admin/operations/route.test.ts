import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_SESSION_COOKIE, createAdminSessionToken } from '@/lib/auth/admin-session';
import { getSnapshot, updateSalonSettings } from '@/lib/repositories/db';
import { hashOwnerPin } from '@/lib/security/auth-pin';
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

function resetClientDataRequest(
  role: AdminRole,
  confirmationText: string,
  options?: { pin?: string; ip?: string },
): NextRequest {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    cookie: cookieFor(role),
  };
  if (options?.pin !== undefined) {
    headers['x-owner-pin'] = options.pin;
  }
  if (options?.ip) {
    headers['x-forwarded-for'] = options.ip;
  }
  return new NextRequest('http://localhost:3000/api/admin/operations', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      kind: 'reset_client_data',
      confirmationText,
    }),
  });
}

describe('POST /api/admin/operations reset_client_data', () => {
  it('blocks admin and specialist with 403 and rejects invalid confirmation text with 400', async () => {
    const adminRes = await postAdminOperations(
      resetClientDataRequest('admin', 'BORRAR CLIENTAS', { ip: '10.0.1.1' }),
    );
    expect(adminRes.status).toBe(403);

    const specialistRes = await postAdminOperations(
      resetClientDataRequest('specialist', 'BORRAR CLIENTAS', { ip: '10.0.1.2' }),
    );
    expect(specialistRes.status).toBe(403);

    const badTextRes = await postAdminOperations(
      resetClientDataRequest('owner', 'CONFIRMAR', { ip: '10.0.1.3' }),
    );
    expect(badTextRes.status).toBe(400);

    const before = getSnapshot();
    expect(before.clients.length).toBeGreaterThan(0);
    expect(before.bookings.length).toBeGreaterThan(0);
  });

  it('enforces Owner PIN when enabled and clears client/operational collections while keeping studio config', async () => {
    await updateSalonSettings({
      ownerPinEnabled: true,
      ownerPinHash: hashOwnerPin('4321'),
    });

    const missingPinRes = await postAdminOperations(
      resetClientDataRequest('owner', 'BORRAR CLIENTAS', { ip: '10.0.2.1' }),
    );
    expect(missingPinRes.status).toBe(403);
    const missingPinJson = (await missingPinRes.json()) as { code?: string };
    expect(missingPinJson.code).toBe('OWNER_PIN_REQUIRED');

    const wrongPinRes = await postAdminOperations(
      resetClientDataRequest('owner', 'BORRAR CLIENTAS', { pin: '9999', ip: '10.0.2.2' }),
    );
    expect(wrongPinRes.status).toBe(403);
    const wrongPinJson = (await wrongPinRes.json()) as { code?: string };
    expect(wrongPinJson.code).toBe('OWNER_PIN_INVALID');

    const okRes = await postAdminOperations(
      resetClientDataRequest('owner', 'BORRAR CLIENTAS', { pin: '4321', ip: '10.0.2.3' }),
    );
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as {
      ok: boolean;
      result: { clearedClients: boolean; restoredInventoryCount: number };
    };
    expect(okJson.ok).toBe(true);
    expect(okJson.result.clearedClients).toBe(true);
    expect(okJson.result.restoredInventoryCount).toBe(4);

    const after = getSnapshot();
    expect(after.clients).toHaveLength(0);
    expect(after.bookings).toHaveLength(0);
    expect(after.cashEntries).toHaveLength(0);
    expect(after.waitlist).toHaveLength(0);
    expect(after.reviews).toHaveLength(0);
    expect(after.inventoryMovements).toHaveLength(0);
    expect(after.whatsappThreads ?? []).toHaveLength(0);
    expect(after.whatsappMessages ?? []).toHaveLength(0);
    expect(after.funnelEvents ?? []).toHaveLength(0);
    expect(after.inventory).toHaveLength(4);
    expect(after.services).toHaveLength(9);
    expect(after.staff).toHaveLength(3);
    expect(after.adminUsers.length).toBeGreaterThanOrEqual(3);
    expect(after.coupons.every((c) => c.usedCount === 0)).toBe(true);
  });
});

describe('POST /api/admin/operations gift_card cash recording', () => {
  it('records a gift_card_sale cash entry when creating a paid gift card and allows standalone coupons', async () => {
    const giftRes = await postAdminOperations(
      new NextRequest('http://localhost:3000/api/admin/operations', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookieFor('owner') },
        body: JSON.stringify({
          kind: 'coupon',
          data: {
            code: 'REGALO750',
            kind: 'gift_card',
            discountType: 'fixed_cents',
            discountValue: 75000,
            remainingBalanceCents: 75000,
            maxUses: 1,
            minSubtotalCents: 0,
            expiresAt: null,
            recipientName: 'Ana Lucía',
            isActive: true,
            recordPayment: true,
            paymentMethod: 'transfer',
          },
        }),
      }),
    );
    expect(giftRes.status).toBe(200);
    const giftJson = (await giftRes.json()) as {
      coupon?: { code: string };
      cashEntry?: { entryType: string; amountCents: number; paymentMethod: string } | null;
    };
    expect(giftJson.coupon?.code).toBe('REGALO750');
    expect(giftJson.cashEntry?.entryType).toBe('gift_card_sale');
    expect(giftJson.cashEntry?.amountCents).toBe(75000);
    expect(giftJson.cashEntry?.paymentMethod).toBe('transfer');
  });
});
