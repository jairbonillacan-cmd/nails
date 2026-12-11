import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readClientPortalSession } from '@/lib/auth/client-portal-otp';
import { readClientSessionToken } from '@/lib/auth/client-session';
import { evaluateClientNoShowPolicy } from '@/lib/booking/no-show-policy';
import { PublicCreateBookingSchema } from '@/lib/contracts';
import { humanizeZodError } from '@/lib/errors/humanize';
import { normalizePhoneE164, phonesMatchE164 } from '@/lib/format';
import { getRuntimeIntegrationStatus } from '@/lib/env';
import { createDepositCheckout } from '@/lib/integrations/payments';
import { notifyTeamWebPush } from '@/lib/integrations/web-push';
import { logError } from '@/lib/logger';
import { toPublicBookingDTO } from '@/lib/public-dto';
import {
  createBookingWithExtras,
  getRepository,
  getServicesByIdsAsync,
  MaxActiveBookingsError,
  PolicyError,
  SlotConflictError,
} from '@/lib/repositories/db';
import { runPostCommitSideEffects } from '@/lib/repositories/supabase-repo';
import {
  checkEdgeAwareRateLimit,
  getRequestIp,
} from '@/lib/security/rate-limit';
import { verifyTurnstileToken } from '@/lib/security/turnstile';
import { MediaValidationError } from '@/lib/storage/media';

const PRIVATE_NO_STORE = 'private, no-store';

