import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getAdminBookings } from '@/app/api/admin/bookings/route';
import { GET as getAdminOverview } from '@/app/api/admin/overview/route';
import { GET as getAdminReports } from '@/app/api/admin/reports/route';
import { POST as postAdminSession } from '@/app/api/admin/session/route';
import { PATCH as patchManageBooking } from '@/app/api/bookings/manage/[token]/route';
import { POST as postPublicBooking } from '@/app/api/bookings/route';
import { POST as postSlotHold } from '@/app/api/slot-holds/route';
import { POST as postWaitlist } from '@/app/api/waitlist/route';
import { ADMIN_SESSION_COOKIE } from '@/lib/auth/admin-session';
import { CLIENT_SESSION_COOKIE } from '@/lib/auth/client-session';
import { getDateKeyInTimezone } from '@/lib/format';
import { getSnapshot, queryAvailability } from '@/lib/repositories/db';
import { resetRateLimiterForTests } from '@/lib/security/rate-limit';

const ONE_PIXEL_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2d8AAAAASUVORK5CYII=';

interface SlotCandidate {
  date: string;
  staffId: string;
  startAt: string;
}

function makeRequest(url: string, init?: RequestInit): NextRequest {
  return new NextRequest(url, init as ConstructorParameters<typeof NextRequest>[1]);
}

function collectFutureSlots(
  days: ReturnType<typeof queryAvailability>['days'],
  minMs: number,
): Map<string, SlotCandidate[]> {
  const byStaff = new Map<string, SlotCandidate[]>();
  for (const day of days) {
    for (const slot of day.slots) {
      if (Date.parse(slot.startAt) < minMs) continue;
      for (const staffId of slot.availableStaffIds) {
        const list = byStaff.get(staffId) ?? [];
        list.push({ date: day.date, staffId, startAt: slot.startAt });
        byStaff.set(staffId, list);
      }
    }
  }
  return byStaff;
}

function getClientCookieHeader(res: Response): string {
  const token =
    res.headers
      .getSetCookie?.()
      .find((entry) => entry.startsWith(`${CLIENT_SESSION_COOKIE}=`))
      ?.split(';')[0] ??
    res.headers
      .get('set-cookie')
      ?.split(';')
      .find((entry) => entry.trim().startsWith(`${CLIENT_SESSION_COOKIE}=`))
      ?.trim();
  return token ?? '';
}

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

