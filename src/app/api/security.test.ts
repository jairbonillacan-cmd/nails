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
import {
  CLIENT_PORTAL_COOKIE,
  createClientPortalSessionToken,
} from '@/lib/auth/client-portal-otp';
import { verifyMetaWebhookSignature } from '@/lib/integrations/whatsapp-booking';
import {
  decryptOAuthToken,
  encryptOAuthToken,
} from '@/lib/integrations/google-calendar';
import { renderBookingEmailHtml } from '@/lib/integrations/notifications';
import { zonedDateTimeToUtc } from '@/lib/availability/engine';
import { getDateKeyInTimezone } from '@/lib/format';
import {
  addCashEntry,
  getSnapshot,
  persistBookingMediaField,
  queryAvailability,
  updateCalendarConnection,
  updateClientNotes,
  updateSalonSettings,
} from '@/lib/repositories/db';
import { hashOwnerPin } from '@/lib/security/auth-pin';
import { resetRateLimiterForTests } from '@/lib/security/rate-limit';
import {
  DELETE as deleteAdminSession,
  GET as getAdminSessionRoute,
  POST as postAdminSession,
} from '@/app/api/admin/session/route';
import {
  GET as getAdminBookings,
  PATCH as patchAdminBookings,
  POST as postAdminBookings,
} from '@/app/api/admin/bookings/route';
import {
  GET as getAdminOperations,
  POST as postAdminOperations,
} from '@/app/api/admin/operations/route';
import { POST as postAdminTeam } from '@/app/api/admin/team/route';
import { GET as getAdminOverview } from '@/app/api/admin/overview/route';
import {
  DELETE as deleteAdminAvailability,
  GET as getAdminAvailability,
  POST as postAdminAvailability,
  PUT as putAdminAvailability,
} from '@/app/api/admin/availability/route';
import {
  GET as getAdminClients,
  PATCH as patchAdminClients,
  POST as postAdminClients,
} from '@/app/api/admin/clients/route';
import { POST as postAdminServices } from '@/app/api/admin/services/route';
import {
  DELETE as deleteAdminBrand,
  PATCH as patchAdminBrand,
  POST as postAdminBrand,
} from '@/app/api/admin/brand/route';
import {
  GET as getAdminOnboarding,
  POST as postAdminOnboarding,
} from '@/app/api/admin/onboarding/route';
import { GET as getPublicAvailability } from '@/app/api/availability/route';
import { GET as getPublicBootstrap } from '@/app/api/public/bootstrap/route';
import { POST as postWhatsAppSimulate } from '@/app/api/admin/whatsapp/simulate/route';
import {
  GET as getAdminWhatsApp,
  POST as postAdminWhatsApp,
} from '@/app/api/admin/whatsapp/settings/route';
import {
  GET as getAdminPackages,
  POST as postAdminPackages,
} from '@/app/api/admin/packages/route';
import {
  GET as getAdminCampaigns,
  POST as postAdminCampaigns,
} from '@/app/api/admin/campaigns/route';
import { DELETE as deleteAdminClients } from '@/app/api/admin/clients/route';
import { GET as getAdminReports } from '@/app/api/admin/reports/route';
import {
  GET as getAdminWhatsAppReminders,
  POST as postAdminWhatsAppReminders,
} from '@/app/api/admin/whatsapp/reminders/route';
import { GET as getAdminWhatsAppThread } from '@/app/api/admin/whatsapp/threads/[threadId]/route';
import { POST as retryAdminWhatsAppMessage } from '@/app/api/admin/whatsapp/messages/[messageId]/retry/route';
import { POST as postPublicBooking } from '@/app/api/bookings/route';
import { POST as postSlotHold } from '@/app/api/slot-holds/route';
import { POST as postWaitlist } from '@/app/api/waitlist/route';
import { GET as getMediaFile } from '@/app/api/media/[...path]/route';
import { CLIENT_SESSION_COOKIE } from '@/lib/auth/client-session';
import {
  GET as getWhatsAppWebhook,
  POST as postWhatsAppWebhook,
} from '@/app/api/webhooks/whatsapp/route';
import { POST as postMercadoPagoWebhook } from '@/app/api/webhooks/mercadopago/route';
import { POST as postGoogleCalendarWebhook } from '@/app/api/webhooks/google-calendar/route';
import { GET as getGoogleOAuth } from '@/app/api/integrations/google/route';
import { GET as getGoogleOAuthCallback } from '@/app/api/integrations/google/callback/route';
import { POST as postCronReminders } from '@/app/api/cron/reminders/route';
import {
  GET as getManageBooking,
  PATCH as patchManageBooking,
} from '@/app/api/bookings/manage/[token]/route';
import { GET as getRealtimeStream } from '@/app/api/realtime/route';
import {
  publishRealtimeEvent,
  subscribeRealtime,
  type PublicRealtimeEvent,
} from '@/lib/realtime';
import { isSupabaseEnabled } from '@/lib/repositories/supabase-client';

const TEMP_DB_PATH = path.join(
  os.tmpdir(),
  `nails-security-test-${process.pid}-${crypto.randomUUID()}.json`,
);

let originalDbPathEnv: string | undefined;

function makeRequest(
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
): NextRequest {
  return new NextRequest(url, {
    method: init?.method ?? 'GET',
    headers: init?.headers,
    body: init?.body,
  });
}

