export const EDGE_CACHEABLE_PUBLIC_PATHS: ReadonlySet<string> = new Set([
  '/',
  '/links',
  '/aviso-de-privacidad',
]);

export const EDGE_CACHE_INVALIDATING_API_PREFIXES: readonly string[] = [
  '/api/admin/brand',
  '/api/admin/services',
  '/api/admin/team',
  '/api/admin/onboarding',
  '/api/admin/availability',
];

export const EDGE_CACHE_CONTROL_VALUE =
  'public, max-age=0, s-maxage=45, stale-while-revalidate=180';

export const EDGE_BROWSER_CACHE_CONTROL_VALUE = 'no-cache';

const PRIVATE_COOKIE_NAMES = ['nails_admin_session=', 'nails_client_portal='];

export function isEdgeCacheablePublicRequest(request: Request): boolean {
  if (request.method !== 'GET') return false;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return false;
  }
  if (!EDGE_CACHEABLE_PUBLIC_PATHS.has(url.pathname)) return false;
  if (url.search !== '') return false;

  const headers = request.headers;
  if (
    headers.has('rsc') ||
    headers.has('next-router-state-tree') ||
    headers.has('next-router-prefetch') ||
    headers.has('next-action') ||
    headers.has('authorization')
  ) {
    return false;
  }

  const cookie = headers.get('cookie') ?? '';
  if (cookie && PRIVATE_COOKIE_NAMES.some((name) => cookie.includes(name))) {
    return false;
  }

  return true;
}

export function isEdgeCacheableHtmlResponse(response: Response): boolean {
  if (response.status !== 200) return false;
  if (response.headers.has('set-cookie')) return false;
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (!contentType.includes('text/html')) return false;
  const cacheControl = (response.headers.get('cache-control') ?? '').toLowerCase();
  if (cacheControl.includes('private') || cacheControl.includes('no-store')) {
    return false;
  }
  return true;
}

export function shouldPurgePublicEdgeCache(request: Request, response: Response): boolean {
  const method = request.method.toUpperCase();
  if (method !== 'POST' && method !== 'PATCH' && method !== 'PUT' && method !== 'DELETE') {
    return false;
  }
  if (!response.ok) return false;
  let pathname = '';
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return false;
  }
  return EDGE_CACHE_INVALIDATING_API_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function buildPublicEdgeCacheKeys(origin: string): string[] {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return Array.from(EDGE_CACHEABLE_PUBLIC_PATHS).map((p) => `${cleanOrigin}${p}`);
}
