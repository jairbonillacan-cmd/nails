import { getDateKeyInTimezone } from '@/lib/format';
import {
  computeCashPeriodSummary,
  computePercentDelta,
  countPendingAdminAlerts,
  formatMetricCompareLabel,
  formatMetricPeriodLabel,
  formatPendingDepositsBreakdown,
  isIsoInMetricRange,
  resolveMetricPeriodRange,
  resolvePreviousMetricPeriodRange,
  selectReceivablesSummary,
  selectTodayAgenda,
  shiftMetricDateKey,
  type MetricPeriod,
} from '@/lib/metrics';
import { roleCanAccess } from '@/lib/rbac';
import type { BookingWithRelations, InventoryItem, StaffMember, WaitlistEntry } from '@/lib/types';
import type { AdminOverviewPayload } from '../AdminProvider';

export type DashboardPeriod = MetricPeriod;

export { computePercentDelta, formatPendingDepositsBreakdown };

type UncollectedBookingItem = AdminOverviewPayload['uncollectedBookings'][number];

interface DashboardCashMetrics {
  hasTodayEntries: boolean;
  hasPeriodEntries: boolean;
  cashIncomeCents: number;
  digitalIncomeCents: number;
  expensesCents: number;
  commissionsCents: number;
  tipsCents: number;
  periodNetCashCents: number;
  todayNetCashCents: number;
  todayTipsCents: number;
}

interface DailySeriesPoint {
  dateKey: string;
  shortLabel: string;
  revenueCents: number;
  bookingsCount: number;
  isToday: boolean;
}

interface StaffTodayLoad {
  id: string;
  name: string;
  firstName: string;
  colorIdx: number;
  todayCount: number;
  sharePercent: number;
}

interface DashboardPeriodMetrics {
  period: DashboardPeriod;
  periodLabel: string;
  compareLabel: string;
  revenueCents: number;
  prevRevenueCents: number;
  revenueDeltaPercent: number | null;
  bookingsCount: number;
  confirmedCount: number;
  prevBookingsCount: number;
  bookingsDeltaPercent: number | null;
}

export interface DashboardMetrics {
  tz: string;
  serverNowMs: number;
  todayKey: string;
  tomorrowKey: string;
  headerDateLabel: string;
  activeStaff: StaffMember[];
  staffColorIndex: Map<string, number>;
  uncollectedByBookingId: Map<string, UncollectedBookingItem>;
  uncollectedTotalCents: number;
  pendingDepositsTotalCents: number;
  depositsAwaitingReviewCount: number;
  depositsMissingProofCount: number;
  depositsAwaitingReviewCents: number;
  depositsMissingProofCents: number;
  waitingList: WaitlistEntry[];
  lowStock: InventoryItem[];
  todayBookings: BookingWithRelations[];
  tomorrowBookings: BookingWithRelations[];
  upcomingTodayCount: number;
  totalAttentionCount: number;
  cash: DashboardCashMetrics;
  periodMetrics: DashboardPeriodMetrics;
  dailySeries: DailySeriesPoint[];
  staffTodayLoad: StaffTodayLoad[];
}


function capitalizeFirst(value: string): string {
  if (!value) return value;
  return `${value[0]?.toUpperCase() ?? ''}${value.slice(1)}`;
}

