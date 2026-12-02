import { afterEach, describe, expect, it } from 'vitest';
import { ADMIN_EXPENSIVE_LIMITS, limitAdminExpensiveRequest } from './admin-rate-limit';

describe('limitAdminExpensiveRequest', () => {
  afterEach(() => {
    globalThis.nailsRateLimitStore?.clear();
  });

  it('allows up to the limit per session, then answers 429 with Retry-After', async () => {
    const nowMs = 1_800_000_000_000;
    const { limit } = ADMIN_EXPENSIVE_LIMITS.csvExport;
    for (let i = 0; i < limit; i += 1) {
      expect(limitAdminExpensiveRequest('csvExport', 'adm-1', nowMs)).toBeNull();
    }
    const blocked = limitAdminExpensiveRequest('csvExport', 'adm-1', nowMs);
    expect(blocked?.status).toBe(429);
    expect(Number(blocked?.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(blocked?.headers.get('Cache-Control')).toContain('no-store');
    expect(await blocked?.json()).toMatchObject({ code: 'RATE_LIMITED' });
  });

  it('keeps sessions and operations in separate buckets', () => {
    const nowMs = 1_800_000_000_000;
    const { limit } = ADMIN_EXPENSIVE_LIMITS.csvExport;
    for (let i = 0; i < limit; i += 1) {
      limitAdminExpensiveRequest('csvExport', 'adm-1', nowMs);
    }
    expect(limitAdminExpensiveRequest('csvExport', 'adm-2', nowMs)).toBeNull();
    expect(limitAdminExpensiveRequest('reports', 'adm-1', nowMs)).toBeNull();
  });
});
