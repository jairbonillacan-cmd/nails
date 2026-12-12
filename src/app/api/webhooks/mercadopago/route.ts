import { NextRequest, NextResponse } from 'next/server';
import {
  fetchMercadoPagoPayment,
  verifyMercadoPagoWebhookSignature,
} from '@/lib/integrations/payments';
import { reportOperationalFailure } from '@/lib/integrations/ops-alerts';
import { logError, logWarn } from '@/lib/logger';
import {
  claimWebhookEventIdempotent,
  confirmBookingDepositFromWebhook,
  getRepository,
} from '@/lib/repositories/db';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store',
} as const;

export async function POST(request: NextRequest) {
  const webhookSecret = process.env.MERCADOPAGO_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    logError('webhook_mercadopago_missing_secret');
    return NextResponse.json(
      { error: 'MERCADOPAGO_WEBHOOK_SECRET no configurado' },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  let body: {
    type?: string;
    action?: string;
    id?: string | number;
    data?: { id?: string | number };
  };
  try {
    body = (await request.json()) as typeof body;
  } catch (err) {
    logWarn('webhook_mercadopago_invalid_json', { error: err });
    return NextResponse.json(
      { error: 'Payload JSON inválido' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const { searchParams } = new URL(request.url);
  const queryDataId =
    searchParams.get('data.id')?.trim() || searchParams.get('id')?.trim() || null;
  const bodyDataId =
    body.data?.id !== undefined
      ? String(body.data.id).trim()
      : body.id !== undefined
        ? String(body.id).trim()
        : null;
  const dataId = queryDataId || bodyDataId;

  const signatureHeader = request.headers.get('x-signature');
  const requestId = request.headers.get('x-request-id');

  if (
    !verifyMercadoPagoWebhookSignature({
      signatureHeader,
      requestId,
      dataId,
      secret: webhookSecret,
    })
  ) {
    logWarn('webhook_mercadopago_invalid_signature', { requestId, dataId });
    return NextResponse.json(
      { error: 'Firma de webhook de Mercado Pago inválida' },
      { status: 401, headers: NO_STORE_HEADERS },
    );
  }

  if (!dataId) {
    logWarn('webhook_mercadopago_missing_data_id', { requestId });
    return NextResponse.json(
      { error: 'data.id faltante' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  try {
    const alreadyPaid = await getRepository().findApprovedBookingPayment(
      'mercadopago',
      dataId,
    );
    if (alreadyPaid) {
      return NextResponse.json(
        {
          ok: true,
          idempotent: true,
          bookingId: alreadyPaid.bookingId,
        },
        { headers: NO_STORE_HEADERS },
      );
    }

    const payment = await fetchMercadoPagoPayment({ paymentId: dataId });
    if (!payment) {
      await reportOperationalFailure({
        source: 'webhook:mercadopago',
        summary: 'No se pudo consultar el pago en Mercado Pago al recibir webhook.',
        httpStatus: 502,
        details: { dataId, requestId },
      });
      return NextResponse.json(
        { error: 'No se pudo verificar el estado del pago con Mercado Pago' },
        { status: 502, headers: NO_STORE_HEADERS },
      );
    }

    if (requestId) {
      const claimed = await claimWebhookEventIdempotent(
        'mercadopago',
        `${requestId}:${dataId}:${payment.status}`,
      );
      if (!claimed && payment.status !== 'approved') {
        return NextResponse.json(
          {
            ok: true,
            idempotent: true,
            ignored: true,
            status: payment.status,
          },
          { headers: NO_STORE_HEADERS },
        );
      }
    }

    if (payment.status !== 'approved') {
      return NextResponse.json(
        {
          ok: true,
          ignored: true,
          status: payment.status,
        },
        { headers: NO_STORE_HEADERS },
      );
    }

    if (!payment.externalReference) {
      return NextResponse.json(
        {
          ok: true,
          ignored: true,
          reason: 'missing_external_reference',
        },
        { headers: NO_STORE_HEADERS },
      );
    }

    const result = await confirmBookingDepositFromWebhook({
      provider: 'mercadopago',
      providerPaymentId: payment.providerPaymentId,
      bookingReference: payment.externalReference,
      amountCents: payment.amountCents,
      currency: payment.currency.trim().toUpperCase(),
    });

    if (result.status === 'not_found') {
      return NextResponse.json(
        {
          ok: true,
          ignored: true,
          reason: 'booking_not_found',
        },
        { headers: NO_STORE_HEADERS },
      );
    }

    if (result.status === 'mismatch' || result.status === 'ignored_terminal') {
      return NextResponse.json(
        {
          ok: true,
          ignored: true,
          reason: result.reason,
          bookingId: result.bookingId,
        },
        { headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      {
        ok: true,
        idempotent: result.idempotent,
        bookingId: result.bookingId,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    await reportOperationalFailure({
      source: 'webhook:mercadopago',
      summary: 'Error interno procesando webhook de Mercado Pago.',
      httpStatus: 500,
      error: err,
      details: { dataId, requestId },
    });
    return NextResponse.json(
      { error: 'Error interno procesando webhook de Mercado Pago' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
