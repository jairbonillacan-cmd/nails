import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import fc from 'fast-check';
import { POST } from './route';
import { normalizeVitalPath } from '@/lib/contracts/analytics';
import { setLoggerSinkForTests, type StructuredLogEntry } from '@/lib/logger';
import { resetRateLimiterForTests } from '@/lib/security/rate-limit';
import {
  listWebVitalSamplesSince,
  seedWebVitalSamplesForTests,
} from '@/lib/repositories/web-vitals';

function vitalRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost:3000/api/analytics/vitals', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

describe('POST /api/analytics/vitals', () => {
  let entries: StructuredLogEntry[] = [];

  beforeEach(() => {
    entries = [];
    resetRateLimiterForTests();
    setLoggerSinkForTests((entry) => entries.push(entry));
  });

  afterEach(() => {
    setLoggerSinkForTests(null);
  });

  it('logs a valid metric without identifiers and answers 204 no-store', async () => {
    const response = await POST(
      vitalRequest({ name: 'LCP', value: 2310.4, rating: 'good', path: '/reservar?servicio=rubber', navigationType: 'navigate' }),
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.event).toBe('web_vital');
    expect(entries[0]?.context).toEqual({
      metric: 'LCP',
      value: 2310,
      rating: 'good',
      path: '/reservar',
      navigationType: 'navigate',
    });
  });

  it('stores the normalized sample so Reportes can summarize it', async () => {
    seedWebVitalSamplesForTests([]);
    await POST(vitalRequest({ name: 'INP', value: 180.6, rating: 'good', path: '/cita/abc123?x=1' }));
    const stored = await listWebVitalSamplesSince(new Date(Date.now() - 60_000).toISOString());
    expect(stored).toEqual([{ metric: 'INP', value: 181, rating: 'good', path: '/cita/[token]' }]);
  });

  it('scales CLS so it survives integer rounding', async () => {
    await POST(vitalRequest({ name: 'CLS', value: 0.043, rating: 'good', path: '/' }));
    expect(entries[0]?.context.value).toBe(43);
  });

  it('rejects malformed bodies and unknown metrics with 400 and logs nothing', async () => {
    for (const body of ['not json', { name: 'FID', value: 10, rating: 'good', path: '/' }, { name: 'LCP', value: -1, rating: 'good', path: '/' }, { name: 'LCP', value: 10, rating: 'good', path: 'https://evil.example/' }]) {
      const response = await POST(vitalRequest(body));
      expect(response.status).toBe(400);
    }
    expect(entries).toHaveLength(0);
  });
});

describe('normalizeVitalPath', () => {
  it('never leaks a manage-booking token or a query string', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/), fc.string({ maxLength: 40 }), (token, query) => {
        expect(normalizeVitalPath(`/cita/${token}?${query}`)).toBe('/cita/[token]');
        expect(normalizeVitalPath(`/cita/${token}/gestionar`)).toBe('/cita/[token]');
      }),
    );
  });

  it('keeps public paths as they are', () => {
    expect(normalizeVitalPath('/')).toBe('/');
    expect(normalizeVitalPath('/reservar/rubber#paso-2')).toBe('/reservar/rubber');
  });
});