describe('Five simultaneous users concurrency and salon Wi-Fi rate limits', () => {
  let tempUploadsDir = '';
  let tempDbPath = '';

  beforeEach(async () => {
    vi.stubEnv('CLIENT_SESSION_SECRET', 'test-five-users-client-secret');
    vi.stubEnv('ADMIN_SESSION_SECRET', 'test-five-users-admin-secret');
    tempUploadsDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'nails-five-users-media-'));
    tempDbPath = path.join(
      os.tmpdir(),
      `nails-five-users-db-${process.pid}-${crypto.randomUUID()}.json`,
    );
    vi.stubEnv('NAILS_DEMO_UPLOADS_DIR', tempUploadsDir);
    vi.stubEnv('NAILS_DEMO_DB_PATH', tempDbPath);
    globalThis.nailsDbCache = undefined;
    globalThis.nailsDbCachePath = undefined;
    resetRateLimiterForTests();
  });

  afterEach(async () => {
    globalThis.nailsDbCache = undefined;
    globalThis.nailsDbCachePath = undefined;
    vi.unstubAllEnvs();
    if (tempUploadsDir) {
      await fsp.rm(tempUploadsDir, { recursive: true, force: true });
    }
    if (tempDbPath && fs.existsSync(tempDbPath)) {
      fs.unlinkSync(tempDbPath);
    }
  });

  it('allows only 1 of 5 concurrent slot-holds on the same slot, blocks 4 intruders, and lets winner convert', async () => {
    const db = getSnapshot();
    const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
    const avail = queryAvailability({
      serviceId: 'srv-rubber',
      addonIds: [],
      staffId: 'staff-karla',
      startDate: today,
      days: 14,
    });
    const target = collectFutureSlots(avail.days, Date.now() + 48 * 3_600_000).get('staff-karla')?.[0];
    if (!target) throw new Error('Expected available future slot for staff-karla');

    const holdResponses = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        postSlotHold(
          makeRequest('http://localhost:3000/api/slot-holds', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': `198.51.100.${10 + idx}`,
            },
            body: JSON.stringify({
              serviceId: 'srv-rubber',
              addonIds: [],
              staffId: target.staffId,
              startAt: target.startAt,
            }),
          }),
        ),
      ),
    );

    expect(holdResponses.every((res) => res.status !== 500)).toBe(true);
    const holdPayloads = await Promise.all(
      holdResponses.map(async (res) => ({
        status: res.status,
        cookie: getClientCookieHeader(res),
        body: await readJson<{
          holdId?: string;
          code?: string;
          error?: string;
          suggestedSlots?: Array<{ startAt: string }>;
        }>(res),
      })),
    );

    const winners = holdPayloads.filter((entry) => entry.status === 200);
    const losers = holdPayloads.filter((entry) => entry.status === 409);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(4);
    expect(winners[0]?.body.holdId).toBeTruthy();
    expect(winners[0]?.cookie).toContain(`${CLIENT_SESSION_COOKIE}=`);
    expect(getSnapshot().slotHolds.filter((hold) => hold.startAt === target.startAt)).toHaveLength(1);

    for (const loser of losers) {
      expect(loser.body.code).toBe('SLOT_TAKEN');
      expect(loser.body.error).toMatch(/apartado|ocupado/i);
      expect((loser.body.suggestedSlots ?? []).length).toBeGreaterThan(0);
    }

    const intruderResponses = await Promise.all(
      losers.map((loser, idx) =>
        postPublicBooking(
          makeRequest('http://localhost:3000/api/bookings', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': `198.51.100.${20 + idx}`,
              'idempotency-key': `intruder-${idx}-${crypto.randomUUID()}`,
              ...(loser.cookie ? { cookie: loser.cookie } : {}),
            },
            body: JSON.stringify({
              serviceId: 'srv-rubber',
              addonIds: [],
              staffId: target.staffId,
              startAt: target.startAt,
              clientName: `Intrusa ${idx}`,
              clientPhone: `+52222960010${idx}`,
              privacyConsentAccepted: true,
            }),
          }),
        ),
      ),
    );

    for (const intruderRes of intruderResponses) {
      expect(intruderRes.status).toBe(409);
      const payload = await readJson<{ code?: string; suggestedSlots?: unknown[] }>(intruderRes);
      expect(payload.code).toBe('SLOT_TAKEN');
      expect(Array.isArray(payload.suggestedSlots)).toBe(true);
    }

    const convertRes = await postPublicBooking(
      makeRequest('http://localhost:3000/api/bookings', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.10',
          'idempotency-key': `winner-${crypto.randomUUID()}`,
          cookie: winners[0]!.cookie,
        },
        body: JSON.stringify({
          serviceId: 'srv-rubber',
          addonIds: [],
          staffId: target.staffId,
          startAt: target.startAt,
          clientName: 'Ganadora Hold',
          clientPhone: '+522229600199',
          holdId: winners[0]!.body.holdId,
          privacyConsentAccepted: true,
        }),
      }),
    );
    expect(convertRes.status).toBe(201);
    const converted = await readJson<{ booking: { bookingCode: string; manageToken: string } }>(convertRes);
    expect(converted.booking.bookingCode).toMatch(/^NL-[A-Z0-9]{6}$/);
    expect(converted.booking.manageToken.length).toBeGreaterThan(8);
  });

  it('allows only 1 of 5 concurrent bookings without prior hold and rolls waitlist priority offer over on cancel', async () => {
    const db = getSnapshot();
    const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
    const avail = queryAvailability({
      serviceId: 'srv-rubber',
      addonIds: [],
      staffId: 'staff-paty',
      startDate: today,
      days: 14,
    });
    const target = collectFutureSlots(avail.days, Date.now() + 48 * 3_600_000).get('staff-paty')?.[0];
    if (!target) throw new Error('Expected available future slot for staff-paty');

    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        postPublicBooking(
          makeRequest('http://localhost:3000/api/bookings', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': `198.51.100.${30 + idx}`,
              'idempotency-key': `direct-${idx}-${crypto.randomUUID()}`,
            },
            body: JSON.stringify({
              serviceId: 'srv-rubber',
              addonIds: [],
              staffId: target.staffId,
              startAt: target.startAt,
              clientName: `Clienta Directa ${idx}`,
              clientPhone: `+52222960020${idx}`,
              privacyConsentAccepted: true,
            }),
          }),
        ),
      ),
    );

    expect(responses.every((res) => res.status !== 500)).toBe(true);
    const payloads = await Promise.all(
      responses.map(async (res) => ({
        status: res.status,
        body: await readJson<{
          code?: string;
          error?: string;
          suggestedSlots?: Array<{ startAt: string }>;
          booking?: { bookingCode: string; manageToken: string };
        }>(res),
      })),
    );
    const winners = payloads.filter((entry) => entry.status === 201);
    const losers = payloads.filter((entry) => entry.status === 409);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(4);
    for (const loser of losers) {
      expect(loser.body.code).toBe('SLOT_TAKEN');
      expect((loser.body.suggestedSlots ?? []).length).toBeGreaterThan(0);
    }

    for (let idx = 0; idx < 2; idx += 1) {
      const wlRes = await postWaitlist(
        makeRequest('http://localhost:3000/api/waitlist', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': `198.51.100.${40 + idx}`,
          },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            preferredStaffId: target.staffId,
            desiredDate: target.date,
            preferredWindow: 'any',
            clientName: `Espera ${idx}`,
            clientPhoneE164: `+52222960030${idx}`,
          }),
        }),
      );
      expect(wlRes.status).toBe(201);
    }

    const cancelWinnerRes = await patchManageBooking(
      makeRequest(`http://localhost:3000/api/bookings/manage/${winners[0]!.body.booking!.manageToken}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.30',
        },
        body: JSON.stringify({ action: 'cancel', reason: 'Liberar horario a lista de espera' }),
      }),
      { params: Promise.resolve({ token: winners[0]!.body.booking!.manageToken }) },
    );
    expect(cancelWinnerRes.status).toBe(200);

    const afterCancel1 = getSnapshot();
    const wl1 = afterCancel1.waitlist.find((entry) => entry.clientName === 'Espera 0');
    const wl2 = afterCancel1.waitlist.find((entry) => entry.clientName === 'Espera 1');
    expect(wl1?.status).toBe('notified');
    expect(wl1?.priorityOfferToken).toBeTruthy();
    expect(wl2?.status).toBe('waiting');

    const wl1HoldRes = await postSlotHold(
      makeRequest('http://localhost:3000/api/slot-holds', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.40',
        },
        body: JSON.stringify({
          serviceId: 'srv-rubber',
          addonIds: [],
          staffId: target.staffId,
          startAt: target.startAt,
          waitlistOfferToken: wl1!.priorityOfferToken,
        }),
      }),
    );
    expect(wl1HoldRes.status).toBe(200);
    const wl1Cookie = getClientCookieHeader(wl1HoldRes);
    const wl1Hold = await readJson<{ holdId: string }>(wl1HoldRes);

    const wl1BookRes = await postPublicBooking(
      makeRequest('http://localhost:3000/api/bookings', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.40',
          'idempotency-key': `wl1-${crypto.randomUUID()}`,
          cookie: wl1Cookie,
        },
        body: JSON.stringify({
          serviceId: 'srv-rubber',
          addonIds: [],
          staffId: target.staffId,
          startAt: target.startAt,
          clientName: 'Espera 0',
          clientPhone: '+522229600300',
          holdId: wl1Hold.holdId,
          waitlistOfferToken: wl1!.priorityOfferToken,
          privacyConsentAccepted: true,
        }),
      }),
    );
    expect(wl1BookRes.status).toBe(201);
    const wl1Booked = await readJson<{ booking: { manageToken: string } }>(wl1BookRes);

    const cancelWl1Res = await patchManageBooking(
      makeRequest(`http://localhost:3000/api/bookings/manage/${wl1Booked.booking.manageToken}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.40',
        },
        body: JSON.stringify({ action: 'cancel', reason: 'Rollover a segunda clienta' }),
      }),
      { params: Promise.resolve({ token: wl1Booked.booking.manageToken }) },
    );
    expect(cancelWl1Res.status).toBe(200);

    const wl2AfterRollover = getSnapshot().waitlist.find((entry) => entry.clientName === 'Espera 1');
    expect(wl2AfterRollover?.status).toBe('notified');
    expect(wl2AfterRollover?.priorityOfferToken).toBeTruthy();
  });

  it('commits 5 concurrent holds and bookings across different slots with extras, addons, coupon, proof, and UTM into admin views', async () => {
    const db = getSnapshot();
    const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
    const minMs = Date.now() + 48 * 3_600_000;
    const baseAvail = queryAvailability({
      serviceId: 'srv-rubber',
      addonIds: ['addon-chrome'],
      startDate: today,
      days: 21,
    });
    const comboAvail = queryAvailability({
      serviceId: 'srv-rubber',
      extraServiceIds: ['srv-retiro'],
      addonIds: ['addon-chrome'],
      startDate: today,
      days: 21,
    });
    const baseByStaff = collectFutureSlots(baseAvail.days, minMs);
    const comboByStaff = collectFutureSlots(comboAvail.days, minMs);

    const usedStaffDays = new Set<string>();
    const pickDistinctDay = (candidates: SlotCandidate[]): SlotCandidate => {
      const slot = candidates.find((candidate) => !usedStaffDays.has(`${candidate.staffId}:${candidate.date}`));
      if (!slot) throw new Error('Expected free distinct day slot');
      usedStaffDays.add(`${slot.staffId}:${slot.date}`);
      return slot;
    };

    const chosenSlots = [
      pickDistinctDay(comboByStaff.get('staff-karla') ?? []),
      pickDistinctDay(baseByStaff.get('staff-karla') ?? []),
      pickDistinctDay(baseByStaff.get('staff-paty') ?? []),
      pickDistinctDay(baseByStaff.get('staff-tere') ?? []),
      pickDistinctDay(comboByStaff.get('staff-tere') ?? []),
    ];

    const holdResponses = await Promise.all(
      chosenSlots.map((slot, idx) =>
        postSlotHold(
          makeRequest('http://localhost:3000/api/slot-holds', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': `198.51.100.${60 + idx}`,
            },
            body: JSON.stringify({
              serviceId: 'srv-rubber',
              extraServiceIds: idx === 0 || idx === 4 ? ['srv-retiro'] : [],
              addonIds: ['addon-chrome'],
              staffId: slot.staffId,
              startAt: slot.startAt,
            }),
          }),
        ),
      ),
    );

    for (const res of holdResponses) {
      expect(res.status).toBe(200);
    }
    const holdResults = await Promise.all(
      holdResponses.map(async (res) => ({
        cookie: getClientCookieHeader(res),
        body: await readJson<{ holdId: string }>(res),
      })),
    );

    const bookingResponses = await Promise.all(
      chosenSlots.map((slot, idx) =>
        postPublicBooking(
          makeRequest('http://localhost:3000/api/bookings', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-forwarded-for': `198.51.100.${60 + idx}`,
              'idempotency-key': `multi-${idx}-${crypto.randomUUID()}`,
              cookie: holdResults[idx]!.cookie,
            },
            body: JSON.stringify({
              serviceId: 'srv-rubber',
              extraServiceIds: idx === 0 || idx === 4 ? ['srv-retiro'] : [],
              addonIds: ['addon-chrome'],
              staffId: slot.staffId,
              startAt: slot.startAt,
              clientName: `Clienta Multi ${idx}`,
              clientPhone: `+52222960040${idx}`,
              couponCode: 'BIENVENIDA10',
              holdId: holdResults[idx]!.body.holdId,
              proofDeliveryMethod: idx % 2 === 0 ? 'instagram_dm' : 'web_upload',
              ...(idx % 2 === 1 ? { paymentProofUrl: ONE_PIXEL_PNG_DATA_URL } : {}),
              utmSource: idx % 2 === 0 ? 'ig_bio' : 'qr_mostrador',
              utmMedium: idx % 2 === 0 ? 'links' : 'qr',
              utmCampaign: 'five_user_suite',
              privacyConsentAccepted: true,
            }),
          }),
        ),
      ),
    );

    const codes = new Set<string>();
    const tokens = new Set<string>();
    for (const res of bookingResponses) {
      expect(res.status).toBe(201);
      const data = await readJson<{
        booking: { bookingCode: string; manageToken: string; discountCents: number };
      }>(res);
      expect(data.booking.bookingCode).toMatch(/^NL-[A-Z0-9]{6}$/);
      expect(data.booking.discountCents).toBeGreaterThan(0);
      codes.add(data.booking.bookingCode);
      tokens.add(data.booking.manageToken);
    }
    expect(codes.size).toBe(5);
    expect(tokens.size).toBe(5);

    const adminLoginRes = await postAdminSession(
      makeRequest('http://localhost:3000/api/admin/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'duena@nails.studio' }),
      }),
    );
    expect(adminLoginRes.status).toBe(200);
    const adminCookieValue = adminLoginRes.cookies.get(ADMIN_SESSION_COOKIE)?.value ?? '';
    const adminHeaders = { cookie: `${ADMIN_SESSION_COOKIE}=${adminCookieValue}` };

    const [overviewRes, bookingsRes, reportsRes] = await Promise.all([
      getAdminOverview(makeRequest('http://localhost:3000/api/admin/overview', { headers: adminHeaders })),
      getAdminBookings(makeRequest('http://localhost:3000/api/admin/bookings', { headers: adminHeaders })),
      getAdminReports(
        makeRequest('http://localhost:3000/api/admin/reports?period=all', { headers: adminHeaders }),
      ),
    ]);
    expect(overviewRes.status).toBe(200);
    expect(bookingsRes.status).toBe(200);
    expect(reportsRes.status).toBe(200);

    const overviewData = await readJson<{ bookings: Array<{ bookingCode: string }> }>(overviewRes);
    const bookingsData = await readJson<{ bookings: Array<{ bookingCode: string }> }>(bookingsRes);
    const reportsData = await readJson<{
      acquisitionChannels: Array<{ channel: string; bookingsCount: number }>;
    }>(reportsRes);

    for (const code of codes) {
      expect(overviewData.bookings.some((item) => item.bookingCode === code)).toBe(true);
      expect(bookingsData.bookings.some((item) => item.bookingCode === code)).toBe(true);
    }
    const igBio = reportsData.acquisitionChannels.find((row) => row.channel === 'ig_bio');
    const qrSalon = reportsData.acquisitionChannels.find((row) => row.channel === 'qr_salon');
    expect(igBio?.bookingsCount).toBeGreaterThanOrEqual(3);
    expect(qrSalon?.bookingsCount).toBeGreaterThanOrEqual(2);
  });

  it('allows 5 simultaneous clients on one shared salon Wi-Fi IP without 429 while throttling single-session floods', async () => {
    const db = getSnapshot();
    const today = getDateKeyInTimezone(new Date(), db.settings.timezone);
    const avail = queryAvailability({
      serviceId: 'srv-rubber',
      addonIds: [],
      staffId: 'staff-karla',
      startDate: today,
      days: 14,
    });
    const slots = collectFutureSlots(avail.days, Date.now() + 48 * 3_600_000).get('staff-karla') ?? [];
    if (slots.length < 2) throw new Error('Expected at least 2 future slots for rate-limit check');

    const sharedIp = '198.51.100.210';
    const sessionCookies = ['', '', '', '', ''];
    for (let round = 0; round < 5; round += 1) {
      const roundRes = await Promise.all(
        Array.from({ length: 5 }, (_, idx) =>
          postSlotHold(
            makeRequest('http://localhost:3000/api/slot-holds', {
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                'x-forwarded-for': sharedIp,
                ...(sessionCookies[idx] ? { cookie: sessionCookies[idx] } : {}),
              },
              body: JSON.stringify({
                serviceId: 'srv-rubber',
                addonIds: [],
                staffId: slots[0]!.staffId,
                startAt: slots[0]!.startAt,
              }),
            }),
          ),
        ),
      );
      for (let idx = 0; idx < 5; idx += 1) {
        const res = roundRes[idx]!;
        expect(res.status).not.toBe(429);
        const cookie = getClientCookieHeader(res);
        if (cookie) sessionCookies[idx] = cookie;
      }
    }

    const firstAbuserRes = await postSlotHold(
      makeRequest('http://localhost:3000/api/slot-holds', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.211',
        },
        body: JSON.stringify({
          serviceId: 'srv-rubber',
          addonIds: [],
          staffId: slots[1]!.staffId,
          startAt: slots[1]!.startAt,
        }),
      }),
    );
    expect(firstAbuserRes.status).toBe(200);
    const abuserCookie = getClientCookieHeader(firstAbuserRes);

    let lastStatus = firstAbuserRes.status;
    let lastCode: string | undefined;
    for (let i = 0; i < 21; i += 1) {
      const res = await postSlotHold(
        makeRequest('http://localhost:3000/api/slot-holds', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-forwarded-for': '198.51.100.211',
            cookie: abuserCookie,
          },
          body: JSON.stringify({
            serviceId: 'srv-rubber',
            addonIds: [],
            staffId: slots[1]!.staffId,
            startAt: slots[1]!.startAt,
          }),
        }),
      );
      lastStatus = res.status;
      if (i < 20) {
        expect(res.status).toBe(200);
      } else {
        const payload = await readJson<{ code?: string }>(res);
        lastCode = payload.code;
      }
    }
    expect(lastStatus).toBe(429);
    expect(lastCode).toBe('RATE_LIMITED');
  });
});
