import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const revalidateTag = vi.fn();

vi.mock('next/cache', () => ({
  revalidateTag: (...args: unknown[]) => revalidateTag(...args),
}));

const { invalidatePublicEdgeCache, PUBLIC_CATALOG_CACHE_TAG, resetPublicEdgeCacheForTests } =
  await import('./public-cache');

describe('shared public catalog cache invalidation', () => {
  beforeEach(() => {
    revalidateTag.mockClear();
    resetPublicEdgeCacheForTests();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('expires the public-catalog tag immediately when a catalog write runs in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    invalidatePublicEdgeCache('all');
    expect(revalidateTag).toHaveBeenCalledTimes(1);
    expect(revalidateTag).toHaveBeenCalledWith(PUBLIC_CATALOG_CACHE_TAG, { expire: 0 });
  });

  it('leaves the catalog tag alone for availability-only changes', () => {
    vi.stubEnv('NODE_ENV', 'production');
    invalidatePublicEdgeCache('availability');
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it('is called by every admin route that writes public catalog data', () => {
    const catalogRoutes = ['services', 'team', 'brand', 'packages', 'onboarding'];
    for (const route of catalogRoutes) {
      const source = readFileSync(resolve(process.cwd(), `src/app/api/admin/${route}/route.ts`), 'utf8');
      expect(source, `/api/admin/${route} must invalidate the public catalog`).toContain(
        'invalidatePublicEdgeCache(',
      );
    }
  });

  it('never touches the shared cache outside production', () => {
    vi.stubEnv('NODE_ENV', 'development');
    invalidatePublicEdgeCache('all');
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
