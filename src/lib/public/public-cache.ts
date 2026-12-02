import { revalidateTag } from 'next/cache';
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

interface AvailabilityMicroEntry<T> {
  value: T;
  fetchedAtMs: number;
  generation: number;
}

interface PublicEdgeCacheState {
  catalogGeneration: number;
  availabilityGeneration: number;
  bundleEntry: SwrRecord<PublicBundleWithReviews> | null;
  availabilityCache: Map<string, AvailabilityMicroEntry<unknown>>;
}

const PUBLIC_BUNDLE_TTL_MS = 45_000;
const AVAILABILITY_MICRO_CACHE_MS = 3_000;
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
      availabilityCache: new Map(),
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
  options?: { nowMs?: number; ttlMs?: number; enableInTests?: boolean },
): Promise<PublicBundleWithReviews> {
  if (isCacheBypassed(options?.enableInTests)) {
    return loader();
  }

  const state = getCacheState();
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs = options?.ttlMs ?? PUBLIC_BUNDLE_TTL_MS;
  const entry = state.bundleEntry;

  if (
    entry &&
    entry.generation === state.catalogGeneration &&
    nowMs - entry.fetchedAtMs < ttlMs
  ) {
    return entry.value;
  }

  const activeGen = state.catalogGeneration;
  const fresh = await loader();
  if (state.catalogGeneration === activeGen) {
    state.bundleEntry = {
      value: fresh,
      fetchedAtMs: options?.nowMs ?? Date.now(),
      generation: activeGen,
    };
  }
  return fresh;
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

  const activeGen = state.availabilityGeneration;
  const fresh = await loader();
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
}

export const PUBLIC_CATALOG_CACHE_TAG = 'public-catalog';
export const PUBLIC_CATALOG_REVALIDATE_SECONDS = 60;

export function isSharedPublicCacheEnabled(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function invalidatePublicEdgeCache(
  scope: 'all' | 'availability' = 'all',
): void {
  const state = getCacheState();
  state.availabilityGeneration += 1;
  state.availabilityCache.clear();

  if (scope === 'all') {
    state.catalogGeneration += 1;
    state.bundleEntry = null;
    if (isSharedPublicCacheEnabled()) {
      revalidateTag(PUBLIC_CATALOG_CACHE_TAG, { expire: 0 });
    }
  }
}

export function resetPublicEdgeCacheForTests(): void {
  globalThis.nailsPublicEdgeCache = undefined;
}
