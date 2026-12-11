import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import {
  WhatsAppSendMessageSchema,
  type WhatsAppSendResponseDTO,
} from '@/lib/contracts';
import { getRuntimeIntegrationStatus } from '@/lib/env';
import { buildWhatsAppLink, normalizePhoneE164 } from '@/lib/format';
import { dispatchWhatsAppNotification } from '@/lib/integrations/notifications';
import {
  getOfficialWhatsAppTemplateSpec,
  getWhatsAppMonthKey,
} from '@/lib/integrations/whatsapp-templates';
import {
  canonicalizeWhatsAppPhoneE164,
  renderWhatsAppTemplatePreview,
} from '@/lib/notifications/whatsapp-inbox';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  humanizeExternalProviderError,
  parseAdminJsonBody,
} from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { logError } from '@/lib/logger';
import { getRepository } from '@/lib/repositories/db';
import { checkRateLimit, getRequestIp } from '@/lib/security/rate-limit';
import type { WhatsAppMessageDeliveryMode } from '@/lib/types';

export const dynamic = 'force-dynamic';

const PRIVATE_NO_STORE = ADMIN_PRIVATE_HEADERS;

export async function POST(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: PRIVATE_NO_STORE },
    );
  }
  if (session.user.role !== 'owner' && session.user.role !== 'admin') {
    return NextResponse.json(
      { error: 'No tienes permisos para enviar mensajes por WhatsApp.' },
      { status: 403, headers: PRIVATE_NO_STORE },
    );
  }

  const rate = checkRateLimit({
    bucket: 'admin-whatsapp-send',
    key: `${session.user.id}:${getRequestIp(request)}`,
    limit: 30,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Demasiados mensajes seguidos. Intenta nuevamente en unos segundos.' },
      {
        status: 429,
        headers: {
          ...PRIVATE_NO_STORE,
          'Retry-After': String(rate.retryAfterSeconds),
        },
      },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  const parsedResult = WhatsAppSendMessageSchema.safeParse(parsedBody.data);
  if (!parsedResult.success) {
    return NextResponse.json(
      {
        error: formatAdminValidationError(
          parsedResult.error,
          'Revisa el mensaje y el número antes de enviar.',
        ),
      },
      { status: 400, headers: PRIVATE_NO_STORE },
    );
  }

  try {
    const input = parsedResult.data;
    const repo = getRepository();
    const env = getRuntimeIntegrationStatus();
    const now = new Date();
    const nowMs = now.getTime();
    const [salonSettings, existingDetail] = await Promise.all([
      repo.getSalonSettings(),
      repo.getWhatsAppThreadDetail({
        threadId: input.threadId,
        phoneE164: input.phoneE164,
        clientId: input.clientId,
        role: session.user.role,
        staffMemberId: session.user.staffMemberId,
        limit: 1,
        nowMs,
      }),
    ]);
    const tz = salonSettings.timezone || 'America/Mexico_City';
    const monthKey = getWhatsAppMonthKey(now, tz);

    let resolvedPhone =
      existingDetail?.thread.phoneE164 ??
      (input.phoneE164
        ? canonicalizeWhatsAppPhoneE164(input.phoneE164) ||
          normalizePhoneE164(input.phoneE164)
        : '');
    let resolvedClientId =
      existingDetail?.client?.id ??
      existingDetail?.thread.clientId ??
      input.clientId ??
      null;
    let resolvedContactName =
      input.contactName?.trim() ||
      existingDetail?.client?.fullName ||
      existingDetail?.thread.contactName ||
      null;

    if (!resolvedPhone && resolvedClientId) {
      const matchedClient = await repo.getClientById(resolvedClientId);
      if (matchedClient) {
        resolvedPhone =
          canonicalizeWhatsAppPhoneE164(matchedClient.phoneE164) ||
          matchedClient.phoneE164;
        if (!resolvedContactName) {
          resolvedContactName = matchedClient.fullName;
        }
      }
    }

    if (!resolvedPhone) {
      return NextResponse.json(
        { error: 'No se encontró un número de WhatsApp válido para el destinatario.' },
        { status: 400, headers: PRIVATE_NO_STORE },
      );
    }

    const [serviceWindow, quota, templates] = await Promise.all([
      repo.getWhatsAppThreadWindow(
        {
          threadId: existingDetail?.thread.id,
          phoneE164: resolvedPhone,
        },
        nowMs,
      ),
      repo.getWhatsAppMonthlyUsage(monthKey),
      repo.getWhatsAppTemplates(),
    ]);

    if (input.mode === 'text') {
      const fallbackWaMeUrl = buildWhatsAppLink(resolvedPhone, input.bodyText);
      if (!serviceWindow.isOpen) {
        return NextResponse.json(
          {
            ok: false,
            code: 'WINDOW_CLOSED',
            error:
              'Pasaron más de 24 horas desde el último mensaje de la clienta. Para volver a escribirle por aquí, elige un mensaje preaprobado o abre WhatsApp directo.',
            fallbackWaMeUrl,
            quota,
            serviceWindow,
          },
          { status: 422, headers: PRIVATE_NO_STORE },
        );
      }

      const dispatchRes = await dispatchWhatsAppNotification({
        toPhoneE164: resolvedPhone,
        bodyText: input.bodyText,
        withinServiceWindow: true,
        settingsTimezone: tz,
        monthKey,
        threadContext: {
          clientId: resolvedClientId,
          bookingId: input.bookingId ?? existingDetail?.thread.nextBooking?.bookingId ?? null,
          contactName: resolvedContactName,
          senderKind: 'staff',
          senderName: session.user.fullName,
          skipPersist: true,
          enforcePolicyInDemo: true,
        },
      });

      const deliveryMode: WhatsAppMessageDeliveryMode = env.whatsappCloudConfigured
        ? dispatchRes.deliveryMode === 'text'
          ? 'text'
          : 'fallback_email_wame'
        : 'demo';

      const recorded = await repo.recordWhatsAppMessage({
        phoneE164: resolvedPhone,
        contactName: resolvedContactName,
        clientId: resolvedClientId,
        bookingId: input.bookingId ?? existingDetail?.thread.nextBooking?.bookingId ?? null,
        direction: 'outbound',
        senderKind: 'staff',
        senderName: session.user.fullName,
        messageType: 'text',
        bodyText: input.bodyText,
        deliveryStatus: dispatchRes.status === 'sent' ? 'sent' : 'failed',
        deliveryMode,
        providerMessageId: dispatchRes.providerMessageId,
        errorCode: dispatchRes.errorCode ?? null,
        errorMessage: dispatchRes.errorMessage,
      });

      const [, updatedDetail, updatedQuota] = await Promise.all([
        repo.writeAuditLog({
          actorId: session.user.id,
          actorEmail: session.user.email,
          actorRole: session.user.role,
          action: 'whatsapp_message_sent',
          entityType: 'whatsapp_message',
          entityId: recorded.message.id,
          metadata: {
            mode: 'text',
            deliveryStatus: recorded.message.deliveryStatus,
            deliveryMode,
            threadId: recorded.thread.id,
          },
        }),
        repo.getWhatsAppThreadDetail({
          threadId: recorded.thread.id,
          role: session.user.role,
          staffMemberId: session.user.staffMemberId,
          limit: 1,
        }),
        repo.getWhatsAppMonthlyUsage(monthKey),
      ]);

      const responseBody: WhatsAppSendResponseDTO = {
        ok: dispatchRes.status === 'sent',
        message: recorded.message,
        thread:
          updatedDetail?.thread ?? {
            ...recorded.thread,
            clientEmail: null,
            clientInstagram: null,
            serviceWindow,
            nextBooking: null,
            lastDeliveryStatus: recorded.message.deliveryStatus,
            lastSenderKind: recorded.message.senderKind,
          },
        deliveryMode,
        fallbackWaMeUrl: dispatchRes.fallbackWaMeUrl ?? fallbackWaMeUrl,
        quota: updatedQuota,
        ...(dispatchRes.status !== 'sent'
          ? {
              error: humanizeExternalProviderError(dispatchRes.errorMessage, 'whatsapp'),
              code: dispatchRes.errorCode ?? 'DELIVERY_FAILED',
            }
          : {}),
      };

      return NextResponse.json(responseBody, {
        status: dispatchRes.status === 'sent' ? 200 : 502,
        headers: PRIVATE_NO_STORE,
      });
    }

    const spec = getOfficialWhatsAppTemplateSpec(input.triggerKey);
    if (input.parameters.length !== spec.parameterLabels.length) {
      return NextResponse.json(
        {
          ok: false,
          code: 'INVALID_TEMPLATE_PARAMS',
          error: `Completa los ${spec.parameterLabels.length} datos que pide el mensaje "${spec.friendlyTitle}" antes de enviarlo.`,
        },
        { status: 400, headers: PRIVATE_NO_STORE },
      );
    }

    const renderedBody = renderWhatsAppTemplatePreview(
      input.triggerKey,
      input.parameters,
    );
    const fallbackWaMeUrl = buildWhatsAppLink(resolvedPhone, renderedBody);

    if (quota.alertLevel === 'limit_100' || quota.sentCount >= quota.quotaLimit) {
      return NextResponse.json(
        {
          ok: false,
          code: 'QUOTA_EXCEEDED',
          error:
            'Alcanzaste tu límite de mensajes automáticos de este mes. Aún puedes abrir WhatsApp directo para seguir escribiendo sin costo.',
          fallbackWaMeUrl,
          quota,
        },
        { status: 429, headers: PRIVATE_NO_STORE },
      );
    }

    const configuredTemplate = templates.find(
      (t) => t.triggerKey === input.triggerKey,
    );
    const resolvedTemplateName =
      input.templateName?.trim() ||
      configuredTemplate?.templateName ||
      spec.defaultTemplateName;

    const dispatchRes = await dispatchWhatsAppNotification({
      toPhoneE164: resolvedPhone,
      bodyText: renderedBody,
      triggerKey: input.triggerKey,
      templateName: resolvedTemplateName,
      templateParameters: input.parameters,
      withinServiceWindow: serviceWindow.isOpen,
      settingsTimezone: tz,
      monthKey,
      threadContext: {
        clientId: resolvedClientId,
        bookingId: input.bookingId ?? existingDetail?.thread.nextBooking?.bookingId ?? null,
        contactName: resolvedContactName,
        senderKind: 'staff',
        senderName: session.user.fullName,
        skipPersist: true,
        enforcePolicyInDemo: true,
      },
    });

    const deliveryMode: WhatsAppMessageDeliveryMode = env.whatsappCloudConfigured
      ? dispatchRes.deliveryMode === 'template'
        ? 'template'
        : 'fallback_email_wame'
      : 'demo';

    const recorded = await repo.recordWhatsAppMessage({
      phoneE164: resolvedPhone,
      contactName: resolvedContactName,
      clientId: resolvedClientId,
      bookingId: input.bookingId ?? existingDetail?.thread.nextBooking?.bookingId ?? null,
      direction: 'outbound',
      senderKind: 'staff',
      senderName: session.user.fullName,
      messageType: 'template',
      bodyText: renderedBody,
      templateName: resolvedTemplateName,
      templateTriggerKey: input.triggerKey,
      templateParams: [...input.parameters],
      deliveryStatus: dispatchRes.status === 'sent' ? 'sent' : 'failed',
      deliveryMode,
      providerMessageId: dispatchRes.providerMessageId,
      errorCode: dispatchRes.errorCode ?? null,
      errorMessage: dispatchRes.errorMessage,
    });

    const [, updatedDetail, updatedQuota] = await Promise.all([
      repo.writeAuditLog({
        actorId: session.user.id,
        actorEmail: session.user.email,
        actorRole: session.user.role,
        action: 'whatsapp_message_sent',
        entityType: 'whatsapp_message',
        entityId: recorded.message.id,
        metadata: {
          mode: 'template',
          triggerKey: input.triggerKey,
          templateName: resolvedTemplateName,
          deliveryStatus: recorded.message.deliveryStatus,
          deliveryMode,
          threadId: recorded.thread.id,
        },
      }),
      repo.getWhatsAppThreadDetail({
        threadId: recorded.thread.id,
        role: session.user.role,
        staffMemberId: session.user.staffMemberId,
        limit: 1,
      }),
      repo.getWhatsAppMonthlyUsage(monthKey),
    ]);

    const responseBody: WhatsAppSendResponseDTO = {
      ok: dispatchRes.status === 'sent',
      message: recorded.message,
      thread:
        updatedDetail?.thread ?? {
          ...recorded.thread,
          clientEmail: null,
          clientInstagram: null,
          serviceWindow,
          nextBooking: null,
          lastDeliveryStatus: recorded.message.deliveryStatus,
          lastSenderKind: recorded.message.senderKind,
        },
      deliveryMode,
      fallbackWaMeUrl: dispatchRes.fallbackWaMeUrl ?? fallbackWaMeUrl,
      quota: updatedQuota,
      ...(dispatchRes.status !== 'sent'
        ? {
            error: humanizeExternalProviderError(dispatchRes.errorMessage, 'whatsapp'),
            code: dispatchRes.errorCode ?? 'DELIVERY_FAILED',
          }
        : {}),
    };

    return NextResponse.json(responseBody, {
      status: dispatchRes.status === 'sent' ? 200 : 502,
      headers: PRIVATE_NO_STORE,
    });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos del mensaje e intenta de nuevo.') },
        { status: 400, headers: PRIVATE_NO_STORE },
      );
    }
    logError('admin_whatsapp_send_post_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No se pudo enviar el mensaje de WhatsApp.' },
      { status: 500, headers: PRIVATE_NO_STORE },
    );
  }
}
