import { NextRequest, NextResponse } from 'next/server';
import { RecordWebVitalSchema } from '@/lib/contracts';
import { logInfo } from '@/lib/logger';
import { checkRateLimit, getRequestIp } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  const rate = checkRateLimit({
    bucket: 'public:web-vitals',
    key: getRequestIp(request),
    limit: 60,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return new NextResponse(null, {
      status: 429,
      headers: { ...NO_STORE, 'Retry-After': String(rate.retryAfterSeconds) },
    });
  }

  let rawBody: unknown;
  try {
    rawBody = JSON.parse(await request.text()) as unknown;
  } catch {
    return new NextResponse(null, { status: 400, headers: NO_STORE });
  }

  const parsed = RecordWebVitalSchema.safeParse(rawBody);
  if (!parsed.success) {
    return new NextResponse(null, { status: 400, headers: NO_STORE });
  }

  logInfo('web_vital', {
    metric: parsed.data.name,
    value: Math.round(parsed.data.name === 'CLS' ? parsed.data.value * 1000 : parsed.data.value),
    rating: parsed.data.rating,
    path: parsed.data.path,
    navigationType: parsed.data.navigationType ?? null,
  });

  return new NextResponse(null, { status: 204, headers: NO_STORE });
}
