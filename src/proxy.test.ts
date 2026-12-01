import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { proxy } from './proxy';

afterEach(() => {
  vi.unstubAllEnvs();
});

function requestFor(path: string): NextRequest {
  return new NextRequest(`http://localhost:3000${path}`);
}

describe('admin proxy', () => {
  it('sends an anonymous visitor to login and keeps the deep link to return to', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const res = proxy(requestFor('/admin/citas?date=2026-12-02&staff=staff-tere'));
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.pathname).toBe('/admin/login');
    expect(location.searchParams.get('next')).toBe('/admin/citas?date=2026-12-02&staff=staff-tere');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });

  it('does not add next for the dashboard itself and lets the login page through', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    const home = proxy(requestFor('/admin'));
    expect(new URL(home.headers.get('location') ?? '').search).toBe('');
    const login = proxy(requestFor('/admin/login?next=%2Fadmin%2Fcaja'));
    expect(login.headers.get('location')).toBeNull();
  });
});
