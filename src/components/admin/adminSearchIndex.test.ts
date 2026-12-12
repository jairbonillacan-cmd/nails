import { describe, expect, it } from 'vitest';
import { createInitialDemoDatabase } from '@/lib/demo-seed';
import { getRuntimeIntegrationStatus } from '@/lib/env';
import { toAdminSettingsDTO } from '@/lib/public-dto';
import {
  buildQuickSearchBookingHref,
  buildQuickSearchClientHref,
  buildQuickSearchInventoryHref,
  buildQuickSearchResults,
  buildQuickSearchServiceHref,
  buildQuickSearchStaffHref,
  parseAdminDateJump,
} from './adminSearchIndex';
import type { AdminOverviewPayload } from './AdminProvider';

describe('parseAdminDateJump & quick search', () => {
  const todayKey = '2026-11-26';
  const tz = 'America/Mexico_City';

  it('resolves natural Spanish date keywords', () => {
    expect(parseAdminDateJump('hoy', todayKey, tz)?.dateKey).toBe('2026-11-26');
    expect(parseAdminDateJump('mañana', todayKey, tz)?.dateKey).toBe('2026-11-27');
    expect(parseAdminDateJump('manana', todayKey, tz)?.dateKey).toBe('2026-11-27');
    expect(parseAdminDateJump('pasado mañana', todayKey, tz)?.dateKey).toBe('2026-11-28');
    expect(parseAdminDateJump('ayer', todayKey, tz)?.dateKey).toBe('2026-11-25');
  });

  it('resolves Spanish weekday names to the next upcoming day', () => {
    expect(parseAdminDateJump('viernes', todayKey, tz)?.dateKey).toBe('2026-11-27');
    expect(parseAdminDateJump('lunes', todayKey, tz)?.dateKey).toBe('2026-11-30');
    expect(parseAdminDateJump('miércoles', todayKey, tz)?.dateKey).toBe('2026-12-02');
  });

  it('resolves ISO, slash, and Spanish day-month dates', () => {
    expect(parseAdminDateJump('2026-12-05', todayKey, tz)?.dateKey).toBe('2026-12-05');
    expect(parseAdminDateJump('15 dic', todayKey, tz)?.dateKey).toBe('2026-12-15');
    expect(parseAdminDateJump('3 de diciembre', todayKey, tz)?.dateKey).toBe('2026-12-03');
    expect(parseAdminDateJump('04/12', todayKey, tz)?.dateKey).toBe('2026-12-04');
    expect(parseAdminDateJump('15/01', todayKey, tz)?.dateKey).toBe('2027-01-15');
  });

  it('rejects invalid calendar dates and non-date queries', () => {
    expect(parseAdminDateJump('31/02', todayKey, tz)).toBeNull();
    expect(parseAdminDateJump('Sofía', todayKey, tz)).toBeNull();
    expect(parseAdminDateJump('NL-X7X475', todayKey, tz)).toBeNull();
  });

  it('builds deep links with booking date, bookingId, clientId, inventory, staff, and role-aware service targets', () => {
    expect(
      buildQuickSearchBookingHref(
        { id: 'bk-1042', bookingCode: 'NL-1042', startAt: '2026-11-29T16:00:00.000Z' },
        tz,
      ),
    ).toBe('/admin/citas?date=2026-11-29&bookingId=bk-1042');

    expect(
      buildQuickSearchClientHref({ id: 'cli-1', phoneE164: '+522224123987' }),
    ).toBe('/admin/clientas?q=%2B522224123987&clientId=cli-1');

    expect(buildQuickSearchServiceHref('srv-rubber', 'owner')).toBe(
      '/admin/servicios?id=srv-rubber',
    );
    expect(buildQuickSearchServiceHref('srv-rubber', 'specialist')).toBe(
      '/admin/citas?new=1&serviceId=srv-rubber',
    );

    expect(buildQuickSearchInventoryHref({ id: 'inv-1', name: 'Rubber Base' })).toBe(
      '/admin/servicios?tab=productos&itemId=inv-1&q=Rubber+Base',
    );
    expect(buildQuickSearchStaffHref({ id: 'stf-1' })).toBe('/admin/citas?staff=stf-1');
  });

  it('returns quick actions, inventory items, staff matches, and deep section jumps', () => {
    const db = createInitialDemoDatabase();
    const owner = db.adminUsers.find((u) => u.role === 'owner');
    if (!owner) throw new Error('Expected seed owner');
    const payload: AdminOverviewPayload = {
      session: { user: owner, isDemo: true },
      integration: getRuntimeIntegrationStatus(),
      serverNowIso: '2026-11-26T16:00:00.000Z',
      serverTodayKey: '2026-11-26',
      settings: {
        ...db.settings,
        ...toAdminSettingsDTO(db.settings),
      },
      kpis: {
        todayBookingsCount: 0,
        pendingConfirmationsCount: 0,
        totalRevenueCents: 0,
        totalTipsCents: 0,
        totalExpensesCents: 0,
        netCashCents: 0,
        lowStockCount: 0,
        waitlistCount: 0,
        noShowRatePercent: 0,
        avgRating: 5,
        reviewsCount: 0,
      },
      onboardingChecklist: { completedCount: 0, totalCount: 0, steps: [] },
      pendingDeposits: [],
      retention: { returningClientsCount: 0, inactiveClients: [] },
      uncollectedBookings: [],
      nearRewardClients: [],
      paymentSplits: [],
      recurringBlocks: [],
      loyaltyProgram: null,
      loyaltyStamps: [],
      recentAuditLogs: [],
      bookings: [],
      services: db.services,
      categories: db.categories,
      addons: db.addons,
      staff: db.staff,
      adminUsers: db.adminUsers,
      schedules: [],
      dateOverrides: [],
      calendarConnections: [],
      clients: db.clients,
      workflows: [],
      notifications: [],
      gallery: [],
      coupons: [],
      waitlist: [],
      reviews: [],
      inventory: [
        {
          id: 'inv-top-coat',
          name: 'Top Coat Brillante',
          sku: 'TC-01',
          category: 'Gel / Esmalte',
          stockQuantity: 2,
          minStockAlert: 3,
          unit: 'frasco',
          costCents: 15000,
          retailPriceCents: 0,
          isForRetail: false,
          isActive: true,
          updatedAt: '2026-11-26T10:00:00.000Z',
        },
      ],
      inventoryMovements: [],
      cashEntries: [],
    };

    const copyResults = buildQuickSearchResults(payload, 'copiar enlace');
    expect(copyResults.matchedNav.some((n) => n.action === 'copy-booking-link')).toBe(true);

    const invResults = buildQuickSearchResults(payload, 'Top Coat');
    expect(invResults.matchedInventory).toHaveLength(1);
    expect(invResults.flatOptions.some((o) => o.href.includes('/admin/servicios?tab=productos'))).toBe(true);

    const firstStaff = db.staff.find((s) => s.isActive);
    if (!firstStaff) throw new Error('Expected active staff member');
    const staffResults = buildQuickSearchResults(payload, firstStaff.name.split(' ')[0] ?? '');
    expect(staffResults.matchedStaff.some((s) => s.id === firstStaff.id)).toBe(true);

    const blockResults = buildQuickSearchResults(payload, 'bloquear');
    expect(blockResults.matchedNav.some((n) => n.id === 'block-time' && n.href === '/admin/citas?block=1')).toBe(true);

    const cashCloseResults = buildQuickSearchResults(payload, 'corte de caja');
    expect(cashCloseResults.matchedNav.some((n) => n.id === 'caja-close' && n.href === '/admin/caja?action=close')).toBe(true);

    const cashMoveResults = buildQuickSearchResults(payload, 'movimiento de caja');
    expect(cashMoveResults.matchedNav.some((n) => n.id === 'caja-movement' && n.href === '/admin/caja?action=movement')).toBe(true);

    const soldOutResults = buildQuickSearchResults(payload, 'agotado');
    expect(
      soldOutResults.matchedNav.some(
        (n) =>
          n.id === 'inventory-low' &&
          n.href === '/admin/servicios?tab=productos&filter=low_stock',
      ),
    ).toBe(true);

    const missingSlotResults = buildQuickSearchResults(payload, 'no sale hora');
    expect(
      missingSlotResults.matchedNav.some(
        (n) =>
          n.id === 'availability-diagnostic' &&
          n.href === '/admin/citas?diagnostico=1',
      ),
    ).toBe(true);

    for (const phrase of ['no sale la hora', '¿por qué no aparece la hora?', 'no hay lugar']) {
      expect(
        buildQuickSearchResults(payload, phrase).matchedNav.some((n) => n.id === 'availability-diagnostic'),
        phrase,
      ).toBe(true);
    }
    expect(
      buildQuickSearchResults(payload, 'cómo hago el corte de la caja').matchedNav.some((n) => n.id === 'caja-close'),
    ).toBe(true);

    const pkgResults = buildQuickSearchResults(payload, 'paquete prepagado');
    expect(pkgResults.matchedNav.some((n) => n.id === 'assign-package' && n.href === '/admin/fidelizacion?tab=paquetes')).toBe(true);

    const specialistPayload: AdminOverviewPayload = {
      ...payload,
      session: {
        ...payload.session,
        user: { ...owner, role: 'specialist', staffMemberId: firstStaff.id },
      },
    };
    expect(buildQuickSearchResults(specialistPayload, 'corte de caja').matchedNav.some((n) => n.id === 'caja-close')).toBe(false);
    expect(buildQuickSearchResults(specialistPayload, 'cómo hago el corte de la caja').matchedNav.some((n) => n.id === 'caja-close')).toBe(false);
    expect(buildQuickSearchResults(specialistPayload, 'paquete prepagado').matchedNav.some((n) => n.id === 'assign-package')).toBe(false);
    expect(buildQuickSearchResults(specialistPayload, 'bloquear').matchedNav.some((n) => n.id === 'block-time')).toBe(true);
  });
});
