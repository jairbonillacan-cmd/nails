import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {
  SEED_IDS,
  buildWeekSimulationPlan,
  getMexicoDateKey,
  renderResetSql,
  renderWeekSimulationSql,
  runHttpReset,
  runLiveActions,
} from './simulate-week-demo.mjs';

function startMockServer(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let jsonBody = null;
      if (rawBody) {
        try {
          jsonBody = JSON.parse(rawBody);
        } catch {
          jsonBody = null;
        }
      }
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      try {
        await handler({ req, res, url, rawBody, jsonBody });
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise((resClose, rejClose) => {
            server.close((err) => (err ? rejClose(err) : resClose()));
          }),
      });
    });
  });
}

test('getMexicoDateKey formats YYYY-MM-DD in America/Mexico_City', () => {
  assert.equal(getMexicoDateKey(new Date('2026-11-29T18:00:00.000Z')), '2026-11-29');
  assert.equal(getMexicoDateKey(new Date('2026-11-30T03:00:00.000Z')), '2026-11-29');
});

test('renderResetSql clears client/operational tables and preserves studio configuration', () => {
  const sql = renderResetSql();

  const mustDelete = [
    'whatsapp_messages',
    'whatsapp_threads',
    'whatsapp_sessions',
    'webhook_events',
    'scheduled_notifications',
    'outbox_events',
    'payment_splits',
    'booking_payments',
    'booking_addons',
    'booking_reviews',
    'loyalty_stamps',
    'coupon_redemptions',
    'consents',
    'cash_register_entries',
    'inventory_movements',
    'media_assets',
    'slot_holds',
    'waitlist_entries',
    'bookings',
    'public_busy_intervals',
    'clients',
    'funnel_events',
    'audit_logs',
    'date_overrides',
    'inventory_items',
  ];
  for (const table of mustDelete) {
    assert.ok(
      sql.includes(`DELETE FROM public.${table}`),
      `Expected DELETE statement for public.${table}`,
    );
  }

  assert.ok(
    sql.includes(
      `DELETE FROM public.recurring_blocks WHERE id <> '${SEED_IDS.karlaLunchBlock}';`,
    ),
  );
  assert.ok(sql.includes('INSERT INTO public.inventory_items'));
  assert.ok(sql.includes('RB-MILKY-04'));
  assert.ok(sql.includes('TIP-SOFT-ALM'));
  assert.ok(sql.includes('UPDATE public.coupons'));
  assert.ok(sql.includes('remaining_balance_cents = discount_value'));
  assert.ok(sql.includes('UPDATE public.whatsapp_monthly_usage'));

  const preservedTables = [
    'salon_settings',
    'admin_users',
    'staff_members',
    'services',
    'service_addons',
    'availability_schedules',
    'availability_rules',
    'gallery_items',
    'loyalty_programs',
    'notification_workflows',
    'whatsapp_templates',
  ];
  for (const table of preservedTables) {
    assert.equal(
      sql.includes(`DELETE FROM public.${table}`),
      false,
      `Must NOT delete preserved table public.${table}`,
    );
  }
});