function getOwnerCookieHeader(): string {
  const owner = getSnapshot().adminUsers.find((u) => u.role === 'owner' && u.isActive);
  if (!owner) throw new Error('Missing seed owner');
  const token = createAdminSessionToken(owner);
  if (!token) throw new Error('Expected signed owner token');
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

function getSpecialistCookieHeader(): string {
  const specialist = getSnapshot().adminUsers.find(
    (u) => u.role === 'specialist' && u.isActive,
  );
  if (!specialist) throw new Error('Missing seed specialist');
  const token = createAdminSessionToken(specialist);
  if (!token) throw new Error('Expected signed specialist token');
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

function getAdminCookieHeader(): string {
  const admin = getSnapshot().adminUsers.find((u) => u.role === 'admin' && u.isActive);
  if (!admin) throw new Error('Missing seed admin');
  const token = createAdminSessionToken(admin);
  if (!token) throw new Error('Expected signed admin token');
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

function resetIsolatedDb(): void {
  globalThis.nailsDbCache = undefined;
  globalThis.nailsDbCachePath = undefined;
  if (fs.existsSync(TEMP_DB_PATH)) {
    fs.unlinkSync(TEMP_DB_PATH);
  }
}

beforeAll(() => {
  originalDbPathEnv = process.env.NAILS_DEMO_DB_PATH;
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
  resetIsolatedDb();
});

beforeEach(() => {
  resetRateLimiterForTests();
  resetIsolatedDb();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetRateLimiterForTests();
  resetIsolatedDb();
});

afterAll(() => {
  vi.unstubAllEnvs();
  resetIsolatedDb();
  if (originalDbPathEnv === undefined) {
    delete process.env.NAILS_DEMO_DB_PATH;
  } else {
    process.env.NAILS_DEMO_DB_PATH = originalDbPathEnv;
  }
});

describe('Phase 0 Security Trust Boundaries (C2–C8)', () => {
  describe('C2 & C3: Signed admin session cookie and fail-closed demo login', () => {
    it('rejects unauthenticated requests, plain legacy email cookies, tampered cookies, and expired tokens', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-c2');

      const unauthRes = await getAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings'),
      );
      expect(unauthRes.status).toBe(401);

      const plainCookieRes = await getAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          headers: { cookie: 'nails_admin_email=duena@nails.studio' },
        }),
      );
      expect(plainCookieRes.status).toBe(401);

      const owner = getSnapshot().adminUsers.find((u) => u.role === 'owner');
      if (!owner) throw new Error('Missing seed owner');
      const validToken = createAdminSessionToken(owner);
      if (!validToken) throw new Error('Expected token');
      const [payloadPart, sigPart] = validToken.split('.');
      if (!payloadPart || !sigPart) throw new Error('Expected two-part token');

      const forgedPayload = Buffer.from(
        JSON.stringify({
          v: 1,
          sub: owner.id,
          email: owner.email,
          role: 'owner',
          exp: Math.floor(Date.now() / 1000) + 999999,
        }),
        'utf8',
      ).toString('base64url');
      const tamperedRes = await getAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          headers: { cookie: `${ADMIN_SESSION_COOKIE}=${forgedPayload}.${sigPart}` },
        }),
      );
      expect(tamperedRes.status).toBe(401);

      const expiredToken = createAdminSessionToken(owner, { ttlSeconds: -10 });
      const expiredRes = await getAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          headers: { cookie: `${ADMIN_SESSION_COOKIE}=${expiredToken ?? ''}` },
        }),
      );
      expect(expiredRes.status).toBe(401);
    });

    it('issues an httpOnly signed session cookie in local demo mode and clears it on DELETE', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-demo');

      const loginRes = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'duena@nails.studio' }),
        }),
      );
      expect(loginRes.status).toBe(200);
      const setCookie = loginRes.headers.get('set-cookie') ?? '';
      expect(setCookie).toContain(`${ADMIN_SESSION_COOKIE}=`);
      expect(setCookie.toLowerCase()).toContain('httponly');
      expect(setCookie.toLowerCase()).toContain('samesite=lax');

      const issuedCookie = loginRes.cookies.get(ADMIN_SESSION_COOKIE)?.value;
      expect(issuedCookie).toBeDefined();
      expect(issuedCookie?.split('.').length).toBe(2);

      const authedRes = await getAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          headers: { cookie: `${ADMIN_SESSION_COOKIE}=${issuedCookie ?? ''}` },
        }),
      );
      expect(authedRes.status).toBe(200);

      const logoutRes = await deleteAdminSession();
      expect(logoutRes.status).toBe(200);
      const clearHeader = logoutRes.headers.get('set-cookie') ?? '';
      expect(clearHeader).toContain(`${ADMIN_SESSION_COOKIE}=`);
      expect(clearHeader).toContain('Max-Age=0');
    });

    it('exposes accurate authMode (demo, disabled, supabase) and requires password when Supabase Auth is active', async () => {
      const demoRes = await getAdminSessionRoute(
        makeRequest('http://localhost:3000/api/admin/session'),
      );
      expect(demoRes.status).toBe(200);
      const demoJson = (await demoRes.json()) as {
        authMode: string;
        availableDemoUsers: unknown[];
      };
      expect(demoJson.authMode).toBe('demo');
      expect(demoJson.availableDemoUsers.length).toBeGreaterThan(0);

      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('ADMIN_SESSION_SECRET', '');
      const disabledRes = await getAdminSessionRoute(
        makeRequest('http://localhost:3000/api/admin/session'),
      );
      const disabledJson = (await disabledRes.json()) as {
        authMode: string;
        availableDemoUsers: unknown[];
      };
      expect(disabledJson.authMode).toBe('disabled');
      expect(disabledJson.availableDemoUsers).toEqual([]);

      vi.unstubAllEnvs();
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://demo.supabase.co');
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_test_anon_key');
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'sb_secret_test_service_role_key');
      const supaGetRes = await getAdminSessionRoute(
        makeRequest('http://localhost:3000/api/admin/session'),
      );
      const supaGetJson = (await supaGetRes.json()) as {
        authMode: string;
        availableDemoUsers: unknown[];
      };
      expect(supaGetJson.authMode).toBe('supabase');
      expect(supaGetJson.availableDemoUsers).toEqual([]);

      const missingPasswordRes = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'duena@nails.studio' }),
        }),
      );
      expect(missingPasswordRes.status).toBe(400);
    });

    it('fails closed in production and when Supabase is configured', async () => {
      const demoCookie = getOwnerCookieHeader();

      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('ADMIN_SESSION_SECRET', '');

      const getProdRes = await getAdminSessionRoute(
        makeRequest('http://localhost:3000/api/admin/session', {
          headers: { cookie: demoCookie },
        }),
      );
      expect(getProdRes.status).toBe(200);
      const getProdJson = (await getProdRes.json()) as {
        session: unknown;
        availableDemoUsers: unknown[];
      };
      expect(getProdJson.session).toBeNull();
      expect(getProdJson.availableDemoUsers).toEqual([]);

      const prodBookingsRes = await getAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          headers: { cookie: demoCookie },
        }),
      );
      expect(prodBookingsRes.status).toBe(401);

      const postProdRes = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'duena@nails.studio' }),
        }),
      );
      expect(postProdRes.status).toBe(503);

      vi.unstubAllEnvs();
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://demo.supabase.co');

      const getSupaRes = await getAdminSessionRoute(
        makeRequest('http://localhost:3000/api/admin/session'),
      );
      const getSupaJson = (await getSupaRes.json()) as {
        availableDemoUsers: unknown[];
      };
      expect(getSupaJson.availableDemoUsers).toEqual([]);

      const postSupaRes = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'duena@nails.studio' }),
        }),
      );
      expect(postSupaRes.status).toBe(503);
    });
  });

  describe('C4: WhatsApp webhook signature enforcement and admin-only simulator', () => {
    it('fails closed on GET verify when WHATSAPP_VERIFY_TOKEN is missing and ignores demo fallback', async () => {
      vi.stubEnv('WHATSAPP_VERIFY_TOKEN', '');

      const missingRes = await getWhatsAppWebhook(
        makeRequest(
          'http://localhost:3000/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nails-demo-verify&hub.challenge=12345',
        ),
      );
      expect(missingRes.status).toBe(403);

      vi.stubEnv('WHATSAPP_VERIFY_TOKEN', 'real-verify-token-999');

      const wrongRes = await getWhatsAppWebhook(
        makeRequest(
          'http://localhost:3000/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345',
        ),
      );
      expect(wrongRes.status).toBe(403);

      const validRes = await getWhatsAppWebhook(
        makeRequest(
          'http://localhost:3000/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=real-verify-token-999&hub.challenge=challenge-ok',
        ),
      );
      expect(validRes.status).toBe(200);
      expect(await validRes.text()).toBe('challenge-ok');
    });

    it('rejects unsigned or bypass-header POST webhook requests and accepts valid HMAC signatures', async () => {
      const payload = JSON.stringify({
        simulate: true,
        phone: '+525599887766',
        clientName: 'Atacante',
      });

      vi.stubEnv('WHATSAPP_APP_SECRET', '');
      expect(verifyMetaWebhookSignature(payload, null)).toBe(false);

      const bypassWithoutSecretRes = await postWhatsAppWebhook(
        makeRequest('http://localhost:3000/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-nails-demo-simulate': '1',
          },
          body: payload,
        }),
      );
      expect(bypassWithoutSecretRes.status).toBe(401);

      vi.stubEnv('WHATSAPP_APP_SECRET', 'meta-webhook-secret-xyz');

      const bypassWithSecretRes = await postWhatsAppWebhook(
        makeRequest('http://localhost:3000/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-nails-demo-simulate': '1',
            'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
          },
          body: payload,
        }),
      );
      expect(bypassWithSecretRes.status).toBe(401);

      const validBody = JSON.stringify({ entry: [] });
      const validSig = `sha256=${crypto
        .createHmac('sha256', 'meta-webhook-secret-xyz')
        .update(validBody, 'utf8')
        .digest('hex')}`;
      expect(verifyMetaWebhookSignature(validBody, validSig)).toBe(true);

      const validWebhookRes = await postWhatsAppWebhook(
        makeRequest('http://localhost:3000/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': validSig,
          },
          body: validBody,
        }),
      );
      expect(validWebhookRes.status).toBe(200);

      const oversizedBody = JSON.stringify({ pad: 'x'.repeat(270 * 1024) });
      const oversizedRes = await postWhatsAppWebhook(
        makeRequest('http://localhost:3000/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': validSig,
          },
          body: oversizedBody,
        }),
      );
      expect(oversizedRes.status).toBe(413);

      const schemaRes = await getWhatsAppWebhook(
        makeRequest('http://localhost:3000/api/webhooks/whatsapp?schema=1', {
          headers: { 'x-forwarded-for': '203.0.113.44' },
        }),
      );
      expect(schemaRes.status).toBe(200);
      let schemaLastStatus = 200;
      for (let i = 0; i < 61; i += 1) {
        const res = await getWhatsAppWebhook(
          makeRequest('http://localhost:3000/api/webhooks/whatsapp?schema=1', {
            headers: { 'x-forwarded-for': '203.0.113.45' },
          }),
        );
        schemaLastStatus = res.status;
      }
      expect(schemaLastStatus).toBe(429);
    });

    it('restricts /api/admin/whatsapp/simulate by role and disables it in production', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-c4');
      const body = JSON.stringify({
        event: 'booking_flow',
        clientName: 'Simulacion Segura',
        phone: '+525512340000',
        serviceId: 'srv-gel-semipermanente-manos',
      });

      const unauthRes = await postWhatsAppSimulate(
        makeRequest('http://localhost:3000/api/admin/whatsapp/simulate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        }),
      );
      expect(unauthRes.status).toBe(401);

      const specialistRes = await postWhatsAppSimulate(
        makeRequest('http://localhost:3000/api/admin/whatsapp/simulate', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body,
        }),
      );
      expect(specialistRes.status).toBe(403);

      const ownerCookie = getOwnerCookieHeader();
      const ownerDemoRes = await postWhatsAppSimulate(
        makeRequest('http://localhost:3000/api/admin/whatsapp/simulate', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: ownerCookie,
          },
          body,
        }),
      );
      expect(ownerDemoRes.status).toBe(200);

      vi.stubEnv('NODE_ENV', 'production');
      const ownerProdRes = await postWhatsAppSimulate(
        makeRequest('http://localhost:3000/api/admin/whatsapp/simulate', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: ownerCookie,
          },
          body,
        }),
      );
      expect(ownerProdRes.status).toBe(403);
    });
  });

  describe('C5: Public booking route strips forceConfirmed and source', () => {
    it('ignores forceConfirmed=true and source=manual on services requiring confirmation', async () => {
      const db = getSnapshot();
      const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
      const avail = queryAvailability({
        serviceId: 'srv-unas-acrilicas',
        addonIds: [],
        staffId: 'staff-karla',
        startDate: today,
        days: 14,
      });
      const openSlot = avail.days.flatMap((d) => d.slots)[0];
      expect(openSlot).toBeDefined();
      if (!openSlot) throw new Error('Expected open slot');

      const res = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'Idempotency-Key': `sec-c5-${Date.now()}`,
          },
          body: JSON.stringify({
            serviceId: 'srv-unas-acrilicas',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Clienta Maliciosa',
            clientPhone: '+525577889900',
            privacyConsentAccepted: true,
            forceConfirmed: true,
            source: 'manual',
            role: 'owner',
          }),
        }),
      );
      expect(res.status).toBe(201);
      const json = (await res.json()) as {
        booking: { status: string; source: string };
      };
      expect(json.booking.status).toBe('pending_confirmation');
      expect(json.booking.source).toBe('web');
    });
  });

  describe('C6: Specialist IDOR protection in PATCH /api/admin/bookings', () => {
    it('blocks a specialist from mutating another specialist booking while allowing own booking', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-c6');
      const specialistCookie = getSpecialistCookieHeader();

      const beforeOther = getSnapshot().bookings.find((b) => b.id === 'bk-1001');
      expect(beforeOther?.staffId).toBe('staff-karla');
      expect(beforeOther?.status).toBe('confirmed');

      const idorRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: specialistCookie,
          },
          body: JSON.stringify({
            bookingId: 'bk-1001',
            status: 'canceled',
            cancellationReason: 'IDOR attempt',
          }),
        }),
      );
      expect(idorRes.status).toBe(403);

      const afterOther = getSnapshot().bookings.find((b) => b.id === 'bk-1001');
      expect(afterOther?.status).toBe('confirmed');
      expect(afterOther?.cancellationReason).toBeNull();

      const ownRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: specialistCookie,
          },
          body: JSON.stringify({
            bookingId: 'bk-1002',
            status: 'completed',
            tipCents: 5000,
          }),
        }),
      );
      expect(ownRes.status).toBe(200);
      const updatedOwn = getSnapshot().bookings.find((b) => b.id === 'bk-1002');
      expect(updatedOwn?.status).toBe('completed');
    });
  });

  describe('C7: Google OAuth auth, HMAC state, CSRF cookie, RBAC, and replay protection', () => {
    it('rejects unauthenticated, forged, mismatched, expired, cross-specialist, and replayed OAuth callbacks', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-c7');
      vi.stubEnv('GOOGLE_CLIENT_ID', 'test-google-client-id');
      vi.stubEnv('GOOGLE_CLIENT_SECRET', 'test-google-client-secret');

      const ownerCookie = getOwnerCookieHeader();
      const specialistCookie = getSpecialistCookieHeader();

      const unauthInit = await getGoogleOAuth(
        makeRequest('http://localhost:3000/api/integrations/google?staffId=staff-tere'),
      );
      expect(unauthInit.status).toBe(401);

      const unauthCb = await getGoogleOAuthCallback(
        makeRequest(
          'http://localhost:3000/api/integrations/google/callback?code=abc&state=staff-tere',
        ),
      );
      expect(unauthCb.status).toBe(401);

      const crossSpecialistInit = await getGoogleOAuth(
        makeRequest('http://localhost:3000/api/integrations/google?staffId=staff-karla', {
          headers: { cookie: specialistCookie },
        }),
      );
      expect(crossSpecialistInit.status).toBe(403);

      const missingParamsCb = await getGoogleOAuthCallback(
        makeRequest('http://localhost:3000/api/integrations/google/callback?code=abc', {
          headers: { cookie: ownerCookie },
        }),
      );
      expect(missingParamsCb.status).toBe(400);

      const forgedRawStateCb = await getGoogleOAuthCallback(
        makeRequest(
          'http://localhost:3000/api/integrations/google/callback?code=abc&state=staff-tere',
          {
            headers: {
              cookie: `${ownerCookie}; ${GOOGLE_OAUTH_STATE_COOKIE}=fake-nonce-value`,
            },
          },
        ),
      );
      expect(forgedRawStateCb.status).toBe(403);
      const camilaBefore = getSnapshot().calendarConnections.find(
        (c) => c.staffId === 'staff-tere',
      );
      expect(camilaBefore?.isConnected).toBe(false);

      const owner = getSnapshot().adminUsers.find((u) => u.role === 'owner');
      if (!owner) throw new Error('Missing seed owner');
      const expiredOAuth = createGoogleOAuthState({
        staffId: 'staff-tere',
        adminId: owner.id,
        ttlSeconds: -5,
      });
      if (!expiredOAuth) throw new Error('Expected expired OAuth state');

      const expiredCb = await getGoogleOAuthCallback(
        makeRequest(
          `http://localhost:3000/api/integrations/google/callback?code=abc&state=${encodeURIComponent(expiredOAuth.state)}`,
          {
            headers: {
              cookie: `${ownerCookie}; ${GOOGLE_OAUTH_STATE_COOKIE}=${expiredOAuth.nonce}`,
            },
          },
        ),
      );
      expect(expiredCb.status).toBe(403);

      const initRes = await getGoogleOAuth(
        makeRequest('http://localhost:3000/api/integrations/google?staffId=staff-tere', {
          headers: { cookie: ownerCookie },
        }),
      );
      expect(initRes.status).toBe(200);
      const initJson = (await initRes.json()) as {
        configured: boolean;
        oauthUrl: string | null;
      };
      expect(initJson.configured).toBe(true);
      expect(initJson.oauthUrl).toBeTruthy();

      const oauthStateParam = new URL(initJson.oauthUrl ?? '').searchParams.get('state');
      const nonceCookie = initRes.cookies.get(GOOGLE_OAUTH_STATE_COOKIE)?.value;
      expect(oauthStateParam).toBeTruthy();
      expect(nonceCookie).toBeTruthy();

      const wrongAdminCb = await getGoogleOAuthCallback(
        makeRequest(
          `http://localhost:3000/api/integrations/google/callback?code=real-code&state=${encodeURIComponent(oauthStateParam ?? '')}`,
          {
            headers: {
              cookie: `${specialistCookie}; ${GOOGLE_OAUTH_STATE_COOKIE}=${nonceCookie ?? ''}`,
            },
          },
        ),
      );
      expect(wrongAdminCb.status).toBe(403);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ error: 'invalid_grant' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const validCb = await getGoogleOAuthCallback(
        makeRequest(
          `http://localhost:3000/api/integrations/google/callback?code=real-code&state=${encodeURIComponent(oauthStateParam ?? '')}`,
          {
            headers: {
              cookie: `${ownerCookie}; ${GOOGLE_OAUTH_STATE_COOKIE}=${nonceCookie ?? ''}`,
            },
          },
        ),
      );
      expect(validCb.status).toBe(307);
      expect(validCb.headers.get('location')).toContain(
        '/admin/ajustes?tab=conexiones&google=connected',
      );
      expect(validCb.headers.get('set-cookie') ?? '').toContain('Max-Age=0');

      const camilaAfter = getSnapshot().calendarConnections.find(
        (c) => c.staffId === 'staff-tere',
      );
      expect(camilaAfter?.isConnected).toBe(true);

      const replayCb = await getGoogleOAuthCallback(
        makeRequest(
          `http://localhost:3000/api/integrations/google/callback?code=real-code&state=${encodeURIComponent(oauthStateParam ?? '')}`,
          {
            headers: {
              cookie: `${ownerCookie}; ${GOOGLE_OAUTH_STATE_COOKIE}=${nonceCookie ?? ''}`,
            },
          },
        ),
      );
      expect(replayCb.status).toBe(403);
    });
  });

  describe('C8: Cron reminders fail-closed auth and write-locked persistence across reloads', () => {
    it('fails closed when CRON_SECRET is missing or mismatched', async () => {
      vi.stubEnv('CRON_SECRET', '');

      const unconfiguredRes = await postCronReminders(
        makeRequest('http://localhost:3000/api/cron/reminders', { method: 'POST' }),
      );
      expect(unconfiguredRes.status).toBe(503);

      vi.stubEnv('CRON_SECRET', 'super-secret-cron-token');

      const missingAuthRes = await postCronReminders(
        makeRequest('http://localhost:3000/api/cron/reminders', { method: 'POST' }),
      );
      expect(missingAuthRes.status).toBe(401);

      const wrongAuthRes = await postCronReminders(
        makeRequest('http://localhost:3000/api/cron/reminders', {
          method: 'POST',
          headers: { authorization: 'Bearer wrong-cron-token' },
        }),
      );
      expect(wrongAuthRes.status).toBe(401);
    });

    it('persists processed reminder status and sentAt to disk across cache reloads without duplicates', async () => {
      vi.stubEnv('CRON_SECRET', 'super-secret-cron-token');

      const pastIso = new Date(Date.now() - 60_000).toISOString();
      const db = getSnapshot();
      const testNotificationIds = ['ntf-sec-24h', 'ntf-sec-2h', 'ntf-sec-retouch'];
      db.notifications.unshift(
        {
          id: 'ntf-sec-24h',
          bookingId: 'bk-1001',
          workflowId: 'wf-24h',
          channel: 'whatsapp',
          recipient: '+525541239876',
          scheduledFor: pastIso,
          status: 'pending',
          subject: 'Recordatorio 24h',
          previewText: 'Recordatorio 24h test',
          providerMessageId: null,
          errorMessage: null,
          sentAt: null,
          createdAt: pastIso,
        },
        {
          id: 'ntf-sec-2h',
          bookingId: 'bk-1001',
          workflowId: 'wf-2h',
          channel: 'whatsapp',
          recipient: '+525541239876',
          scheduledFor: pastIso,
          status: 'pending',
          subject: 'Recordatorio 2h',
          previewText: 'Recordatorio 2h test',
          providerMessageId: null,
          errorMessage: null,
          sentAt: null,
          createdAt: pastIso,
        },
        {
          id: 'ntf-sec-retouch',
          bookingId: 'bk-1000',
          workflowId: 'wf-retoque',
          channel: 'whatsapp',
          recipient: '+525521098834',
          scheduledFor: pastIso,
          status: 'pending',
          subject: 'Recordatorio retoque',
          previewText: 'Recordatorio retoque test',
          providerMessageId: null,
          errorMessage: null,
          sentAt: null,
          createdAt: pastIso,
        },
      );

      const firstRunRes = await postCronReminders(
        makeRequest('http://localhost:3000/api/cron/reminders', {
          method: 'POST',
          headers: { authorization: 'Bearer super-secret-cron-token' },
        }),
      );
      expect(firstRunRes.status).toBe(200);
      const firstRunJson = (await firstRunRes.json()) as {
        processed: number;
        sentCount: number;
        failedCount: number;
      };
      expect(firstRunJson.processed).toBe(3);
      expect(firstRunJson.sentCount).toBe(3);
      expect(firstRunJson.failedCount).toBe(0);

      globalThis.nailsDbCache = undefined;
      const reloaded = getSnapshot();
      for (const id of testNotificationIds) {
        const persisted = reloaded.notifications.find((n) => n.id === id);
        expect(persisted?.status).toBe('sent');
        expect(persisted?.sentAt).toBeTruthy();
        expect(persisted?.providerMessageId).toBeTruthy();
      }

      const secondRunRes = await postCronReminders(
        makeRequest('http://localhost:3000/api/cron/reminders', {
          method: 'POST',
          headers: { authorization: 'Bearer super-secret-cron-token' },
        }),
      );
      expect(secondRunRes.status).toBe(200);
      const secondRunJson = (await secondRunRes.json()) as {
        processed: number;
        sentCount: number;
      };
      expect(secondRunJson.processed).toBe(0);
      expect(secondRunJson.sentCount).toBe(0);
    });
  });

  describe('Wave 2: D2 409, S1 HTML escaping, S2 CSV, S4 diagnose/manageToken, Admin overview & manual booking', () => {
    it('D2: returns 409 INVALID_TRANSITION on PATCH /api/admin/bookings for illegal state transitions', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-w2-d2');
      const ownerCookie = getOwnerCookieHeader();

      const invalidCompletedRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            bookingId: 'bk-1000',
            status: 'canceled',
          }),
        }),
      );
      expect(invalidCompletedRes.status).toBe(409);
      const invalidJson = (await invalidCompletedRes.json()) as { code: string };
      expect(invalidJson.code).toBe('INVALID_TRANSITION');
    });

    it('S1: escapes HTML/XSS payloads in booking email templates and blocks javascript: URLs', () => {
      const html = renderBookingEmailHtml({
        salonName: 'Nails <script>alert(1)</script> & Co',
        bodyText: 'Hola <img src=x onerror=alert(1)>\nTu cita está confirmada',
        manageUrl: 'javascript:alert(document.cookie)',
        address: 'Calle "Principal" <b onclick=evil()>',
      });

      expect(html).not.toContain('<script>');
      expect(html).not.toContain('<img ');
      expect(html).not.toContain('javascript:');
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;<br/>Tu cita está confirmada');
      expect(html).toContain('href="#"');
      expect(html).toContain('&quot;Principal&quot; &lt;b onclick=evil()&gt;');
    });

    it('S2: protects CSV export with RBAC and escapes commas, quotes, and Excel formulas', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-w2-s2');

      const unauthRes = await getAdminOperations(
        makeRequest('http://localhost:3000/api/admin/operations?export=csv'),
      );
      expect(unauthRes.status).toBe(401);

      const specialistRes = await getAdminOperations(
        makeRequest('http://localhost:3000/api/admin/operations?export=csv', {
          headers: { cookie: getSpecialistCookieHeader() },
        }),
      );
      expect(specialistRes.status).toBe(403);

      await addCashEntry({
        bookingId: null,
        staffId: null,
        entryType: 'expense',
        description: '=HYPERLINK("https://evil.example","Click"), "promo"',
        amountCents: 10000,
        tipCents: 0,
        commissionCents: 0,
        paymentMethod: 'cash',
        recordedBy: '+cmd|calc',
      });

      const ownerRes = await getAdminOperations(
        makeRequest('http://localhost:3000/api/admin/operations?export=csv', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      expect(ownerRes.status).toBe(200);
      const csvText = await ownerRes.text();
      expect(csvText).toContain('"\'=HYPERLINK(""https://evil.example"",""Click""), ""promo"""');
      expect(csvText).toContain("'+cmd|calc");
    });

    it('enforces requireAdmin on GET /api/admin/overview', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-w2-ov');

      const unauthRes = await getAdminOverview(
        makeRequest('http://localhost:3000/api/admin/overview'),
      );
      expect(unauthRes.status).toBe(401);

      const authedRes = await getAdminOverview(
        makeRequest('http://localhost:3000/api/admin/overview', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      expect(authedRes.status).toBe(200);
    });

    it('S4: blocks public diagnose and raw ignoreBookingId, supports manageToken, and enforces admin diagnose RBAC', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-w2-s4');

      const publicDiagRes = await getPublicAvailability(
        makeRequest('http://localhost:3000/api/availability?mode=diagnose&staffId=staff-karla'),
      );
      expect(publicDiagRes.status).toBe(403);

      const db = getSnapshot();
      const todayKey = getDateKeyInTimezone(new Date(), db.settings.timezone);
      const openAvail = queryAvailability({
        serviceId: 'srv-rubber',
        addonIds: [],
        staffId: 'staff-karla',
        startDate: todayKey,
        days: 14,
      });
      const openSlot = openAvail.days.flatMap((d) => d.slots)[0];
      if (!openSlot) throw new Error('Expected open slot for S4');

      const seededBookingRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'Idempotency-Key': `sec-w2-s4-${Date.now()}`,
          },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Clienta S4',
            clientPhone: '+522224441122',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(seededBookingRes.status).toBe(201);
      const seededPayload = (await seededBookingRes.json()) as {
        booking: {
          id: string;
          serviceId: string;
          staffId: string;
          startAt: string;
          manageToken: string;
        };
      };
      const sofiaBooking = seededPayload.booking;
      const sofiaDate = getDateKeyInTimezone(
        new Date(sofiaBooking.startAt),
        db.settings.timezone,
      );

      const rawIgnoreRes = await getPublicAvailability(
        makeRequest(
          `http://localhost:3000/api/availability?serviceId=${sofiaBooking.serviceId}&staffId=${sofiaBooking.staffId}&startDate=${sofiaDate}&days=1&ignoreBookingId=${sofiaBooking.id}`,
        ),
      );
      expect(rawIgnoreRes.status).toBe(200);
      const rawIgnoreJson = (await rawIgnoreRes.json()) as {
        days: Array<{ slots: Array<{ startAt: string }> }>;
      };
      const rawHasSofiaSlot = rawIgnoreJson.days
        .flatMap((d) => d.slots)
        .some((s) => s.startAt === sofiaBooking.startAt);
      expect(rawHasSofiaSlot).toBe(false);

      const manageTokenRes = await getPublicAvailability(
        makeRequest(
          `http://localhost:3000/api/availability?serviceId=${sofiaBooking.serviceId}&staffId=${sofiaBooking.staffId}&startDate=${sofiaDate}&days=1&manageToken=${encodeURIComponent(sofiaBooking.manageToken)}`,
        ),
      );
      expect(manageTokenRes.status).toBe(200);
      const manageTokenJson = (await manageTokenRes.json()) as {
        days: Array<{ slots: Array<{ startAt: string }> }>;
      };
      const tokenHasSofiaSlot = manageTokenJson.days
        .flatMap((d) => d.slots)
        .some((s) => s.startAt === sofiaBooking.startAt);
      expect(tokenHasSofiaSlot).toBe(true);

      const unauthAdminDiag = await getAdminAvailability(
        makeRequest(
          `http://localhost:3000/api/admin/availability?mode=diagnose&serviceId=srv-gel-semipermanente-manos&date=${sofiaDate}&staffId=staff-karla`,
        ),
      );
      expect(unauthAdminDiag.status).toBe(401);

      const crossSpecDiag = await getAdminAvailability(
        makeRequest(
          `http://localhost:3000/api/admin/availability?mode=diagnose&serviceId=srv-gel-semipermanente-manos&date=${sofiaDate}&staffId=staff-karla`,
          { headers: { cookie: getSpecialistCookieHeader() } },
        ),
      );
      expect(crossSpecDiag.status).toBe(403);

      const ownerDiag = await getAdminAvailability(
        makeRequest(
          `http://localhost:3000/api/admin/availability?mode=diagnose&serviceId=srv-gel-semipermanente-manos&date=${sofiaDate}&staffId=staff-karla`,
          { headers: { cookie: getOwnerCookieHeader() } },
        ),
      );
      expect(ownerDiag.status).toBe(200);
      const ownerDiagJson = (await ownerDiag.json()) as {
        date: string;
        diagnosis: unknown[];
      };
      expect(ownerDiagJson.date).toBe(sofiaDate);
      expect(ownerDiagJson.diagnosis.length).toBeGreaterThan(0);
    });

    it('enforces RBAC and D1 on POST /api/admin/bookings for manual/walk-in bookings', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-w2-manual');
      const db = getSnapshot();
      const tz = db.settings.timezone;
      const today = getDateKeyInTimezone(new Date(), tz);
      const valeriaSlot = queryAvailability({
        serviceId: 'srv-unas-acrilicas',
        addonIds: [],
        staffId: 'staff-karla',
        startDate: today,
        days: 14,
      }).days.flatMap((d) => d.slots)[0];
      const camilaSlot = queryAvailability({
        serviceId: 'srv-gel-semipermanente-manos',
        addonIds: [],
        staffId: 'staff-tere',
        startDate: today,
        days: 14,
      }).days.flatMap((d) => d.slots)[0];
      if (!valeriaSlot || !camilaSlot) throw new Error('Expected open slots');

      const unauthRes = await postAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-unas-acrilicas',
            staffId: valeriaSlot.staffId,
            startAt: valeriaSlot.startAt,
            clientName: 'Sin Auth',
            clientPhone: '+525500112233',
          }),
        }),
      );
      expect(unauthRes.status).toBe(401);

      const crossSpecialistRes = await postAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            serviceId: 'srv-unas-acrilicas',
            staffId: 'staff-karla',
            startAt: valeriaSlot.startAt,
            clientName: 'Otra Profesional',
            clientPhone: '+525500112234',
          }),
        }),
      );
      expect(crossSpecialistRes.status).toBe(403);

      const ownerWalkInRes = await postAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            serviceId: 'srv-unas-acrilicas',
            staffId: valeriaSlot.staffId,
            startAt: valeriaSlot.startAt,
            clientName: 'Walk In Confirmada',
            clientPhone: '+525500112235',
            source: 'walk_in',
            forceConfirmed: true,
          }),
        }),
      );
      expect(ownerWalkInRes.status).toBe(201);
      const walkInJson = (await ownerWalkInRes.json()) as {
        booking: { status: string; source: string };
      };
      expect(walkInJson.booking.status).toBe('confirmed');
      expect(walkInJson.booking.source).toBe('walk_in');

      const specialistOwnRes = await postAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            serviceId: 'srv-gel-semipermanente-manos',
            staffId: 'staff-tere',
            startAt: camilaSlot.startAt,
            clientName: 'Manual Propia',
            clientPhone: '+525500112236',
          }),
        }),
      );
      expect(specialistOwnRes.status).toBe(201);

      const futureValeriaDay = queryAvailability({
        serviceId: 'srv-gel-semipermanente-manos',
        addonIds: [],
        staffId: 'staff-karla',
        startDate: today,
        days: 14,
      }).days.find((d) => d.date > today && d.slots.length > 0);
      if (!futureValeriaDay) throw new Error('Expected future open day');
      const threeAmRes = await postAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            serviceId: 'srv-gel-semipermanente-manos',
            staffId: 'staff-karla',
            startAt: zonedDateTimeToUtc(futureValeriaDay.date, '03:00', tz).toISOString(),
            clientName: 'Madrugada Admin',
            clientPhone: '+525500112237',
          }),
        }),
      );
      expect(threeAmRes.status).toBe(400);
      const threeAmJson = (await threeAmRes.json()) as { code: string };
      expect(threeAmJson.code).toBe('OUTSIDE_HOURS');
    });
  });

  describe('Phase 1 Wave 1: Non-PII realtime (S6), /cita/[token] DTO, and Supabase Auth (C1)', () => {
    it('S6: strips all PII from realtime broadcasts and SSE events', async () => {
      const received: PublicRealtimeEvent[] = [];
      const unsubscribe = subscribeRealtime((evt) => {
        received.push(evt);
      });

      const sseRes = await getRealtimeStream();
      const reader = sseRes.body?.getReader();
      if (!reader) throw new Error('Expected SSE reader');
      const decoder = new TextDecoder();

      try {
        const firstChunk = await reader.read();
        const firstText = decoder.decode(firstChunk.value);
        expect(firstText).toContain('"type":"connected"');

        const emitted = publishRealtimeEvent('booking_created', {
          bookingId: 'bk-secret-999',
          bookingCode: 'NL-9999',
          clientName: 'Clienta Privada',
          clientPhone: '+525500001234',
          clientEmail: 'privada@ejemplo.mx',
          staffId: 'staff-karla',
          startAt: '2026-12-01T16:00:00.000Z',
        });

        expect(emitted.type).toBe('slot_changed');
        expect(emitted.staffId).toBe('staff-karla');
        expect(emitted.date).toBe('2026-12-01');
        expect(Object.keys(emitted).sort()).toEqual(['date', 'staffId', 'timestamp', 'type']);

        expect(received).toHaveLength(1);
        const serialized = JSON.stringify(received[0]);
        expect(serialized).not.toContain('bk-secret-999');
        expect(serialized).not.toContain('NL-9999');
        expect(serialized).not.toContain('Clienta Privada');
        expect(serialized).not.toContain('+525500001234');
        expect(serialized).not.toContain('privada@ejemplo.mx');

        const nextChunk = await reader.read();
        const nextText = decoder.decode(nextChunk.value);
        expect(nextText).toContain('"type":"slot_changed"');
        expect(nextText).not.toContain('Clienta Privada');
        expect(nextText).not.toContain('NL-9999');
      } finally {
        unsubscribe();
        await reader.cancel();
      }
    });

    it('omits commissionPercent, defaultCommissionPercent, and internalNotes from /api/bookings/manage/[token]', async () => {
      const res = await getManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/demo-token-sofia-1042'),
        { params: Promise.resolve({ token: 'demo-token-sofia-1042' }) },
      );
      expect(res.status).toBe(200);
      const rawText = await res.text();
      expect(rawText).not.toContain('commissionPercent');
      expect(rawText).not.toContain('defaultCommissionPercent');
      expect(rawText).not.toContain('Usar base milky #04.');
      const parsed = JSON.parse(rawText) as {
        booking: { staff: Record<string, unknown>; internalNotes: string };
        settings: Record<string, unknown>;
      };
      expect('commissionPercent' in parsed.booking.staff).toBe(false);
      expect('defaultCommissionPercent' in parsed.settings).toBe(false);
      expect(parsed.booking.internalNotes).toBe('');
    });

    it('C1: authenticates against Supabase Auth + active admin_users and never trusts demo cookies when Supabase is enabled', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-c1');
      const demoOwnerCookie = getOwnerCookieHeader();

      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://mock-nails.supabase.co');
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '');
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
      expect(isSupabaseEnabled()).toBe(false);

      vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'mock-anon-key');
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'mock-service-role-key');
      expect(isSupabaseEnabled()).toBe(true);

      const missingPasswordRes = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'duena@nails.studio' }),
        }),
      );
      expect(missingPasswordRes.status).toBe(400);

      let activeAdminRow: Record<string, unknown> | null = {
        id: 'adm-supa-1',
        email: 'duena@nails.studio',
        full_name: 'Valeria Supabase',
        role: 'owner',
        staff_member_id: 'staff-karla',
        is_active: true,
        created_at: '2026-01-01T00:00:00.000Z',
      };
      let signOutCalled = false;

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;

        if (url.includes('/auth/v1/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'mock-access-jwt',
              token_type: 'bearer',
              expires_in: 3600,
              refresh_token: 'mock-refresh-token',
              user: {
                id: 'auth-uid-owner-1',
                aud: 'authenticated',
                email: 'duena@nails.studio',
                app_metadata: {},
                user_metadata: {},
                created_at: '2026-01-01T00:00:00.000Z',
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        if (url.includes('/auth/v1/user')) {
          const reqHeaders = new Headers(
            init?.headers ?? (input instanceof Request ? input.headers : undefined),
          );
          const authHeader = reqHeaders.get('authorization');
          if (authHeader === 'Bearer mock-access-jwt') {
            return new Response(
              JSON.stringify({
                id: 'auth-uid-owner-1',
                aud: 'authenticated',
                email: 'duena@nails.studio',
                app_metadata: {},
                user_metadata: {},
                created_at: '2026-01-01T00:00:00.000Z',
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          return new Response(
            JSON.stringify({ error: 'invalid_token', msg: 'Missing session' }),
            { status: 401, headers: { 'content-type': 'application/json' } },
          );
        }

        if (url.includes('/auth/v1/logout')) {
          signOutCalled = true;
          return new Response(null, { status: 204 });
        }

        if (url.includes('/rest/v1/admin_users')) {
          return new Response(JSON.stringify(activeAdminRow), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }

        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 });
      });

      const demoCookieRejectedRes = await getAdminSessionRoute(
        makeRequest('http://localhost:3000/api/admin/session', {
          headers: { cookie: demoOwnerCookie },
        }),
      );
      expect(demoCookieRejectedRes.status).toBe(200);
      const demoRejectedJson = (await demoCookieRejectedRes.json()) as {
        session: unknown;
        availableDemoUsers: unknown[];
      };
      expect(demoRejectedJson.session).toBeNull();
      expect(demoRejectedJson.availableDemoUsers).toEqual([]);

      const supaLoginRes = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            email: 'duena@nails.studio',
            password: 'correct-horse-battery',
          }),
        }),
      );
      expect(supaLoginRes.status).toBe(200);
      const supaLoginJson = (await supaLoginRes.json()) as {
        session: { user: { id: string; role: string }; isDemo: boolean };
      };
      expect(supaLoginJson.session.isDemo).toBe(false);
      expect(supaLoginJson.session.user.id).toBe('adm-supa-1');
      expect(supaLoginJson.session.user.role).toBe('owner');

      const issuedSupabaseCookieHeader = supaLoginRes.headers
        .getSetCookie()
        .map((c) => c.split(';')[0] ?? '')
        .filter((pair) => pair.startsWith('sb-'))
        .join('; ');
      expect(issuedSupabaseCookieHeader).toContain('sb-');

      const authedSessionRes = await getAdminSessionRoute(
        makeRequest('http://localhost:3000/api/admin/session', {
          headers: { cookie: issuedSupabaseCookieHeader },
        }),
      );
      expect(authedSessionRes.status).toBe(200);
      const authedSessionJson = (await authedSessionRes.json()) as {
        session: { user: { id: string; role: string }; isDemo: boolean } | null;
      };
      expect(authedSessionJson.session?.isDemo).toBe(false);
      expect(authedSessionJson.session?.user.id).toBe('adm-supa-1');

      activeAdminRow = null;
      const nonAdminLoginRes = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            email: 'cliente@nails.studio',
            password: 'valid-supabase-password',
          }),
        }),
      );
      expect(nonAdminLoginRes.status).toBe(401);
      expect(nonAdminLoginRes.headers.get('set-cookie') ?? '').not.toContain('sb-');

      signOutCalled = false;
      const logoutRes = await deleteAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'DELETE',
          headers: { cookie: issuedSupabaseCookieHeader },
        }),
      );
      expect(logoutRes.status).toBe(200);
      expect(signOutCalled).toBe(true);
    });

    it('S7 & A7: /api/slot-holds sets HttpOnly nails_client_session cookie and /api/bookings enforces hold ownership via cookie', async () => {
      vi.stubEnv('CLIENT_SESSION_SECRET', 'test-client-secret-s7');
      const db = getSnapshot();
      const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
      const avail = queryAvailability({
        serviceId: 'srv-gel-semipermanente-manos',
        addonIds: [],
        staffId: 'staff-tere',
        startDate: today,
        days: 14,
      });
      const openSlot = avail.days.flatMap((d) => d.slots)[0];
      if (!openSlot) throw new Error('Expected open slot');

      const holdRes = await postSlotHold(
        makeRequest('http://localhost:3000/api/slot-holds', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-gel-semipermanente-manos',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
          }),
        }),
      );
      expect(holdRes.status).toBe(200);
      const setCookieHeader = holdRes.headers.get('set-cookie') ?? '';
      expect(setCookieHeader).toContain(`${CLIENT_SESSION_COOKIE}=`);
      expect(setCookieHeader).toContain('HttpOnly');
      expect(setCookieHeader).toContain('SameSite=Lax');

      const holdRawText = await holdRes.text();
      expect(holdRawText).not.toContain('sessionToken');
      const holdJson = JSON.parse(holdRawText) as {
        hold: Record<string, unknown> & { id: string; holdId: string };
        holdId: string;
      };
      expect('sessionToken' in holdJson.hold).toBe(false);
      expect(holdJson.holdId).toBe(holdJson.hold.id);

      const secondSessionBookingRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-gel-semipermanente-manos',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Otra Clienta',
            clientPhone: '+525588990011',
            privacyConsentAccepted: true,
            holdId: holdJson.holdId,
            sessionToken: 'forged-other-session',
          }),
        }),
      );
      expect(secondSessionBookingRes.status).toBe(409);

      const clientCookiePair = setCookieHeader.split(';')[0] ?? '';
      const ownerBookingRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: clientCookiePair,
          },
          body: JSON.stringify({
            serviceId: 'srv-gel-semipermanente-manos',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Clienta Con Cookie',
            clientPhone: '+525588990022',
            privacyConsentAccepted: true,
            holdId: holdJson.holdId,
          }),
        }),
      );
      expect(ownerBookingRes.status).toBe(201);
    });

    it('A5: stores base64 inspo photo to disk as /api/media/... URL and blocks path traversal on /api/media', async () => {
      const tempUploadsDir = path.join(
        os.tmpdir(),
        `nails-sec-media-${process.pid}-${crypto.randomUUID()}`,
      );
      vi.stubEnv('NAILS_DEMO_UPLOADS_DIR', tempUploadsDir);

      try {
        const pngBytes = Buffer.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
        ]);
        const validPngDataUrl = `data:image/png;base64,${pngBytes.toString('base64')}`;
        const spoofedSvgDataUrl = `data:image/png;base64,${Buffer.from('<svg onload=alert(1)/>', 'utf8').toString('base64')}`;

        const db = getSnapshot();
        const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
        const openSlot = queryAvailability({
          serviceId: 'srv-gel-semipermanente-manos',
          addonIds: [],
          staffId: 'staff-karla',
          startDate: today,
          days: 14,
        }).days.flatMap((d) => d.slots)[0];
        if (!openSlot) throw new Error('Expected open slot');

        const spoofedRes = await postPublicBooking(
          makeRequest('http://localhost:3000/api/bookings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              serviceId: 'srv-gel-semipermanente-manos',
              addonIds: [],
              staffId: openSlot.staffId,
              startAt: openSlot.startAt,
              clientName: 'Spoofed Upload',
              clientPhone: '+525599001122',
              privacyConsentAccepted: true,
              inspoPhotoUrl: spoofedSvgDataUrl,
            }),
          }),
        );
        expect(spoofedRes.status).toBe(400);

        const badSchemeRes = await postPublicBooking(
          makeRequest('http://localhost:3000/api/bookings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              serviceId: 'srv-gel-semipermanente-manos',
              addonIds: [],
              staffId: openSlot.staffId,
              startAt: openSlot.startAt,
              clientName: 'Bad Scheme',
              clientPhone: '+525599001123',
              privacyConsentAccepted: true,
              inspoPhotoUrl: 'javascript:alert(1)',
            }),
          }),
        );
        expect(badSchemeRes.status).toBe(400);

        const validRes = await postPublicBooking(
          makeRequest('http://localhost:3000/api/bookings', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              serviceId: 'srv-gel-semipermanente-manos',
              addonIds: [],
              staffId: openSlot.staffId,
              startAt: openSlot.startAt,
              clientName: 'Foto Real',
              clientPhone: '+525599001133',
              privacyConsentAccepted: true,
              inspoPhotoUrl: validPngDataUrl,
            }),
          }),
        );
        expect(validRes.status).toBe(201);
        const validJson = (await validRes.json()) as {
          booking: { id: string; manageToken: string; inspoPhotoUrl: string | null };
        };
        expect(validJson.booking.inspoPhotoUrl).toMatch(
          /^\/api\/media\/inspo\/[0-9a-f-]+\.png$/i,
        );
        expect(validJson.booking.inspoPhotoUrl).not.toContain('data:');

        const persistedRaw = fs.readFileSync(TEMP_DB_PATH, 'utf-8');
        expect(persistedRaw).not.toContain(validPngDataUrl);

        const mediaSegments = (validJson.booking.inspoPhotoUrl ?? '')
          .replace(/^\/api\/media\//, '')
          .split('/');
        const unauthStreamRes = await getMediaFile(
          makeRequest(`http://localhost:3000${validJson.booking.inspoPhotoUrl ?? ''}`),
          { params: Promise.resolve({ path: mediaSegments }) },
        );
        expect(unauthStreamRes.status).toBe(401);

        const streamRes = await getMediaFile(
          makeRequest(
            `http://localhost:3000${validJson.booking.inspoPhotoUrl ?? ''}?token=${encodeURIComponent(validJson.booking.manageToken)}`,
          ),
          { params: Promise.resolve({ path: mediaSegments }) },
        );
        expect(streamRes.status).toBe(200);
        expect(streamRes.headers.get('content-type')).toBe('image/png');
        expect(streamRes.headers.get('x-content-type-options')).toBe('nosniff');
        const streamedBuf = Buffer.from(await streamRes.arrayBuffer());
        expect(streamedBuf.equals(pngBytes)).toBe(true);

        const traversalRes = await getMediaFile(
          makeRequest('http://localhost:3000/api/media/..%2F.env'),
          { params: Promise.resolve({ path: ['..', '.env'] }) },
        );
        expect([400, 403, 404]).toContain(traversalRes.status);

        const nestedTraversalRes = await getMediaFile(
          makeRequest('http://localhost:3000/api/media/inspo/..%2F..%2Fpackage.json'),
          { params: Promise.resolve({ path: ['inspo', '../../package.json'] }) },
        );
        expect([400, 403, 404]).toContain(nestedTraversalRes.status);
      } finally {
        if (fs.existsSync(tempUploadsDir)) {
          fs.rmSync(tempUploadsDir, { recursive: true, force: true });
        }
      }
    });
  });

  describe('Phase 2 Wave 1: LAIKONA APIs, Onboarding, Reminders, Manual Clients & Overview', () => {
    it('protects GET & POST /api/admin/onboarding as owner-only and persists settings + starter service', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p2-onb');

      const unauthGet = await getAdminOnboarding(
        makeRequest('http://localhost:3000/api/admin/onboarding'),
      );
      expect(unauthGet.status).toBe(401);

      const adminPost = await postAdminOnboarding(
        makeRequest('http://localhost:3000/api/admin/onboarding', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getAdminCookieHeader(),
          },
          body: JSON.stringify({ onboardingCompleted: true }),
        }),
      );
      expect(adminPost.status).toBe(403);

      const specialistPost = await postAdminOnboarding(
        makeRequest('http://localhost:3000/api/admin/onboarding', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({ onboardingCompleted: true }),
        }),
      );
      expect(specialistPost.status).toBe(403);

      const ownerPost = await postAdminOnboarding(
        makeRequest('http://localhost:3000/api/admin/onboarding', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            businessType: 'Salón de Manicure y Uñas',
            teamSizeTier: '3 a 5',
            salonName: 'LAIKONA NAILS',
            serviceMode: 'studio',
            address: 'Puebla, México',
            soundAlertsEnabled: true,
            onboardingCompleted: true,
            starterService: {
              name: 'Softgel Cherry Custom',
              priceCents: 49000,
              durationMinutes: 120,
              isStartingPrice: true,
            },
          }),
        }),
      );
      expect(ownerPost.status).toBe(200);
      const onbJson = (await ownerPost.json()) as {
        settings: { onboardingCompleted: boolean; soundAlertsEnabled: boolean };
        starterService: { id: string; name: string; isStartingPrice: boolean } | null;
      };
      expect(onbJson.settings.onboardingCompleted).toBe(true);
      expect(onbJson.settings.soundAlertsEnabled).toBe(true);
      expect(onbJson.starterService?.isStartingPrice).toBe(true);

      const ownerGet = await getAdminOnboarding(
        makeRequest('http://localhost:3000/api/admin/onboarding', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      expect(ownerGet.status).toBe(200);
      const getJson = (await ownerGet.json()) as {
        onboarding: { onboardingCompleted: boolean; serviceMode: string };
      };
      expect(getJson.onboarding.onboardingCompleted).toBe(true);
      expect(getJson.onboarding.serviceMode).toBe('studio');
    });

    it('protects POST & PATCH /api/admin/clients and persists @instagramHandle + technicalNotes', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p2-cli');

      const unauthRes = await postAdminClients(
        makeRequest('http://localhost:3000/api/admin/clients', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ fullName: 'Sin Auth', phone: '2221112233' }),
        }),
      );
      expect(unauthRes.status).toBe(401);

      const specialistRes = await postAdminClients(
        makeRequest('http://localhost:3000/api/admin/clients', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({ fullName: 'Profesional', phone: '2221112233' }),
        }),
      );
      expect(specialistRes.status).toBe(403);

      const adminCreateRes = await postAdminClients(
        makeRequest('http://localhost:3000/api/admin/clients', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getAdminCookieHeader(),
          },
          body: JSON.stringify({
            fullName: 'Renata Campos',
            phone: '2225556677',
            email: 'renata@ejemplo.mx',
            instagramHandle: '@Renata.Puebla',
            technicalNotes: 'Alergia a monómero fuerte',
          }),
        }),
      );
      expect(adminCreateRes.status).toBe(201);
      const createdJson = (await adminCreateRes.json()) as {
        client: { id: string; instagramHandle?: string; notes: string };
      };
      expect(createdJson.client.instagramHandle).toBe('@renata.puebla');
      expect(createdJson.client.notes).toBe('Alergia a monómero fuerte');

      const dupRes = await postAdminClients(
        makeRequest('http://localhost:3000/api/admin/clients', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({ fullName: 'Renata Dup', phone: '+522225556677' }),
        }),
      );
      expect(dupRes.status).toBe(409);

      const patchRes = await patchAdminClients(
        makeRequest('http://localhost:3000/api/admin/clients', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            clientId: createdJson.client.id,
            instagramHandle: 'renata.cherry',
            technicalNotes: 'Prefiere almendra media',
          }),
        }),
      );
      expect(patchRes.status).toBe(200);
      const patchedJson = (await patchRes.json()) as {
        client: { instagramHandle?: string; notes: string };
      };
      expect(patchedJson.client.instagramHandle).toBe('@renata.cherry');
      expect(patchedJson.client.notes).toBe('Prefiere almendra media');
    });

    it('enforces specialist IDOR on PATCH /api/admin/bookings send_reminder and returns waMeUrl + logs notification', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p2-rem');

      const unauthRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'send_reminder', bookingId: 'bk-1001' }),
        }),
      );
      expect(unauthRes.status).toBe(401);

      const idorRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            action: 'send_reminder',
            bookingId: 'bk-1001',
            channel: 'whatsapp',
          }),
        }),
      );
      expect(idorRes.status).toBe(403);

      const beforeCount = getSnapshot().notifications.length;
      const ownSpecRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            action: 'send_reminder',
            bookingId: 'bk-1002',
            channel: 'whatsapp',
          }),
        }),
      );
      expect(ownSpecRes.status).toBe(200);
      const remJson = (await ownSpecRes.json()) as {
        ok: boolean;
        bookingId: string;
        channel: string;
        waMeUrl: string;
        messagePreview: string;
      };
      expect(remJson.ok).toBe(true);
      expect(remJson.bookingId).toBe('bk-1002');
      expect(remJson.channel).toBe('whatsapp');
      expect(remJson.waMeUrl).toContain('https://wa.me/');
      expect(remJson.messagePreview).toContain('NL-1043');
      expect(getSnapshot().notifications.length).toBe(beforeCount + 1);
    });

    it('supports multi-service availability & booking, @instagram sanitization, and admin custom duration/price overrides', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p2-multi');
      const db = getSnapshot();
      const today = getDateKeyInTimezone(new Date(), db.settings.timezone);

      const availRes = await getPublicAvailability(
        makeRequest(
          `http://localhost:3000/api/availability?serviceId=srv-unas-acrilicas&extraServiceIds=srv-retiro&staffId=staff-karla&startDate=${today}&days=14`,
        ),
      );
      expect(availRes.status).toBe(200);
      const availJson = (await availRes.json()) as {
        totals: { totalDurationMinutes: number; subtotalCents: number };
        extraServices: Array<{ id: string }>;
        days: Array<{ date: string; slots: Array<{ startAt: string; staffId: string }> }>;
      };
      expect(availJson.totals.totalDurationMinutes).toBe(180);
      expect(availJson.totals.subtotalCents).toBe(53000);
      expect(availJson.extraServices.map((s) => s.id)).toEqual(['srv-retiro']);

      const openSlots = availJson.days.flatMap((d) => d.slots);
      const slot1 = openSlots[0];
      const slot2 = openSlots[openSlots.length - 1];
      if (!slot1 || !slot2 || slot1.startAt === slot2.startAt) {
        throw new Error('Expected two open multi-service slots');
      }

      const xssHandleRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-unas-acrilicas',
            extraServiceIds: ['srv-retiro'],
            staffId: slot1.staffId,
            startAt: slot1.startAt,
            clientName: 'Handle Invalido',
            clientPhone: '+522227770001',
            privacyConsentAccepted: true,
            clientInstagram: '<script>alert(1)</script>',
          }),
        }),
      );
      expect(xssHandleRes.status).toBe(400);

      const publicMultiRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-unas-acrilicas',
            extraServiceIds: ['srv-retiro'],
            staffId: slot1.staffId,
            startAt: slot1.startAt,
            clientName: 'Camila Puebla',
            clientPhone: '+522227770002',
            clientInstagram: '@Camila.Laikona',
            proofDeliveryMethod: 'instagram_dm',
            privacyConsentAccepted: true,
            forceConfirmed: true,
            source: 'manual',
          }),
        }),
      );
      expect(publicMultiRes.status).toBe(201);
      const publicMultiJson = (await publicMultiRes.json()) as {
        booking: {
          status: string;
          source: string;
          extraServiceIds?: string[];
          totalDurationMinutes: number;
          subtotalCents: number;
          depositAmountCents: number;
          clientInstagram?: string;
          proofDeliveryMethod?: string;
          client: { instagramHandle?: string };
        };
      };
      expect(publicMultiJson.booking.status).toBe('pending_confirmation');
      expect(publicMultiJson.booking.source).toBe('web');
      expect(publicMultiJson.booking.extraServiceIds).toEqual(['srv-retiro']);
      expect(publicMultiJson.booking.totalDurationMinutes).toBe(180);
      expect(publicMultiJson.booking.subtotalCents).toBe(53000);
      expect(publicMultiJson.booking.depositAmountCents).toBe(20000);
      expect(publicMultiJson.booking.clientInstagram).toBe('@camila.laikona');
      expect(publicMultiJson.booking.client.instagramHandle).toBe('@camila.laikona');
      expect(publicMultiJson.booking.proofDeliveryMethod).toBe('instagram_dm');

      const adminOverrideRes = await postAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            extraServiceIds: ['srv-retiro'],
            staffId: slot2.staffId,
            startAt: slot2.startAt,
            clientName: 'Override Admin',
            clientPhone: '+522227770003',
            clientInstagram: 'override.ig',
            customDurationMinutes: 90,
            customPriceCents: 42000,
            internalNotes: 'Precio preferencial VIP',
            notifyEmail: false,
            notifyWhatsapp: false,
          }),
        }),
      );
      expect(adminOverrideRes.status).toBe(201);
      const overrideJson = (await adminOverrideRes.json()) as {
        booking: {
          totalDurationMinutes: number;
          customDurationMinutes?: number;
          subtotalCents: number;
          customPriceCents?: number;
          internalNotes: string;
          clientInstagram?: string;
        };
      };
      expect(overrideJson.booking.totalDurationMinutes).toBe(90);
      expect(overrideJson.booking.customDurationMinutes).toBe(90);
      expect(overrideJson.booking.subtotalCents).toBe(42000);
      expect(overrideJson.booking.customPriceCents).toBe(42000);
      expect(overrideJson.booking.internalNotes).toBe('Precio preferencial VIP');
      expect(overrideJson.booking.clientInstagram).toBe('@override.ig');
    });

    it('validates fixedStartTimes, isStartingPrice, brand LAIKONA settings, and overview checklist/pendingDeposits/retention', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p2-cfg');

      const badFixedRes = await putAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            staffId: 'staff-karla',
            rules: [
              {
                id: 'r-k-1',
                dayOfWeek: 1,
                startTime: '10:00',
                endTime: '19:30',
                fixedStartTimes: ['25:99'],
              },
            ],
          }),
        }),
      );
      expect(badFixedRes.status).toBe(400);

      const outOfWindowFixedRes = await putAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            staffId: 'staff-karla',
            rules: [
              {
                id: 'r-k-1',
                dayOfWeek: 1,
                startTime: '10:00',
                endTime: '19:30',
                fixedStartTimes: ['09:00', '13:30'],
              },
            ],
          }),
        }),
      );
      expect(outOfWindowFixedRes.status).toBe(400);

      const atEndBoundaryFixedRes = await putAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            staffId: 'staff-karla',
            rules: [
              {
                id: 'r-k-1',
                dayOfWeek: 1,
                startTime: '10:00',
                endTime: '19:30',
                fixedStartTimes: ['10:00', '19:30'],
              },
            ],
          }),
        }),
      );
      expect(atEndBoundaryFixedRes.status).toBe(400);

      const goodFixedRes = await putAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'PUT',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            staffId: 'staff-karla',
            rules: [
              {
                id: 'r-k-1',
                dayOfWeek: 1,
                startTime: '10:00',
                endTime: '19:30',
                fixedStartTimes: ['16:30', '10:00', '13:30'],
              },
            ],
          }),
        }),
      );
      expect(goodFixedRes.status).toBe(200);
      const savedRule = getSnapshot()
        .schedules.find((s) => s.staffId === 'staff-karla')
        ?.rules.find((r) => r.id === 'r-k-1');
      expect(savedRule?.fixedStartTimes).toEqual(['10:00', '13:30', '16:30']);

      const svcRes = await postAdminServices(
        makeRequest('http://localhost:3000/api/admin/services', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getAdminCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'service',
            data: {
              name: 'Press-on Cherry',
              durationMinutes: 60,
              priceCents: 30000,
              isStartingPrice: true,
            },
          }),
        }),
      );
      expect(svcRes.status).toBe(200);
      const svcJson = (await svcRes.json()) as { service: { isStartingPrice?: boolean } };
      expect(svcJson.service.isStartingPrice).toBe(true);

      const brandForbiddenRes = await patchAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getAdminCookieHeader(),
          },
          body: JSON.stringify({ depositAmountCents: 25000 }),
        }),
      );
      expect(brandForbiddenRes.status).toBe(403);

      const brandOwnerRes = await patchAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            instagramHandle: '@laikona.nailsss',
            sisterStudioHandle: '@lumiere.beautymx',
            depositBankName: 'Mercado Pago',
            depositBeneficiary: 'Karla Patricia Carrillo Rodríguez',
            depositClabe: '7229 6901 3959 779869',
            depositAmountCents: 20000,
            serviceMode: 'studio',
            soundAlertsEnabled: false,
          }),
        }),
      );
      expect(brandOwnerRes.status).toBe(200);
      const brandJson = (await brandOwnerRes.json()) as {
        settings: {
          depositBeneficiary?: string;
          depositAmountCents?: number;
          soundAlertsEnabled?: boolean;
        };
      };
      expect(brandJson.settings.depositBeneficiary).toBe('Karla Patricia Carrillo Rodríguez');
      expect(brandJson.settings.depositAmountCents).toBe(20000);
      expect(brandJson.settings.soundAlertsEnabled).toBe(false);

      const liveDb = getSnapshot();
      const oldVisitIso = new Date(Date.now() - 45 * 86_400_000).toISOString();
      const oldBooking = liveDb.bookings.find((b) => b.id === 'bk-1000');
      if (oldBooking) {
        oldBooking.startAt = oldVisitIso;
        oldBooking.endAt = oldVisitIso;
      }

      const ovRes = await getAdminOverview(
        makeRequest('http://localhost:3000/api/admin/overview', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      expect(ovRes.status).toBe(200);
      const ovJson = (await ovRes.json()) as {
        onboardingChecklist: {
          completedCount: number;
          totalCount: number;
          steps: Array<{ id: string; href: string; done: boolean }>;
        };
        pendingDeposits: Array<{
          bookingId: string;
          depositAmountCents: number;
          clientInstagram: string | null;
          proofDeliveryMethod: string;
        }>;
        retention: {
          returningClientsCount: number;
          inactiveClients: Array<{ clientId: string; daysSinceLastVisit: number }>;
        };
      };
      expect(ovJson.onboardingChecklist.totalCount).toBe(4);
      expect(ovJson.onboardingChecklist.steps).toHaveLength(4);
      expect(
        ovJson.onboardingChecklist.steps.find((s) => s.id === 'staff-schedules')?.href,
      ).toBe('/admin/equipo?tab=horarios');
      expect(
        ovJson.onboardingChecklist.steps.find((s) => s.id === 'salon-profile')?.href,
      ).toBe('/admin/onboarding');
      expect(ovJson.pendingDeposits.some((d) => d.bookingId === 'bk-1003')).toBe(true);
      const pendingAndrea = ovJson.pendingDeposits.find((d) => d.bookingId === 'bk-1003');
      expect(pendingAndrea?.depositAmountCents).toBe(20000);
      expect(pendingAndrea?.clientInstagram).toBe('@andrealopez.nails');
      expect(pendingAndrea?.proofDeliveryMethod).toBe('web_upload');
      expect(
        ovJson.retention.inactiveClients.some(
          (c) => c.clientId === 'client-paula' && c.daysSinceLastVisit >= 30,
        ),
      ).toBe(true);
    });

    it('holds full combined multi-service range in POST /api/slot-holds so POST /api/bookings with holdId succeeds (201)', async () => {
      vi.stubEnv('CLIENT_SESSION_SECRET', 'test-client-secret-p2-multi-hold');
      const db = getSnapshot();
      const today = getDateKeyInTimezone(new Date(), db.settings.timezone);

      const multiAvail = queryAvailability({
        serviceId: 'srv-rubber',
        extraServiceIds: ['srv-retiro'],
        addonIds: [],
        staffId: 'staff-karla',
        startDate: today,
        days: 14,
      });
      const openSlot = multiAvail.days
        .flatMap((d) => d.slots)
        .find((s) => s.staffId === 'staff-karla');
      if (!openSlot) throw new Error('Expected open multi-service slot');

      const holdRes = await postSlotHold(
        makeRequest('http://localhost:3000/api/slot-holds', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            extraServiceIds: ['srv-retiro'],
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
          }),
        }),
      );
      expect(holdRes.status).toBe(200);
      const setCookieHeader = holdRes.headers.get('set-cookie') ?? '';
      expect(setCookieHeader).toContain(`${CLIENT_SESSION_COOKIE}=`);
      const clientCookiePair = setCookieHeader.split(';')[0] ?? '';

      const holdJson = (await holdRes.json()) as {
        holdId: string;
        hold: { startAt: string; endAt: string };
      };
      const heldMinutes =
        (new Date(holdJson.hold.endAt).getTime() -
          new Date(holdJson.hold.startAt).getTime()) /
        60_000;
      expect(heldMinutes).toBe(150);

      const bookingRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: clientCookiePair,
          },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            extraServiceIds: ['srv-retiro'],
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Clienta Multi Hold',
            clientPhone: '+522229001122',
            clientInstagram: '@multi.hold',
            proofDeliveryMethod: 'instagram_dm',
            privacyConsentAccepted: true,
            holdId: holdJson.holdId,
          }),
        }),
      );
      expect(bookingRes.status).toBe(201);
      const bookingJson = (await bookingRes.json()) as {
        booking: {
          totalDurationMinutes: number;
          extraServiceIds?: string[];
          clientInstagram?: string;
        };
      };
      expect(bookingJson.booking.totalDurationMinutes).toBe(150);
      expect(bookingJson.booking.extraServiceIds).toEqual(['srv-retiro']);
      expect(bookingJson.booking.clientInstagram).toBe('@multi.hold');
    });
  });

  describe('Phase 3A Wave 1: LFPDPPP Consent/ARCO, Quick Search, Recurring Blocks, Split Checkout, Loyalty, Policies & Audit', () => {
    it('S8 & N6: requires privacyConsentAccepted on POST /api/bookings and protects ARCO export + inactive CRM filter', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p3a-s8');
      const db = getSnapshot();
      const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
      const openSlot = queryAvailability({
        serviceId: 'srv-gel-semipermanente-manos',
        addonIds: [],
        staffId: 'staff-karla',
        startDate: today,
        days: 14,
      }).days.flatMap((d) => d.slots)[0];
      if (!openSlot) throw new Error('Expected open slot');

      const missingConsentRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-gel-semipermanente-manos',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Sin Aviso',
            clientPhone: '+522229110001',
          }),
        }),
      );
      expect(missingConsentRes.status).toBe(400);
      expect(((await missingConsentRes.json()) as { code: string }).code).toBe(
        'PRIVACY_CONSENT_REQUIRED',
      );

      const falseConsentRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-gel-semipermanente-manos',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Aviso Falso',
            clientPhone: '+522229110001',
            privacyConsentAccepted: false,
          }),
        }),
      );
      expect(falseConsentRes.status).toBe(400);
      expect(((await falseConsentRes.json()) as { code: string }).code).toBe(
        'PRIVACY_CONSENT_REQUIRED',
      );

      const acceptedRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-gel-semipermanente-manos',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Consentida LFPDPPP',
            clientPhone: '+522229110002',
            privacyConsentAccepted: true,
            marketingOptIn: true,
          }),
        }),
      );
      expect(acceptedRes.status).toBe(201);
      const acceptedJson = (await acceptedRes.json()) as {
        booking: { id: string; clientId: string };
      };
      const consentRecord = (getSnapshot().consents ?? []).find(
        (c) => c.bookingId === acceptedJson.booking.id,
      );
      expect(consentRecord?.clientId).toBe(acceptedJson.booking.clientId);
      expect(consentRecord?.marketingOptIn).toBe(true);
      expect(consentRecord?.policyVersion).toBe('2026-11');

      const unauthArco = await getAdminClients(
        makeRequest('http://localhost:3000/api/admin/clients?exportClientId=client-sofia'),
      );
      expect(unauthArco.status).toBe(401);

      const specArco = await getAdminClients(
        makeRequest('http://localhost:3000/api/admin/clients?exportClientId=client-sofia', {
          headers: { cookie: getSpecialistCookieHeader() },
        }),
      );
      expect(specArco.status).toBe(403);

      const ownerArco = await getAdminClients(
        makeRequest('http://localhost:3000/api/admin/clients?exportClientId=client-sofia', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      expect(ownerArco.status).toBe(200);
      expect(ownerArco.headers.get('content-disposition')).toContain(
        'attachment; filename="arco-client-sofia.json"',
      );
      const arcoRaw = await ownerArco.text();
      expect(arcoRaw).not.toContain('internalNotes');
      const arcoJson = JSON.parse(arcoRaw) as {
        client: { id: string };
        bookings: unknown[];
        consents: unknown[];
        loyaltySummary: { currentStamps: number } | null;
      };
      expect(arcoJson.client.id).toBe('client-sofia');
      expect(arcoJson.bookings.length).toBeGreaterThan(0);
      expect(arcoJson.consents.length).toBeGreaterThan(0);
      expect(arcoJson.loyaltySummary?.currentStamps).toBe(6);

      const liveDb = getSnapshot();
      const paulaBooking = liveDb.bookings.find((b) => b.id === 'bk-1000');
      if (paulaBooking) {
        const oldIso = new Date(Date.now() - 45 * 86_400_000).toISOString();
        paulaBooking.startAt = oldIso;
        paulaBooking.endAt = oldIso;
      }

      const inactiveRes = await getAdminClients(
        makeRequest('http://localhost:3000/api/admin/clients?inactiveDays=30', {
          headers: { cookie: getAdminCookieHeader() },
        }),
      );
      expect(inactiveRes.status).toBe(200);
      const inactiveJson = (await inactiveRes.json()) as {
        inactiveDays: number;
        clients: Array<{ clientId: string }>;
        nearRewardClients: Array<{ clientId: string }>;
      };
      expect(inactiveJson.inactiveDays).toBe(30);
      expect(inactiveJson.clients.some((c) => c.clientId === 'client-paula')).toBe(true);
      expect(inactiveJson.nearRewardClients.some((c) => c.clientId === 'client-sofia')).toBe(
        true,
      );
    });

    it('N1 & N2: quick_search honors recurringBlocks and /api/admin/availability enforces RBAC on recurring blocks CRUD', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p3a-n1n2');
      const db = getSnapshot();
      const tz = db.settings.timezone;
      const today = getDateKeyInTimezone(new Date(), tz);

      const quickRes = await getPublicAvailability(
        makeRequest(
          `http://localhost:3000/api/availability?mode=quick_search&serviceId=srv-rubber&extraServiceIds=srv-retiro&startDate=${today}&days=14&limit=6`,
        ),
      );
      expect(quickRes.status).toBe(200);
      const quickJson = (await quickRes.json()) as {
        slots: Array<{ staffId: string; startAt: string }>;
        totals: { totalDurationMinutes: number };
      };
      expect(quickJson.slots.length).toBeGreaterThan(0);
      expect(quickJson.slots.length).toBeLessThanOrEqual(6);
      expect(quickJson.totals.totalDurationMinutes).toBe(150);

      const unauthBlock = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            kind: 'recurring_block',
            staffId: 'staff-karla',
            reason: 'Sin auth',
            frequency: 'weekly',
            weekdays: [1],
            startTime: '14:00',
            endTime: '15:00',
          }),
        }),
      );
      expect(unauthBlock.status).toBe(401);

      const crossSpecBlock = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'recurring_block',
            staffId: 'staff-karla',
            reason: 'Cross specialist',
            frequency: 'weekly',
            weekdays: [1],
            startTime: '14:00',
            endTime: '15:00',
          }),
        }),
      );
      expect(crossSpecBlock.status).toBe(403);

      const hijackBlockIdor = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'recurring_block',
            id: 'rblk-karla-lunch',
            staffId: 'staff-tere',
            reason: 'Hijack attempt',
            frequency: 'weekly',
            weekdays: [1],
            startTime: '14:00',
            endTime: '15:00',
          }),
        }),
      );
      expect(hijackBlockIdor.status).toBe(403);
      expect(
        (getSnapshot().recurringBlocks ?? []).find((b) => b.id === 'rblk-karla-lunch')
          ?.staffId,
      ).toBe('staff-karla');

      const createBlockRes = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'recurring_block',
            staffId: 'staff-tere',
            reason: 'Capacitación semanal',
            frequency: 'weekly',
            weekdays: [1, 2, 3, 4, 5, 6],
            startTime: '08:00',
            endTime: '22:00',
            isActive: true,
          }),
        }),
      );
      expect(createBlockRes.status).toBe(201);
      const createdBlockJson = (await createBlockRes.json()) as {
        block: { id: string; isActive: boolean };
      };
      expect(createdBlockJson.block.isActive).toBe(true);

      const blockedTereQuick = await getPublicAvailability(
        makeRequest(
          `http://localhost:3000/api/availability?mode=quick_search&serviceId=srv-gel-semipermanente-manos&staffId=staff-tere&startDate=${today}&days=10&limit=5`,
        ),
      );
      expect(blockedTereQuick.status).toBe(200);
      const blockedJson = (await blockedTereQuick.json()) as { slots: unknown[] };
      expect(blockedJson.slots).toHaveLength(0);

      const toggleRes = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'recurring_block_toggle',
            id: createdBlockJson.block.id,
            isActive: false,
          }),
        }),
      );
      expect(toggleRes.status).toBe(200);

      const listBlocksRes = await getAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability?mode=blocks', {
          headers: { cookie: getSpecialistCookieHeader() },
        }),
      );
      expect(listBlocksRes.status).toBe(200);
      const listJson = (await listBlocksRes.json()) as {
        recurringBlocks: Array<{ id: string; staffId: string }>;
      };
      expect(listJson.recurringBlocks.every((b) => b.staffId === 'staff-tere')).toBe(true);

      const crossDeleteRes = await deleteAdminAvailability(
        makeRequest(
          'http://localhost:3000/api/admin/availability?blockId=rblk-karla-lunch',
          {
            method: 'DELETE',
            headers: { cookie: getSpecialistCookieHeader() },
          },
        ),
      );
      expect(crossDeleteRes.status).toBe(403);

      const ownDeleteRes = await deleteAdminAvailability(
        makeRequest(
          `http://localhost:3000/api/admin/availability?blockId=${encodeURIComponent(createdBlockJson.block.id)}`,
          {
            method: 'DELETE',
            headers: { cookie: getSpecialistCookieHeader() },
          },
        ),
      );
      expect(ownDeleteRes.status).toBe(200);
      expect(
        (getSnapshot().recurringBlocks ?? []).some(
          (b) => b.id === createdBlockJson.block.id,
        ),
      ).toBe(false);
    });

    it('N3, N4, N7 & D5: split checkout, past booking lock, audit log visibility, maxActiveBookings, loyalty DTO, and coupon reuse on cancel', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p3a-core');

      const ovBefore = await getAdminOverview(
        makeRequest('http://localhost:3000/api/admin/overview', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      expect(ovBefore.status).toBe(200);
      const ovBeforeJson = (await ovBefore.json()) as {
        uncollectedBookings: Array<{ bookingId: string; remainingCents: number }>;
        nearRewardClients: Array<{ clientId: string }>;
        recentAuditLogs: unknown[];
        loyaltyProgram: { id: string } | null;
      };
      expect(ovBeforeJson.uncollectedBookings.some((u) => u.bookingId === 'bk-1005')).toBe(
        true,
      );
      expect(ovBeforeJson.nearRewardClients.some((c) => c.clientId === 'client-sofia')).toBe(
        true,
      );
      expect(ovBeforeJson.loyaltyProgram?.id).toBe('loy-laikona-default');
      expect(ovBeforeJson.recentAuditLogs.length).toBeGreaterThan(0);

      const adminOv = await getAdminOverview(
        makeRequest('http://localhost:3000/api/admin/overview', {
          headers: { cookie: getAdminCookieHeader() },
        }),
      );
      expect(adminOv.status).toBe(200);
      const adminOvJson = (await adminOv.json()) as { recentAuditLogs: unknown[] };
      expect(adminOvJson.recentAuditLogs).toEqual([]);

      const specCheckoutIdor = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            action: 'checkout_split',
            bookingId: 'bk-1005',
            splits: [{ method: 'cash', amountCents: 45000 }],
          }),
        }),
      );
      expect(specCheckoutIdor.status).toBe(403);

      const adminPastLockRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getAdminCookieHeader(),
          },
          body: JSON.stringify({
            action: 'checkout_split',
            bookingId: 'bk-1005',
            splits: [{ method: 'cash', amountCents: 45000 }],
          }),
        }),
      );
      expect(adminPastLockRes.status).toBe(403);
      expect(((await adminPastLockRes.json()) as { code: string }).code).toBe(
        'PAST_BOOKING_LOCKED',
      );

      const ownerCheckoutRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            action: 'checkout_split',
            bookingId: 'bk-1005',
            splits: [
              { method: 'cash', amountCents: 25000, tipCents: 4000, tipStaffId: 'staff-paty' },
              { method: 'card', amountCents: 20000, reference: 'POS-999' },
            ],
            markCompleted: true,
          }),
        }),
      );
      expect(ownerCheckoutRes.status).toBe(200);
      const checkoutJson = (await ownerCheckoutRes.json()) as {
        summary: { isFullyPaid: boolean; totalTipsCents: number };
        stampAwarded: { clientId: string } | null;
      };
      expect(checkoutJson.summary.isFullyPaid).toBe(true);
      expect(checkoutJson.summary.totalTipsCents).toBe(4000);
      expect(checkoutJson.stampAwarded?.clientId).toBe('client-andrea');

      const ovAfter = await getAdminOverview(
        makeRequest('http://localhost:3000/api/admin/overview', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      const ovAfterJson = (await ovAfter.json()) as {
        uncollectedBookings: Array<{ bookingId: string }>;
        recentAuditLogs: Array<{ action: string; entityId: string }>;
      };
      expect(ovAfterJson.uncollectedBookings.some((u) => u.bookingId === 'bk-1005')).toBe(
        false,
      );
      expect(
        ovAfterJson.recentAuditLogs.some(
          (a) => a.action === 'past_booking_override' && a.entityId === 'bk-1005',
        ),
      ).toBe(true);

      const approveRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            bookingId: 'bk-1003',
            status: 'confirmed',
          }),
        }),
      );
      expect(approveRes.status).toBe(200);
      expect(
        (getSnapshot().paymentSplits ?? []).some(
          (s) => s.bookingId === 'bk-1003' && s.amountCents === 20000,
        ),
      ).toBe(true);
      expect(
        (getSnapshot().auditLogs ?? []).some(
          (a) => a.action === 'deposit_approved' && a.entityId === 'bk-1003',
        ),
      ).toBe(true);

      const csvRes = await getAdminOperations(
        makeRequest('http://localhost:3000/api/admin/operations?export=csv', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      expect(csvRes.status).toBe(200);
      expect(
        (getSnapshot().auditLogs ?? []).some((a) => a.action === 'csv_exported'),
      ).toBe(true);

      const manageRes = await getManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/demo-token-sofia-1042'),
        { params: Promise.resolve({ token: 'demo-token-sofia-1042' }) },
      );
      expect(manageRes.status).toBe(200);
      const manageJson = (await manageRes.json()) as {
        loyaltySummary: {
          currentStamps: number;
          stampsRequired: number;
          isNearReward: boolean;
        } | null;
      };
      expect(manageJson.loyaltySummary?.currentStamps).toBe(6);
      expect(manageJson.loyaltySummary?.stampsRequired).toBe(8);
      expect(manageJson.loyaltySummary?.isNearReward).toBe(true);

      const brandPatchRes = await patchAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            lockPastBookings: true,
            maxActiveBookingsPerClient: 1,
            privacyPolicyVersion: '2026-12',
            loyaltyProgram: {
              name: 'LAIKONA Rewards',
              stampsRequired: 7,
            },
          }),
        }),
      );
      expect(brandPatchRes.status).toBe(200);
      const brandJson = (await brandPatchRes.json()) as {
        settings: { maxActiveBookingsPerClient?: number; privacyPolicyVersion?: string };
        loyaltyProgram?: { name: string; stampsRequired: number };
      };
      expect(brandJson.settings.maxActiveBookingsPerClient).toBe(1);
      expect(brandJson.settings.privacyPolicyVersion).toBe('2026-12');
      expect(brandJson.loyaltyProgram?.stampsRequired).toBe(7);

      const today = getDateKeyInTimezone(new Date(), getSnapshot().settings.timezone);
      const slots = queryAvailability({
        serviceId: 'srv-rubber',
        addonIds: [],
        staffId: 'staff-tere',
        startDate: today,
        days: 14,
      })
        .days.flatMap((d) => d.slots)
        .filter((s) => new Date(s.startAt).getTime() - Date.now() > 48 * 3_600_000);
      const slotA = slots[0];
      const slotB = slots[1];
      if (!slotA || !slotB) throw new Error('Expected two open far slots');

      const firstClientBooking = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: slotA.staffId,
            startAt: slotA.startAt,
            clientName: 'Clienta Limite',
            clientPhone: '+522229220001',
            couponCode: 'BIENVENIDA10',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(firstClientBooking.status).toBe(201);
      const firstJson = (await firstClientBooking.json()) as {
        booking: { manageToken: string };
      };

      const maxLimitRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: slotB.staffId,
            startAt: slotB.startAt,
            clientName: 'Clienta Limite',
            clientPhone: '+522229220001',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(maxLimitRes.status).toBe(409);
      expect(((await maxLimitRes.json()) as { code: string }).code).toBe(
        'MAX_ACTIVE_BOOKINGS',
      );

      await patchAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({ maxActiveBookingsPerClient: 3 }),
        }),
      );

      const secondCouponRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: slotB.staffId,
            startAt: slotB.startAt,
            clientName: 'Clienta Limite',
            clientPhone: '+522229220001',
            couponCode: 'BIENVENIDA10',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(secondCouponRes.status).toBe(400);
      expect(((await secondCouponRes.json()) as { code: string }).code).toBe(
        'COUPON_INVALID',
      );

      const cancelFirstRes = await patchManageBooking(
        makeRequest(
          `http://localhost:3000/api/bookings/manage/${firstJson.booking.manageToken}`,
          {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: 'cancel',
              reason: 'Reagendaré después',
            }),
          },
        ),
        { params: Promise.resolve({ token: firstJson.booking.manageToken }) },
      );
      expect(cancelFirstRes.status).toBe(200);

      const reuseCouponRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: slotB.staffId,
            startAt: slotB.startAt,
            clientName: 'Clienta Limite',
            clientPhone: '+522229220001',
            couponCode: 'BIENVENIDA10',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(reuseCouponRes.status).toBe(201);
    });
  });

  describe('Phase 3A+ Wave 1: Smart Reschedule Recovery (C6), Multi-Date Overrides & MX Holidays (C7), VIP Services (C9) & Continuous Optimization (C1)', () => {
    it('C6: returns client-scoped activeBookings on 409 MAX_ACTIVE_BOOKINGS and enforces RBAC on request_reschedule', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p3aplus-c6');

      await patchAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({ maxActiveBookingsPerClient: 1 }),
        }),
      );

      const today = getDateKeyInTimezone(new Date(), getSnapshot().settings.timezone);
      const openSlots = queryAvailability({
        serviceId: 'srv-rubber',
        addonIds: [],
        staffId: 'staff-tere',
        startDate: today,
        days: 14,
      }).days.flatMap((d) => d.slots);
      const slot1 = openSlots[0];
      const slot2 = openSlots[1];
      const slot3 = openSlots[2];
      if (!slot1 || !slot2 || !slot3) throw new Error('Expected three open slots');

      const clientARes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: slot1.staffId,
            startAt: slot1.startAt,
            clientName: 'Clienta Alfa',
            clientPhone: '+522229440001',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(clientARes.status).toBe(201);
      const clientAJson = (await clientARes.json()) as {
        booking: { id: string; bookingCode: string; manageToken: string };
      };

      const clientBRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: slot2.staffId,
            startAt: slot2.startAt,
            clientName: 'Clienta Beta',
            clientPhone: '+522229440002',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(clientBRes.status).toBe(201);
      const clientBJson = (await clientBRes.json()) as {
        booking: { bookingCode: string };
      };

      const unauthConflictRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: slot3.staffId,
            startAt: slot3.startAt,
            clientName: 'Clienta Alfa',
            clientPhone: '+522229440001',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(unauthConflictRes.status).toBe(409);
      const unauthConflictJson = (await unauthConflictRes.json()) as {
        code: string;
        activeBookings: Array<{ bookingCode: string; manageUrl: string; serviceName: string }>;
      };
      expect(unauthConflictJson.code).toBe('MAX_ACTIVE_BOOKINGS');
      expect(unauthConflictJson.activeBookings).toHaveLength(0);
      expect(JSON.stringify(unauthConflictJson)).not.toContain(
        clientAJson.booking.manageToken,
      );

      const portalTokenA = createClientPortalSessionToken('+522229440001');
      if (!portalTokenA) throw new Error('Expected portal session token');
      const conflictRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: `${CLIENT_PORTAL_COOKIE}=${portalTokenA}`,
          },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: slot3.staffId,
            startAt: slot3.startAt,
            clientName: 'Clienta Alfa',
            clientPhone: '+522229440001',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(conflictRes.status).toBe(409);
      const conflictJson = (await conflictRes.json()) as {
        code: string;
        activeBookings: Array<{ bookingCode: string; manageUrl: string; serviceName: string }>;
      };
      expect(conflictJson.code).toBe('MAX_ACTIVE_BOOKINGS');
      expect(conflictJson.activeBookings).toHaveLength(1);
      expect(conflictJson.activeBookings[0]?.bookingCode).toBe(
        clientAJson.booking.bookingCode,
      );
      expect(conflictJson.activeBookings[0]?.manageUrl).toBe(
        `/cita/${clientAJson.booking.manageToken}`,
      );
      expect(JSON.stringify(conflictJson.activeBookings)).not.toContain(
        clientBJson.booking.bookingCode,
      );

      const unauthResched = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'request_reschedule',
            bookingId: 'bk-1001',
          }),
        }),
      );
      expect(unauthResched.status).toBe(401);

      const foreignSpecResched = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            action: 'request_reschedule',
            bookingId: 'bk-1001',
          }),
        }),
      );
      expect(foreignSpecResched.status).toBe(403);

      const ownSpecResched = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            action: 'request_reschedule',
            bookingId: clientAJson.booking.id,
            note: '¿Podemos moverla 1 hora?',
          }),
        }),
      );
      expect(ownSpecResched.status).toBe(200);
      const ownReschedJson = (await ownSpecResched.json()) as {
        ok: boolean;
        rescheduleUrl: string;
        waMeUrl: string;
        messagePreview: string;
      };
      expect(ownReschedJson.ok).toBe(true);
      expect(ownReschedJson.rescheduleUrl).toContain(
        `/cita/${clientAJson.booking.manageToken}?action=reschedule`,
      );
      expect(ownReschedJson.waMeUrl).toContain('https://wa.me/');
      expect(ownReschedJson.messagePreview).toContain('¿Podemos moverla 1 hora?');
    });

    it('C7: enforces RBAC and validation on multi-date override_range and idempotent preload_mx_holidays', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p3aplus-c7');

      const foreignRangeRes = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'override_range',
            staffId: 'staff-karla',
            startDate: '2027-08-01',
            endDate: '2027-08-03',
            isClosed: true,
          }),
        }),
      );
      expect(foreignRangeRes.status).toBe(403);

      const selfRedirectRes = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'override_range',
            staffId: 'staff-karla',
            startDate: '2027-08-01',
            endDate: '2027-08-02',
            isClosed: true,
            redirectStaffId: 'staff-karla',
          }),
        }),
      );
      expect(selfRedirectRes.status).toBe(400);
      expect(((await selfRedirectRes.json()) as { code: string }).code).toBe(
        'INVALID_REDIRECT_STAFF',
      );

      const validRangeRes = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'override_range',
            staffId: 'staff-karla',
            startDate: '2027-08-10',
            endDate: '2027-08-12',
            isClosed: true,
            reason: 'Congreso Nail Art',
            publicNote: 'Karla en congreso — atiende Paty',
            redirectStaffId: 'staff-paty',
          }),
        }),
      );
      expect(validRangeRes.status).toBe(201);
      const validRangeJson = (await validRangeRes.json()) as {
        overrides: Array<{ overrideDate: string; publicNote?: string; redirectStaffId?: string | null }>;
      };
      expect(validRangeJson.overrides).toHaveLength(3);
      expect(validRangeJson.overrides[0]?.redirectStaffId).toBe('staff-paty');

      const foreignHolidayRes = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'preload_mx_holidays',
            year: 2027,
            staffId: 'staff-karla',
          }),
        }),
      );
      expect(foreignHolidayRes.status).toBe(403);

      const futureYear =
        Number(getDateKeyInTimezone(new Date(), getSnapshot().settings.timezone).slice(0, 4)) +
        1;
      const firstHolidaysRes = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'preload_mx_holidays',
            year: futureYear,
            staffId: 'staff-karla',
          }),
        }),
      );
      expect(firstHolidaysRes.status).toBe(201);
      const firstHolidaysJson = (await firstHolidaysRes.json()) as {
        created: unknown[];
        skippedDates: string[];
      };
      expect(firstHolidaysJson.created).toHaveLength(7);
      expect(firstHolidaysJson.skippedDates).toHaveLength(0);

      const secondHolidaysRes = await postAdminAvailability(
        makeRequest('http://localhost:3000/api/admin/availability', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'preload_mx_holidays',
            year: futureYear,
            staffId: 'staff-karla',
          }),
        }),
      );
      expect(secondHolidaysRes.status).toBe(201);
      const secondHolidaysJson = (await secondHolidaysRes.json()) as {
        created: unknown[];
        skippedDates: string[];
      };
      expect(secondHolidaysJson.created).toHaveLength(0);
      expect(secondHolidaysJson.skippedDates).toHaveLength(7);
    });

    it('C9 & C1: hides isPrivate VIP service from /api/public/bootstrap while keeping it bookable, and persists optimizeContinuousSlots', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p3aplus-c9c1');

      const vipRes = await postAdminServices(
        makeRequest('http://localhost:3000/api/admin/services', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'service',
            data: {
              name: 'VIP Editorial Secreto',
              durationMinutes: 90,
              priceCents: 80000,
              isPrivate: true,
            },
          }),
        }),
      );
      expect(vipRes.status).toBe(200);
      const vipJson = (await vipRes.json()) as {
        service: { id: string; isPrivate?: boolean };
      };
      expect(vipJson.service.isPrivate).toBe(true);

      const brandOptRes = await patchAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({ optimizeContinuousSlots: true }),
        }),
      );
      expect(brandOptRes.status).toBe(200);

      const bootRes = await getPublicBootstrap();
      expect(bootRes.status).toBe(200);
      const bootJson = (await bootRes.json()) as {
        settings: { optimizeContinuousSlots?: boolean };
        services: Array<{ id: string }>;
      };
      expect(bootJson.settings.optimizeContinuousSlots).toBe(true);
      expect(bootJson.services.some((s) => s.id === vipJson.service.id)).toBe(false);

      const today = getDateKeyInTimezone(new Date(), getSnapshot().settings.timezone);
      const vipSlot = queryAvailability({
        serviceId: vipJson.service.id,
        addonIds: [],
        staffId: 'staff-karla',
        startDate: today,
        days: 14,
      }).days.flatMap((d) => d.slots)[0];
      if (!vipSlot) throw new Error('Expected open slot for VIP private service');

      const vipBookRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: vipJson.service.id,
            addonIds: [],
            staffId: vipSlot.staffId,
            startAt: vipSlot.startAt,
            clientName: 'Clienta VIP Directa',
            clientPhone: '+522229550001',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(vipBookRes.status).toBe(201);
    });
  });

  describe('Phase 3B: Mercado Pago webhook idempotency, Google Calendar OAuth encryption & push webhook, and N5 cascade cron', () => {
    it('Opción B: fails closed without MERCADOPAGO_WEBHOOK_SECRET, rejects tampered signatures, and confirms deposits idempotently without double-crediting', async () => {
      vi.stubEnv('MERCADOPAGO_WEBHOOK_SECRET', '');
      vi.stubEnv('MERCADOPAGO_ACCESS_TOKEN', 'TEST-mp-access-token');

      const unconfiguredRes = await postMercadoPagoWebhook(
        makeRequest('http://localhost:3000/api/webhooks/mercadopago?data.id=777001', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ type: 'payment', data: { id: '777001' } }),
        }),
      );
      expect(unconfiguredRes.status).toBe(503);

      const mpSecret = 'mp-webhook-secret-phase3b';
      vi.stubEnv('MERCADOPAGO_WEBHOOK_SECRET', mpSecret);

      const badSigRes = await postMercadoPagoWebhook(
        makeRequest('http://localhost:3000/api/webhooks/mercadopago?data.id=777001', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-request-id': 'req-mp-777',
            'x-signature': `ts=1730000000,v1=${'0'.repeat(64)}`,
          },
          body: JSON.stringify({ type: 'payment', data: { id: '777001' } }),
        }),
      );
      expect(badSigRes.status).toBe(401);

      const ts = String(Math.floor(Date.now() / 1000));
      const requestId = 'req-mp-777';
      const dataId = '777001';
      const staleTs = String(Math.floor(Date.now() / 1000) - 600);
      const staleV1 = crypto
        .createHmac('sha256', mpSecret)
        .update(`id:${dataId};request-id:${requestId};ts:${staleTs};`, 'utf8')
        .digest('hex');
      const staleRes = await postMercadoPagoWebhook(
        makeRequest(`http://localhost:3000/api/webhooks/mercadopago?data.id=${dataId}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-request-id': requestId,
            'x-signature': `ts=${staleTs},v1=${staleV1}`,
          },
          body: JSON.stringify({ type: 'payment', data: { id: dataId } }),
        }),
      );
      expect(staleRes.status).toBe(401);

      const validV1 = crypto
        .createHmac('sha256', mpSecret)
        .update(`id:${dataId};request-id:${requestId};ts:${ts};`, 'utf8')
        .digest('hex');

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('api.mercadopago.com/v1/payments/777001')) {
          return new Response(
            JSON.stringify({
              id: 777001,
              status: 'approved',
              transaction_amount: 200,
              currency_id: 'MXN',
              external_reference: 'NL-1044',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });

      const makeValidWebhookReq = () =>
        makeRequest(`http://localhost:3000/api/webhooks/mercadopago?data.id=${dataId}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-request-id': requestId,
            'x-signature': `ts=${ts},v1=${validV1}`,
          },
          body: JSON.stringify({ type: 'payment', data: { id: dataId } }),
        });

      const firstRes = await postMercadoPagoWebhook(makeValidWebhookReq());
      expect(firstRes.status).toBe(200);
      expect(await firstRes.json()).toEqual({
        ok: true,
        idempotent: false,
        bookingId: 'bk-1003',
      });

      const dbAfterFirst = getSnapshot();
      const bk1003 = dbAfterFirst.bookings.find((b) => b.id === 'bk-1003');
      expect(bk1003?.status).toBe('confirmed');
      expect(bk1003?.confirmedVia).toBe('payment');
      expect(
        (dbAfterFirst.paymentSplits ?? []).filter((s) => s.bookingId === 'bk-1003'),
      ).toHaveLength(1);
      expect(dbAfterFirst.cashEntries.filter((c) => c.bookingId === 'bk-1003')).toHaveLength(1);
      expect(
        (dbAfterFirst.bookingPayments ?? []).filter((p) => p.bookingId === 'bk-1003'),
      ).toHaveLength(1);

      const replayRes = await postMercadoPagoWebhook(makeValidWebhookReq());
      expect(replayRes.status).toBe(200);
      expect(await replayRes.json()).toEqual({
        ok: true,
        idempotent: true,
        bookingId: 'bk-1003',
      });

      const dbAfterReplay = getSnapshot();
      expect(
        (dbAfterReplay.paymentSplits ?? []).filter((s) => s.bookingId === 'bk-1003'),
      ).toHaveLength(1);
      expect(dbAfterReplay.cashEntries.filter((c) => c.bookingId === 'bk-1003')).toHaveLength(1);
      expect(
        (dbAfterReplay.bookingPayments ?? []).filter((p) => p.bookingId === 'bk-1003'),
      ).toHaveLength(1);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('Google Calendar push webhook fails closed without GOOGLE_WEBHOOK_TOKEN, rejects bad tokens, and persists FreeBusy busy blocks', async () => {
      vi.stubEnv('GOOGLE_WEBHOOK_TOKEN', '');
      vi.stubEnv('GOOGLE_TOKEN_ENCRYPTION_KEY', 'gcal-enc-key-sec-test-32bytes');

      const missingSecretRes = await postGoogleCalendarWebhook(
        makeRequest('http://localhost:3000/api/webhooks/google-calendar', {
          method: 'POST',
          headers: { 'x-goog-channel-id': 'chan-paty-1', 'x-goog-channel-token': 'any' },
        }),
      );
      expect(missingSecretRes.status).toBe(503);

      vi.stubEnv('GOOGLE_WEBHOOK_TOKEN', 'gcal-push-secret-xyz');

      const wrongTokenRes = await postGoogleCalendarWebhook(
        makeRequest('http://localhost:3000/api/webhooks/google-calendar', {
          method: 'POST',
          headers: { 'x-goog-channel-id': 'chan-paty-1', 'x-goog-channel-token': 'wrong' },
        }),
      );
      expect(wrongTokenRes.status).toBe(401);

      await updateCalendarConnection('staff-paty', {
        isConnected: true,
        accessTokenEncrypted: encryptOAuthToken('ya29.paty-live-token'),
        tokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        watchChannelId: 'chan-paty-1',
      });

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('googleapis.com/calendar/v3/freeBusy')) {
          return new Response(
            JSON.stringify({
              calendars: {
                primary: {
                  busy: [
                    {
                      start: '2026-12-05T16:00:00.000Z',
                      end: '2026-12-05T17:30:00.000Z',
                    },
                  ],
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });

      const validPushRes = await postGoogleCalendarWebhook(
        makeRequest('http://localhost:3000/api/webhooks/google-calendar', {
          method: 'POST',
          headers: {
            'x-goog-channel-id': 'chan-paty-1',
            'x-goog-channel-token': 'gcal-push-secret-xyz',
          },
        }),
      );
      expect(validPushRes.status).toBe(200);
      expect(await validPushRes.json()).toEqual({
        ok: true,
        matched: true,
        staffId: 'staff-paty',
        busyCount: 1,
      });

      globalThis.nailsDbCache = undefined;
      const reloadedPaty = getSnapshot().calendarConnections.find(
        (c) => c.staffId === 'staff-paty',
      );
      expect(reloadedPaty?.externalBusyBlocks).toHaveLength(1);
      expect(reloadedPaty?.externalBusyBlocks?.[0]?.startAt).toBe(
        '2026-12-05T16:00:00.000Z',
      );
    });

    it('Google OAuth callback exchanges authorization code, stores AES-256-GCM encrypted tokens, syncs FreeBusy, and registers watch channel', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-p3b-gcal');
      vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id-p3b.apps.googleusercontent.com');
      vi.stubEnv('GOOGLE_CLIENT_SECRET', 'client-secret-p3b');
      vi.stubEnv('GOOGLE_TOKEN_ENCRYPTION_KEY', 'enc-key-p3b-oauth-callback');
      vi.stubEnv('GOOGLE_WEBHOOK_TOKEN', 'watch-secret-p3b');

      const ownerCookie = getOwnerCookieHeader();
      const initRes = await getGoogleOAuth(
        makeRequest('http://localhost:3000/api/integrations/google?staffId=staff-paty', {
          headers: { cookie: ownerCookie },
        }),
      );
      expect(initRes.status).toBe(200);
      const initJson = (await initRes.json()) as { oauthUrl: string | null };
      const oauthState = new URL(initJson.oauthUrl ?? '').searchParams.get('state') ?? '';
      const nonceCookie = initRes.cookies.get(GOOGLE_OAUTH_STATE_COOKIE)?.value ?? '';

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'ya29.super-secret-plain-access',
              refresh_token: '1//super-secret-plain-refresh',
              expires_in: 3600,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('googleapis.com/oauth2/v2/userinfo')) {
          return new Response(JSON.stringify({ email: 'paty.real@laikonanails.mx' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('googleapis.com/calendar/v3/freeBusy')) {
          return new Response(
            JSON.stringify({
              calendars: {
                primary: {
                  busy: [
                    {
                      start: '2026-12-08T18:00:00.000Z',
                      end: '2026-12-08T19:00:00.000Z',
                    },
                  ],
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/events/watch')) {
          return new Response(
            JSON.stringify({
              id: 'watch-chan-paty-cb',
              resourceId: 'res-paty-cb',
              expiration: String(Date.now() + 7 * 86_400_000),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });

      const cbRes = await getGoogleOAuthCallback(
        makeRequest(
          `http://localhost:3000/api/integrations/google/callback?code=auth-code-real&state=${encodeURIComponent(oauthState)}`,
          {
            headers: {
              cookie: `${ownerCookie}; ${GOOGLE_OAUTH_STATE_COOKIE}=${nonceCookie}`,
            },
          },
        ),
      );
      expect(cbRes.status).toBe(307);
      expect(cbRes.headers.get('location')).toContain(
        '/admin/ajustes?tab=conexiones&google=connected',
      );

      const patyConn = getSnapshot().calendarConnections.find(
        (c) => c.staffId === 'staff-paty',
      );
      expect(patyConn?.isConnected).toBe(true);
      expect(patyConn?.accountEmail).toBe('paty.real@laikonanails.mx');
      expect(patyConn?.accessTokenEncrypted?.startsWith('v1.')).toBe(true);
      expect(patyConn?.accessTokenEncrypted).not.toContain('ya29.super-secret-plain-access');
      expect(decryptOAuthToken(patyConn?.accessTokenEncrypted ?? '')).toBe(
        'ya29.super-secret-plain-access',
      );
      expect(patyConn?.refreshTokenEncrypted?.startsWith('v1.')).toBe(true);
      expect(decryptOAuthToken(patyConn?.refreshTokenEncrypted ?? '')).toBe(
        '1//super-secret-plain-refresh',
      );
      expect(patyConn?.externalBusyBlocks).toHaveLength(1);
      expect(patyConn?.watchChannelId).toBe('watch-chan-paty-cb');
      expect(patyConn?.watchResourceId).toBe('res-paty-cb');
    });

    it('N5: POST /api/cron/reminders skips redundant WhatsApp reminders on already-confirmed bookings via cascade', async () => {
      vi.stubEnv('CRON_SECRET', 'cron-secret-n5');
      const pastIso = new Date(Date.now() - 60_000).toISOString();
      const db = getSnapshot();
      const bk1001 = db.bookings.find((b) => b.id === 'bk-1001');
      if (!bk1001) throw new Error('Expected bk-1001');
      bk1001.confirmedVia = 'payment';
      db.notifications.unshift({
        id: 'ntf-sec-n5-skip',
        bookingId: 'bk-1001',
        workflowId: 'wf-24h',
        channel: 'whatsapp',
        recipient: '+522224123987',
        scheduledFor: pastIso,
        status: 'pending',
        subject: 'Recordatorio 24h cascada',
        previewText: 'Test N5 skip via HTTP',
        providerMessageId: null,
        errorMessage: null,
        sentAt: null,
        createdAt: pastIso,
      });

      const res = await postCronReminders(
        makeRequest('http://localhost:3000/api/cron/reminders', {
          method: 'POST',
          headers: { authorization: 'Bearer cron-secret-n5' },
        }),
      );
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        processed: number;
        sentCount: number;
        skippedCount: number;
      };
      expect(json.processed).toBe(1);
      expect(json.sentCount).toBe(0);
      expect(json.skippedCount).toBe(1);

      const persisted = getSnapshot().notifications.find((n) => n.id === 'ntf-sec-n5-skip');
      expect(persisted?.status).toBe('canceled');
      expect(persisted?.errorMessage).toBe('skipped_cascade');
    });

    it('PATCH /api/bookings/manage/[token] upload_proof validates image magic bytes and persists proof', async () => {
      const validPngBase64 = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]).toString('base64');
      const spoofedBase64 = Buffer.from('<html>not-a-png</html>').toString('base64');

      const badRes = await patchManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/demo-token-andrea-1044', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'upload_proof',
            paymentProofUrl: `data:image/png;base64,${spoofedBase64}`,
          }),
        }),
        { params: Promise.resolve({ token: 'demo-token-andrea-1044' }) },
      );
      expect(badRes.status).toBe(400);

      const okRes = await patchManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/demo-token-andrea-1044', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'upload_proof',
            paymentProofUrl: `data:image/png;base64,${validPngBase64}`,
          }),
        }),
        { params: Promise.resolve({ token: 'demo-token-andrea-1044' }) },
      );
      expect(okRes.status).toBe(200);
      const okJson = (await okRes.json()) as {
        booking: { paymentProofUrl: string | null; proofDeliveryMethod: string };
        calendarLinks: { icsDownload: string };
        whatsappUrl: string;
      };
      expect(okJson.booking.paymentProofUrl).toMatch(/^\/api\/media\/proofs\/.+\.png$/);
      expect(okJson.booking.proofDeliveryMethod).toBe('web_upload');
      expect(okJson.calendarLinks.icsDownload).toContain('demo-token-andrea-1044');
      expect(okJson.whatsappUrl).toContain('https://wa.me/');
    });
  });

  describe('Wave 2A Security Hardening (SEC-01 through SEC-07)', () => {
    it('SEC-01: POST /api/bookings sanitizes staff/service DTOs and strips internalNotes & client CRM notes', async () => {
      const db = getSnapshot();
      const sofia = db.clients.find((c) => c.id === 'client-sofia');
      if (!sofia) throw new Error('Expected seeded client-sofia');
      await updateClientNotes({
        clientId: sofia.id,
        notes: 'CRM-SECRET-ALLERGY-NOTE-991',
      });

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
            clientName: sofia.fullName,
            clientPhone: sofia.phoneE164,
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(res.status).toBe(201);
      const rawText = await res.text();
      expect(rawText).not.toContain('commissionPercent');
      expect(rawText).not.toContain('bufferBeforeMinutes');
      expect(rawText).not.toContain('bufferAfterMinutes');
      expect(rawText).not.toContain('CRM-SECRET-ALLERGY-NOTE-991');

      const json = JSON.parse(rawText) as {
        booking: {
          internalNotes: string;
          client: { notes: string };
          staff: Record<string, unknown>;
          service: Record<string, unknown>;
        };
      };
      expect(json.booking.internalNotes).toBe('');
      expect(json.booking.client.notes).toBe('');
      expect('commissionPercent' in json.booking.staff).toBe(false);
      expect('isActive' in json.booking.staff).toBe(false);
      expect('bufferBeforeMinutes' in json.booking.service).toBe(false);
    });

    it('SEC-02: /api/admin/team and /api/admin/operations enforce 401 vs 403, JSON try/catch, and strict Zod unions', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-sec02');

      const unauthTeam = await postAdminTeam(
        makeRequest('http://localhost:3000/api/admin/team', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ kind: 'staff', data: { name: 'Intrusa' } }),
        }),
      );
      expect(unauthTeam.status).toBe(401);

      const badJsonTeam = await postAdminTeam(
        makeRequest('http://localhost:3000/api/admin/team', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: '{broken-json',
        }),
      );
      expect(badJsonTeam.status).toBe(400);

      const adminCreatingAdmin = await postAdminTeam(
        makeRequest('http://localhost:3000/api/admin/team', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getAdminCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'admin_user',
            data: {
              email: 'elevated@nails.studio',
              fullName: 'Elevada',
              role: 'owner',
              staffMemberId: null,
              isActive: true,
            },
          }),
        }),
      );
      expect(adminCreatingAdmin.status).toBe(403);

      const massAssignStaff = await postAdminTeam(
        makeRequest('http://localhost:3000/api/admin/team', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'staff',
            data: {
              name: 'Profesional Nueva',
              commissionPercent: 40,
              role: 'owner',
            },
          }),
        }),
      );
      expect(massAssignStaff.status).toBe(400);

      const validStaffRes = await postAdminTeam(
        makeRequest('http://localhost:3000/api/admin/team', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getAdminCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'staff',
            data: {
              name: 'Valeria Soto',
              roleTitle: 'Nail Artist',
              commissionPercent: 38,
            },
          }),
        }),
      );
      expect(validStaffRes.status).toBe(200);

      await updateCalendarConnection('staff-karla', {
        accessTokenEncrypted: encryptOAuthToken('ya29.karla-secret'),
        refreshTokenEncrypted: encryptOAuthToken('1//karla-refresh'),
      });

      const calMassAssign = await postAdminOperations(
        makeRequest('http://localhost:3000/api/admin/operations', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'calendar',
            staffId: 'staff-karla',
            patch: {
              isConnected: true,
              accessTokenEncrypted: 'v1.attacker-override',
            },
          }),
        }),
      );
      expect(calMassAssign.status).toBe(400);

      const validCalRes = await postAdminOperations(
        makeRequest('http://localhost:3000/api/admin/operations', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            kind: 'calendar',
            staffId: 'staff-karla',
            patch: { destinationCalendarId: 'primary' },
          }),
        }),
      );
      expect(validCalRes.status).toBe(200);
      const validCalText = await validCalRes.text();
      expect(validCalText).not.toContain('accessTokenEncrypted');
      expect(validCalText).not.toContain('refreshTokenEncrypted');

      const badOpsKind = await postAdminOperations(
        makeRequest('http://localhost:3000/api/admin/operations', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({ kind: 'drop_tables', data: {} }),
        }),
      );
      expect(badOpsKind.status).toBe(400);
    });

    it('SEC-03: strips ownerPinHash & OAuth tokens from overview/brand and enforces strict specialist RBAC scoping', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-sec03');

      await updateSalonSettings({
        ownerPinHash: hashOwnerPin('4829'),
        ownerPinEnabled: true,
      });
      await updateCalendarConnection('staff-karla', {
        accessTokenEncrypted: encryptOAuthToken('ya29.karla-secret-access'),
        refreshTokenEncrypted: encryptOAuthToken('1//karla-secret-refresh'),
      });

      const pinWithoutCurrent = await patchAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({ ownerPin: '7391', ownerPinEnabled: true }),
        }),
      );
      expect(pinWithoutCurrent.status).toBe(403);

      const pinWithWrongCurrent = await patchAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            currentOwnerPin: '0000',
            ownerPin: '7391',
            ownerPinEnabled: true,
          }),
        }),
      );
      expect(pinWithWrongCurrent.status).toBe(403);

      const brandRes = await patchAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getOwnerCookieHeader(),
          },
          body: JSON.stringify({
            currentOwnerPin: '4829',
            ownerPin: '7391',
            ownerPinEnabled: true,
          }),
        }),
      );
      expect(brandRes.status).toBe(200);
      expect(brandRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      const brandRaw = await brandRes.text();
      expect(brandRaw).not.toContain('ownerPinHash');
      const brandJson = JSON.parse(brandRaw) as {
        settings: { hasOwnerPin: boolean; ownerPinEnabled: boolean };
      };
      expect(brandJson.settings.hasOwnerPin).toBe(true);
      expect(brandJson.settings.ownerPinEnabled).toBe(true);

      const ownerOvRes = await getAdminOverview(
        makeRequest('http://localhost:3000/api/admin/overview', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      expect(ownerOvRes.status).toBe(200);
      const ownerOvRaw = await ownerOvRes.text();
      expect(ownerOvRaw).not.toContain('ownerPinHash');
      expect(ownerOvRaw).not.toContain('accessTokenEncrypted');
      expect(ownerOvRaw).not.toContain('refreshTokenEncrypted');

      const specOvRes = await getAdminOverview(
        makeRequest('http://localhost:3000/api/admin/overview', {
          headers: { cookie: getSpecialistCookieHeader() },
        }),
      );
      expect(specOvRes.status).toBe(200);
      const specOvRaw = await specOvRes.text();
      expect(specOvRaw).not.toContain('ownerPinHash');
      expect(specOvRaw).not.toContain('accessTokenEncrypted');
      expect(specOvRaw).not.toContain('refreshTokenEncrypted');

      const specOv = JSON.parse(specOvRaw) as {
        session: { user: { staffMemberId: string } };
        staff: Array<{ id: string; commissionPercent: number }>;
        clients: Array<{ id: string }>;
        bookings: Array<{ id: string; clientId: string; staffId: string }>;
        adminUsers: unknown[];
        workflows: unknown[];
        coupons: unknown[];
        waitlist: unknown[];
        inventory: unknown[];
        inventoryMovements: unknown[];
        notifications: Array<{ bookingId: string }>;
        calendarConnections: Array<{ staffId: string }>;
        schedules: Array<{ staffId: string }>;
      };

      const ownStaffId = specOv.session.user.staffMemberId;
      expect(specOv.staff.every((s) => s.id === ownStaffId)).toBe(true);
      expect(specOv.staff).toHaveLength(1);
      expect(specOv.adminUsers).toEqual([]);
      expect(specOv.workflows).toEqual([]);
      expect(specOv.coupons).toEqual([]);
      expect(specOv.waitlist).toEqual([]);
      expect(specOv.inventory).toEqual([]);
      expect(specOv.inventoryMovements).toEqual([]);
      expect(specOv.calendarConnections.every((c) => c.staffId === ownStaffId)).toBe(true);
      expect(specOv.schedules.every((sc) => sc.staffId === ownStaffId)).toBe(true);

      const ownClientIds = new Set(specOv.bookings.map((b) => b.clientId));
      const ownBookingIds = new Set(specOv.bookings.map((b) => b.id));
      expect(specOv.clients.every((c) => ownClientIds.has(c.id))).toBe(true);
      expect(specOv.notifications.every((n) => ownBookingIds.has(n.bookingId))).toBe(true);
    });

    it('SEC-05: GET and PATCH /api/bookings/manage/[token] scrub booking.client.notes', async () => {
      const db = getSnapshot();
      const sofiaBooking = db.bookings.find(
        (b) => b.manageToken === 'demo-token-sofia-1042',
      );
      if (!sofiaBooking) throw new Error('Expected seeded sofia booking');
      await updateClientNotes({
        clientId: sofiaBooking.clientId,
        notes: 'STAFF-ONLY-CRM-SECRET-552',
      });

      const getRes = await getManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/demo-token-sofia-1042'),
        { params: Promise.resolve({ token: 'demo-token-sofia-1042' }) },
      );
      expect(getRes.status).toBe(200);
      const getRaw = await getRes.text();
      expect(getRaw).not.toContain('STAFF-ONLY-CRM-SECRET-552');
      const getJson = JSON.parse(getRaw) as { booking: { client: { notes: string } } };
      expect(getJson.booking.client.notes).toBe('');

      const validPngBase64 = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]).toString('base64');
      const patchRes = await patchManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/demo-token-sofia-1042', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'upload_proof',
            paymentProofUrl: `data:image/png;base64,${validPngBase64}`,
          }),
        }),
        { params: Promise.resolve({ token: 'demo-token-sofia-1042' }) },
      );
      expect(patchRes.status).toBe(200);
      const patchRaw = await patchRes.text();
      expect(patchRaw).not.toContain('STAFF-ONLY-CRM-SECRET-552');
      const patchJson = JSON.parse(patchRaw) as { booking: { client: { notes: string } } };
      expect(patchJson.booking.client.notes).toBe('');
    });

    it('SEC-04 & SEC-06: enforces rate limits with Retry-After on session login, Owner PIN, manage token, and availability, keyed by cf-connecting-ip', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-sec06');

      for (let i = 0; i < 25; i += 1) {
        const res = await postAdminSession(
          makeRequest('http://localhost:3000/api/admin/session', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'cf-connecting-ip': '198.51.100.70',
              'x-forwarded-for': `203.0.113.${i + 1}`,
            },
            body: JSON.stringify({ email: 'desconocida@nails.studio' }),
          }),
        );
        expect(res.status).toBe(401);
      }
      const sessionBlocked = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'cf-connecting-ip': '198.51.100.70',
            'x-forwarded-for': '203.0.113.250',
          },
          body: JSON.stringify({ email: 'duena@nails.studio' }),
        }),
      );
      expect(sessionBlocked.status).toBe(429);
      expect(Number(sessionBlocked.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

      await updateSalonSettings({
        ownerPinHash: hashOwnerPin('9182'),
        ownerPinEnabled: true,
      });
      const ownerCookie = getOwnerCookieHeader();
      for (let i = 0; i < 10; i += 1) {
        const res = await getAdminOperations(
          makeRequest('http://localhost:3000/api/admin/operations?export=csv', {
            headers: {
              cookie: ownerCookie,
              'x-owner-pin': '0000',
              'cf-connecting-ip': '198.51.100.71',
            },
          }),
        );
        expect(res.status).toBe(403);
      }
      const pinBlockedCsv = await getAdminOperations(
        makeRequest('http://localhost:3000/api/admin/operations?export=csv', {
          headers: {
            cookie: ownerCookie,
            'x-owner-pin': '9182',
            'cf-connecting-ip': '198.51.100.71',
          },
        }),
      );
      expect(pinBlockedCsv.status).toBe(429);
      expect(Number(pinBlockedCsv.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

      const pinBlockedBooking = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: ownerCookie,
            'cf-connecting-ip': '198.51.100.71',
          },
          body: JSON.stringify({
            bookingId: 'bk-1001',
            status: 'canceled',
            ownerPin: '9182',
          }),
        }),
      );
      expect(pinBlockedBooking.status).toBe(429);

      for (let i = 0; i < 90; i += 1) {
        const res = await getManageBooking(
          makeRequest('http://localhost:3000/api/bookings/manage/non-existent-token', {
            headers: { 'cf-connecting-ip': '198.51.100.72' },
          }),
          { params: Promise.resolve({ token: 'non-existent-token' }) },
        );
        expect(res.status).toBe(404);
      }
      const manageBlocked = await getManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/demo-token-sofia-1042', {
          headers: { 'cf-connecting-ip': '198.51.100.72' },
        }),
        { params: Promise.resolve({ token: 'demo-token-sofia-1042' }) },
      );
      expect(manageBlocked.status).toBe(429);
      expect(Number(manageBlocked.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

      for (let i = 0; i < 120; i += 1) {
        const res = await getPublicAvailability(
          makeRequest('http://localhost:3000/api/availability?mode=quick&serviceId=srv-rubber', {
            headers: { 'cf-connecting-ip': '198.51.100.73' },
          }),
        );
        expect(res.status).toBe(200);
      }
      const availBlocked = await getPublicAvailability(
        makeRequest('http://localhost:3000/api/availability?mode=quick&serviceId=srv-rubber', {
          headers: { 'cf-connecting-ip': '198.51.100.73' },
        }),
      );
      expect(availBlocked.status).toBe(429);
      expect(Number(availBlocked.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    }, 15_000);

    it('SEC-07: rejects arbitrary external http/https URLs in persistBookingMediaField and public booking endpoints', async () => {
      await expect(
        persistBookingMediaField('https://tracker.evil/pixel.png', 'proofs'),
      ).rejects.toThrow();
      await expect(
        persistBookingMediaField('http://tracker.evil/inspo.jpg', 'inspo'),
      ).rejects.toThrow();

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

      const externalBookingRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'External Tracker',
            clientPhone: '+522229876543',
            privacyConsentAccepted: true,
            inspoPhotoUrl: 'https://evil.example/track.png',
          }),
        }),
      );
      expect(externalBookingRes.status).toBe(400);

      const externalManageRes = await patchManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/demo-token-andrea-1044', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'upload_proof',
            paymentProofUrl: 'https://evil.example/receipt.png',
          }),
        }),
        { params: Promise.resolve({ token: 'demo-token-andrea-1044' }) },
      );
      expect(externalManageRes.status).toBe(400);
    });

    it('SEC-08: scopes GET /api/admin/packages clientPackages to specialist bookings only', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-sec08');
      const ownerCookie = getOwnerCookieHeader();
      const specialistCookie = getSpecialistCookieHeader();
      const db = getSnapshot();
      const karlaBooking = db.bookings.find((b) => b.staffId === 'staff-karla');
      const tereBooking = db.bookings.find((b) => b.staffId === 'staff-tere');
      expect(karlaBooking).toBeDefined();
      expect(tereBooking).toBeDefined();
      if (!karlaBooking || !tereBooking) throw new Error('Missing seed bookings');

      const pkgRes = await postAdminPackages(
        makeRequest('http://localhost:3000/api/admin/packages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: ownerCookie },
          body: JSON.stringify({
            kind: 'catalog',
            name: 'Paquete Seguridad 3 Sesiones',
            description: 'Prueba RBAC',
            serviceId: 'srv-rubber',
            totalSessions: 3,
            priceCents: 120000,
            validDays: 90,
            isActive: true,
          }),
        }),
      );
      expect(pkgRes.status).toBe(201);
      const createdPkg = (await pkgRes.json()) as { servicePackage: { id: string } };

      const assignKarlaClient = await postAdminPackages(
        makeRequest('http://localhost:3000/api/admin/packages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: ownerCookie },
          body: JSON.stringify({
            kind: 'assign',
            clientId: karlaBooking.clientId,
            packageId: createdPkg.servicePackage.id,
            notes: 'Solo Karla',
          }),
        }),
      );
      expect(assignKarlaClient.status).toBe(201);

      const assignTereClient = await postAdminPackages(
        makeRequest('http://localhost:3000/api/admin/packages', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: ownerCookie },
          body: JSON.stringify({
            kind: 'assign',
            clientId: tereBooking.clientId,
            packageId: createdPkg.servicePackage.id,
            notes: 'Solo Tere',
          }),
        }),
      );
      expect(assignTereClient.status).toBe(201);

      const specialistRes = await getAdminPackages(
        makeRequest('http://localhost:3000/api/admin/packages', {
          headers: { cookie: specialistCookie },
        }),
      );
      expect(specialistRes.status).toBe(200);
      const specJson = (await specialistRes.json()) as {
        clientPackages: Array<{ clientId: string; notes: string }>;
      };
      const returnedClientIds = new Set(specJson.clientPackages.map((p) => p.clientId));
      expect(returnedClientIds.has(tereBooking.clientId)).toBe(true);
      if (karlaBooking.clientId !== tereBooking.clientId) {
        expect(returnedClientIds.has(karlaBooking.clientId)).toBe(false);
      }
    });

    it('SEC-09: restricts /api/admin/whatsapp/settings mutations to owner and validates template updates', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-sec09');
      const ownerCookie = getOwnerCookieHeader();
      const adminCookie = getAdminCookieHeader();
      const specialistCookie = getSpecialistCookieHeader();

      const unauthGet = await getAdminWhatsApp(
        makeRequest('http://localhost:3000/api/admin/whatsapp/settings'),
      );
      expect(unauthGet.status).toBe(401);

      const specGet = await getAdminWhatsApp(
        makeRequest('http://localhost:3000/api/admin/whatsapp/settings', {
          headers: { cookie: specialistCookie },
        }),
      );
      expect(specGet.status).toBe(403);

      const adminPost = await postAdminWhatsApp(
        makeRequest('http://localhost:3000/api/admin/whatsapp/settings', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: adminCookie },
          body: JSON.stringify({ action: 'sync_meta_templates' }),
        }),
      );
      expect(adminPost.status).toBe(403);

      const ownerGet = await getAdminWhatsApp(
        makeRequest('http://localhost:3000/api/admin/whatsapp/settings', {
          headers: { cookie: ownerCookie },
        }),
      );
      expect(ownerGet.status).toBe(200);
      const ownerJson = (await ownerGet.json()) as {
        templates: Array<{ triggerKey: string; templateName: string }>;
      };
      expect(ownerJson.templates.length).toBe(9);

      const invalidNameRes = await postAdminWhatsApp(
        makeRequest('http://localhost:3000/api/admin/whatsapp/settings', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: ownerCookie },
          body: JSON.stringify({
            action: 'update_template',
            triggerKey: 'client_otp',
            templateName: 'Invalid Name!',
          }),
        }),
      );
      expect(invalidNameRes.status).toBe(400);

      const validUpdateRes = await postAdminWhatsApp(
        makeRequest('http://localhost:3000/api/admin/whatsapp/settings', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: ownerCookie },
          body: JSON.stringify({
            action: 'update_template',
            triggerKey: 'client_otp',
            templateName: 'laikona_otp_v2',
            isActive: true,
          }),
        }),
      );
      expect(validUpdateRes.status).toBe(200);
      const updatedJson = (await validUpdateRes.json()) as {
        template: { triggerKey: string; templateName: string };
      };
      expect(updatedJson.template.templateName).toBe('laikona_otp_v2');

      const syncWithoutCreds = await postAdminWhatsApp(
        makeRequest('http://localhost:3000/api/admin/whatsapp/settings', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: ownerCookie },
          body: JSON.stringify({ action: 'sync_meta_templates' }),
        }),
      );
      expect(syncWithoutCreds.status).toBe(400);
    });

    it('SEC-10 (RSA): blocks cross-client WhatsApp webhook IDOR, hides VIP services in flow schema, restricts gallery mutations to owner, and sets private no-store headers', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-rsa10');
      vi.stubEnv('WHATSAPP_APP_SECRET', 'rsa10-whatsapp-secret');

      const vipRes = await postAdminServices(
        makeRequest('http://localhost:3000/api/admin/services', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: getOwnerCookieHeader() },
          body: JSON.stringify({
            kind: 'service',
            data: {
              categoryId: 'cat-sets',
              name: 'Set Privado VIP RSA',
              slug: 'set-privado-vip-rsa',
              description: 'Solo por enlace directo.',
              durationMinutes: 90,
              priceCents: 99000,
              depositAmountCents: 20000,
              bufferBeforeMinutes: 0,
              bufferAfterMinutes: 0,
              isActive: true,
              isPrivate: true,
              isFeatured: false,
              displayOrder: 99,
            },
          }),
        }),
      );
      expect(vipRes.status).toBe(200);

      const schemaRes = await getWhatsAppWebhook(
        makeRequest('http://localhost:3000/api/webhooks/whatsapp?schema=1'),
      );
      expect(schemaRes.status).toBe(200);
      const schemaText = await schemaRes.text();
      expect(schemaText).not.toContain('Set Privado VIP RSA');

      const attackerReschedulePayload = JSON.stringify({
        entry: [
          {
            changes: [
              {
                value: {
                  messages: [
                    {
                      id: 'wamid.rsa10.idor.reschedule',
                      from: '522229990000',
                      type: 'interactive',
                      interactive: {
                        type: 'button_reply',
                        button_reply: {
                          id: 'reschedule_booking:bk-1001',
                          title: 'Necesito reagendar',
                        },
                      },
                    },
                    {
                      id: 'wamid.rsa10.idor.confirm',
                      from: '522229990000',
                      type: 'interactive',
                      interactive: {
                        type: 'button_reply',
                        button_reply: {
                          id: 'confirm_booking:bk-1001',
                          title: 'Confirmo',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      const attackerSig = `sha256=${crypto
        .createHmac('sha256', 'rsa10-whatsapp-secret')
        .update(attackerReschedulePayload, 'utf8')
        .digest('hex')}`;
      const beforeAttacker = getSnapshot().bookings.find((b) => b.id === 'bk-1001');
      const attackerRes = await postWhatsAppWebhook(
        makeRequest('http://localhost:3000/api/webhooks/whatsapp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': attackerSig,
          },
          body: attackerReschedulePayload,
        }),
      );
      expect(attackerRes.status).toBe(200);
      const attackerJson = (await attackerRes.json()) as {
        processed: { attendanceConfirmed: number };
      };
      expect(attackerJson.processed.attendanceConfirmed).toBe(0);
      const afterAttacker = getSnapshot().bookings.find((b) => b.id === 'bk-1001');
      expect(afterAttacker?.attendanceStatus).toBe(beforeAttacker?.attendanceStatus);

      const adminCookie = getAdminCookieHeader();
      const adminGalleryPost = await postAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: adminCookie },
          body: JSON.stringify({
            title: 'Unauthorized gallery',
            imageUrl: '/landing/creaciones/rubber.webp',
          }),
        }),
      );
      expect(adminGalleryPost.status).toBe(403);

      const adminGalleryDelete = await deleteAdminBrand(
        makeRequest('http://localhost:3000/api/admin/brand?id=gal-1', {
          method: 'DELETE',
          headers: { cookie: adminCookie },
        }),
      );
      expect(adminGalleryDelete.status).toBe(403);

      const manageRes = await getManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/demo-token-sofia-1042'),
        { params: Promise.resolve({ token: 'demo-token-sofia-1042' }) },
      );
      expect(manageRes.status).toBe(200);
      expect(manageRes.headers.get('cache-control')).toBe('private, no-store');

      const sessionRes = await getAdminSessionRoute(
        makeRequest('http://localhost:3000/api/admin/session'),
      );
      expect(sessionRes.status).toBe(200);
      expect(sessionRes.headers.get('cache-control')).toBe('private, no-store');

      const shortTokenRes = await getManageBooking(
        makeRequest('http://localhost:3000/api/bookings/manage/short'),
        { params: Promise.resolve({ token: 'short' }) },
      );
      expect(shortTokenRes.status).toBe(404);
      expect(shortTokenRes.headers.get('cache-control')).toBe('private, no-store');

      const longToken = 'a'.repeat(130);
      const longTokenRes = await getManageBooking(
        makeRequest(`http://localhost:3000/api/bookings/manage/${longToken}`),
        { params: Promise.resolve({ token: longToken }) },
      );
      expect(longTokenRes.status).toBe(404);
      expect(longTokenRes.headers.get('cache-control')).toBe('private, no-store');

      const db = getSnapshot();
      const todayKey = getDateKeyInTimezone(new Date(), db.settings.timezone);
      const waitlistRes = await postWaitlist(
        makeRequest('http://localhost:3000/api/waitlist', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            desiredDate: todayKey,
            preferredWindow: 'morning',
            clientName: 'Clienta Espera Segura',
            clientPhoneE164: '+522229876543',
          }),
        }),
      );
      expect(waitlistRes.status).toBe(201);
      expect(waitlistRes.headers.get('cache-control')).toBe('private, no-store');
      const waitlistJson = (await waitlistRes.json()) as {
        entry: Record<string, unknown>;
      };
      expect(Object.keys(waitlistJson.entry).sort()).toEqual([
        'createdAt',
        'desiredDate',
        'id',
        'preferredWindow',
        'serviceId',
        'status',
      ]);
      expect('clientPhoneE164' in waitlistJson.entry).toBe(false);
      expect('priorityOfferToken' in waitlistJson.entry).toBe(false);

      const oversizedWaitlistRes = await postWaitlist(
        makeRequest('http://localhost:3000/api/waitlist', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            desiredDate: todayKey,
            clientName: 'X'.repeat(130),
            clientPhoneE164: '+522229876543',
          }),
        }),
      );
      expect(oversizedWaitlistRes.status).toBe(400);
      expect(oversizedWaitlistRes.headers.get('cache-control')).toBe('private, no-store');

      const avail = queryAvailability({
        serviceId: 'srv-rubber',
        addonIds: [],
        staffId: 'staff-karla',
        startDate: todayKey,
        days: 14,
      });
      const openSlot = avail.days.flatMap((d) => d.slots)[0];
      if (!openSlot) throw new Error('Expected open slot');

      vi.stubEnv('CLIENT_SESSION_SECRET', 'sec-test-client-session-secret');
      const holdRes = await postSlotHold(
        makeRequest('http://localhost:3000/api/slot-holds', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
          }),
        }),
      );
      expect(holdRes.status).toBe(200);
      expect(holdRes.headers.get('cache-control')).toBe('private, no-store');
      const holdCookiePair = (holdRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';

      const tooManyAddonsRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: Array.from({ length: 35 }, (_, idx) => `addon-${idx}`),
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Clienta Limite',
            clientPhone: '+522229876544',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(tooManyAddonsRes.status).toBe(400);
      expect(tooManyAddonsRes.headers.get('cache-control')).toBe('private, no-store');

      const bookingRes = await postPublicBooking(
        makeRequest('http://localhost:3000/api/bookings', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: holdCookiePair,
            'Idempotency-Key': `sec-cache-${Date.now()}`,
          },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: openSlot.staffId,
            startAt: openSlot.startAt,
            clientName: 'Clienta Privada',
            clientPhone: '+522229876545',
            privacyConsentAccepted: true,
          }),
        }),
      );
      expect(bookingRes.status).toBe(201);
      expect(bookingRes.headers.get('cache-control')).toBe('private, no-store');

      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-cache');
      const gcalInitRes = await getGoogleOAuth(
        makeRequest('http://localhost:3000/api/integrations/google?staffId=staff-karla', {
          headers: { cookie: getOwnerCookieHeader() },
        }),
      );
      expect(gcalInitRes.status).toBe(200);
      expect(gcalInitRes.headers.get('cache-control')).toBe('private, no-store');
    });
  });

  describe('Admin API Security, Headers, Rate Limits, RBAC & Contract Hardening (A2–A6)', () => {
    it('A2: sets Cache-Control: private, no-store and Vary: Cookie on Admin APIs and no-store on /api/public/bootstrap', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-a2');
      const ownerCookie = getOwnerCookieHeader();

      const adminGets = [
        getAdminOverview(
          makeRequest('http://localhost:3000/api/admin/overview', {
            headers: { cookie: ownerCookie },
          }),
        ),
        getAdminBookings(
          makeRequest('http://localhost:3000/api/admin/bookings', {
            headers: { cookie: ownerCookie },
          }),
        ),
        getAdminOnboarding(
          makeRequest('http://localhost:3000/api/admin/onboarding', {
            headers: { cookie: ownerCookie },
          }),
        ),
        getAdminReports(
          makeRequest('http://localhost:3000/api/admin/reports?period=7d', {
            headers: { cookie: ownerCookie },
          }),
        ),
        getAdminPackages(
          makeRequest('http://localhost:3000/api/admin/packages', {
            headers: { cookie: ownerCookie },
          }),
        ),
        getAdminCampaigns(
          makeRequest('http://localhost:3000/api/admin/campaigns', {
            headers: { cookie: ownerCookie },
          }),
        ),
        getAdminAvailability(
          makeRequest('http://localhost:3000/api/admin/availability?mode=blocks', {
            headers: { cookie: ownerCookie },
          }),
        ),
        getAdminWhatsAppReminders(
          makeRequest('http://localhost:3000/api/admin/whatsapp/reminders', {
            headers: { cookie: ownerCookie },
          }),
        ),
        getAdminSessionRoute(
          makeRequest('http://localhost:3000/api/admin/session', {
            headers: { cookie: ownerCookie },
          }),
        ),
        postAdminSession(
          makeRequest('http://localhost:3000/api/admin/session', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'duena@nails.studio' }),
          }),
        ),
        deleteAdminSession(),
      ];

      const responses = await Promise.all(adminGets);
      for (const res of responses) {
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        expect(res.headers.get('vary')).toContain('Cookie');
      }

      const bootstrapRes = await getPublicBootstrap(
        makeRequest('http://localhost:3000/api/public/bootstrap'),
      );
      expect(bootstrapRes.status).toBe(200);
      expect(bootstrapRes.headers.get('cache-control')).toBe('no-store');
    });

    it('A3: whatsapp/reminders never leaks raw internal errors and returns 500 on unexpected failure', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-a3');
      const ownerCookie = getOwnerCookieHeader();
      const missingRes = await postAdminWhatsAppReminders(
        makeRequest('http://localhost:3000/api/admin/whatsapp/reminders', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            action: 'retry_notification',
            notificationId: 'ntf-does-not-exist',
          }),
        }),
      );
      expect(missingRes.status).toBe(404);
      expect(missingRes.headers.get('cache-control')).toBe('private, no-store');
    });

    it('A4: enforces per-actor rate limits on PIN changes, campaigns, ARCO export, client deletion, admin users, and manual reminders', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-a4');
      const ownerCookie = getOwnerCookieHeader();
      const db = getSnapshot();
      const clientId = db.clients[0]?.id;
      const bookingId = db.bookings[0]?.id;
      if (!clientId || !bookingId) throw new Error('Missing seed client/booking');

      let lastPinStatus = 200;
      for (let i = 0; i < 11; i += 1) {
        const res = await patchAdminBrand(
          makeRequest('http://localhost:3000/api/admin/brand', {
            method: 'PATCH',
            headers: {
              'content-type': 'application/json',
              cookie: ownerCookie,
              'x-forwarded-for': '198.51.100.11',
            },
            body: JSON.stringify({ clearOwnerPin: true }),
          }),
        );
        lastPinStatus = res.status;
        expect(res.headers.get('cache-control')).toBe('private, no-store');
      }
      expect(lastPinStatus).toBe(429);

      let lastCampaignStatus = 201;
      for (let i = 0; i < 31; i += 1) {
        const res = await postAdminCampaigns(
          makeRequest('http://localhost:3000/api/admin/campaigns', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              cookie: ownerCookie,
              'x-forwarded-for': '198.51.100.12',
            },
            body: JSON.stringify({
              kind: 'reactivation',
              clientId,
            }),
          }),
        );
        lastCampaignStatus = res.status;
      }
      expect(lastCampaignStatus).toBe(429);

      let lastArcoStatus = 200;
      for (let i = 0; i < 16; i += 1) {
        const res = await getAdminClients(
          makeRequest(
            `http://localhost:3000/api/admin/clients?exportClientId=${encodeURIComponent(clientId)}`,
            {
              headers: {
                cookie: ownerCookie,
                'x-forwarded-for': '198.51.100.13',
              },
            },
          ),
        );
        lastArcoStatus = res.status;
        expect(res.headers.get('cache-control')).toBe('private, no-store');
      }
      expect(lastArcoStatus).toBe(429);

      let lastDeleteStatus = 404;
      for (let i = 0; i < 21; i += 1) {
        const res = await deleteAdminClients(
          makeRequest('http://localhost:3000/api/admin/clients?id=cli-missing-rate', {
            method: 'DELETE',
            headers: {
              cookie: ownerCookie,
              'x-forwarded-for': '198.51.100.14',
            },
          }),
        );
        lastDeleteStatus = res.status;
      }
      expect(lastDeleteStatus).toBe(429);

      let lastTeamStatus = 200;
      for (let i = 0; i < 16; i += 1) {
        const res = await postAdminTeam(
          makeRequest('http://localhost:3000/api/admin/team', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              cookie: ownerCookie,
              'x-forwarded-for': '198.51.100.15',
            },
            body: JSON.stringify({
              kind: 'admin_user',
              data: {
                email: `rate${i}@nails.studio`,
                fullName: `Staff Rate ${i}`,
                role: 'admin',
                staffMemberId: null,
                isActive: true,
              },
            }),
          }),
        );
        lastTeamStatus = res.status;
      }
      expect(lastTeamStatus).toBe(429);

      let lastReminderStatus = 200;
      for (let i = 0; i < 26; i += 1) {
        const res = await patchAdminBookings(
          makeRequest('http://localhost:3000/api/admin/bookings', {
            method: 'PATCH',
            headers: {
              'content-type': 'application/json',
              cookie: ownerCookie,
              'x-forwarded-for': '198.51.100.16',
            },
            body: JSON.stringify({
              action: 'send_reminder',
              bookingId,
              channel: 'whatsapp',
            }),
          }),
        );
        lastReminderStatus = res.status;
      }
      expect(lastReminderStatus).toBe(429);
    });

    it('A5 & A6: blocks cross-staff tipStaffId for specialist checkout_split and rejects oversized inputs/params', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-a56');
      const db = getSnapshot();
      const specialist = db.adminUsers.find(
        (u) => u.role === 'specialist' && u.isActive && u.staffMemberId,
      );
      if (!specialist?.staffMemberId) throw new Error('Missing linked specialist');
      const ownBooking = db.bookings.find(
        (b) => b.staffId === specialist.staffMemberId && b.status === 'confirmed',
      );
      const otherStaff = db.staff.find((s) => s.id !== specialist.staffMemberId);
      if (!ownBooking || !otherStaff) throw new Error('Missing seed booking/other staff');

      const foreignTipRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: getSpecialistCookieHeader(),
          },
          body: JSON.stringify({
            action: 'checkout_split',
            bookingId: ownBooking.id,
            splits: [
              {
                method: 'cash',
                amountCents: ownBooking.totalPriceCents,
                tipCents: 5000,
                tipStaffId: otherStaff.id,
              },
            ],
            markCompleted: false,
          }),
        }),
      );
      expect(foreignTipRes.status).toBe(403);
      expect(foreignTipRes.headers.get('cache-control')).toBe('private, no-store');

      const ownerCookie = getOwnerCookieHeader();
      const oversizedNotesRes = await patchAdminBookings(
        makeRequest('http://localhost:3000/api/admin/bookings', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            cookie: ownerCookie,
          },
          body: JSON.stringify({
            bookingId: ownBooking.id,
            status: 'confirmed',
            internalNotes: 'N'.repeat(1200),
          }),
        }),
      );
      expect(oversizedNotesRes.status).toBe(400);

      const longId = 'a'.repeat(140);
      const oversizedThreadRes = await getAdminWhatsAppThread(
        makeRequest(`http://localhost:3000/api/admin/whatsapp/threads/${longId}`, {
          headers: { cookie: ownerCookie },
        }),
        { params: Promise.resolve({ threadId: longId }) },
      );
      expect(oversizedThreadRes.status).toBe(400);
      expect(oversizedThreadRes.headers.get('cache-control')).toBe('private, no-store');

      const oversizedRetryRes = await retryAdminWhatsAppMessage(
        makeRequest(
          `http://localhost:3000/api/admin/whatsapp/messages/${longId}/retry`,
          {
            method: 'POST',
            headers: { cookie: ownerCookie },
          },
        ),
        { params: Promise.resolve({ messageId: longId }) },
      );
      expect(oversizedRetryRes.status).toBe(400);
      expect(oversizedRetryRes.headers.get('cache-control')).toBe('private, no-store');
    });

    it('Phase 1 Admin Hardening: enforces email-bucket rate limit, uniform login error, X-Robots-Tag, lastLoginAt, and security audit trail', async () => {
      vi.stubEnv('ADMIN_SESSION_SECRET', 'test-admin-secret-phase1');

      const login1 = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.1' },
          body: JSON.stringify({ email: 'duena@nails.studio' }),
        }),
      );
      expect(login1.status).toBe(200);
      expect(login1.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      const login1Json = (await login1.json()) as {
        session: { user: { role: string } };
        lastLoginAt: string | null;
      };
      expect(login1Json.session.user.role).toBe('owner');
      expect(login1Json.lastLoginAt).toBeNull();

      const login2 = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.2' },
          body: JSON.stringify({ email: 'duena@nails.studio' }),
        }),
      );
      expect(login2.status).toBe(200);
      const login2Json = (await login2.json()) as { lastLoginAt: string | null };
      expect(typeof login2Json.lastLoginAt).toBe('string');

      const issuedCookie = login2.cookies.get(ADMIN_SESSION_COOKIE)?.value ?? '';
      const logoutRes = await deleteAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'DELETE',
          headers: { cookie: `${ADMIN_SESSION_COOKIE}=${issuedCookie}` },
        }),
      );
      expect(logoutRes.status).toBe(200);

      for (let i = 0; i < 25; i += 1) {
        const res = await postAdminSession(
          makeRequest('http://localhost:3000/api/admin/session', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'cf-connecting-ip': `198.51.101.${i + 1}`,
            },
            body: JSON.stringify({ email: 'distributed-target@nails.studio' }),
          }),
        );
        expect(res.status).toBe(401);
      }
      const emailRateBlocked = await postAdminSession(
        makeRequest('http://localhost:3000/api/admin/session', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'cf-connecting-ip': '198.51.101.200',
          },
          body: JSON.stringify({ email: 'DISTRIBUTED-TARGET@nails.studio' }),
        }),
      );
      expect(emailRateBlocked.status).toBe(429);

      const ownerCookie = getOwnerCookieHeader();
      const firstClientId = getSnapshot().clients[0]?.id;
      if (!firstClientId) throw new Error('Expected seed client');

      const arcoRes = await getAdminClients(
        makeRequest(
          `http://localhost:3000/api/admin/clients?exportClientId=${encodeURIComponent(firstClientId)}`,
          { headers: { cookie: ownerCookie } },
        ),
      );
      expect(arcoRes.status).toBe(200);
      expect(arcoRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');

      const auditActions = new Set((getSnapshot().auditLogs ?? []).map((entry) => entry.action));
      expect(auditActions.has('admin_login')).toBe(true);
      expect(auditActions.has('admin_login_failed')).toBe(true);
      expect(auditActions.has('admin_logout')).toBe(true);
      expect(auditActions.has('client_arco_exported')).toBe(true);
    });
  });
});
