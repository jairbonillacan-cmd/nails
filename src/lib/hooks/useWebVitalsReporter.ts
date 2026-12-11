'use client';

import { useReportWebVitals } from 'next/web-vitals';

const VITALS_ENDPOINT = '/api/analytics/vitals';
const REPORTED_METRICS = new Set(['LCP', 'INP', 'CLS', 'FCP', 'TTFB']);
const MAX_REPORTED_KEYS = 100;
const reportedMetricKeys = new Set<string>();

export function useWebVitalsReporter(): void {
  useReportWebVitals((metric) => {
    if (!REPORTED_METRICS.has(metric.name)) return;
    const path = window.location.pathname;
    if (path.startsWith('/admin')) return;
    const dedupeKey = `${path}:${metric.name}`;
    if (reportedMetricKeys.has(dedupeKey)) return;
    if (reportedMetricKeys.size >= MAX_REPORTED_KEYS) {
      reportedMetricKeys.clear();
    }
    reportedMetricKeys.add(dedupeKey);
    const body = JSON.stringify({
      name: metric.name,
      value: metric.value,
      rating: metric.rating,
      path,
      navigationType: metric.navigationType,
    });
    if (typeof navigator.sendBeacon !== 'function') return;
    navigator.sendBeacon(VITALS_ENDPOINT, new Blob([body], { type: 'application/json' }));
  });
}