test('buildWeekSimulationPlan produces coherent non-overlapping demo dataset', () => {
  const anchor = '2026-11-29';
  const plan = buildWeekSimulationPlan(anchor);

  assert.equal(plan.anchorDateKey, anchor);
  assert.equal(plan.pastDays.length, 6);
  assert.equal(plan.futureDays.length, 5);
  assert.equal(plan.clients.length, 20);

  const phones = new Set(plan.clients.map((c) => c.phoneE164));
  assert.equal(phones.size, 20);

  const riskClients = plan.clients.filter((c) => c.noShowCount >= 2);
  assert.equal(riskClients.length, 1);

  const anchorMmDd = '11-29';
  const upcomingBdays = plan.clients.filter((c) => {
    const [, mm, dd] = c.birthday.split('-').map(Number);
    const [aY, aM, aD] = [2026, 11, 29];
    const diff =
      (Date.UTC(aY, mm - 1, dd) - Date.UTC(aY, aM - 1, aD)) / 86_400_000;
    return diff >= 0 && diff <= 7;
  });
  assert.equal(upcomingBdays.length, 2);
  assert.ok(anchorMmDd.length === 5);

  const byStaff = new Map();
  for (const booking of plan.bookings) {
    const dow = new Date(`${booking.dateKey}T12:00:00Z`).getUTCDay();
    assert.notEqual(dow, 0, `Booking ${booking.bookingCode} falls on Sunday`);
    if (booking.status === 'canceled') continue;
    const list = byStaff.get(booking.staffId) ?? [];
    list.push(booking);
    byStaff.set(booking.staffId, list);
  }

  for (const [staffId, staffBookings] of byStaff.entries()) {
    const sorted = [...staffBookings].sort(
      (a, b) => Date.parse(a.occupiedStartAt) - Date.parse(b.occupiedStartAt),
    );
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      assert.ok(
        Date.parse(prev.occupiedEndAt) <= Date.parse(curr.occupiedStartAt),
        `Overlap for ${staffId}: ${prev.bookingCode} (${prev.occupiedEndAt}) vs ${curr.bookingCode} (${curr.occupiedStartAt})`,
      );
    }
  }

  const anchorMs = Date.parse(`${anchor}T12:00:00Z`);
  const inactiveClients = plan.clients.filter((c) => {
    const visited = plan.bookings
      .filter((b) => b.clientId === c.id && b.status === 'completed')
      .map((b) => Date.parse(`${b.dateKey}T12:00:00Z`));
    if (visited.length === 0) return false;
    const latestMs = Math.max(...visited);
    return (anchorMs - latestMs) / 86_400_000 >= 45;
  });
  assert.equal(inactiveClients.length, 2);

  const paidByBooking = new Map();
  for (const split of plan.paymentSplits) {
    paidByBooking.set(split.bookingId, (paidByBooking.get(split.bookingId) ?? 0) + split.amountCents);
  }
  const uncollectedCompleted = plan.bookings.filter(
    (b) => b.status === 'completed' && (paidByBooking.get(b.id) ?? 0) < b.totalPriceCents,
  );
  assert.equal(uncollectedCompleted.length, 1);

  const bookingCashEntries = plan.cashEntries.filter((e) => e.bookingId !== null);
  assert.equal(bookingCashEntries.length, plan.paymentSplits.length);
  const cashSum = bookingCashEntries.reduce((s, e) => s + e.amountCents, 0);
  const splitSum = plan.paymentSplits.reduce((s, e) => s + e.amountCents, 0);
  assert.equal(cashSum, splitSum);

  assert.equal(plan.reviews.length, 9);
  assert.equal(plan.waitlistEntries.length, 2);
  assert.equal(plan.whatsappThreads.length, 6);
  assert.ok(plan.whatsappThreads.some((t) => t.unreadCount > 0));
  assert.ok(plan.whatsappThreads.some((t) => t.hasFailedMessages));
  assert.ok(plan.whatsappMessages.some((m) => m.direction === 'echo'));
  assert.ok(plan.whatsappMessages.some((m) => m.errorCode === '131047'));

  const stampKeys = new Set();
  const stampCountByClient = new Map();
  for (const stamp of plan.loyaltyStamps) {
    const key = `${stamp.clientId}|${stamp.programId}|${stamp.stampedDate}`;
    assert.equal(stampKeys.has(key), false, `Duplicate loyalty stamp key ${key}`);
    stampKeys.add(key);
    stampCountByClient.set(stamp.clientId, (stampCountByClient.get(stamp.clientId) ?? 0) + 1);
  }
  assert.equal(stampCountByClient.get(plan.clients[0].id), 7);
  assert.equal(stampCountByClient.get(plan.clients[4].id), 6);

  assert.equal(plan.inventoryStockTarget['TIP-SOFT-ALM'], 1);
});

test('renderWeekSimulationSql is strictly non-destructive and wrapped in transaction', () => {
  const plan = buildWeekSimulationPlan('2026-11-29');
  const sql = renderWeekSimulationSql(plan);

  assert.ok(sql.startsWith('BEGIN;'));
  assert.ok(sql.trimEnd().endsWith('COMMIT;'));
  assert.equal(/\b(DELETE|TRUNCATE|DROP)\b/i.test(sql), false);

  for (const fragment of [
    'INSERT INTO public.clients',
    'INSERT INTO public.bookings',
    'INSERT INTO public.booking_addons',
    'INSERT INTO public.payment_splits',
    'INSERT INTO public.cash_register_entries',
    'INSERT INTO public.consents',
    'INSERT INTO public.coupon_redemptions',
    'INSERT INTO public.booking_reviews',
    'INSERT INTO public.inventory_movements',
    'INSERT INTO public.loyalty_stamps',
    'INSERT INTO public.waitlist_entries',
    'INSERT INTO public.whatsapp_threads',
    'INSERT INTO public.whatsapp_messages',
    'INSERT INTO public.scheduled_notifications',
    'INSERT INTO public.whatsapp_monthly_usage',
    'INSERT INTO public.funnel_events',
    'INSERT INTO public.audit_logs',
    'UPDATE public.inventory_items',
    'UPDATE public.coupons',
  ]) {
    assert.ok(sql.includes(fragment), `Expected SQL fragment: ${fragment}`);
  }
});

