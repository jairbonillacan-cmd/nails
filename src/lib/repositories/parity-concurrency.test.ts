import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvailabilityContext } from '@/lib/availability/engine';
import { createInitialDemoDatabase } from '@/lib/demo-seed';
import { assertSameOriginAdminRequest } from '@/lib/http/admin-csrf';
import { fetchJsonWithTimeout, parseRetryAfterSeconds } from '@/lib/http/client-fetch';
import {
  buildWaitlistOfferSlotHolds,
  resolveBookableSlotFromContext,
  validateBookingMediaField,
} from './booking-slot-helpers';
import { PolicyError, SlotConflictError } from './port';

const mockCloudflareContext = vi.hoisted(() => vi.fn());

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mockCloudflareContext,
}));

import { MAX_MEDIA_BYTES, readStoredMedia } from '@/lib/storage/media';

describe('Phase 4 parity, Workers hardening, CSRF & network chaos suite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockCloudflareContext.mockReset();
  });

  it('property: buildWaitlistOfferSlotHolds is byte-identical between Demo array and Supabase Map', () => {
    const db = createInitialDemoDatabase();
    const services = db.services;
    const servicesById = new Map(services.map((s) => [s.id, s]));
    const nowMs = Date.UTC(2027, 4, 10, 16, 0, 0);

    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.string({ minLength: 1, maxLength: 12 }),
            serviceId: fc.constantFrom(...services.map((s) => s.id), 'srv-unknown'),
            staffId: fc.constantFrom(...db.staff.map((st) => st.id)),
            status: fc.constantFrom('waiting', 'notified', 'booked', 'expired'),
            token: fc.option(fc.string({ minLength: 3, maxLength: 16 }), { nil: null }),
            offsetMinutes: fc.integer({ min: -120, max: 240 }),
          }),
          { maxLength: 12 },
        ),
        fc.option(fc.string({ minLength: 3, maxLength: 16 }), { nil: null }),
        (items, callerToken) => {
          const entries = items.map((item, idx) => ({
            id: `${item.id}-${idx}`,
            serviceId: item.serviceId,
            preferredStaffId: item.staffId,
            desiredDate: '2027-05-12',
            preferredWindow: 'any' as const,
            clientName: 'Clienta',
            clientPhoneE164: '+522221112233',
            clientEmail: null,
            notes: '',
            status: item.status as 'waiting' | 'notified' | 'booked' | 'expired',
            notifiedAt: new Date(nowMs - 60_000).toISOString(),
            priorityOfferToken: item.token,
            priorityOfferExpiresAt: new Date(nowMs + item.offsetMinutes * 60_000).toISOString(),
            priorityOfferSlotStartAt: new Date(nowMs + 86_400_000).toISOString(),
            priorityOfferStaffId: item.staffId,
            createdAt: new Date(nowMs - 120_000).toISOString(),
          }));

          const fromArray = buildWaitlistOfferSlotHolds(entries, services, nowMs, callerToken);
          const fromMap = buildWaitlistOfferSlotHolds(entries, servicesById, nowMs, callerToken);
          expect(fromArray).toEqual(fromMap);
          for (const hold of fromArray) {
            expect(Date.parse(hold.expiresAt)).toBeGreaterThan(nowMs);
            if (callerToken?.trim()) {
              const matched = entries.find((e) => `waitlist-offer:${e.id}` === hold.sessionToken);
              expect(matched?.priorityOfferToken?.trim()).not.toBe(callerToken.trim());
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it('resolveBookableSlotFromContext enforces staff eligibility, balances load, and clamps past anchor suggestions', () => {
    const db = createInitialDemoDatabase();
    const service = db.services.find((s) => s.id === 'srv-rubber');
    const staffA = db.staff[0];
    const staffB = db.staff[1];
    if (!service || !staffA || !staffB) throw new Error('Seed fixtures missing');

    const ineligibleStaff = { ...staffA, serviceIds: ['srv-other-only'] };
    const ctx: AvailabilityContext = {
      settings: db.settings,
      service,
      addons: [],
      staffMembers: [ineligibleStaff, staffB],
      schedules: db.schedules,
      dateOverrides: [],
      recurringBlocks: [],
      bookings: [],
      slotHolds: [],
      calendarConnections: [],
      now: new Date(Date.UTC(2027, 4, 10, 14, 0, 0)),
    };

    expect(() =>
      resolveBookableSlotFromContext({
        ctx,
        startAt: new Date(Date.UTC(2027, 4, 12, 16, 0, 0)).toISOString(),
        staffId: ineligibleStaff.id,
        now: ctx.now,
        conflictMessage: 'Ocupado',
      }),
    ).toThrow(PolicyError);

    try {
      resolveBookableSlotFromContext({
        ctx,
        startAt: new Date(Date.UTC(2026, 0, 1, 10, 0, 0)).toISOString(),
        staffId: null,
        now: ctx.now,
        conflictMessage: 'Ocupado',
      });
      expect.fail('Expected past startAt to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(PolicyError);
      const policyErr = err as PolicyError;
      expect(policyErr.code).toBe('PAST_OR_NOTICE');
      expect(Array.isArray(policyErr.suggestedSlots)).toBe(true);
      for (const s of policyErr.suggestedSlots ?? []) {
        expect(Date.parse(s.startAt)).toBeGreaterThanOrEqual(ctx.now!.getTime());
      }
    }

    const freeSlot = resolveBookableSlotFromContext({
      ctx,
      startAt: new Date(Date.UTC(2027, 4, 12, 16, 0, 0)).toISOString(),
      staffId: null,
      now: ctx.now,
      conflictMessage: 'Ocupado',
    });
    expect(freeSlot.staff.id).toBe(staffB.id);

    const occupiedCtx: AvailabilityContext = {
      ...ctx,
      bookings: [
        {
          id: 'bk-block-1',
          bookingCode: 'LKN-9999',
          manageToken: 'tok-block-1',
          idempotencyKey: null,
          serviceId: service.id,
          staffId: staffB.id,
          clientId: 'cli-1',
          startAt: freeSlot.slot.startAt,
          endAt: freeSlot.slot.endAt,
          occupiedStartAt: freeSlot.slot.occupiedStartAt,
          occupiedEndAt: freeSlot.slot.occupiedEndAt,
          totalDurationMinutes: service.durationMinutes,
          subtotalCents: service.priceCents,
          discountCents: 0,
          totalPriceCents: service.priceCents,
          depositAmountCents: 20000,
          couponCode: null,
          status: 'confirmed',
          source: 'web',
          clientNotes: '',
          internalNotes: '',
          inspoPhotoUrl: null,
          paymentProofUrl: null,
          googleEventId: null,
          cancellationReason: null,
          rescheduledFromId: null,
          addons: [],
          createdAt: ctx.now!.toISOString(),
          updatedAt: ctx.now!.toISOString(),
        },
      ],
    };

    expect(() =>
      resolveBookableSlotFromContext({
        ctx: occupiedCtx,
        startAt: freeSlot.slot.startAt,
        staffId: null,
        now: ctx.now,
        conflictMessage: 'Horario ocupado',
      }),
    ).toThrow(SlotConflictError);
  });

  it('validateBookingMediaField blocks unsafe schemes and external inspo URLs identically for Demo and Supabase', () => {
    expect(validateBookingMediaField('', 'inspo')).toEqual({ kind: 'none' });
    expect(
      validateBookingMediaField(
        'https://www.mercadopago.com.mx/comprobantes/spei-12345',
        'proofs',
      ),
    ).toEqual({
      kind: 'url',
      url: 'https://www.mercadopago.com.mx/comprobantes/spei-12345',
    });
    expect(() =>
      validateBookingMediaField('https://untrusted.example.com/recibo', 'proofs'),
    ).toThrow(PolicyError);
    expect(
      validateBookingMediaField('/api/media/inspo/abc123.webp', 'inspo', true),
    ).toEqual({
      kind: 'url',
      url: '/api/media/inspo/abc123.webp',
    });
    expect(() =>
      validateBookingMediaField('https://external.example.com/photo.jpg', 'inspo'),
    ).toThrow(PolicyError);
    expect(() =>
      validateBookingMediaField('javascript:alert(1)', 'proofs'),
    ).toThrow(PolicyError);
    expect(() =>
      validateBookingMediaField('http://insecure.example.com/proof.png', 'proofs'),
    ).toThrow(PolicyError);
  });

  it('Workers R2 DoS guard rejects oversized R2 objects before buffering into memory', async () => {
    const arrayBufferSpy = vi.fn(async () => new ArrayBuffer(8));
    mockCloudflareContext.mockReturnValue({
      env: {
        SALON_MEDIA_BUCKET: {
          put: vi.fn(),
          delete: vi.fn(),
          get: vi.fn(async () => ({
            size: MAX_MEDIA_BYTES + 1,
            arrayBuffer: arrayBufferSpy,
          })),
        },
      },
    });

    const result = await readStoredMedia('proofs/oversized-test.webp');
    expect(result).toEqual({ status: 400 });
    expect(arrayBufferSpy).not.toHaveBeenCalled();
  });

  it('fetchJsonWithTimeout handles 429 Retry-After (numeric & HTTP-date), 503, and timeout cleanly', async () => {
    const nowMs = Date.UTC(2027, 4, 10, 12, 0, 0);
    expect(parseRetryAfterSeconds('45', nowMs)).toBe(45);
    expect(
      parseRetryAfterSeconds(new Date(nowMs + 30_000).toUTCString(), nowMs),
    ).toBe(30);

    const fetch429 = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Demasiados intentos.' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '18' },
        }),
      );
    const res429 = await fetchJsonWithTimeout<{ error: string }>('/api/bookings', {
      method: 'POST',
    });
    expect(res429.ok).toBe(false);
    if (!res429.ok) {
      expect(res429.status).toBe(429);
      expect(res429.retryAfterSeconds).toBe(18);
      expect(res429.reason).toBe('http_error');
    }
    fetch429.mockRestore();

    const fetch503 = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({}), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    const res503 = await fetchJsonWithTimeout('/api/admin/overview');
    expect(res503.ok).toBe(false);
    if (!res503.ok) {
      expect(res503.status).toBe(503);
      expect(res503.error.length).toBeGreaterThan(5);
      expect(res503.error.toLowerCase()).not.toContain('http 503');
    }
    fetch503.mockRestore();

    const abortErr = Object.assign(new Error('Timeout'), { name: 'TimeoutError' });
    const fetchTimeout = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(abortErr);
    const resTimeout = await fetchJsonWithTimeout('/api/availability', { timeoutMs: 25 });
    expect(resTimeout.ok).toBe(false);
    if (!resTimeout.ok) {
      expect(resTimeout.reason).toBe('timeout');
      expect(resTimeout.aborted).toBe(false);
    }
    fetchTimeout.mockRestore();
  });

  it('assertSameOriginAdminRequest blocks cross-origin mutations and sensitive GET exports', () => {
    const crossPost = new NextRequest('https://laikonanails.mx/api/admin/services', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    const crossPostRes = assertSameOriginAdminRequest(crossPost);
    expect(crossPostRes?.status).toBe(403);
    expect(crossPostRes?.headers.get('cache-control')).toContain('no-store');

    const crossSiteSecFetch = new NextRequest('https://laikonanails.mx/api/admin/cash', {
      method: 'DELETE',
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(assertSameOriginAdminRequest(crossSiteSecFetch)?.status).toBe(403);

    const crossArcoGet = new NextRequest(
      'https://laikonanails.mx/api/admin/clients?exportClientId=cli-1',
      {
        method: 'GET',
        headers: { origin: 'https://evil.example' },
      },
    );
    expect(assertSameOriginAdminRequest(crossArcoGet)?.status).toBe(403);

    const sameOriginPost = new NextRequest('https://laikonanails.mx/api/admin/services', {
      method: 'POST',
      headers: {
        origin: 'https://laikonanails.mx',
        'sec-fetch-site': 'same-origin',
      },
    });
    expect(assertSameOriginAdminRequest(sameOriginPost)).toBeNull();
  });

  it('public/_headers and public/sw.js enforce immutable static assets and private route offline isolation', () => {
    const headersText = fs.readFileSync(
      path.join(process.cwd(), 'public', '_headers'),
      'utf-8',
    );
    expect(headersText).toContain('/_next/static/*');
    expect(headersText).toContain('max-age=31536000, immutable');
    expect(headersText).toContain('/landing/*');
    expect(headersText).toContain('/brand/*');
    expect(headersText).toContain('Service-Worker-Allowed: /');

    const swText = fs.readFileSync(path.join(process.cwd(), 'public', 'sw.js'), 'utf-8');
    for (const protectedRoute of ['/admin', '/mis-citas', '/cita/', '/reservar', '/api/']) {
      expect(swText).toContain(protectedRoute);
    }
    expect(swText).toContain('status: 503');
    expect(swText).toContain('no-store');
  });
});