function formatHeaderDate(iso: string, timeZone: string): string {
  const formatted = new Intl.DateTimeFormat('es-MX', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(new Date(iso));
  return capitalizeFirst(formatted.replace(/,/g, ''));
}

function shortWeekdayLabel(dateKey: string): string {
  const formatted = new Intl.DateTimeFormat('es-MX', {
    timeZone: 'UTC',
    weekday: 'short',
  }).format(new Date(`${dateKey}T12:00:00Z`));
  return capitalizeFirst(formatted.replace(/\./g, '').slice(0, 3));
}

export function isDisplayableProofUrl(url: string | null): url is string {
  if (!url) return false;
  return url.startsWith('/api/media/') || url.startsWith('https://');
}

export function buildDashboardMetrics(
  data: AdminOverviewPayload,
  period: DashboardPeriod = '7d',
): DashboardMetrics {
  const tz = data.settings.timezone || 'America/Mexico_City';
  const serverNowDate = new Date(data.serverNowIso);
  const serverNowMs = serverNowDate.getTime();
  const todayKey = data.serverTodayKey || getDateKeyInTimezone(serverNowDate, tz);
  const tomorrowKey = shiftMetricDateKey(todayKey, 1);
  const role = data.session.user.role;

  const activeStaff = data.staff
    .filter((member) => member.isActive)
    .toSorted((a, b) => a.displayOrder - b.displayOrder);
  const staffColorIndex = new Map<string, number>();
  activeStaff.forEach((member, idx) => {
    staffColorIndex.set(member.id, idx % 4);
  });

  const uncollectedByBookingId = new Map<string, UncollectedBookingItem>();
  for (const item of data.uncollectedBookings) {
    uncollectedByBookingId.set(item.bookingId, item);
  }

  const receivables = selectReceivablesSummary({
    uncollectedBookings: data.uncollectedBookings,
    pendingDeposits: data.pendingDeposits,
  });

  const waitingList = data.waitlist.filter((entry) => entry.status === 'waiting');
  const lowStock = roleCanAccess(role, 'inventory')
    ? data.inventory.filter((item) => item.isActive && item.stockQuantity <= item.minStockAlert)
    : [];

  const nonCanceledBookings = data.bookings
    .filter((booking) => booking.status !== 'canceled')
    .toSorted((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime());

  const agenda = selectTodayAgenda({
    bookings: nonCanceledBookings,
    todayKey,
    tomorrowKey,
    timezone: tz,
    nowMs: serverNowMs,
  });

  const bookingDateKey = (booking: BookingWithRelations) =>
    getDateKeyInTimezone(new Date(booking.startAt), tz);
  const entryDateKey = (occurredAt: string) =>
    getDateKeyInTimezone(new Date(occurredAt), tz);

  const currentRange = resolveMetricPeriodRange(todayKey, period);
  const previousRange = resolvePreviousMetricPeriodRange(todayKey, period);
  const todayRange = resolveMetricPeriodRange(todayKey, 'today');

  const todayCashEntries = data.cashEntries.filter((entry) =>
    isIsoInMetricRange(entry.occurredAt, todayRange, tz),
  );
  const periodCashEntries = data.cashEntries.filter((entry) =>
    isIsoInMetricRange(entry.occurredAt, currentRange, tz),
  );
  const prevCashEntries = previousRange
    ? data.cashEntries.filter((entry) => isIsoInMetricRange(entry.occurredAt, previousRange, tz))
    : [];

  const todayCashSummary = computeCashPeriodSummary(todayCashEntries);
  const periodCashSummary = computeCashPeriodSummary(periodCashEntries);
  const prevCashSummary = computeCashPeriodSummary(prevCashEntries);

  const currentBookings = nonCanceledBookings.filter((booking) =>
    isIsoInMetricRange(booking.startAt, currentRange, tz),
  );
  const prevBookingsCount = previousRange
    ? nonCanceledBookings.filter((booking) =>
        isIsoInMetricRange(booking.startAt, previousRange, tz),
      ).length
    : 0;
  const periodConfirmedCount = currentBookings.filter(
    (booking) => booking.status === 'confirmed' || booking.status === 'completed',
  ).length;

  const windowStartKey = shiftMetricDateKey(todayKey, -6);
  const revenueByDateKey = new Map<string, number>();
  for (const entry of data.cashEntries) {
    if (entry.entryType === 'expense') continue;
    const key = entryDateKey(entry.occurredAt);
    if (key < windowStartKey || key > todayKey) continue;
    revenueByDateKey.set(key, (revenueByDateKey.get(key) ?? 0) + Math.max(0, entry.amountCents));
  }
  const bookingsCountByDateKey = new Map<string, number>();
  for (const booking of nonCanceledBookings) {
    const key = bookingDateKey(booking);
    if (key < windowStartKey || key > todayKey) continue;
    bookingsCountByDateKey.set(key, (bookingsCountByDateKey.get(key) ?? 0) + 1);
  }
  const dailySeries: DailySeriesPoint[] = [];
  for (let offset = -6; offset <= 0; offset += 1) {
    const key = shiftMetricDateKey(todayKey, offset);
    dailySeries.push({
      dateKey: key,
      shortLabel: shortWeekdayLabel(key),
      revenueCents: revenueByDateKey.get(key) ?? 0,
      bookingsCount: bookingsCountByDateKey.get(key) ?? 0,
      isToday: offset === 0,
    });
  }

  const totalTodayBookings = agenda.todayBookings.length;
  const staffTodayLoad: StaffTodayLoad[] = activeStaff.map((member) => {
    const todayCount = agenda.todayBookings.filter((booking) => booking.staffId === member.id).length;
    const sharePercent =
      totalTodayBookings > 0 ? Math.round((todayCount / totalTodayBookings) * 100) : 0;
    return {
      id: member.id,
      name: member.name,
      firstName: member.name.trim().split(/\s+/)[0] || member.name,
      colorIdx: staffColorIndex.get(member.id) ?? 0,
      todayCount,
      sharePercent,
    };
  });

  const totalAttentionCount = countPendingAdminAlerts({
    pendingDepositsCount: data.pendingDeposits.length,
    uncollectedCount: data.uncollectedBookings.length,
    waitingCount: waitingList.length,
    lowStockCount: lowStock.length,
    whatsappInboxSummary: data.whatsappInboxSummary,
    whatsappUsage: data.whatsappUsage,
    canAccessInventory: roleCanAccess(role, 'inventory'),
    canAccessWhatsApp: roleCanAccess(role, 'whatsapp'),
    canAccessIntegrations: roleCanAccess(role, 'integrations'),
  });

  return {
    tz,
    serverNowMs,
    todayKey,
    tomorrowKey,
    headerDateLabel: formatHeaderDate(data.serverNowIso, tz),
    activeStaff,
    staffColorIndex,
    uncollectedByBookingId,
    uncollectedTotalCents: receivables.uncollectedTotalCents,
    pendingDepositsTotalCents: receivables.pendingDepositsTotalCents,
    depositsAwaitingReviewCount: receivables.awaitingReviewCount,
    depositsMissingProofCount: receivables.missingProofCount,
    depositsAwaitingReviewCents: receivables.awaitingReviewCents,
    depositsMissingProofCents: receivables.missingProofCents,
    waitingList,
    lowStock,
    todayBookings: agenda.todayBookings,
    tomorrowBookings: agenda.tomorrowBookings,
    upcomingTodayCount: agenda.upcomingTodayCount,
    totalAttentionCount,
    cash: {
      hasTodayEntries: todayCashSummary.hasEntries,
      hasPeriodEntries: periodCashSummary.hasEntries,
      cashIncomeCents: periodCashSummary.cashCents,
      digitalIncomeCents: periodCashSummary.digitalCents,
      expensesCents: periodCashSummary.expensesCents,
      commissionsCents: periodCashSummary.commissionsCents,
      tipsCents: periodCashSummary.tipsCents,
      periodNetCashCents: periodCashSummary.netCents,
      todayNetCashCents: todayCashSummary.netCents,
      todayTipsCents: todayCashSummary.tipsCents,
    },
    periodMetrics: {
      period,
      periodLabel: formatMetricPeriodLabel(period, null, todayKey),
      compareLabel: formatMetricCompareLabel(period),
      revenueCents: periodCashSummary.collectedCents,
      prevRevenueCents: prevCashSummary.collectedCents,
      revenueDeltaPercent: previousRange
        ? computePercentDelta(periodCashSummary.collectedCents, prevCashSummary.collectedCents)
        : null,
      bookingsCount: currentBookings.length,
      confirmedCount: periodConfirmedCount,
      prevBookingsCount,
      bookingsDeltaPercent: previousRange
        ? computePercentDelta(currentBookings.length, prevBookingsCount)
        : null,
    },
    dailySeries,
    staffTodayLoad,
  };
}
