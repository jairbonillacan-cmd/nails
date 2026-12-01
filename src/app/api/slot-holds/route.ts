import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  getOrCreateClientSession,
  readClientSessionToken,
} from '@/lib/auth/client-session';
import { CreateSlotHoldSchema } from '@/lib/contracts';
import { humanizeZodError } from '@/lib/errors/humanize';
import { logError } from '@/lib/logger';
import {
  createOrRefreshSlotHoldWithExtras,
  getRepository,
  PolicyError,
  SlotConflictError,
} from '@/lib/repositories/db';
import {
  checkEdgeAwareRateLimit,
  checkRateLimit,
  getRequestIp,
} from '@/lib/security/rate-limit';

const PRIVATE_NO_STORE = 'private, no-store';

function createRateLimitedResponse(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    {
      code: 'RATE_LIMITED',
      error: 'Demasiados apartados de horario en poco tiempo. Espera unos segundos e intenta de nuevo.',
    },
    {
      status: 429,
      headers: {
        'Cache-Control': PRIVATE_NO_STORE,
        'Retry-After': String(retryAfterSeconds),
        'X-RateLimit-Remaining': '0',
      },
    },
  );
}

export async function POST(request: NextRequest) {
  const ipRate = await checkEdgeAwareRateLimit({
    bucket: 'public:slot-holds',
    key: getRequestIp(request),
    limit: 60,
    windowMs: 60_000,
    bindingName: 'PUBLIC_WRITE_LIMITER',
  });
  if (!ipRate.allowed) {
    return createRateLimitedResponse(ipRate.retryAfterSeconds);
  }

  const existingSessionToken = await readClientSessionToken(request);
  const sessionRate = existingSessionToken
    ? checkRateLimit({
        bucket: 'public:slot-holds:session',
        key: existingSessionToken,
        limit: 20,
        windowMs: 60_000,
      })
    : null;
  if (sessionRate && !sessionRate.allowed) {
    return createRateLimitedResponse(sessionRate.retryAfterSeconds);
  }

  const effectiveRemaining = sessionRate
    ? Math.min(ipRate.remaining, sessionRate.remaining)
    : ipRate.remaining;

  const baseHeaders = {
    'Cache-Control': PRIVATE_NO_STORE,
    Vary: 'Cookie',
    'X-RateLimit-Remaining': String(effectiveRemaining),
  };

  try {
    const body = CreateSlotHoldSchema.parse(await request.json());
    const clientSession = await getOrCreateClientSession(request);
    const hold = await createOrRefreshSlotHoldWithExtras({
      serviceId: body.serviceId,
      extraServiceIds: body.extraServiceIds,
      addonIds: body.addonIds,
      staffId: body.staffId,
      startAt: body.startAt,
      sessionToken: clientSession.token,
      waitlistOfferToken: body.waitlistOfferToken ?? null,
    });
    const publicHold = {
      id: hold.id,
      holdId: hold.holdId,
      staffId: hold.staffId,
      serviceId: hold.serviceId,
      startAt: hold.startAt,
      endAt: hold.endAt,
      expiresAt: hold.expiresAt,
      createdAt: hold.createdAt,
    };
    const response = NextResponse.json(
      { hold: publicHold, holdId: hold.holdId },
      { headers: baseHeaders },
    );
    if (clientSession.setCookieHeader) {
      response.headers.append('Set-Cookie', clientSession.setCookieHeader);
    }
    return response;
  } catch (err) {
    if (err instanceof SlotConflictError) {
      return NextResponse.json(
        {
          code: err.code,
          error: err.message,
          suggestedSlots: err.suggestedSlots,
        },
        { status: 409, headers: baseHeaders },
      );
    }
    if (err instanceof PolicyError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 400, headers: baseHeaders },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        {
          code: 'INVALID_INPUT',
          error: humanizeZodError(
            err,
            'Selecciona un servicio y un horario válido para continuar.',
          ),
        },
        { status: 400, headers: baseHeaders },
      );
    }
    logError('slot_hold_create_failed', { error: err });
    return NextResponse.json(
      { error: 'No se pudo apartar el horario' },
      { status: 500, headers: baseHeaders },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const rate = checkRateLimit({
    bucket: 'public:slot-holds:delete',
    key: getRequestIp(request),
    limit: 60,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return createRateLimitedResponse(rate.retryAfterSeconds);
  }
  const sessionToken = await readClientSessionToken(request);
  if (sessionToken) {
    await getRepository().releaseSlotHold(sessionToken);
  }
  return NextResponse.json(
    { ok: true },
    {
      headers: {
        'Cache-Control': PRIVATE_NO_STORE,
        Vary: 'Cookie',
        'X-RateLimit-Remaining': String(rate.remaining),
      },
    },
  );
}
