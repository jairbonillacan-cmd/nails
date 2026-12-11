import { describe, expect, it } from 'vitest';
import { buildAdminOverviewPayload } from '@/lib/admin/overview-loader';
import type { AdminUser } from '@/lib/types';
import { buildSpecialistDaySummary } from './specialistDayMetrics';

const OWNER_USER: AdminUser = {
  id: 'spec-day-owner',
  email: 'spec-day-owner@example.test',
  fullName: 'Dueña',
  role: 'owner',
  staffMemberId: null,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('buildSpecialistDaySummary', () => {
  it('scopes today bookings and weekly commission metrics to the signed-in specialist', async () => {
    const ownerOverview = await buildAdminOverviewPayload(
      { user: OWNER_USER, isDemo: true },
      { scope: 'lite' },
    );
    const staffMember = ownerOverview.staff[0];
    if (!staffMember) throw new Error('Expected seeded staff member');

    const specialistUser: AdminUser = {
      id: 'spec-day-user',
      email: 'spec-day@example.test',
      fullName: staffMember.name,
      role: 'specialist',
      staffMemberId: staffMember.id,
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };

    const overview = await buildAdminOverviewPayload(
      { user: specialistUser, isDemo: true },
      { scope: 'lite' },
    );
    const summary = buildSpecialistDaySummary(overview);

    expect(summary.staffMember?.id).toBe(staffMember.id);
    for (const bk of summary.todayBookings) {
      expect(bk.staffId).toBe(staffMember.id);
      expect(bk.status).not.toBe('canceled');
    }
    expect(summary.weekTotalPayoutCents).toBe(
      summary.weekCommissionCents + summary.weekTipsCents,
    );
    expect(summary.commissionPercent).toBeGreaterThanOrEqual(0);
  });
});
