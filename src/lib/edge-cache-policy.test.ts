import { describe, expect, it } from 'vitest';
import {
  EDGE_BROWSER_CACHE_CONTROL_VALUE,
  EDGE_CACHE_CONTROL_VALUE,
  EDGE_CACHE_INVALIDATING_API_PREFIXES,
  EDGE_CACHEABLE_PUBLIC_PATHS,
  buildPublicEdgeCacheKeys,
  isEdgeCacheableHtmlResponse,
  isEdgeCacheablePublicRequest,
  shouldPurgePublicEdgeCache,
} from './edge-cache-policy';

describe('edge-cache-policy', () => {
  it('allows anonymous clean GETs only on allowlisted public HTML routes', () => {
    for (const path of EDGE_CACHEABLE_PUBLIC_PATHS) {
      const req = new Request(`https://laikonanails.com${path}`, { method: 'GET' });
      expect(isEdgeCacheablePublicRequest(req)).toBe(true);
    }

    expect(
      isEdgeCacheablePublicRequest(new Request('https://laikonanails.com/reservar')),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(new Request('https://laikonanails.com/admin')),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(new Request('https://laikonanails.com/mis-citas')),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(new Request('https://laikonanails.com/cita/abc123')),
    ).toBe(false);
  });

  it('bypasses edge cache on non-GET, query strings, RSC/prefetch headers, auth headers, and session cookies', () => {
    expect(
      isEdgeCacheablePublicRequest(
        new Request('https://laikonanails.com/', { method: 'POST' }),
      ),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(
        new Request('https://laikonanails.com/?utm_source=ig'),
      ),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(
        new Request('https://laikonanails.com/', { headers: { rsc: '1' } }),
      ),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(
        new Request('https://laikonanails.com/', {
          headers: { 'next-router-prefetch': '1' },
        }),
      ),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(
        new Request('https://laikonanails.com/', {
          headers: { authorization: 'Bearer tok' },
        }),
      ),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(
        new Request('https://laikonanails.com/', {
          headers: { cookie: 'nails_admin_session=signed.value' },
        }),
      ),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(
        new Request('https://laikonanails.com/', {
          headers: { cookie: 'nails_client_portal=signed.value' },
        }),
      ),
    ).toBe(false);
    expect(
      isEdgeCacheablePublicRequest(
        new Request('https://laikonanails.com/', {
          headers: { cookie: 'theme_pref=light' },
        }),
      ),
    ).toBe(true);
  });

  it('only caches 200 text/html responses without Set-Cookie or private/no-store', () => {
    expect(
      isEdgeCacheableHtmlResponse(
        new Response('<html></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      ),
    ).toBe(true);

    expect(
      isEdgeCacheableHtmlResponse(
        new Response('<html></html>', {
          status: 500,
          headers: { 'content-type': 'text/html' },
        }),
      ),
    ).toBe(false);

    expect(
      isEdgeCacheableHtmlResponse(
        new Response('{}', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ).toBe(false);

    expect(
      isEdgeCacheableHtmlResponse(
        new Response('<html></html>', {
          status: 200,
          headers: {
            'content-type': 'text/html',
            'set-cookie': 'foo=bar; HttpOnly',
          },
        }),
      ),
    ).toBe(false);

    expect(
      isEdgeCacheableHtmlResponse(
        new Response('<html></html>', {
          status: 200,
          headers: {
            'content-type': 'text/html',
            'cache-control': 'private, no-store',
          },
        }),
      ),
    ).toBe(false);

    expect(EDGE_CACHE_CONTROL_VALUE).toContain('s-maxage=45');
    expect(EDGE_BROWSER_CACHE_CONTROL_VALUE).toBe('no-cache');
  });

  it('purges edge cache only on successful mutating admin catalog/brand/team requests', () => {
    const okRes = new Response(JSON.stringify({ ok: true }), { status: 200 });
    const errRes = new Response(JSON.stringify({ error: 'denied' }), { status: 403 });

    for (const prefix of EDGE_CACHE_INVALIDATING_API_PREFIXES) {
      expect(
        shouldPurgePublicEdgeCache(
          new Request(`https://laikonanails.com${prefix}`, { method: 'PATCH' }),
          okRes,
        ),
      ).toBe(true);
      expect(
        shouldPurgePublicEdgeCache(
          new Request(`https://laikonanails.com${prefix}/sub-id`, { method: 'POST' }),
          okRes,
        ),
      ).toBe(true);
      expect(
        shouldPurgePublicEdgeCache(
          new Request(`https://laikonanails.com${prefix}`, { method: 'GET' }),
          okRes,
        ),
      ).toBe(false);
      expect(
        shouldPurgePublicEdgeCache(
          new Request(`https://laikonanails.com${prefix}`, { method: 'PATCH' }),
          errRes,
        ),
      ).toBe(false);
    }

    expect(
      shouldPurgePublicEdgeCache(
        new Request('https://laikonanails.com/api/admin/cash', { method: 'POST' }),
        okRes,
      ),
    ).toBe(false);
  });

  it('builds normalized public cache keys for an origin', () => {
    const keys = buildPublicEdgeCacheKeys('https://laikonanails.com/');
    expect(keys).toEqual([
      'https://laikonanails.com/',
      'https://laikonanails.com/links',
      'https://laikonanails.com/aviso-de-privacidad',
    ]);
  });
});
