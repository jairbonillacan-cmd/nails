import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_SESSION_COOKIE, createAdminSessionToken } from '@/lib/auth/admin-session';
import type { BookingActivityResponseDTO } from '@/lib/booking/activity';
import * as dbModule from '@/lib/repositories/db';
import type { AdminRole, AdminUser } from '@/lib/types';
import { GET as getBookingActivity } from './route';

const TEMP_DB_PATH = path.join(
  os.tmpdir(),
  `nails-booking-activity-test-${process.pid}-${crypto.randomUUID()}.json`,
);

let originalDbPathEnv: string | undefined;

function userFor(role: AdminRole): AdminUser {
  const user = dbModule
    .getSnapshot()
    .adminUsers.find((u) => u.role === role && u.isActive && (role !== 'specialist' || u.staffMemberId));
  if (!user) throw new Error(`Missing seed user ${role}`);
  return user;
}

function cookieFor(user: AdminUser): string {
  const token = createAdminSessionToken(user);
  if (!token) throw new Error('Expected signed token');
  return `${ADMIN_SESSION_COOKIE}=${token}`;
}

function request(query: string, cookie?: string): NextRequest {
  return new NextRequest(`http://localhost:3000/api/admin/bookings/activity${query}`, {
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
  originalDbPathEnv = process.env.NAILS_DEMO_DB_PATH;
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
});

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv('ADMIN_SESSION_SECRET', 'test-booking-activity-secret');
  process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
  resetIsolatedDb();
});

afterAll(() => {
  resetIsolatedDb();
  vi.unstubAllEnvs();
  if (originalDbPathEnv === undefined) delete process.env.NAILS_DEMO_DB_PATH;
  else process.env.NAILS_DEMO_DB_PATH = originalDbPathEnv;
});

describe('GET /api/admin/bookings/activity', () => {
  it('rejects anonymous requests and a missing booking id', async () => {
    const anonymous = await getBookingActivity(request('?bookingId=x'));
    expect(anonymous.status).toBe(401);

    const missing = await getBookingActivity(request('', cookieFor(userFor('owner'))));
    expect(missing.status).toBe(400);
  });

  it('returns only this booking notifications plus its audit history for the owner, without actor emails', async () => {
    const owner = userFor('owner');
    const booking = dbModule.getSnapshot().bookings[0];
    if (!booking) throw new Error('Missing seed booking');
    await dbModule.recordAuditEvent({
      actor: { id: owner.id, email: owner.email, role: owner.role },
      action: 'booking_rescheduled',
      entityType: 'booking',
      entityId: booking.id,
      metadata: { reason: 'Prueba' },
    });

    const res = await getBookingActivity(
      request(`?bookingId=${encodeURIComponent(booking.id)}`, cookieFor(owner)),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = (await res.json()) as BookingActivityResponseDTO;
    expect(body.auditLogs.some((entry) => entry.action === 'booking_rescheduled')).toBe(true);
    expect(JSON.stringify(body.auditLogs)).not.toContain(owner.email);
    const seededForBooking = dbModule
      .getSnapshot()
      .notifications.filter((n) => n.bookingId === booking.id).length;
    expect(body.notifications).toHaveLength(Math.min(seededForBooking, 100));
  });

  it('lets a specialist read only her own bookings and never the audit history', async () => {
    const specialist = userFor('specialist');
    const bookings = dbModule.getSnapshot().bookings;
    const own = bookings.find((b) => b.staffId === specialist.staffMemberId);
    const foreign = bookings.find((b) => b.staffId !== specialist.staffMemberId);
    if (!own || !foreign) throw new Error('Missing seed bookings for specialist test');

    const denied = await getBookingActivity(
      request(`?bookingId=${encodeURIComponent(foreign.id)}`, cookieFor(specialist)),
    );
    expect(denied.status).toBe(403);

    const allowed = await getBookingActivity(
      request(`?bookingId=${encodeURIComponent(own.id)}`, cookieFor(specialist)),
    );
    expect(allowed.status).toBe(200);
    const body = (await allowed.json()) as BookingActivityResponseDTO;
    expect(body.auditLogs).toEqual([]);
  });
});
