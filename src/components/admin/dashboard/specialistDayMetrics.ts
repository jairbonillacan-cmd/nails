import { resolveCajaConfig } from '@/lib/caja/caja-config';
import { computeCommissionsByStaff } from '@/lib/metrics';
import { getDateKeyInTimezone } from '@/lib/format';
import type { BookingWithRelations, StaffMember } from '@/lib/types';
import type { AdminOverviewPayload } from '../AdminProvider';

export interface SpecialistDaySummary {
  staffMember: StaffMember | null;
  todayBookings: BookingWithRelations[];
  nextBooking: BookingWithRelations | null;
  completedTodayCount: number;
  weekServicesCount: number;
  weekCommissionCents: number;
  weekTipsCents: number;
  weekTotalPayoutCents: number;
  commissionPercent: number;
}

export function buildSpecialistDaySummary(
  data: AdminOverviewPayload,
): SpecialistDaySummary {
  const staffMemberId = data.session.user.staffMemberId;
  const tz = data.settings.timezone || 'America/Mexico_City';
  const serverNowMs = new Date(data.serverNowIso).getTime();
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

  const nextBooking =
    todayBookings.find(
      (booking) =>
        booking.status !== 'completed' &&
        booking.status !== 'no_show' &&
        new Date(booking.endAt).getTime() >= serverNowMs,
    ) ?? null;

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
    period: '7d',
    retailCommissionPercent: cajaConfig.retailCommissionPercent,
    viewerRole: 'specialist',
    viewerStaffId: staffMemberId,
  });
  const ownRow = commissionRows[0];

  return {
    staffMember,
    todayBookings,
    nextBooking,
    completedTodayCount,
    weekServicesCount: ownRow?.servicesCount ?? 0,
    weekCommissionCents: ownRow?.commission ?? 0,
    weekTipsCents: ownRow?.tips ?? 0,
    weekTotalPayoutCents: ownRow?.totalPayout ?? 0,
    commissionPercent: ownRow?.percent ?? staffMember?.commissionPercent ?? 0,
  };
}
