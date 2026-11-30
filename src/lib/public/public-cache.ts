import type {
  PublicBootstrapData,
  PublicServiceReviewsData,
} from '@/lib/repositories/port';

export interface PublicBundleWithReviews {
  bootstrap: PublicBootstrapData;
  completedReviews: PublicCompletedReviewEntry[];
}

export interface PublicCompletedReviewEntry {
  review: PublicServiceReviewsData['studioReviews'][number];
  extraServiceIds: string[];
}

interface SwrRecord<T> {
  value: T;
  fetchedAtMs: number;
  generation: number;
}

interface InFlightSwr<T> {
  promise: Promise<T>;
  generation: number;
}

interface AvailabilityMicroEntry<T> {
  value: T;
  fetchedAtMs: number;
  generation: number;
}

interface AvailabilityInFlightEntry<T> {
  promise: Promise<T>;
  generation: number;
}

interface PublicEdgeCacheState {
  catalogGeneration: number;
  availabilityGeneration: number;
  bundleEntry: SwrRecord<PublicBundleWithReviews> | null;
  bundleInFlight: InFlightSwr<PublicBundleWithReviews> | null;
  availabilityCache: Map<string, AvailabilityMicroEntry<unknown>>;
  availabilityInFlight: Map<string, AvailabilityInFlightEntry<unknown>>;
}

const PUBLIC_SWR_FRESH_MS = 20_000;
const PUBLIC_SWR_STALE_MS = 120_000;
const AVAILABILITY_MICRO_CACHE_MS = 2_500;
const AVAILABILITY_CACHE_MAX_ENTRIES = 64;

declare global {
  var nailsPublicEdgeCache: PublicEdgeCacheState | undefined;
}

function getCacheState(): PublicEdgeCacheState {
  if (!globalThis.nailsPublicEdgeCache) {
    globalThis.nailsPublicEdgeCache = {
      catalogGeneration: 1,
      availabilityGeneration: 1,
      bundleEntry: null,
      bundleInFlight: null,
      availabilityCache: new Map(),
      availabilityInFlight: new Map(),
    };
  }
  return globalThis.nailsPublicEdgeCache;
}

function isCacheBypassed(forceEnable?: boolean): boolean {
  if (forceEnable) return false;
  return process.env.NODE_ENV === 'test';
}

export function buildPublicServiceReviews(
  completedReviews: readonly PublicCompletedReviewEntry[],
  serviceId: string | null,
): PublicServiceReviewsData {
  const studioReviews = completedReviews
    .map((entry) => entry.review)
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));

  if (!serviceId) {
    return { studioReviews, serviceReviews: [] };
  }

  const serviceReviews = completedReviews
    .filter(
      (entry) =>
        entry.review.serviceId === serviceId ||
        entry.extraServiceIds.includes(serviceId),
    )
    .map((entry) => ({
      ...entry.review,
      serviceId,
    }))
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));

  return { studioReviews, serviceReviews };
}

export async function getOrLoadPublicBundleSWR(
  loader: () => Promise<PublicBundleWithReviews>,
  options?: { nowMs?: number; enableInTests?: boolean },
): Promise<PublicBundleWithReviews> {
  if (isCacheBypassed(options?.enableInTests)) {
    return loader();
  }

  const state = getCacheState();
  const nowMs = options?.nowMs ?? Date.now();
  const entry = state.bundleEntry;

  if (entry && entry.generation === state.catalogGeneration) {
    const ageMs = nowMs - entry.fetchedAtMs;
    if (ageMs < PUBLIC_SWR_FRESH_MS) {
      return entry.value;
    }
    if (ageMs < PUBLIC_SWR_STALE_MS) {
      if (!state.bundleInFlight || state.bundleInFlight.generation !== state.catalogGeneration) {
        const activeGen = state.catalogGeneration;
        const promise = loader()
          .then((fresh) => {
            if (state.catalogGeneration === activeGen) {
              state.bundleEntry = {
                value: fresh,
                fetchedAtMs: options?.nowMs ?? Date.now(),
                generation: activeGen,
              };
            }
            return fresh;
          })
          .finally(() => {
            if (state.bundleInFlight?.promise === promise) {
              state.bundleInFlight = null;
            }
          });
        state.bundleInFlight = { promise, generation: activeGen };
        void promise.catch(() => {});
      }
      return entry.value;
    }
  }

  if (state.bundleInFlight && state.bundleInFlight.generation === state.catalogGeneration) {
    return state.bundleInFlight.promise;
  }

  const activeGen = state.catalogGeneration;
  const promise = loader()
    .then((fresh) => {
      if (state.catalogGeneration === activeGen) {
        state.bundleEntry = {
          value: fresh,
          fetchedAtMs: options?.nowMs ?? Date.now(),
          generation: activeGen,
        };
      }
      return fresh;
    })
    .finally(() => {
      if (state.bundleInFlight?.promise === promise) {
        state.bundleInFlight = null;
      }
    });
  state.bundleInFlight = { promise, generation: activeGen };
  return promise;
}

export async function getOrLoadAvailabilityMicroCache<T>(
  cacheKey: string,
  loader: () => Promise<T>,
  options?: { nowMs?: number; ttlMs?: number; enableInTests?: boolean },
): Promise<T> {
  if (isCacheBypassed(options?.enableInTests)) {
    return loader();
  }

  const state = getCacheState();
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? AVAILABILITY_MICRO_CACHE_MS;
  const existing = state.availabilityCache.get(cacheKey);

  if (
    existing &&
    existing.generation === state.availabilityGeneration &&
    nowMs - existing.fetchedAtMs < ttlMs
  ) {
    return existing.value as T;
  }

  const inFlight = state.availabilityInFlight.get(cacheKey);
  if (inFlight && inFlight.generation === state.availabilityGeneration) {
    return inFlight.promise as Promise<T>;
  }

  const activeGen = state.availabilityGeneration;
  const promise = loader()
    .then((fresh) => {
      if (state.availabilityGeneration === activeGen) {
        if (state.availabilityCache.size >= AVAILABILITY_CACHE_MAX_ENTRIES) {
          const oldestKey = state.availabilityCache.keys().next().value;
          if (oldestKey !== undefined) {
            state.availabilityCache.delete(oldestKey);
          }
        }
        state.availabilityCache.set(cacheKey, {
          value: fresh,
          fetchedAtMs: options?.nowMs ?? Date.now(),
          generation: activeGen,
        });
      }
      return fresh;
    })
    .finally(() => {
      const current = state.availabilityInFlight.get(cacheKey);
      if (current?.promise === promise) {
        state.availabilityInFlight.delete(cacheKey);
      }
    });

  state.availabilityInFlight.set(cacheKey, { promise, generation: activeGen });
  return promise;
}

export function invalidatePublicEdgeCache(
  scope: 'all' | 'availability' = 'all',
): void {
  const state = getCacheState();
  state.availabilityGeneration += 1;
  state.availabilityCache.clear();
  state.availabilityInFlight.clear();

  if (scope === 'all') {
    state.catalogGeneration += 1;
    state.bundleEntry = null;
    state.bundleInFlight = null;
  }
}

export function resetPublicEdgeCacheForTests(): void {
  globalThis.nailsPublicEdgeCache = undefined;
}
