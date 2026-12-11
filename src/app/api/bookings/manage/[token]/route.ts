import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ManageBookingPatchSchema, SubmitReviewSchema } from '@/lib/contracts';
import { isManageLinkExpired } from '@/lib/cita/manage-link';
import { humanizeZodError } from '@/lib/errors/humanize';
import { getRuntimeIntegrationStatus } from '@/lib/env';
import { buildCalendarAddLinks } from '@/lib/ics';
import { buildBookingWhatsAppFallbackUrl } from '@/lib/integrations/notifications';
import { createDepositCheckout } from '@/lib/integrations/payments';
import { notifyTeamWebPush } from '@/lib/integrations/web-push';
import { logError } from '@/lib/logger';
import { invalidatePublicEdgeCache } from '@/lib/public/public-cache';
import { toPublicBookingDTO, toPublicSettingsDTO } from '@/lib/public-dto';
import {
  getRepository,
  getServicesByIdsAsync,
  manageClientBookingAction,
  PolicyError,
  SlotConflictError,
  submitBookingReview,
} from '@/lib/repositories/db';
import { runPostCommitSideEffects } from '@/lib/repositories/supabase-repo';
import { checkRateLimit, getRequestIp } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

const PRIVATE_NO_STORE = 'private, no-store';

function isPlausibleManageToken(token: string): boolean {
  return token.length >= 8 && token.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(token);
}

function privateRateHeaders(remaining: number): Record<string, string> {
  return {
    'Cache-Control': PRIVATE_NO_STORE,
    'X-RateLimit-Remaining': String(remaining),
  };
}

