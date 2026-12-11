import { afterEach, describe, expect, it } from 'vitest';
import { buildAdminOverviewPayload } from '@/lib/admin/overview-loader';
import type { AdminOverviewPayload } from '@/components/admin/AdminProvider';
import {
  ADMIN_CACHE_KEYS,
  clearAdminCacheForTests,
  getAdminCacheSnapshot,
  getAdminOverviewCacheSnapshot,
  invalidateAdminDomain,
  isAdminCacheStale,
  mutateAdminCache,
  mutateAdminOverviewCache,
  type AdminCacheDomain,
} from './useAdminCache';

const SAMPLE_KEYS = {
  overview: ADMIN_CACHE_KEYS.overview,
  bookingsExact: ADMIN_CACHE_KEYS.bookings,
  bookingsRange: '/api/admin/bookings?from=2026-11-23&to=2026-11-29&staff=all',
  reportsMonth: ADMIN_CACHE_KEYS.reports('month'),
  reportsWeek: ADMIN_CACHE_KEYS.reports('7d'),
  clientsExact: ADMIN_CACHE_KEYS.clients,
  clientsInactive: ADMIN_CACHE_KEYS.clientsInactive(45),
  packages: ADMIN_CACHE_KEYS.packages,
  campaigns: ADMIN_CACHE_KEYS.campaigns,
  waThreads: ADMIN_CACHE_KEYS.whatsappThreads('unread', 'sofia'),
  waDetail: ADMIN_CACHE_KEYS.whatsappThreadDetail('thread-1'),
  waReminders: ADMIN_CACHE_KEYS.whatsappReminders,
  waSettings: ADMIN_CACHE_KEYS.whatsappSettings,
} as const;

type SampleKeyName = keyof typeof SAMPLE_KEYS;

function seedAllCacheKeys(): void {
  for (const [name, key] of Object.entries(SAMPLE_KEYS)) {
    mutateAdminCache(key, { seeded: name });
  }
}

function collectStaleKeys(): SampleKeyName[] {
  const stale: SampleKeyName[] = [];
  for (const [name, key] of Object.entries(SAMPLE_KEYS) as Array<[SampleKeyName, string]>) {
    if (isAdminCacheStale(key)) {
      stale.push(name);
    }
  }
  return stale.toSorted();
}

afterEach(() => {
  clearAdminCacheForTests();
});

