import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import { getRepository } from '@/lib/repositories/db';
import {
  isSharedPublicCacheEnabled,
  PUBLIC_CATALOG_CACHE_TAG,
  PUBLIC_CATALOG_REVALIDATE_SECONDS,
} from '@/lib/public/public-cache';

const loadSharedPublicBootstrap = unstable_cache(
  async () => getRepository().getPublicBootstrap(),
  ['public-bootstrap-v1'],
  { tags: [PUBLIC_CATALOG_CACHE_TAG], revalidate: PUBLIC_CATALOG_REVALIDATE_SECONDS },
);

const loadSharedStudioReviews = unstable_cache(
  async () => getRepository().getPublicReviewsForService(null),
  ['public-studio-reviews-v1'],
  { tags: [PUBLIC_CATALOG_CACHE_TAG], revalidate: PUBLIC_CATALOG_REVALIDATE_SECONDS },
);

export const getCachedPublicBootstrap = cache(async () =>
  isSharedPublicCacheEnabled()
    ? loadSharedPublicBootstrap()
    : getRepository().getPublicBootstrap(),
);

export const getCachedStudioReviews = cache(async () =>
  isSharedPublicCacheEnabled()
    ? loadSharedStudioReviews()
    : getRepository().getPublicReviewsForService(null),
);

export const getCachedPublicSettings = cache(async () => {
  const bootstrap = await getCachedPublicBootstrap();
  return bootstrap.settings;
});

export const getCachedPublicServiceBySlug = cache(async (slug: string) => {
  const trimmed = slug.trim();
  if (!trimmed) return null;
  const bootstrap = await getCachedPublicBootstrap();
  const matched = bootstrap.services.find((service) => service.slug === trimmed);
  if (matched) return matched;
  return getRepository().getPublicServiceBySlug(trimmed);
});
