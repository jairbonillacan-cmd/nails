import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialDemoDatabase } from '@/lib/demo-seed';
import { toPublicSettingsDTO } from '@/lib/public-dto';
import type { PublicBootstrapData } from '@/lib/repositories/port';
import {
  buildPublicServiceReviews,
  getOrLoadAvailabilityMicroCache,
  getOrLoadPublicBundleSWR,
  invalidatePublicEdgeCache,
  resetPublicEdgeCacheForTests,
  type PublicBundleWithReviews,
} from './public-cache';

function makeBundle(name: string): PublicBundleWithReviews {
  const baseSettings = toPublicSettingsDTO(createInitialDemoDatabase().settings);
  const bootstrap: PublicBootstrapData = {
    settings: {
      ...baseSettings,
      name,
    },
    categories: [],
    services: [],
    addons: [],
    staff: [],
    gallery: [],
    reviewsSummary: { count: 2, average: 5 },
  };
  return {
    bootstrap,
    completedReviews: [
      {
        review: {
          id: 'rev-1',
          serviceId: 'srv-a',
          rating: 5,
          comment: 'Me encantó el rubber',
          clientFirstName: 'Sofía',
          createdAt: '2026-11-28T10:00:00.000Z',
        },
        extraServiceIds: ['srv-b'],
      },
      {
        review: {
          id: 'rev-2',
          serviceId: 'srv-c',
          rating: 5,
          comment: 'Súper duración',
          clientFirstName: 'Valeria',
          createdAt: '2026-11-29T10:00:00.000Z',
        },
        extraServiceIds: [],
      },
    ],
  };
}

describe('public-cache SWR & micro-cache', () => {
  afterEach(() => {
    resetPublicEdgeCacheForTests();
  });

  it('serves fresh SWR hits without calling loader, coalesces in-flight, and refreshes stale-while-revalidate', async () => {
    const loader = vi
      .fn<() => Promise<PublicBundleWithReviews>>()
      .mockResolvedValueOnce(makeBundle('LAIKONA v1'))
      .mockResolvedValueOnce(makeBundle('LAIKONA v2'));

    const [a, b] = await Promise.all([
      getOrLoadPublicBundleSWR(loader, { nowMs: 1_000, enableInTests: true }),
      getOrLoadPublicBundleSWR(loader, { nowMs: 1_000, enableInTests: true }),
    ]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(a.bootstrap.settings.name).toBe('LAIKONA v1');
    expect(b.bootstrap.settings.name).toBe('LAIKONA v1');

    const freshHit = await getOrLoadPublicBundleSWR(loader, {
      nowMs: 10_000,
      enableInTests: true,
    });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(freshHit.bootstrap.settings.name).toBe('LAIKONA v1');

    const staleHit = await getOrLoadPublicBundleSWR(loader, {
      nowMs: 30_000,
      enableInTests: true,
    });
    expect(staleHit.bootstrap.settings.name).toBe('LAIKONA v1');
    expect(loader).toHaveBeenCalledTimes(2);

    await Promise.resolve();
    await Promise.resolve();

    const updatedHit = await getOrLoadPublicBundleSWR(loader, {
      nowMs: 30_500,
      enableInTests: true,
    });
    expect(updatedHit.bootstrap.settings.name).toBe('LAIKONA v2');
  });

  it('invalidates catalog and availability micro-cache immediately and filters completed reviews per service', async () => {
    const availLoader = vi
      .fn<() => Promise<{ tag: string }>>()
      .mockResolvedValueOnce({ tag: 'slot-v1' })
      .mockResolvedValueOnce({ tag: 'slot-v2' });

    const [r1, r2] = await Promise.all([
      getOrLoadAvailabilityMicroCache('k1', availLoader, { nowMs: 5_000, enableInTests: true }),
      getOrLoadAvailabilityMicroCache('k1', availLoader, { nowMs: 5_000, enableInTests: true }),
    ]);
    expect(availLoader).toHaveBeenCalledTimes(1);
    expect(r1.tag).toBe('slot-v1');
    expect(r2.tag).toBe('slot-v1');

    invalidatePublicEdgeCache('availability');
    const r3 = await getOrLoadAvailabilityMicroCache('k1', availLoader, {
      nowMs: 5_100,
      enableInTests: true,
    });
    expect(availLoader).toHaveBeenCalledTimes(2);
    expect(r3.tag).toBe('slot-v2');

    const bundle = makeBundle('LAIKONA');
    const filteredB = buildPublicServiceReviews(bundle.completedReviews, 'srv-b');
    expect(filteredB.studioReviews.map((r) => r.id)).toEqual(['rev-2', 'rev-1']);
    expect(filteredB.serviceReviews.map((r) => r.id)).toEqual(['rev-1']);
  });
});