describe('invalidateAdminDomain', () => {
  const matrix: ReadonlyArray<{
    domain: AdminCacheDomain;
    expectedCleared: readonly SampleKeyName[];
  }> = [
    {
      domain: 'bookings',
      expectedCleared: [
        'bookingsExact',
        'bookingsRange',
        'campaigns',
        'clientsExact',
        'clientsInactive',
        'packages',
        'reportsMonth',
        'reportsWeek',
        'waDetail',
        'waReminders',
        'waThreads',
      ],
    },
    {
      domain: 'cash',
      expectedCleared: ['bookingsExact', 'bookingsRange', 'reportsMonth', 'reportsWeek'],
    },
    {
      domain: 'clients',
      expectedCleared: [
        'bookingsExact',
        'bookingsRange',
        'campaigns',
        'clientsExact',
        'clientsInactive',
        'packages',
        'waDetail',
        'waThreads',
      ],
    },
    {
      domain: 'packages',
      expectedCleared: [
        'bookingsExact',
        'bookingsRange',
        'clientsExact',
        'clientsInactive',
        'packages',
        'reportsMonth',
        'reportsWeek',
      ],
    },
    {
      domain: 'campaigns',
      expectedCleared: [
        'campaigns',
        'clientsExact',
        'clientsInactive',
        'waDetail',
        'waThreads',
      ],
    },
    {
      domain: 'staff',
      expectedCleared: ['bookingsExact', 'bookingsRange', 'reportsMonth', 'reportsWeek'],
    },
    {
      domain: 'services',
      expectedCleared: [
        'bookingsExact',
        'bookingsRange',
        'packages',
        'reportsMonth',
        'reportsWeek',
      ],
    },
    {
      domain: 'availability',
      expectedCleared: ['bookingsExact', 'bookingsRange', 'reportsMonth', 'reportsWeek'],
    },
    {
      domain: 'whatsapp',
      expectedCleared: ['waDetail', 'waReminders', 'waSettings', 'waThreads'],
    },
    {
      domain: 'settings',
      expectedCleared: [
        'bookingsExact',
        'bookingsRange',
        'campaigns',
        'reportsMonth',
        'reportsWeek',
        'waSettings',
      ],
    },
  ];

  for (const { domain, expectedCleared } of matrix) {
    it(`marks derived cache prefixes stale for domain "${domain}" without blanking overview or snapshots`, () => {
      seedAllCacheKeys();
      invalidateAdminDomain(domain);
      expect(isAdminCacheStale(SAMPLE_KEYS.overview)).toBe(false);
      expect(getAdminCacheSnapshot(SAMPLE_KEYS.overview)).toEqual({ seeded: 'overview' });
      expect(collectStaleKeys()).toEqual([...expectedCleared].toSorted());
      for (const staleName of expectedCleared) {
        expect(getAdminCacheSnapshot(SAMPLE_KEYS[staleName])).toEqual({ seeded: staleName });
      }
    });
  }

  it('merges and deduplicates stale prefixes without blanking snapshots when multiple domains are passed', () => {
    seedAllCacheKeys();
    invalidateAdminDomain('cash', 'whatsapp');
    expect(isAdminCacheStale(SAMPLE_KEYS.overview)).toBe(false);
    expect(getAdminCacheSnapshot(SAMPLE_KEYS.overview)).toEqual({ seeded: 'overview' });
    expect(collectStaleKeys()).toEqual([
      'bookingsExact',
      'bookingsRange',
      'reportsMonth',
      'reportsWeek',
      'waDetail',
      'waReminders',
      'waSettings',
      'waThreads',
    ]);
    expect(getAdminCacheSnapshot(SAMPLE_KEYS.bookingsExact)).toEqual({ seeded: 'bookingsExact' });
    expect(getAdminCacheSnapshot(SAMPLE_KEYS.waThreads)).toEqual({ seeded: 'waThreads' });

    clearAdminCacheForTests();
    expect(getAdminCacheSnapshot(SAMPLE_KEYS.overview)).toBeUndefined();
    expect(getAdminCacheSnapshot(SAMPLE_KEYS.bookingsExact)).toBeUndefined();
  });

  it('omits the removed dead operations cache key', () => {
    expect('operations' in ADMIN_CACHE_KEYS).toBe(false);
  });

  it('targets overviewLite in mutateAdminOverviewCache and invalidates loyalty and inventory domains', async () => {
    const overview = await buildAdminOverviewPayload(
      {
        user: {
          id: 'cache-test-owner',
          email: 'owner@example.test',
          fullName: 'Karla Dueña',
          role: 'owner',
          staffMemberId: null,
          isActive: true,
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        isDemo: true,
      },
      { scope: 'lite' },
    );
    mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite, overview);
    expect(getAdminOverviewCacheSnapshot()?.serverTodayKey).toBe(overview.serverTodayKey);

    mutateAdminOverviewCache((current) =>
      current ? { ...current, serverTodayKey: '2099-01-01' } : current,
    );
    expect(
      getAdminCacheSnapshot<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite)?.serverTodayKey,
    ).toBe('2099-01-01');

    const loyaltyKey = ADMIN_CACHE_KEYS.domain('loyalty');
    const inventoryKey = ADMIN_CACHE_KEYS.inventory;
    mutateAdminCache(loyaltyKey, { ok: true });
    mutateAdminCache(inventoryKey, { ok: true });
    invalidateAdminDomain('loyalty', 'inventory');
    expect(isAdminCacheStale(loyaltyKey, 60_000)).toBe(true);
    expect(isAdminCacheStale(inventoryKey, 60_000)).toBe(true);
  });
});
