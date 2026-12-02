import { z } from 'zod';
import { FunnelEventTypeSchema } from './enums';

export const RecordFunnelEventSchema = z.object({
  sessionId: z
    .string()
    .trim()
    .min(6)
    .max(80)
    .regex(/^[a-zA-Z0-9_-]+$/),
  eventType: FunnelEventTypeSchema,
  serviceSlug: z.string().trim().max(120).nullable().optional(),
  staffSlug: z.string().trim().max(120).nullable().optional(),
});

const PRIVATE_PATH_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\/cita\/[^/]+/, '/cita/[token]'],
  [/^\/api\/.*/, '/api'],
];

export function normalizeVitalPath(rawPath: string): string {
  const withoutQuery = rawPath.split(/[?#]/)[0] || '/';
  for (const [pattern, replacement] of PRIVATE_PATH_PATTERNS) {
    if (pattern.test(withoutQuery)) return replacement;
  }
  return withoutQuery;
}

export const RecordWebVitalSchema = z.object({
  name: z.enum(['LCP', 'INP', 'CLS', 'FCP', 'TTFB']),
  value: z.number().finite().min(0).max(600_000),
  rating: z.enum(['good', 'needs-improvement', 'poor']),
  path: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^\/[^\s]*$/)
    .transform(normalizeVitalPath),
  navigationType: z.string().trim().max(40).optional(),
});