export async function POST(request: NextRequest) {
  const remoteIp = getRequestIp(request);
  const rate = await checkEdgeAwareRateLimit({
    bucket: 'public:bookings',
    key: remoteIp,
    limit: 40,
    windowMs: 60_000,
    bindingName: 'PUBLIC_WRITE_LIMITER',
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        code: 'RATE_LIMITED',
        error: 'Demasiadas solicitudes de reserva en poco tiempo. Espera unos segundos e intenta de nuevo.',
      },
      {
        status: 429,
        headers: {
          'Cache-Control': PRIVATE_NO_STORE,
          'Retry-After': String(rate.retryAfterSeconds),
          'X-RateLimit-Remaining': '0',
        },
      },
    );
  }

  const baseHeaders = {
    'Cache-Control': PRIVATE_NO_STORE,
    'X-RateLimit-Remaining': String(rate.remaining),
  };

  let callerVerifiedOwnPhone = false;

  try {
    const parsed = PublicCreateBookingSchema.parse(await request.json());
    if (!parsed.privacyConsentAccepted) {
      return NextResponse.json(
        {
          code: 'PRIVACY_CONSENT_REQUIRED',
          error: 'Debes aceptar el aviso de privacidad para completar tu reserva.',
        },
        { status: 400, headers: baseHeaders },
      );
    }

    const turnstile = await verifyTurnstileToken({
      token: parsed.turnstileToken,
      remoteIp,
      expectedAction: 'create_booking',
      requestHostname: request.headers.get('host'),
    });
    if (!turnstile.ok) {
      return NextResponse.json(
        { code: turnstile.code, error: turnstile.error },
        { status: 400, headers: baseHeaders },
      );
    }

    const idempotencyKey = request.headers.get('Idempotency-Key');
    const [effectiveSessionToken, portalSession] = await Promise.all([
      readClientSessionToken(request),
      readClientPortalSession(request),
    ]);
    const submittedPhoneE164 = normalizePhoneE164(parsed.clientPhone);
    callerVerifiedOwnPhone = Boolean(
      portalSession?.phoneE164 &&
        submittedPhoneE164 &&
        phonesMatchE164(portalSession.phoneE164, submittedPhoneE164),
    );

    const rawProof = parsed.paymentProofUrl?.trim() || null;
    const proofDeliveryMethod =
      parsed.proofDeliveryMethod ??
      (rawProof
        ? rawProof.startsWith('https://')
          ? 'web_link'
          : 'web_upload'
        : 'none');

    const booking = await createBookingWithExtras({
      ...parsed,
      inspoPhotoUrl: parsed.inspoPhotoUrl ?? null,
      paymentProofUrl: parsed.paymentProofUrl ?? null,
      proofDeliveryMethod,
      clientEmail: parsed.clientEmail || null,
      sessionToken: effectiveSessionToken,
      holdId: parsed.holdId ?? null,
      waitlistOfferToken: parsed.waitlistOfferToken ?? null,
      redeemClientPackageId: parsed.redeemClientPackageId ?? null,
      authenticatedClientPhoneE164: portalSession?.phoneE164 ?? null,
      idempotencyKey,
      source: 'web',
      forceConfirmed: false,
      privacyConsentAccepted: true,
      marketingOptIn: parsed.marketingOptIn,
      enforceMaxActiveBookings: true,
    });

    const manageUrl = `/cita/${booking.manageToken}`;
    const repo = getRepository();
    const extraIds = (booking.extraServiceIds ?? []).filter(
      (id) => id !== booking.serviceId,
    );
    const [settings, extraServices] = await Promise.all([
      repo.getSalonSettings(),
      getServicesByIdsAsync(extraIds),
    ]);
    const env = getRuntimeIntegrationStatus();
    const checkout = await createDepositCheckout({
      bookingCode: booking.bookingCode,
      amountCents: booking.depositAmountCents,
      currency: settings.currency,
      clientEmail: booking.client.email,
      mode: settings.paymentMode,
      manageUrl: `${env.appUrl}${manageUrl}`,
    });

    const noShowPolicy = evaluateClientNoShowPolicy({
      noShowCount: booking.client.noShowCount,
      threshold: settings.noShowDepositThreshold,
      baseDepositAmountCents:
        booking.depositAmountCents || (settings.depositAmountCents ?? 0),
    });

    await runPostCommitSideEffects(
      notifyTeamWebPush({
        title: 'Nueva cita agendada',
        body: `${booking.client.fullName} reservó ${booking.service.name} (${booking.bookingCode})`,
        url: '/admin/citas',
        tag: `booking-${booking.id}`,
        staffId: booking.staffId,
      })
        .then(() => undefined)
        .catch(() => {}),
    );

    const publicBooking = toPublicBookingDTO(booking, [booking.service, ...extraServices]);
    const safeBookingResponse = callerVerifiedOwnPhone
      ? publicBooking
      : {
          ...publicBooking,
          client: {
            ...publicBooking.client,
            fullName: parsed.clientName.trim() || publicBooking.client.fullName,
            email: parsed.clientEmail?.trim() || null,
            instagramHandle: parsed.clientInstagram?.trim()
              ? publicBooking.client.instagramHandle
              : undefined,
            birthday: parsed.clientBirthday || null,
            noShowCount: 0,
          },
        };
    const safeNoShowPolicy = callerVerifiedOwnPhone
      ? noShowPolicy
      : {
          ...noShowPolicy,
          noShowCount: 0,
        };

    return NextResponse.json(
      {
        booking: safeBookingResponse,
        manageUrl,
        checkout,
        noShowPolicy: safeNoShowPolicy,
      },
      {
        status: 201,
        headers: baseHeaders,
      },
    );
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
    if (err instanceof MediaValidationError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 400, headers: baseHeaders },
      );
    }
    if (err instanceof MaxActiveBookingsError) {
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          activeBookings: callerVerifiedOwnPhone ? err.activeBookings : [],
        },
        { status: 409, headers: baseHeaders },
      );
    }
    if (err instanceof PolicyError) {
      const status = err.code === 'MAX_ACTIVE_BOOKINGS' ? 409 : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: baseHeaders },
      );
    }
    if (err instanceof z.ZodError) {
      const missingConsent = err.issues.some((i) =>
        i.path.includes('privacyConsentAccepted'),
      );
      if (missingConsent) {
        return NextResponse.json(
          {
            code: 'PRIVACY_CONSENT_REQUIRED',
            error: 'Debes aceptar el aviso de privacidad para completar tu reserva.',
          },
          { status: 400, headers: baseHeaders },
        );
      }
      return NextResponse.json(
        { error: humanizeZodError(err, 'Revisa los datos de tu cita e intenta de nuevo.') },
        { status: 400, headers: baseHeaders },
      );
    }
    logError('public_booking_create_failed', { error: err });
    return NextResponse.json(
      { error: 'No se pudo completar la cita. Intenta de nuevo en unos segundos.' },
      { status: 500, headers: baseHeaders },
    );
  }
}
