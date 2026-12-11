import { describe, expect, it, vi } from 'vitest';
import { buildAdminOverviewPayload } from '@/lib/admin/overview-loader';
import { clearAdminCacheForTests } from '@/lib/hooks/useAdminCache';
import { selectWhatsAppAttentionCounts } from '@/lib/metrics';
import type { AdminUser } from '@/lib/types';
import {
  buildFooterNavItems,
  buildPrimaryNavGroups,
  getTopBarNewBookingVariant,
  prefetchAdminRoute,
  ROUTES_WITH_OWN_PRIMARY_CTA,
} from './adminNavConfig';

const OWNER_USER: AdminUser = {
  id: 'nav-test-owner',
  email: 'nav-owner@example.test',
  fullName: 'Karla Dueña',
  role: 'owner',
  staffMemberId: null,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

describe('adminNavConfig CTA hierarchy and RBAC navigation', () => {
  it('demotes top bar new booking CTA on routes that own a primary CTA and hides it on Agenda', () => {
    expect(getTopBarNewBookingVariant('/admin/citas')).toBe('hidden');
    for (const route of ROUTES_WITH_OWN_PRIMARY_CTA) {
      expect(getTopBarNewBookingVariant(route)).toBe('secondary');
    }
    expect(getTopBarNewBookingVariant('/admin')).toBe('primary');
    expect(getTopBarNewBookingVariant('/admin/whatsapp')).toBe('primary');
    expect(getTopBarNewBookingVariant('/admin/reportes')).toBe('primary');
    expect(getTopBarNewBookingVariant('/admin/marca')).toBe('primary');
  });

  it('filters sidebar navigation cleanly by role without exposing restricted modules to specialists', async () => {
    const ownerOverview = await buildAdminOverviewPayload(
      { user: OWNER_USER, isDemo: true },
      { scope: 'lite' },
    );
    const firstStaff = ownerOverview.staff[0];
    if (!firstStaff) throw new Error('Expected at least one seeded staff member');

    const specialistUser: AdminUser = {
      id: 'nav-test-spec',
      email: 'nav-spec@example.test',
      fullName: firstStaff.name,
      role: 'specialist',
      staffMemberId: firstStaff.id,
      isActive: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const specOverview = await buildAdminOverviewPayload(
      { user: specialistUser, isDemo: true },
      { scope: 'lite' },
    );

    const ownerIds = buildPrimaryNavGroups(ownerOverview)
      .flatMap((g) => g.items)
      .map((i) => i.id);
    expect(ownerIds).toContain('overview');
    expect(ownerIds).toContain('bookings');
    expect(ownerIds).toContain('whatsapp');
    expect(ownerIds).toContain('cash');
    expect(ownerIds).toContain('inventory');

    const specIds = buildPrimaryNavGroups(specOverview)
      .flatMap((g) => g.items)
      .map((i) => i.id);
    expect(specIds).toContain('overview');
    expect(specIds).toContain('bookings');
    expect(specIds).toContain('cash');
    expect(specIds).toContain('availability');
    expect(specIds).not.toContain('whatsapp');
    expect(specIds).not.toContain('clients');
    expect(specIds).not.toContain('inventory');
    expect(specIds).not.toContain('loyalty');
    expect(specIds).not.toContain('team');
    expect(buildFooterNavItems(specOverview)).toHaveLength(0);
  });

  it('unifies WhatsApp sidebar badge with unread, failed messages, and failed reminders and avoids invalid report prefetches', async () => {
    const ownerOverview = await buildAdminOverviewPayload(
      { user: OWNER_USER, isDemo: true },
      { scope: 'lite' },
    );
    const enriched = {
      ...ownerOverview,
      whatsappInboxSummary: {
        unreadCount: 2,
        failedCount: 3,
        failedRemindersCount: 1,
        pendingRemindersCount: 4,
        windowOpenCount: 2,
        totalThreads: 5,
      },
    };
    const whatsappNavItem = buildPrimaryNavGroups(enriched)
      .flatMap((g) => g.items)
      .find((i) => i.id === 'whatsapp');
    expect(whatsappNavItem?.badge).toBe(
      String(selectWhatsAppAttentionCounts(enriched.whatsappInboxSummary).totalAttentionCount),
    );

    clearAdminCacheForTests();
    const fetchedUrls: string[] = [];
    const routerPrefetches: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      fetchedUrls.push(String(input));
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    try {
      prefetchAdminRoute('reports', '/admin/reportes', ownerOverview, (href) => {
        routerPrefetches.push(href);
      });
      await Promise.resolve();
      expect(routerPrefetches).toEqual(['/admin/reportes']);
      expect(fetchedUrls.some((url) => url.includes('period=week'))).toBe(false);
      expect(fetchedUrls.some((url) => url.includes('period=month'))).toBe(true);
    } finally {
      fetchSpy.mockRestore();
      clearAdminCacheForTests();
    }
  });
});
