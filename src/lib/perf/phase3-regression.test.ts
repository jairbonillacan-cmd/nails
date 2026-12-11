import { describe, expect, it, beforeEach } from 'vitest';
import fc from 'fast-check';
import { NextRequest } from 'next/server';
import nextConfig from '../../../next.config';
import { POST as postWebVitals } from '@/app/api/analytics/vitals/route';
import {
  formatCurrency,
  formatDateKeyDisplay,
  formatDateLongInTimezone,
  formatDateShortInTimezone,
  formatTimeInTimezone,
  getDateKeyInTimezone,
} from '@/lib/format';
import {
  indexBookingAddonsByBookingId,
  indexRulesByScheduleId,
  indexStaffServicesByStaffId,
  mapBookingRow,
  mapScheduleRow,
  mapStaffRow,
  type Tables,
} from '@/lib/repositories/supabase-mappers';
import { resetRateLimiterForTests } from '@/lib/security/rate-limit';

describe('Phase 3 performance & Core Web Vitals regressions', () => {
  beforeEach(() => {
    resetRateLimiterForTests();
  });

  it('cached Intl formatters produce identical output across repeated calls and currencies', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5_000_000 }),
        fc.constantFrom<'MXN' | 'USD'>('MXN', 'USD'),
        (cents, currency) => {
          const a = formatCurrency(cents, currency);
          const b = formatCurrency(cents, currency);
          expect(a).toBe(b);
        },
      ),
    );
    const iso = '2026-12-11T18:30:00.000Z';
    expect(formatTimeInTimezone(iso, 'America/Mexico_City', false)).toBe(
      formatTimeInTimezone(iso, 'America/Mexico_City', false),
    );
    expect(formatTimeInTimezone(iso, 'America/Mexico_City', true)).toBe(
      formatTimeInTimezone(iso, 'America/Mexico_City', true),
    );
    expect(formatDateLongInTimezone(iso, 'America/Mexico_City')).toBe(
      formatDateLongInTimezone(iso, 'America/Mexico_City'),
    );
    expect(formatDateShortInTimezone(iso, 'America/Mexico_City')).toBe(
      formatDateShortInTimezone(iso, 'America/Mexico_City'),
    );
    expect(getDateKeyInTimezone(new Date(iso), 'America/Mexico_City')).toBe('2026-12-11');
    expect(formatDateKeyDisplay('2026-12-11', 'short')).toBe(
      formatDateKeyDisplay('2026-12-11', 'short'),
    );
  });

  it('pre-indexed O(1) mapper lookups match linear array filtering for bookings, schedules, and staff', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom('bk-1', 'bk-2', 'bk-3'), { minLength: 1, maxLength: 6 }),
        fc.array(
          fc.record({
            id: fc.uuid(),
            booking_id: fc.constantFrom('bk-1', 'bk-2', 'bk-3', 'bk-4'),
            addon_id: fc.uuid(),
            name_snapshot: fc.string({ minLength: 1, maxLength: 12 }),
            extra_minutes: fc.integer({ min: 0, max: 60 }),
            extra_price_cents: fc.integer({ min: 0, max: 50000 }),
          }),
          { maxLength: 12 },
        ),
        (bookingIds, addonRows) => {
          const indexed = indexBookingAddonsByBookingId(addonRows);
          for (const id of bookingIds) {
            const baseRow: Tables['bookings']['Row'] = {
              id,
              booking_code: 'LK-1',
              manage_token: 'tok-1',
              idempotency_key: null,
              service_id: 'srv-1',
              extra_service_ids: [],
              staff_id: 'st-1',
              client_id: 'cl-1',
              client_instagram: null,
              start_at: '2026-12-11T16:00:00.000Z',
              end_at: '2026-12-11T17:00:00.000Z',
              occupied_start_at: '2026-12-11T16:00:00.000Z',
              occupied_end_at: '2026-12-11T17:00:00.000Z',
              occupied_range: '',
              total_duration_minutes: 60,
              custom_duration_minutes: null,
              subtotal_cents: 50000,
              discount_cents: 0,
              total_price_cents: 50000,
              custom_price_cents: null,
              deposit_amount_cents: 0,
              coupon_code: null,
              status: 'confirmed',
              attendance_status: 'pending',
              attendance_confirmed_at: null,
              reminder_24h_sent_at: null,
              confirmed_via: null,
              checkout_url: null,
              source: 'web',
              client_notes: '',
              internal_notes: '',
              inspo_photo_url: null,
              payment_proof_url: null,
              spei_tracking_key: null,
              result_photo_url: null,
              package_redemption_id: null,
              proof_delivery_method: 'none',
              proof_rejected_at: null,
              proof_rejection_reason: null,
              touchup_invited_at: null,
              utm_source: null,
              utm_medium: null,
              utm_campaign: null,
              google_event_id: null,
              cancellation_reason: null,
              rescheduled_from_id: null,
              created_at: '2026-12-11T15:00:00.000Z',
              updated_at: '2026-12-11T15:00:00.000Z',
            };
            expect(mapBookingRow(baseRow, indexed)).toEqual(
              mapBookingRow(baseRow, addonRows),
            );
          }
        },
      ),
    );

    const staffRow: Tables['staff_members']['Row'] = {
      id: 'st-1',
      name: 'Karla',
      role_title: 'Nail Artist',
      bio: '',
      avatar_url: null,
      booking_slug: 'karla',
      commission_percent: 40,
      is_active: true,
      display_order: 1,
      created_at: '2026-12-11T15:00:00.000Z',
      updated_at: '2026-12-11T15:00:00.000Z',
    };
    const links: Tables['staff_services']['Row'][] = [
      { staff_id: 'st-1', service_id: 'srv-a', custom_duration_minutes: null },
      { staff_id: 'st-2', service_id: 'srv-b', custom_duration_minutes: null },
    ];
    expect(mapStaffRow(staffRow, indexStaffServicesByStaffId(links))).toEqual(
      mapStaffRow(staffRow, links),
    );

    const scheduleRow: Tables['availability_schedules']['Row'] = {
      id: 'sch-1',
      staff_id: 'st-1',
      name: 'Base',
      timezone: 'America/Mexico_City',
      is_default: true,
      created_at: '2026-12-11T15:00:00.000Z',
    };
    const rules: Tables['availability_rules']['Row'][] = [
      {
        id: 'r-1',
        schedule_id: 'sch-1',
        day_of_week: 1,
        start_time: '10:00',
        end_time: '19:00',
        fixed_start_times: null,
      },
    ];
    expect(mapScheduleRow(scheduleRow, indexRulesByScheduleId(rules))).toEqual(
      mapScheduleRow(scheduleRow, rules),
    );
  });

  it('allows normal browsing volume of web vitals beacons without premature 429', async () => {
    for (let idx = 0; idx < 75; idx += 1) {
      const req = new NextRequest('http://localhost:3000/api/analytics/vitals', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': '198.51.100.77',
        },
        body: JSON.stringify({
          name: 'LCP',
          value: 1200,
          rating: 'good',
          path: '/',
        }),
      });
      const res = await postWebVitals(req);
      expect(res.status).toBe(204);
    }
  });

  it('configures edge SWR headers on pure public routes while preserving private no-store on sensitive routes', async () => {
    const headerRules = (await nextConfig.headers?.()) ?? [];
    const findCacheControl = (source: string) =>
      headerRules
        .find((rule) => rule.source === source)
        ?.headers.find((h) => h.key.toLowerCase() === 'cache-control')?.value;

    expect(findCacheControl('/')).toContain('s-maxage=60');
    expect(findCacheControl('/links')).toContain('s-maxage=60');
    expect(findCacheControl('/aviso-de-privacidad')).toContain('s-maxage=60');
    expect(findCacheControl('/admin')).toBe('private, no-store');
    expect(findCacheControl('/cita/:path*')).toBe('private, no-store');
    expect(findCacheControl('/mis-citas')).toBe('private, no-store');
  });
});
