import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildAdminLoginHref, sanitizeAdminReturnPath } from './admin-return-path';

describe('sanitizeAdminReturnPath', () => {
  it('keeps internal admin deep links with their query', () => {
    expect(sanitizeAdminReturnPath('/admin/citas?date=2026-12-02&staff=staff-tere')).toBe(
      '/admin/citas?date=2026-12-02&staff=staff-tere',
    );
    expect(sanitizeAdminReturnPath('/admin')).toBe('/admin');
  });

  it('falls back to the dashboard for anything outside /admin or looping to login', () => {
    for (const raw of [
      null,
      '',
      'https://evil.example/admin',
      '//evil.example/admin',
      '/admin//evil.example',
      '/administrator',
      '/admin\\evil',
      '/admin/login',
      '/admin/login?next=/admin',
      '/cita/abc',
      'javascript:alert(1)',
    ]) {
      expect(sanitizeAdminReturnPath(raw)).toBe('/admin');
    }
  });

  it('never returns something that leaves the admin area', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (raw) => {
        const safe = sanitizeAdminReturnPath(raw);
        expect(safe === '/admin' || /^\/admin[/?#]/.test(safe)).toBe(true);
        expect(safe.includes('//')).toBe(false);
        expect(safe.startsWith('/admin/login')).toBe(false);
      }),
    );
  });
});

describe('buildAdminLoginHref', () => {
  it('adds next only for a real deep link', () => {
    expect(buildAdminLoginHref('/admin')).toBe('/admin/login');
    expect(buildAdminLoginHref('/admin/caja?tab=comisiones')).toBe(
      '/admin/login?next=%2Fadmin%2Fcaja%3Ftab%3Dcomisiones',
    );
  });
});
