import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { assertSameOriginAdminRequest } from './admin-csrf';

function makeAdminRequest(
  path: string,
  method = 'POST',
  headers?: Record<string, string>,
): NextRequest {
  return new NextRequest(`https://laikona.devand.net${path}`, {
    method,
    headers,
  });
}

describe('assertSameOriginAdminRequest', () => {
  it('allows same-origin mutations and non-sensitive GET requests', () => {
    expect(
      assertSameOriginAdminRequest(
        makeAdminRequest('/api/admin/bookings', 'POST', {
          origin: 'https://laikona.devand.net',
          'sec-fetch-site': 'same-origin',
        }),
      ),
    ).toBeNull();

    expect(
      assertSameOriginAdminRequest(
        makeAdminRequest('/api/admin/bookings', 'GET', {
          'sec-fetch-site': 'cross-site',
        }),
      ),
    ).toBeNull();

    expect(
      assertSameOriginAdminRequest(
        makeAdminRequest('/api/admin/bookings', 'POST'),
      ),
    ).toBeNull();
  });

  it('rejects cross-site Sec-Fetch-Site and mismatched or null Origin headers on mutations', async () => {
    const crossSite = assertSameOriginAdminRequest(
      makeAdminRequest('/api/admin/brand', 'PATCH', {
        origin: 'https://evil.example',
        'sec-fetch-site': 'cross-site',
      }),
    );
    expect(crossSite?.status).toBe(403);
    expect(crossSite?.headers.get('cache-control')).toBe('private, no-store');
    expect(crossSite?.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const nullOrigin = assertSameOriginAdminRequest(
      makeAdminRequest('/api/admin/session', 'DELETE', {
        origin: 'null',
      }),
    );
    expect(nullOrigin?.status).toBe(403);

    const mismatchedReferer = assertSameOriginAdminRequest(
      makeAdminRequest('/api/admin/team', 'POST', {
        referer: 'https://evil.example/phish',
      }),
    );
    expect(mismatchedReferer?.status).toBe(403);

    const sameSiteSubdomain = assertSameOriginAdminRequest(
      makeAdminRequest('/api/admin/operations', 'POST', {
        'sec-fetch-site': 'same-site',
      }),
    );
    expect(sameSiteSubdomain?.status).toBe(403);
  });

  it('rejects cross-site sensitive CSV and ARCO export GET requests', () => {
    const csvBlock = assertSameOriginAdminRequest(
      makeAdminRequest('/api/admin/operations?export=csv', 'GET', {
        'sec-fetch-site': 'cross-site',
      }),
    );
    expect(csvBlock?.status).toBe(403);

    const arcoBlock = assertSameOriginAdminRequest(
      makeAdminRequest('/api/admin/clients?exportClientId=cli-1', 'GET', {
        referer: 'https://evil.example/',
      }),
    );
    expect(arcoBlock?.status).toBe(403);
  });

  it('honors reverse-proxy x-forwarded-host and x-forwarded-proto', () => {
    const res = assertSameOriginAdminRequest(
      new NextRequest('http://127.0.0.1:3000/api/admin/brand', {
        method: 'PATCH',
        headers: {
          origin: 'https://laikona.devand.net',
          'x-forwarded-host': 'laikona.devand.net',
          'x-forwarded-proto': 'https',
          'sec-fetch-site': 'same-origin',
        },
      }),
    );
    expect(res).toBeNull();
  });
});
