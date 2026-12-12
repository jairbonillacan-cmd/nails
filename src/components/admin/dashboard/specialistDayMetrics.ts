import { resolveCajaConfig } from '@/lib/caja/caja-config';
import {
  computeCommissionsByStaff,
  formatMetricPeriodLabel,
  type MetricPeriod,
} from '@/lib/metrics';
import { getDateKeyInTimezone } from '@/lib/format';
import type { BookingWithRelations, StaffMember } from '@/lib/types';
import type { AdminOverviewPayload } from '../AdminProvider';

interface SpecialistDaySummary {
  staffMember: StaffMember | null;
  todayBookings: BookingWithRelations[];
  completedTodayCount: number;
  periodLabel: string;
  weekServicesCount: number;
  weekCommissionCents: number;
  weekTipsCents: number;
  weekTotalPayoutCents: number;
  commissionPercent: number;
}

export function buildSpecialistDaySummary(
  data: AdminOverviewPayload,
  period: MetricPeriod = '7d',
): SpecialistDaySummary {
  const staffMemberId = data.session.user.staffMemberId;
  const tz = data.settings.timezone || 'America/Mexico_City';
  const todayKey =
    data.serverTodayKey || getDateKeyInTimezone(new Date(data.serverNowIso), tz);

  const staffMember =
    (staffMemberId
      ? data.staff.find((member) => member.id === staffMemberId)
      : null) ?? null;

  const todayBookings = data.bookings
    .filter(
      (booking) =>
        (!staffMemberId || booking.staffId === staffMemberId) &&
        booking.status !== 'canceled' &&
        getDateKeyInTimezone(new Date(booking.startAt), tz) === todayKey,
    )
    .toSorted(
      (a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime(),
    );

  const completedTodayCount = todayBookings.filter(
    (booking) => booking.status === 'completed',
  ).length;

  const cajaConfig = resolveCajaConfig(data.settings.landingContent);
  const commissionRows = computeCommissionsByStaff({
    staff: data.staff,
    cashEntries: data.cashEntries,
    paymentSplits: data.paymentSplits,
    todayKey,
    tz,
    period,
    retailCommissionPercent: cajaConfig.retailCommissionPercent,
    viewerRole: 'specialist',
    viewerStaffId: staffMemberId,
  });
  const ownRow = commissionRows[0];

  return {
    staffMember,
    todayBookings,
    completedTodayCount,
    periodLabel: formatMetricPeriodLabel(period, null, todayKey),
    weekServicesCount: ownRow?.servicesCount ?? 0,
    weekCommissionCents: ownRow?.commission ?? 0,
    weekTipsCents: ownRow?.tips ?? 0,
    weekTotalPayoutCents: ownRow?.totalPayout ?? 0,
    commissionPercent: ownRow?.percent ?? staffMember?.commissionPercent ?? 0,
  };
}
