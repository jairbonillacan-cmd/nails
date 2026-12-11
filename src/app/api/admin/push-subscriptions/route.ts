import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import {
  PushSubscriptionDeleteSchema,
  PushSubscriptionInputSchema,
} from '@/lib/contracts';
import { getRuntimeIntegrationStatus } from '@/lib/env';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  parseAdminJsonBody,
} from '@/lib/http/admin-errors';
import {
  ADMIN_PRIVATE_HEADERS,
  withAdminPrivateHeaders,
} from '@/lib/http/admin-headers';
import { logError } from '@/lib/logger';
import {
  deletePushSubscription,
  hasPushSubscriptionForAdmin,
  upsertPushSubscription,
} from '@/lib/repositories/db';
import { checkEdgeAwareRateLimit } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const session = await requireAdmin(['owner', 'admin', 'specialist'], request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const integration = getRuntimeIntegrationStatus();
  const configured = Boolean(integration.webPushConfigured && integration.vapidPublicKey);
  const subscribed = configured
    ? await hasPushSubscriptionForAdmin(session.user.email)
    : false;

  return NextResponse.json(
    {
      configured,
      vapidPublicKey: integration.vapidPublicKey ?? null,
      subscribed,
    },
    { headers: ADMIN_PRIVATE_HEADERS },
  );
}

export async function POST(request: NextRequest) {
  const session = await requireAdmin(['owner', 'admin', 'specialist'], request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const rate = await checkEdgeAwareRateLimit({
    bucket: 'admin:push-subscriptions',
    key: session.user.id,
    limit: 20,
    windowMs: 60_000,
    bindingName: 'PUBLIC_WRITE_LIMITER',
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        code: 'RATE_LIMITED',
        error: 'Demasiados cambios de alertas push. Espera unos segundos e intenta de nuevo.',
      },
      {
        status: 429,
        headers: withAdminPrivateHeaders({
          'Retry-After': String(rate.retryAfterSeconds),
          'X-RateLimit-Remaining': '0',
        }),
      },
    );
  }

  const integration = getRuntimeIntegrationStatus();
  if (!integration.webPushConfigured) {
    return NextResponse.json(
      {
        code: 'WEB_PUSH_UNCONFIGURED',
        error: 'Las alertas push aún no están configuradas en este servidor.',
      },
      { status: 503, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const body = PushSubscriptionInputSchema.parse(parsedBody.data);
    const saved = await upsertPushSubscription({
      adminEmail: session.user.email,
      adminRole: session.user.role,
      staffMemberId: session.user.staffMemberId ?? null,
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      userAgent: request.headers.get('user-agent')?.slice(0, 200) ?? null,
    });
    return NextResponse.json(
      { subscription: { id: saved.id, endpoint: saved.endpoint }, subscribed: true },
      { status: 201, headers: ADMIN_PRIVATE_HEADERS },
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        {
          error: formatAdminValidationError(
            err,
            'Los datos del navegador para alertas push no son válidos.',
          ),
        },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_push_subscription_post_failed', { error: err });
    return NextResponse.json(
      { error: 'No pudimos activar las alertas push en este dispositivo.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const session = await requireAdmin(['owner', 'admin', 'specialist'], request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const rate = await checkEdgeAwareRateLimit({
    bucket: 'admin:push-subscriptions',
    key: session.user.id,
    limit: 20,
    windowMs: 60_000,
    bindingName: 'PUBLIC_WRITE_LIMITER',
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        code: 'RATE_LIMITED',
        error: 'Demasiados cambios de alertas push. Espera unos segundos e intenta de nuevo.',
      },
      {
        status: 429,
        headers: withAdminPrivateHeaders({
          'Retry-After': String(rate.retryAfterSeconds),
          'X-RateLimit-Remaining': '0',
        }),
      },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const body = PushSubscriptionDeleteSchema.parse(parsedBody.data);
    await deletePushSubscription(body.endpoint, session.user.email);
    return NextResponse.json(
      { ok: true, subscribed: false },
      { headers: ADMIN_PRIVATE_HEADERS },
    );
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Solicitud inválida.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_push_subscription_delete_failed', { error: err });
    return NextResponse.json(
      { error: 'No pudimos desactivar las alertas push en este dispositivo.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
