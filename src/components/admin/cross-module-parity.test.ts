import { describe, expect, it } from 'vitest';
import { buildAdminOverviewPayload } from '@/lib/admin/overview-loader';
import { buildExecutiveReport } from '@/lib/analytics/reports';
import { normalizeTouchUpDays } from '@/lib/booking/recurrence';
import { countPendingAdminAlerts } from '@/lib/metrics/action-queue';
import {
  selectPendingDeposits,
  selectReceivablesSummary,
  selectUncollectedBookings,
} from '@/lib/metrics/receivables';
import type { MetricPeriod } from '@/lib/metrics/periods';
import { computeClientLoyaltySummary } from '@/lib/loyalty/stamps';
import { roleCanAccess } from '@/lib/rbac';
import type { AdminUser, LoyaltyProgram } from '@/lib/types';
import {
  computeCajaPeriodSummary,
  filterCashEntries,
  filterUncollectedBookings,
} from './caja/cajaMetrics';
import {
  buildLoyaltyByClientId,
  buildPendingCollectionByClient,
  buildReturningClients,
  buildVisitCountByClient,
} from './clientas/clientasActions';
import { computeClientMetricsMap, filterAndSortClients } from './clientas/clientasMetrics';
import { buildDashboardMetrics } from './dashboard/dashboardMetrics';

