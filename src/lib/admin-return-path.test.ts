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

  it('falls back to the dashboard for traversal, encoded slashes, control chars, or non-admin URLs', () => {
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
      '/admin/../api/admin/session',
      '/admin/..',
      '/admin/./caja',
      '/admin/%2e%2e/api/admin/session',
      '/admin/%2f/evil',
      '/admin/%5cevil',
      '/admin/caja\r\nLocation: https://evil.example',
      '/admin/caja\u0000evil',
      '/cita/abc',
      'javascript:alert(1)',
    ]) {
      expect(sanitizeAdminReturnPath(raw)).toBe('/admin');
    }
  });

  it('never returns something that leaves the admin area or contains traversal/control chars', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 100 }), (raw) => {
        const safe = sanitizeAdminReturnPath(raw);
        expect(safe === '/admin' || /^\/admin[/?#]/.test(safe)).toBe(true);
        expect(safe.includes('//')).toBe(false);
        expect(safe.startsWith('/admin/login')).toBe(false);
        expect(
          Array.from(safe).some((ch) => {
            const code = ch.charCodeAt(0);
            return code < 0x20 || code === 0x7f;
          }),
        ).toBe(false);
        const pathOnly = safe.split(/[?#]/)[0] ?? '';
        expect(pathOnly.split('/').some((seg) => seg === '.' || seg === '..')).toBe(false);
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
