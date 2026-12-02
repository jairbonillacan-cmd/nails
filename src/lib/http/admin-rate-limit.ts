import { NextResponse } from 'next/server';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { withAdminPrivateHeaders } from './admin-headers';

export const ADMIN_EXPENSIVE_LIMITS = {
  reports: { limit: 30, windowMs: 60_000 },
  reportsVitals: { limit: 30, windowMs: 60_000 },
  csvExport: { limit: 10, windowMs: 5 * 60_000 },
} as const;

export type AdminExpensiveOperation = keyof typeof ADMIN_EXPENSIVE_LIMITS;

export function limitAdminExpensiveRequest(
  operation: AdminExpensiveOperation,
  sessionUserId: string,
  nowMs?: number,
): NextResponse | null {
  const { limit, windowMs } = ADMIN_EXPENSIVE_LIMITS[operation];
  const result = checkRateLimit({
    bucket: `admin:${operation}`,
    key: sessionUserId,
    limit,
    windowMs,
    ...(nowMs === undefined ? {} : { nowMs }),
  });
  if (result.allowed) return null;
  return NextResponse.json(
    {
      code: 'RATE_LIMITED',
      error: 'Hiciste muchas consultas seguidas. Espera un momento y vuelve a intentarlo.',
    },
    {
      status: 429,
      headers: withAdminPrivateHeaders({
        'Retry-After': String(result.retryAfterSeconds),
        'X-RateLimit-Remaining': '0',
      }),
    },
  );
}