test('runHttpReset executes session login, reset_client_data, overview check, and logout', async () => {
  const calls = [];
  const srv = await startMockServer(({ req, res, url, jsonBody }) => {
    calls.push({
      method: req.method,
      path: url.pathname,
      ownerPin: req.headers['x-owner-pin'] ?? null,
      body: jsonBody,
    });

    if (req.method === 'POST' && url.pathname === '/api/admin/session') {
      res.setHeader('Set-Cookie', 'nails_admin=mock-session; Path=/; HttpOnly');
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/operations') {
      assert.equal(req.headers.cookie, 'nails_admin=mock-session');
      assert.equal(req.headers['x-owner-pin'], '1234');
      assert.equal(jsonBody?.kind, 'reset_client_data');
      assert.equal(jsonBody?.confirmationText, 'BORRAR CLIENTAS');
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          ok: true,
          result: { clearedClients: true, restoredInventoryCount: 4, resetAt: '2026-11-29T21:00:00Z' },
        }),
      );
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/overview') {
      assert.equal(req.headers.cookie, 'nails_admin=mock-session');
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          clients: [],
          bookings: [],
          cashEntries: [],
          waitlist: [],
          inventory: [{ id: '1' }, { id: '2' }, { id: '3' }, { id: '4' }],
          services: new Array(9).fill({ id: 'srv' }),
          staff: new Array(3).fill({ id: 'st' }),
        }),
      );
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/admin/session') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.statusCode = 404;
    res.end();
  });

  try {
    const output = await runHttpReset({
      baseUrl: srv.baseUrl,
      adminEmail: 'karla@laikona.nails',
      adminPassword: 'secret',
      ownerPin: '1234',
    });
    assert.equal(output.ok, true);
    assert.deepEqual(output.overviewSummary, {
      clients: 0,
      bookings: 0,
      cashEntries: 0,
      waitlist: 0,
      inventory: 4,
      services: 9,
      staff: 3,
    });
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.path}`),
      [
        'POST /api/admin/session',
        'POST /api/admin/operations',
        'GET /api/admin/overview',
        'DELETE /api/admin/session',
      ],
    );
  } finally {
    await srv.close();
  }
});

test('runLiveActions executes end-to-end public booking, waitlist, admin checkout, inventory, and reports', async () => {
  const calls = [];
  const srv = await startMockServer(({ req, res, url, jsonBody }) => {
    calls.push({ method: req.method, path: url.pathname, body: jsonBody });
    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'GET' && url.pathname === '/api/public/bootstrap') {
      res.end(
        JSON.stringify({
          services: [{ id: SEED_IDS.services.rubber, slug: 'rubber' }],
        }),
      );
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/analytics/events') {
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/availability') {
      res.end(
        JSON.stringify({
          slots: [
            { staffId: SEED_IDS.staff.karla, startAt: '2026-12-01T16:00:00.000Z' },
            { staffId: SEED_IDS.staff.paty, startAt: '2026-12-02T19:30:00.000Z' },
          ],
        }),
      );
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/slot-holds') {
      res.setHeader('Set-Cookie', 'nails_hold=hold-cookie; Path=/; HttpOnly');
      res.end(JSON.stringify({ hold: { id: 'hold-1' } }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/bookings') {
      res.statusCode = 201;
      res.end(
        JSON.stringify({
          booking: {
            id: 'bkg-live-1',
            bookingCode: 'NL-LIVE1',
            totalPriceCents: 35000,
            depositAmountCents: 20000,
          },
        }),
      );
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/waitlist') {
      res.statusCode = 201;
      res.end(JSON.stringify({ entry: { id: 'wl-live-1' } }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/session') {
      res.setHeader('Set-Cookie', 'nails_admin=mock-admin; Path=/; HttpOnly');
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'PATCH' && url.pathname === '/api/admin/bookings') {
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/overview') {
      res.end(
        JSON.stringify({
          inventory: [{ id: SEED_IDS.inventory.oilCuticula, isForRetail: true }],
        }),
      );
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/admin/operations') {
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/admin/reports') {
      res.end(
        JSON.stringify({
          summary: { totalBookings: 25 },
          acquisitionChannels: [{ channel: 'Instagram' }, { channel: 'QR' }],
        }),
      );
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/admin/session') {
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.statusCode = 404;
    res.end();
  });

  try {
    const result = await runLiveActions({
      baseUrl: srv.baseUrl,
      adminEmail: 'karla@laikona.nails',
      adminPassword: 'secret',
    });
    assert.deepEqual(result, {
      ok: true,
      bookingCode: 'NL-LIVE1',
      waitlistId: 'wl-live-1',
      reportsTotalBookings: 25,
      acquisitionChannelsCount: 2,
    });
    assert.ok(
      calls.some(
        (c) =>
          c.method === 'POST' &&
          c.path === '/api/waitlist' &&
          typeof c.body?.clientPhoneE164 === 'string' &&
          c.body.clientPhoneE164.startsWith('+52'),
      ),
    );
    assert.ok(
      calls.some(
        (c) =>
          c.method === 'PATCH' &&
          c.path === '/api/admin/bookings' &&
          c.body?.status === 'confirmed' &&
          c.body?.paymentMethod === 'transfer',
      ),
    );
    assert.ok(calls.some((c) => c.method === 'PATCH' && c.body?.action === 'check_in'));
    assert.ok(
      calls.some(
        (c) =>
          c.method === 'PATCH' &&
          c.path === '/api/admin/bookings' &&
          c.body?.action === 'checkout_split' &&
          c.body?.markCompleted === true &&
          Array.isArray(c.body?.splits) &&
          c.body.splits.length === 1,
      ),
    );
    assert.ok(calls.some((c) => c.method === 'POST' && c.body?.kind === 'inventory'));
  } finally {
    await srv.close();
  }
});