const OWNER: AdminUser = {
  id: 'parity-owner',
  email: 'parity-owner@example.test',
  fullName: 'Dueña',
  role: 'owner',
  staffMemberId: null,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const PERIODS: readonly Exclude<MetricPeriod, 'custom' | 'all' | 'last_month'>[] = [
  'today',
  '7d',
  'month',
];

async function loadOwnerOverview() {
  return buildAdminOverviewPayload({ user: OWNER, isDemo: true });
}

describe('cross-module numeric parity on the demo salon', () => {
  it('Resumen, Caja and Reportes report the same "Cobrado" for every period', async () => {
    const overview = await loadOwnerOverview();
    const tz = overview.settings.timezone;
    const todayKey = overview.serverTodayKey;
    const nowMs = Date.parse(overview.serverNowIso);
    expect(overview.cashEntries.length).toBeGreaterThan(0);

    for (const period of PERIODS) {
      const resumen = buildDashboardMetrics(overview, period).periodMetrics.revenueCents;
      const caja = computeCajaPeriodSummary(
        filterCashEntries(overview.cashEntries, {
          period,
          method: 'all',
          query: '',
          todayKey,
          tz,
        }),
      ).collectedCents;
      const reportes = buildExecutiveReport({
        bookings: overview.bookings,
        services: overview.services,
        staff: overview.staff,
        schedules: overview.schedules,
        clients: overview.clients,
        reviews: overview.reviews,
        paymentSplits: overview.paymentSplits,
        cashEntries: overview.cashEntries,
        period,
        nowMs,
        timezone: tz,
      }).summary.totalRevenueCollectedCents;

      if (period === '7d') expect(resumen).toBeGreaterThan(0);
      expect({ period, resumen, caja }).toEqual({ period, resumen, caja: resumen });
      expect({ period, resumen, reportes }).toEqual({ period, resumen, reportes: resumen });
    }
  });

  it('Agenda "Por cobrar" chip, Resumen and Caja agree on uncollected count and amount', async () => {
    const overview = await loadOwnerOverview();
    const resumen = buildDashboardMetrics(overview);
    const caja = selectReceivablesSummary({
      uncollectedBookings: overview.uncollectedBookings,
      pendingDeposits: overview.pendingDeposits,
    });
    const agenda = selectReceivablesSummary({
      uncollectedBookings: selectUncollectedBookings({
        bookings: overview.bookings,
        paymentSplits: overview.paymentSplits,
        cashEntries: overview.cashEntries,
        nowMs: Date.parse(overview.serverNowIso),
      }),
      pendingDeposits: selectPendingDeposits(overview.bookings),
    });

    expect(overview.uncollectedBookings.length).toBeGreaterThan(0);
    expect(overview.pendingDeposits.length).toBeGreaterThan(0);
    expect(agenda.uncollectedCount).toBe(overview.uncollectedBookings.length);
    expect(agenda.uncollectedTotalCents).toBe(resumen.uncollectedTotalCents);
    expect(caja.uncollectedTotalCents).toBe(resumen.uncollectedTotalCents);
    expect(agenda.pendingDepositsCount).toBe(overview.kpis.pendingConfirmationsCount);
    expect(agenda.pendingDepositsTotalCents).toBe(resumen.pendingDepositsTotalCents);
  });

  it('a client profile "Por cobrar" equals her rows in the Caja queue when searching her name', async () => {
    const overview = await loadOwnerOverview();
    const pendingByClient = buildPendingCollectionByClient(overview.uncollectedBookings);
    const resumen = buildDashboardMetrics(overview);

    expect(pendingByClient.size).toBeGreaterThan(0);
    expect([...pendingByClient.values()].reduce((sum, cents) => sum + cents, 0)).toBe(
      resumen.uncollectedTotalCents,
    );
    for (const [clientId, cents] of pendingByClient) {
      const client = overview.clients.find((candidate) => candidate.id === clientId);
      expect(client).toBeDefined();
      if (!client) continue;
      const queue = filterUncollectedBookings(overview.uncollectedBookings, client.fullName).filter(
        (row) => row.clientId === clientId,
      );
      expect(queue.reduce((sum, row) => sum + row.remainingCents, 0)).toBe(cents);
    }
  });

  it('Resumen and Fidelización "Cerca de su premio" list the same clients as the Clientas near_reward filter', async () => {
    const overview = await loadOwnerOverview();
    expect(overview.loyaltyProgram?.isActive).toBe(true);
    const metricsByClientId = computeClientMetricsMap({
      clients: overview.clients,
      bookings: overview.bookings,
      clientPackagesByClientId: new Map(),
      loyaltyByClientId: buildLoyaltyByClientId(overview),
      noShowStatsByClient: new Map(),
      noShowThreshold: 2,
      currentMonth: '',
      nowMs: Date.parse(overview.serverNowIso),
    });
    const clientas = filterAndSortClients({
      clients: overview.clients,
      metricsByClientId,
      query: '',
      filter: 'near_reward',
      sort: 'alpha',
    }).map((client) => client.id);
    const resumenYFidelizacion = overview.nearRewardClients.map((entry) => entry.clientId);

    expect(resumenYFidelizacion.length).toBeGreaterThan(0);
    expect(clientas.toSorted()).toEqual(resumenYFidelizacion.toSorted());
  });

  it('Clientas "regresan (2+ visitas)" counts the same visits as each row badge', async () => {
    const overview = await loadOwnerOverview();
    const metricsByClientId = computeClientMetricsMap({
      clients: overview.clients,
      bookings: overview.bookings,
      clientPackagesByClientId: new Map(),
      loyaltyByClientId: new Map(),
      noShowStatsByClient: new Map(),
      noShowThreshold: 2,
      currentMonth: '',
      nowMs: Date.parse(overview.serverNowIso),
    });
    const visitCountByClient = buildVisitCountByClient(overview);
    for (const client of overview.clients) {
      expect(visitCountByClient.get(client.id) ?? 0).toBe(
        metricsByClientId.get(client.id)?.completedVisits ?? 0,
      );
    }
    const returningIds = buildReturningClients(overview, visitCountByClient).map(
      (entry) => entry.client.id,
    );
    const rowsWithTwoPlus = overview.clients
      .filter((client) => (metricsByClientId.get(client.id)?.completedVisits ?? 0) >= 2)
      .map((client) => client.id);
    expect(returningIds.toSorted()).toEqual(rowsWithTwoPlus.toSorted());
  });

  it('a client with no stamps is never "near" a 2-stamp reward in any module', () => {
    const program: LoyaltyProgram = {
      id: 'prog-2',
      isActive: true,
      name: 'Dos visitas',
      stampsRequired: 2,
      rewardType: 'percent_discount',
      rewardServiceId: null,
      discountPercent: 50,
      maxDiscountCents: null,
      validDays: null,
    };
    const empty = computeClientLoyaltySummary(program, [], 'client-new');
    expect(empty.isNearReward).toBe(false);
    const oneStamp = computeClientLoyaltySummary(
      program,
      [{ id: 's1', programId: 'prog-2', clientId: 'client-new', bookingId: 'bk-1', stampedDate: '2026-11-01', createdAt: '2026-11-01T12:00:00.000Z' }],
      'client-new',
    );
    expect(oneStamp.isNearReward).toBe(true);
  });

  it('keeps Bell alert count, Resumen totalPendingCount and role scoping aligned across owner, admin and specialist', async () => {
    const ownerFull = await loadOwnerOverview();
    const firstStaff = ownerFull.staff[0];
    if (!firstStaff) throw new Error('Expected at least one seeded staff member');

    const roles: AdminUser[] = [
      OWNER,
      {
        id: 'parity-admin',
        email: 'parity-admin@example.test',
        fullName: 'Recepción',
        role: 'admin',
        staffMemberId: null,
        isActive: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'parity-specialist',
        email: 'parity-spec@example.test',
        fullName: firstStaff.name,
        role: 'specialist',
        staffMemberId: firstStaff.id,
        isActive: true,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ];

    for (const user of roles) {
      const overview = await buildAdminOverviewPayload({ user, isDemo: true }, { scope: 'lite' });
      const metrics = buildDashboardMetrics(overview, 'today');
      const role = overview.session.user.role;
      const bellCount = countPendingAdminAlerts({
        pendingDepositsCount: overview.pendingDeposits.length,
        uncollectedCount: overview.uncollectedBookings.length,
        waitingCount: overview.waitlist.filter((w) => w.status === 'waiting').length,
        lowStockCount: overview.inventory.filter(
          (item) => item.isActive && item.stockQuantity <= item.minStockAlert,
        ).length,
        whatsappInboxSummary: overview.whatsappInboxSummary,
        whatsappUsage: overview.whatsappUsage,
        canAccessInventory: roleCanAccess(role, 'inventory'),
        canAccessWhatsApp: roleCanAccess(role, 'whatsapp'),
        canAccessIntegrations: roleCanAccess(role, 'integrations'),
      });
      expect(metrics.totalAttentionCount).toBe(bellCount);
      if (role === 'specialist') {
        expect(bellCount).toBe(
          overview.pendingDeposits.length + overview.uncollectedBookings.length,
        );
      }
    }
  });

  it('preserves notificationDeliverySummary on lite overview and aligns retention threshold to touchUpDays', async () => {
    const full = await buildAdminOverviewPayload({ user: OWNER, isDemo: true }, { scope: 'full' });
    const lite = await buildAdminOverviewPayload({ user: OWNER, isDemo: true }, { scope: 'lite' });

    expect(lite.notifications).toEqual([]);
    expect(lite.notificationDeliverySummary).toBeDefined();
    expect(lite.notificationDeliverySummary).toEqual(full.notificationDeliverySummary);
    expect(lite.notificationDeliverySummary?.sentCount ?? -1).toBeGreaterThanOrEqual(0);

    const expectedTouchUpDays = normalizeTouchUpDays(full.settings.landingContent?.touchUpDays);
    for (const inactive of lite.retention.inactiveClients) {
      expect(inactive.daysSinceLastVisit).toBeGreaterThanOrEqual(expectedTouchUpDays);
    }
  });

  it('clamps negative manual cash entries to zero in dashboard dailySeries bars', async () => {
    const overview = await loadOwnerOverview();
    const withNegativeEntry = {
      ...overview,
      cashEntries: [
        {
          id: 'neg-entry-1',
          bookingId: null,
          staffId: null,
          entryType: 'service_income' as const,
          paymentMethod: 'cash' as const,
          amountCents: -50_000,
          tipCents: 0,
          commissionCents: 0,
          description: 'Ajuste negativo de prueba',
          recordedBy: 'Dueña',
          occurredAt: overview.serverNowIso,
          createdAt: overview.serverNowIso,
        },
      ],
    };
    const metrics = buildDashboardMetrics(withNegativeEntry, '7d');
    for (const day of metrics.dailySeries) {
      expect(day.revenueCents).toBeGreaterThanOrEqual(0);
    }
  });
});
