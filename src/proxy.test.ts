import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { config, proxy } from './proxy';

afterEach(() => {
  vi.unstubAllEnvs();
});

function requestFor(
  path: string,
  init?: { method?: string; headers?: Record<string, string> },
): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`, {
    method: init?.method ?? 'GET',
    headers: init?.headers,
  });
}

describe('admin proxy', () => {
  it('sends an anonymous visitor to login, keeps the deep link, and marks noindex', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const res = proxy(requestFor('/admin/citas?date=2026-12-02&staff=staff-tere'));
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.pathname).toBe('/admin/login');
    expect(location.searchParams.get('next')).toBe('/admin/citas?date=2026-12-02&staff=staff-tere');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('does not add next for the dashboard itself, tags login route, and strips spoofed login headers', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const home = proxy(requestFor('/admin'));
    expect(new URL(home.headers.get('location') ?? '').search).toBe('');
    const login = proxy(requestFor('/admin/login?next=%2Fadmin%2Fcaja'));
    expect(login.headers.get('location')).toBeNull();
    expect(login.headers.get('x-middleware-request-x-nails-admin-login')).toBe('1');

    const authedWithSpoof = proxy(
      requestFor('/admin', {
        headers: {
          cookie: 'nails_admin_session=payloadpart.signaturepart',
          'x-nails-admin-login': '1',
        },
      }),
    );
    expect(authedWithSpoof.headers.get('location')).toBeNull();
    expect(authedWithSpoof.headers.get('x-middleware-request-x-nails-admin-login')).toBeNull();
  });

  it('blocks cross-site mutations on /api/admin/* while allowing same-origin requests', () => {
    expect(config.matcher).toContain('/api/admin/:path*');

    const blocked = proxy(
      requestFor('/api/admin/brand', {
        method: 'PATCH',
        headers: {
          origin: 'https://attacker.example',
          'sec-fetch-site': 'cross-site',
        },
      }),
    );
    expect(blocked.status).toBe(403);
    expect(blocked.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const allowed = proxy(
      requestFor('/api/admin/brand', {
        method: 'PATCH',
        headers: {
          origin: 'http://localhost:3000',
          'sec-fetch-site': 'same-origin',
        },
      }),
    );
    expect(allowed.status).toBe(200);
  });
});
