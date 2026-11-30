import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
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

function isPromiseLike(value: unknown): boolean {
  if (!value || (typeof value !== 'object' && typeof value !== 'function')) {
    return false;
  }
  return value instanceof Promise || typeof (value as { then?: unknown }).then === 'function';
}

describe('public-cache value-only TTL & micro-cache', () => {
  afterEach(() => {
    resetPublicEdgeCacheForTests();
  });

  it('serves fresh TTL hits without calling loader and awaits fresh data inside caller context on expiry', async () => {
    const loader = vi
      .fn<() => Promise<PublicBundleWithReviews>>()
      .mockResolvedValueOnce(makeBundle('LAIKONA v1'))
      .mockResolvedValueOnce(makeBundle('LAIKONA v2'));

    const initial = await getOrLoadPublicBundleSWR(loader, {
      nowMs: 1_000,
      enableInTests: true,
    });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(initial.bootstrap.settings.name).toBe('LAIKONA v1');

    const freshHit = await getOrLoadPublicBundleSWR(loader, {
      nowMs: 10_000,
      enableInTests: true,
    });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(freshHit.bootstrap.settings.name).toBe('LAIKONA v1');

    const refreshedHit = await getOrLoadPublicBundleSWR(loader, {
      nowMs: 50_000,
      enableInTests: true,
    });
    expect(loader).toHaveBeenCalledTimes(2);
    expect(refreshedHit.bootstrap.settings.name).toBe('LAIKONA v2');
  });

  it('invalidates catalog and availability micro-cache immediately and filters completed reviews per service', async () => {
    const availLoader = vi
      .fn<() => Promise<{ tag: string }>>()
      .mockResolvedValueOnce({ tag: 'slot-v1' })
      .mockResolvedValueOnce({ tag: 'slot-v2' });

    const r1 = await getOrLoadAvailabilityMicroCache('k1', availLoader, {
      nowMs: 5_000,
      enableInTests: true,
    });
    const r2 = await getOrLoadAvailabilityMicroCache('k1', availLoader, {
      nowMs: 5_500,
      enableInTests: true,
    });
    expect(availLoader).toHaveBeenCalledTimes(1);
    expect(r1.tag).toBe('slot-v1');
    expect(r2.tag).toBe('slot-v1');

    invalidatePublicEdgeCache('availability');
    const r3 = await getOrLoadAvailabilityMicroCache('k1', availLoader, {
      nowMs: 5_600,
      enableInTests: true,
    });
    expect(availLoader).toHaveBeenCalledTimes(2);
    expect(r3.tag).toBe('slot-v2');

    const bundle = makeBundle('LAIKONA');
    const filteredB = buildPublicServiceReviews(bundle.completedReviews, 'srv-b');
    expect(filteredB.studioReviews.map((r) => r.id)).toEqual(['rev-2', 'rev-1']);
    expect(filteredB.serviceReviews.map((r) => r.id)).toEqual(['rev-1']);
  });

  it('never stores Promise instances in globalThis cache and never poisons state across expirations or errors', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            deltaMs: fc.integer({ min: 0, max: 150_000 }),
            shouldFail: fc.boolean(),
            invalidate: fc.constantFrom<'none' | 'availability' | 'all'>(
              'none',
              'availability',
              'all',
            ),
            availKey: fc.constantFrom('srv-a', 'srv-b'),
          }),
          { minLength: 1, maxLength: 15 },
        ),
        async (steps) => {
          resetPublicEdgeCacheForTests();
          let clockMs = 1_000;
          let seq = 0;
          let lastLoadedAtMs: number | null = null;

          for (const step of steps) {
            clockMs += step.deltaMs;
            if (step.invalidate !== 'none') {
              invalidatePublicEdgeCache(step.invalidate);
              if (step.invalidate === 'all') {
                lastLoadedAtMs = null;
              }
            }

            const expectsFreshHit =
              lastLoadedAtMs !== null && clockMs - lastLoadedAtMs < 45_000;

            if (step.shouldFail && !expectsFreshHit) {
              await expect(
                getOrLoadPublicBundleSWR(
                  async () => {
                    throw new Error('transient');
                  },
                  { nowMs: clockMs, enableInTests: true },
                ),
              ).rejects.toThrow('transient');
              lastLoadedAtMs = null;
            } else {
              const version = `v${++seq}`;
              const bundle = await getOrLoadPublicBundleSWR(
                async () => {
                  if (step.shouldFail) {
                    throw new Error('should-not-call-loader-on-fresh-hit');
                  }
                  return makeBundle(version);
                },
                { nowMs: clockMs, enableInTests: true },
              );
              expect(bundle.bootstrap.settings.name.length).toBeGreaterThan(0);
              if (!expectsFreshHit) {
                lastLoadedAtMs = clockMs;
              }

              const avail = await getOrLoadAvailabilityMicroCache(
                step.availKey,
                async () => ({ key: step.availKey, seq }),
                { nowMs: clockMs, enableInTests: true },
              );
              expect(avail.key).toBe(step.availKey);
            }

            const cache = globalThis.nailsPublicEdgeCache;
            if (cache) {
              expect(isPromiseLike(cache.bundleEntry)).toBe(false);
              expect(isPromiseLike(cache.bundleEntry?.value)).toBe(false);
              for (const val of cache.availabilityCache.values()) {
                expect(isPromiseLike(val)).toBe(false);
                expect(isPromiseLike(val.value)).toBe(false);
              }
              expect('bundleInFlight' in cache).toBe(false);
              expect('availabilityInFlight' in cache).toBe(false);
            }
          }
        },
      ),
      { numRuns: 30 },
    );
  });
});
