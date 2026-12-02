import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  formatWebVitalValue,
  percentile75,
  rateWebVital,
  summarizeWebVitals,
  type WebVitalMetric,
  type WebVitalSample,
} from './web-vitals';

const metricArb = fc.constantFrom<WebVitalMetric>('LCP', 'INP', 'CLS', 'FCP', 'TTFB');

const sampleArb = fc.record({
  metric: metricArb,
  value: fc.integer({ min: 0, max: 600_000 }),
  rating: fc.constantFrom('good' as const, 'needs-improvement' as const, 'poor' as const),
  path: fc.constantFrom('/', '/reservar', '/links', '/reservar/rubber'),
});

describe('percentile75', () => {
  it('returns a value from the sample with at least 75% of values at or below it', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 100_000 }), { minLength: 1, maxLength: 200 }), (values) => {
        const p75 = percentile75(values);
        expect(p75).not.toBeNull();
        expect(values).toContain(p75);
        const atOrBelow = values.filter((value) => value <= (p75 ?? 0)).length;
        expect(atOrBelow / values.length).toBeGreaterThanOrEqual(0.75);
        const below = values.filter((value) => value < (p75 ?? 0)).length;
        expect(below / values.length).toBeLessThan(0.75);
      }),
    );
  });

  it('is null for no samples', () => {
    expect(percentile75([])).toBeNull();
  });
});

describe('rateWebVital', () => {
  it('uses the published Core Web Vitals thresholds', () => {
    expect(rateWebVital('LCP', 2500)).toBe('good');
    expect(rateWebVital('LCP', 2501)).toBe('needs-improvement');
    expect(rateWebVital('LCP', 4001)).toBe('poor');
    expect(rateWebVital('INP', 200)).toBe('good');
    expect(rateWebVital('CLS', 100)).toBe('good');
    expect(rateWebVital('CLS', 251)).toBe('poor');
  });

  it('never rates a slower value better than a faster one', () => {
    const order = { good: 0, 'needs-improvement': 1, poor: 2 } as const;
    fc.assert(
      fc.property(metricArb, fc.nat(600_000), fc.nat(600_000), (metric, a, b) => {
        const [fast, slow] = a <= b ? [a, b] : [b, a];
        expect(order[rateWebVital(metric, fast)]).toBeLessThanOrEqual(order[rateWebVital(metric, slow)]);
      }),
    );
  });
});

describe('formatWebVitalValue', () => {
  it('shows seconds, milliseconds and unitless CLS', () => {
    expect(formatWebVitalValue('LCP', 2310)).toBe('2.3 s');
    expect(formatWebVitalValue('TTFB', 420)).toBe('420 ms');
    expect(formatWebVitalValue('INP', 1200)).toBe('1200 ms');
    expect(formatWebVitalValue('CLS', 43)).toBe('0.04');
    expect(formatWebVitalValue('LCP', null)).toBe('—');
  });
});

describe('summarizeWebVitals', () => {
  it('counts every sample once and keeps shares between 0 and 100', () => {
    fc.assert(
      fc.property(fc.array(sampleArb, { maxLength: 300 }), (samples: WebVitalSample[]) => {
        const summary = summarizeWebVitals(samples);
        expect(summary.totalSamples).toBe(samples.length);
        expect(summary.metrics.reduce((sum, metric) => sum + metric.samplesCount, 0)).toBe(samples.length);
        for (const metric of summary.metrics) {
          expect(metric.goodSharePercent).toBeGreaterThanOrEqual(0);
          expect(metric.goodSharePercent).toBeLessThanOrEqual(100);
          expect(metric.p75 === null).toBe(metric.samplesCount === 0);
        }
        expect(summary.slowestPaths.length).toBeLessThanOrEqual(3);
        for (let i = 1; i < summary.slowestPaths.length; i += 1) {
          expect(summary.slowestPaths[i - 1]?.lcpP75 ?? 0).toBeGreaterThanOrEqual(
            summary.slowestPaths[i]?.lcpP75 ?? 0,
          );
        }
      }),
    );
  });

  it('only ranks pages with at least five LCP samples', () => {
    const samples: WebVitalSample[] = [
      ...Array.from({ length: 5 }, () => ({ metric: 'LCP' as const, value: 3000, rating: 'needs-improvement' as const, path: '/reservar' })),
      ...Array.from({ length: 4 }, () => ({ metric: 'LCP' as const, value: 9000, rating: 'poor' as const, path: '/links' })),
    ];
    const summary = summarizeWebVitals(samples);
    expect(summary.slowestPaths.map((row) => row.path)).toEqual(['/reservar']);
    expect(summary.slowestPaths[0]?.lcpDisplay).toBe('3.0 s');
  });
});
