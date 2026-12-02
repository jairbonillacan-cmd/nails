export type WebVitalMetric = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB';
export type WebVitalRating = 'good' | 'needs-improvement' | 'poor';

export interface WebVitalSample {
  metric: WebVitalMetric;
  value: number;
  rating: WebVitalRating;
  path: string;
}

interface WebVitalMetricSummary {
  metric: WebVitalMetric;
  label: string;
  samplesCount: number;
  p75: number | null;
  p75Display: string;
  rating: WebVitalRating | null;
  goodSharePercent: number;
}

interface WebVitalPathSummary {
  path: string;
  samplesCount: number;
  lcpP75: number;
  lcpDisplay: string;
  rating: WebVitalRating;
}

export interface WebVitalsSummary {
  windowDays: number;
  totalSamples: number;
  metrics: WebVitalMetricSummary[];
  slowestPaths: WebVitalPathSummary[];
}

export const WEB_VITALS_WINDOW_DAYS = 28;
export const WEB_VITALS_RETENTION_DAYS = 35;

const MIN_SAMPLES_PER_PATH = 5;
const MAX_SLOW_PATHS = 3;

const METRIC_ORDER: readonly WebVitalMetric[] = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'];

const METRIC_LABELS: Record<WebVitalMetric, string> = {
  LCP: 'Carga de lo principal',
  INP: 'Respuesta al tocar',
  CLS: 'Estabilidad al cargar',
  FCP: 'Primer contenido visible',
  TTFB: 'Respuesta del servidor',
};

const METRIC_THRESHOLDS: Record<WebVitalMetric, readonly [number, number]> = {
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [100, 250],
  FCP: [1800, 3000],
  TTFB: [800, 1800],
};

export function percentile75(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(0.75 * sorted.length) - 1;
  return sorted[Math.max(0, rank)] ?? null;
}

export function rateWebVital(metric: WebVitalMetric, value: number): WebVitalRating {
  const [good, poor] = METRIC_THRESHOLDS[metric];
  if (value <= good) return 'good';
  if (value <= poor) return 'needs-improvement';
  return 'poor';
}

export function formatWebVitalValue(metric: WebVitalMetric, value: number | null): string {
  if (value === null) return '—';
  if (metric === 'CLS') return (value / 1000).toFixed(2);
  if (metric === 'INP' || value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

export function summarizeWebVitals(
  samples: readonly WebVitalSample[],
  windowDays: number = WEB_VITALS_WINDOW_DAYS,
): WebVitalsSummary {
  const metrics = METRIC_ORDER.map((metric): WebVitalMetricSummary => {
    const values = samples.filter((sample) => sample.metric === metric).map((sample) => sample.value);
    const p75 = percentile75(values);
    const goodCount = values.filter((value) => rateWebVital(metric, value) === 'good').length;
    return {
      metric,
      label: METRIC_LABELS[metric],
      samplesCount: values.length,
      p75,
      p75Display: formatWebVitalValue(metric, p75),
      rating: p75 === null ? null : rateWebVital(metric, p75),
      goodSharePercent: values.length === 0 ? 0 : Math.round((goodCount / values.length) * 100),
    };
  });

  const lcpByPath = new Map<string, number[]>();
  for (const sample of samples) {
    if (sample.metric !== 'LCP') continue;
    const bucket = lcpByPath.get(sample.path);
    if (bucket) bucket.push(sample.value);
    else lcpByPath.set(sample.path, [sample.value]);
  }

  const slowestPaths = [...lcpByPath.entries()]
    .filter(([, values]) => values.length >= MIN_SAMPLES_PER_PATH)
    .map(([path, values]): WebVitalPathSummary => {
      const lcpP75 = percentile75(values) ?? 0;
      return {
        path,
        samplesCount: values.length,
        lcpP75,
        lcpDisplay: formatWebVitalValue('LCP', lcpP75),
        rating: rateWebVital('LCP', lcpP75),
      };
    })
    .sort((a, b) => b.lcpP75 - a.lcpP75 || a.path.localeCompare(b.path))
    .slice(0, MAX_SLOW_PATHS);

  return { windowDays, totalSamples: samples.length, metrics, slowestPaths };
}
