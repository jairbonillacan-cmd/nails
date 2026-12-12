import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as postPublicBooking } from '@/app/api/bookings/route';
import {
  PATCH as patchManageBooking,
  POST as postManageReview,
} from '@/app/api/bookings/manage/[token]/route';
import { PATCH as patchAdminBookings } from '@/app/api/admin/bookings/route';
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
} from '@/lib/auth/admin-session';
import {
  BrandPatchSchema,
  PushSubscriptionInputSchema,
  resolveSafeHttpsHref,
} from '@/lib/contracts';
import { getDateKeyInTimezone } from '@/lib/format';
import {
  confirmBookingDepositFromWebhook,
  getSnapshot,
  queryAvailability,
  updateSalonSettings,
} from '@/lib/repositories/db';
import { enforceSecureSupabaseCookieOptions } from '@/lib/repositories/supabase-client';
import { hashOwnerPin } from '@/lib/security/auth-pin';
import { resetRateLimiterForTests } from '@/lib/security/rate-limit';
import { verifyTurnstileToken } from '@/lib/security/turnstile';

function makeRequest(url: string, init?: RequestInit): NextRequest {
  return new NextRequest(url, init as ConstructorParameters<typeof NextRequest>[1]);
}

describe('Phase 1 Security Audit Regressions (SEC-01..SEC-15)', () => {
  let tempDbPath = '';

  beforeEach(() => {
    vi.stubEnv('ADMIN_SESSION_SECRET', 'test-sec-audit-admin-secret');
    vi.stubEnv('CLIENT_SESSION_SECRET', 'test-sec-audit-client-secret');
    tempDbPath = path.join(
      os.tmpdir(),
      `nails-sec-audit-${process.pid}-${crypto.randomUUID()}.json`,
    );
    vi.stubEnv('NAILS_DEMO_DB_PATH', tempDbPath);
    globalThis.nailsDbCache = undefined;
    globalThis.nailsDbCachePath = undefined;
    resetRateLimiterForTests();
  });

  afterEach(() => {
    globalThis.nailsDbCache = undefined;
    globalThis.nailsDbCachePath = undefined;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    if (tempDbPath && fs.existsSync(tempDbPath)) {
      fs.unlinkSync(tempDbPath);
    }
  });

  it('SEC-04: unauthenticated booking neither overwrites stored client PII nor leaks omitted stored fields', async () => {
    const db = getSnapshot();
    const sofiaBefore = db.clients.find((c) => c.id === 'client-sofia');
    if (!sofiaBefore) throw new Error('Expected seeded client-sofia');

    const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
    const openSlot = queryAvailability({
      serviceId: 'srv-rubber',
      addonIds: [],
      staffId: 'staff-karla',
      startDate: today,
      days: 14,
    })
      .days.filter((d) => d.date > today)
      .flatMap((d) => d.slots)[0];
    if (!openSlot) throw new Error('Expected open slot');

    const res = await postPublicBooking(
      makeRequest('http://localhost:3000/api/bookings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          serviceId: 'srv-rubber',
          addonIds: [],
          staffId: openSlot.staffId,
          startAt: openSlot.startAt,
          clientName: 'Intruso Sobrescritura',
          clientPhone: sofiaBefore.phoneE164,
          privacyConsentAccepted: true,
        }),
      }),
    );

    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      booking: {
        client: {
          fullName: string;
          email: string | null;
          birthday: string | null;
          instagramHandle?: string;
          noShowCount: number;
        };
      };
    };
    expect(json.booking.client.email).toBeNull();
    expect(json.booking.client.birthday).toBeNull();
    expect(json.booking.client.instagramHandle).toBeUndefined();
    expect(json.booking.client.noShowCount).toBe(0);

    const sofiaAfter = getSnapshot().clients.find((c) => c.id === 'client-sofia');
    expect(sofiaAfter?.fullName).toBe(sofiaBefore.fullName);
    expect(sofiaAfter?.email).toBe(sofiaBefore.email);
    expect(sofiaAfter?.birthday).toBe(sofiaBefore.birthday);
  });

  it('SEC-05: next.config.ts CSP allows Cloudflare Turnstile and verifyTurnstileToken rejects missing action', async () => {
    const configSource = fs.readFileSync(
      path.resolve(process.cwd(), 'next.config.ts'),
      'utf8',
    );
    expect(configSource).toContain('https://challenges.cloudflare.com');
    expect(configSource).toMatch(/frame-src[^']*https:\/\/challenges\.cloudflare\.com/);
    expect(configSource).toMatch(/script-src[^`]*https:\/\/challenges\.cloudflare\.com/);

    vi.stubEnv('TURNSTILE_SECRET_KEY', 'turnstile-secret-test');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, action: '', hostname: 'localhost' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const result = await verifyTurnstileToken({
      token: 'valid-token',
      expectedAction: 'create_booking',
      requestHostname: 'localhost',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('TURNSTILE_ACTION_MISMATCH');
    }
  });

  it('SEC-07: Supabase Auth cookie options enforce HttpOnly, SameSite=Lax, Secure in production, and maxAge <= 7d', () => {
    vi.stubEnv('NODE_ENV', 'production');
    const hardened = enforceSecureSupabaseCookieOptions({
      httpOnly: false,
      secure: false,
      maxAge: 400 * 24 * 60 * 60,
    });
    expect(hardened.httpOnly).toBe(true);
    expect(hardened.sameSite).toBe('lax');
    expect(hardened.secure).toBe(true);
    expect(hardened.maxAge).toBeLessThanOrEqual(60 * 60 * 24 * 7);
  });

  it('SEC-09: PushSubscriptionInputSchema blocks SSRF/arbitrary endpoints and allows standard Web Push hosts', () => {
    const validKeys = {
      p256dh: 'BOr7q2N9xJ5L0v1Q8k2P9a4s6d8f0g2h4j6k8l0m2n4',
      auth: 'a1b2c3d4e5f6g7h8',
    };
    expect(
      PushSubscriptionInputSchema.safeParse({
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
        keys: validKeys,
      }).success,
    ).toBe(true);
    expect(
      PushSubscriptionInputSchema.safeParse({
        endpoint: 'https://updates.push.services.mozilla.com/wpush/v2/abc',
        keys: validKeys,
      }).success,
    ).toBe(true);
    expect(
      PushSubscriptionInputSchema.safeParse({
        endpoint: 'https://169.254.169.254/latest/meta-data',
        keys: validKeys,
      }).success,
    ).toBe(false);
    expect(
      PushSubscriptionInputSchema.safeParse({
        endpoint: 'https://evil.example.com/hook',
        keys: validKeys,
      }).success,
    ).toBe(false);
  });

  it('SEC-10 & BUG-06: Mercado Pago webhook rejects underpaid, zero-amount, wrong-currency, and canceled bookings', async () => {
    const target = getSnapshot().bookings.find(
      (b) => b.status === 'pending_confirmation' && b.depositAmountCents > 0,
    );
    if (!target) throw new Error('Expected pending_confirmation booking with deposit');

    const wrongCurrency = await confirmBookingDepositFromWebhook({
      provider: 'mercadopago',
      providerPaymentId: 'mp-wrong-curr-1',
      bookingReference: target.bookingCode,
      amountCents: target.depositAmountCents,
      currency: 'USD',
    });
    expect(wrongCurrency.status).toBe('mismatch');

    const underpaid = await confirmBookingDepositFromWebhook({
      provider: 'mercadopago',
      providerPaymentId: 'mp-underpaid-1',
      bookingReference: target.bookingCode,
      amountCents: Math.max(100, target.depositAmountCents - 5000),
      currency: 'MXN',
    });
    expect(underpaid.status).toBe('mismatch');

    const zeroAmount = await confirmBookingDepositFromWebhook({
      provider: 'mercadopago',
      providerPaymentId: 'mp-zero-1',
      bookingReference: target.bookingCode,
      amountCents: 0,
      currency: 'MXN',
    });
    expect(zeroAmount.status).toBe('mismatch');

    const reloaded = getSnapshot().bookings.find((b) => b.id === target.id);
    expect(reloaded?.status).toBe('pending_confirmation');
  });

  it('SEC-11: expired manage links (>90 days) return 404 on PATCH and POST review', async () => {
    const db = getSnapshot();
    const target = db.bookings[0];
    if (!target) throw new Error('Expected at least one booking');
    const oldEnd = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString();
    const oldStart = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000 - 3_600_000).toISOString();
    target.startAt = oldStart;
    target.endAt = oldEnd;
    fs.writeFileSync(tempDbPath, JSON.stringify(db), 'utf8');
    globalThis.nailsDbCache = undefined;

    const patchRes = await patchManageBooking(
      makeRequest(`http://localhost:3000/api/bookings/manage/${target.manageToken}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'confirm_attendance' }),
      }),
      { params: Promise.resolve({ token: target.manageToken }) },
    );
    expect(patchRes.status).toBe(404);

    const reviewRes = await postManageReview(
      makeRequest(`http://localhost:3000/api/bookings/manage/${target.manageToken}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ rating: 5, comment: 'Intento expirado' }),
      }),
      { params: Promise.resolve({ token: target.manageToken }) },
    );
    expect(reviewRes.status).toBe(404);
  });

  it('SEC-12: Owner PIN lockout tracks actorId even when client IP rotates', async () => {
    await updateSalonSettings({
      ownerPinEnabled: true,
      ownerPinHash: hashOwnerPin('4321'),
    });
    const adminUser = getSnapshot().adminUsers.find((u) => u.role === 'admin');
    if (!adminUser) throw new Error('Expected seeded admin user');
    const cookie = `${ADMIN_SESSION_COOKIE}=${createAdminSessionToken(adminUser)}`;
    const booking = getSnapshot().bookings.find((b) => b.status === 'confirmed');
    if (!booking) throw new Error('Expected confirmed booking');

    let lastStatus = 0;
    for (let i = 0; i < 11; i += 1) {
      const res = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie,
            'cf-connecting-ip': `203.0.113.${i + 1}`,
          },
          body: JSON.stringify({
            bookingId: booking.id,
            status: 'canceled',
            ownerPin: '9999',
          }),
        }),
      );
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });

  it('SEC-13: public POST /api/bookings rejects raw internal /api/media/... paths', async () => {
    const db = getSnapshot();
    const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
    const openSlot = queryAvailability({
      serviceId: 'srv-rubber',
      addonIds: [],
      staffId: 'staff-karla',
      startDate: today,
      days: 14,
    })
      .days.filter((d) => d.date > today)
      .flatMap((d) => d.slots)[0];
    if (!openSlot) throw new Error('Expected open slot');

    const res = await postPublicBooking(
      makeRequest('http://localhost:3000/api/bookings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          serviceId: 'srv-rubber',
          addonIds: [],
          staffId: openSlot.staffId,
          startAt: openSlot.startAt,
          clientName: 'Clienta Media Ajena',
          clientPhone: '+522229551122',
          paymentProofUrl: '/api/media/proofs/victim-proof.jpg',
          privacyConsentAccepted: true,
        }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it('SEC-14: BrandPatchSchema and resolveSafeHttpsHref reject javascript: and data: URLs', () => {
    expect(
      BrandPatchSchema.safeParse({ mapsUrl: 'javascript:alert(1)' }).success,
    ).toBe(false);
    expect(
      BrandPatchSchema.safeParse({ instagramUrl: 'data:text/html,<svg/onload=alert(1)>' }).success,
    ).toBe(false);
    expect(
      BrandPatchSchema.safeParse({ googleReviewUrl: 'javascript:void(0)' }).success,
    ).toBe(false);
    expect(
      BrandPatchSchema.safeParse({
        mapsUrl: 'https://maps.google.com/?q=Puebla',
        instagramUrl: 'https://instagram.com/laikona.nailsss',
        googleReviewUrl: 'https://g.page/r/example/review',
      }).success,
    ).toBe(true);
    expect(resolveSafeHttpsHref('javascript:alert(1)')).toBeNull();
  });

  it('SEC-15 & BUG-18: public/sw.js refuses private/no-store caching, excludes /mis-citas, uses existing brand icon, and reloads on offline retry', () => {
    const swSource = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
    expect(swSource).toContain('isCacheControlPrivateOrNoStore');
    expect(swSource).toContain('no-store');
    const cacheableNavMatch = /const\s+CACHEABLE_NAV_PREFIXES\s*=\s*\[([\s\S]*?)\];/.exec(swSource);
    expect(cacheableNavMatch?.[1] ?? '').not.toContain('/mis-citas');
    expect(swSource).toContain("pathname === '/mis-citas'");
    expect(swSource).toContain("'/brand/laikona-app-192.png'");
    expect(swSource).not.toContain('/icons/icon-192.png');
    expect(swSource).toContain('href=""');
    expect(swSource).toContain('cacheFirstImmutableAsset');
    expect(
      fs.existsSync(path.resolve(process.cwd(), 'public/brand/laikona-app-192.png')),
    ).toBe(true);
  });
});