function rateLimitedResponse(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    {
      code: 'RATE_LIMITED',
      error: 'Demasiadas solicitudes en poco tiempo. Espera unos segundos e intenta de nuevo.',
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

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const rate = checkRateLimit({
    bucket: 'public:manage-read',
    key: getRequestIp(request),
    limit: 90,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return rateLimitedResponse(rate.retryAfterSeconds);
  }

  const headers = privateRateHeaders(rate.remaining);
  const { token } = await context.params;
  if (!isPlausibleManageToken(token)) {
    return NextResponse.json({ error: 'Cita no encontrada' }, { status: 404, headers });
  }
  const bundle = await getRepository().getManageBookingReadBundle(token);
  if (!bundle || isManageLinkExpired(bundle.booking.endAt, Date.now())) {
    return NextResponse.json({ error: 'Cita no encontrada' }, { status: 404, headers });
  }
  const { booking, settings, extraServices, loyaltySummary } = bundle;
  const env = getRuntimeIntegrationStatus();
  const manageUrl = `${env.appUrl}/cita/${booking.manageToken}`;

  return NextResponse.json(
    {
      booking: toPublicBookingDTO(booking, [booking.service, ...extraServices]),
      settings: toPublicSettingsDTO(settings),
      calendarLinks: buildCalendarAddLinks(booking, settings, manageUrl),
      whatsappUrl: buildBookingWhatsAppFallbackUrl(booking, settings, env.appUrl),
      manageUrl,
      loyaltySummary,
    },
    { headers },
  );
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const rate = checkRateLimit({
    bucket: 'public:manage-write',
    key: getRequestIp(request),
    limit: 40,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return rateLimitedResponse(rate.retryAfterSeconds);
  }

  const headers = privateRateHeaders(rate.remaining);
  try {
    const { token } = await context.params;
    if (!isPlausibleManageToken(token)) {
      return NextResponse.json({ error: 'Cita no encontrada' }, { status: 404, headers });
    }
    const body = ManageBookingPatchSchema.parse(await request.json());
    const repo = getRepository();
    if (body.action === 'create_checkout') {
      const bundle = await repo.getManageBookingReadBundle(token);
      if (!bundle || isManageLinkExpired(bundle.booking.endAt, Date.now())) {
        return NextResponse.json({ error: 'Cita no encontrada' }, { status: 404, headers });
      }
      const { booking, settings, extraServices } = bundle;
      if (booking.status === 'canceled' || booking.status === 'no_show' || booking.status === 'completed') {
        throw new PolicyError(
          'INVALID_TRANSITION',
          'Esta cita ya no requiere pago de anticipo.',
        );
      }
      if (booking.depositAmountCents <= 0) {
        throw new PolicyError(
          'NO_DEPOSIT_REQUIRED',
          'Esta cita no requiere anticipo en línea.',
        );
      }
      const env = getRuntimeIntegrationStatus();
      const manageUrl = `${env.appUrl}/cita/${booking.manageToken}`;
      const checkout = await createDepositCheckout({
        bookingCode: booking.bookingCode,
        amountCents: booking.depositAmountCents,
        currency: settings.currency,
        clientEmail: booking.client.email,
        mode: settings.paymentMode,
        manageUrl,
      });
      return NextResponse.json(
        {
          booking: toPublicBookingDTO(booking, [booking.service, ...extraServices]),
          checkout,
          calendarLinks: buildCalendarAddLinks(booking, settings, manageUrl),
          whatsappUrl: buildBookingWhatsAppFallbackUrl(booking, settings, env.appUrl),
          manageUrl,
        },
        { headers },
      );
    }

    const booking = await manageClientBookingAction({
      token,
      action: body.action,
      reason: body.reason,
      newStartAt: body.newStartAt,
      newStaffId: body.newStaffId,
      paymentProofUrl: body.paymentProofUrl,
      speiTrackingKey: body.speiTrackingKey,
    });
    if (body.action === 'upload_proof') {
      await runPostCommitSideEffects(
        notifyTeamWebPush({
          title: 'Comprobante SPEI subido',
          body: `${booking.client.fullName} envió comprobante (${booking.bookingCode})`,
          url: '/admin/citas',
          tag: `proof-${booking.id}`,
          staffId: booking.staffId,
        })
          .then(() => undefined)
          .catch(() => {}),
      );
    }
    const extraIds = (booking.extraServiceIds ?? []).filter(
      (id) => id !== booking.serviceId,
    );
    const [settings, extraServices] = await Promise.all([
      repo.getSalonSettings(),
      getServicesByIdsAsync(extraIds),
    ]);
    const env = getRuntimeIntegrationStatus();
    const manageUrl = `${env.appUrl}/cita/${booking.manageToken}`;
    return NextResponse.json(
      {
        booking: toPublicBookingDTO(booking, [booking.service, ...extraServices]),
        calendarLinks: buildCalendarAddLinks(booking, settings, manageUrl),
        whatsappUrl: buildBookingWhatsAppFallbackUrl(booking, settings, env.appUrl),
        manageUrl,
      },
      { headers },
    );
  } catch (err) {
    if (err instanceof SlotConflictError) {
      return NextResponse.json(
        { code: err.code, error: err.message, suggestedSlots: err.suggestedSlots },
        { status: 409, headers },
      );
    }
    if (err instanceof PolicyError) {
      const status = err.code === 'BOOKING_NOT_FOUND' ? 404 : 400;
      return NextResponse.json(
        { code: err.code, error: err.message },
        { status, headers },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: humanizeZodError(err, 'Revisa los datos para actualizar tu cita.') },
        { status: 400, headers },
      );
    }
    logError('manage_booking_patch_failed', { error: err });
    return NextResponse.json(
      { error: 'No se pudo actualizar la cita' },
      { status: 500, headers },
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const rate = checkRateLimit({
    bucket: 'public:manage-review',
    key: getRequestIp(request),
    limit: 20,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return rateLimitedResponse(rate.retryAfterSeconds);
  }

  const headers = privateRateHeaders(rate.remaining);
  try {
    const { token } = await context.params;
    if (!isPlausibleManageToken(token)) {
      return NextResponse.json({ error: 'Cita no encontrada' }, { status: 404, headers });
    }
    const body = SubmitReviewSchema.parse(await request.json());
    const review = await submitBookingReview({
      manageToken: token,
      ...body,
    });
    invalidatePublicEdgeCache('all');
    return NextResponse.json({ review }, { headers });
  } catch (err) {
    if (err instanceof PolicyError) {
      const status = err.code === 'BOOKING_NOT_FOUND' ? 404 : 400;
      return NextResponse.json({ error: err.message }, { status, headers });
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: humanizeZodError(err, 'Revisa los datos de tu reseña.') },
        { status: 400, headers },
      );
    }
    logError('manage_booking_review_failed', { error: err });
    return NextResponse.json(
      { error: 'No se pudo guardar tu reseña' },
      { status: 500, headers },
    );
  }
}
