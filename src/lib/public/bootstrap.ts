import { cache } from 'react';
import { getRepository } from '@/lib/repositories/db';

export const getCachedPublicBootstrap = cache(async () =>
  getRepository().getPublicBootstrap(),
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
