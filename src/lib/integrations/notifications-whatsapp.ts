import { Buffer } from 'node:buffer';
import { getRuntimeIntegrationStatus } from '../env';
import { buildWhatsAppLink } from '../format';
import { humanizeExternalProviderError } from '../http/admin-errors';
import { logError, logWarn } from '../logger';
import type {
  BookingWithRelations,
  SalonSettings,
  WhatsAppMessageDeliveryMode,
  WhatsAppMessageSenderKind,
} from '../types';
import {
  dispatchPlainFallbackEmail,
  type NotificationDispatchResult,
} from './notifications-email';
import type {
  EmailTemplateSituation,
  ResendTemplateDispatchPayload,
} from './resend-templates';
import {
  buildWhatsAppTemplatePayload,
  evaluateWhatsAppQuota,
  getOfficialWhatsAppTemplateSpec,
  getWhatsAppMonthKey,
  selectWhatsAppDeliveryMode,
  WHATSAPP_GRAPH_API_VERSION,
  type WhatsAppTemplateTriggerKey,
} from './whatsapp-templates';

export interface WhatsAppDispatchThreadContext {
  clientId?: string | null;
  bookingId?: string | null;
  notificationId?: string | null;
  contactName?: string | null;
  senderKind?: WhatsAppMessageSenderKind;
  senderName?: string | null;
  skipPersist?: boolean;
  enforcePolicyInDemo?: boolean;
}

export interface WhatsAppDispatchParams {
  toPhoneE164: string;
  bodyText: string;
  triggerKey?: WhatsAppTemplateTriggerKey;
  templateName?: string;
  templateParameters?: readonly string[];
  interactiveButtons?: ReadonlyArray<{ id: string; title: string }>;
  authOtpCode?: string;
  withinServiceWindow?: boolean;
  threadContext?: WhatsAppDispatchThreadContext;
  fallbackEmail?: {
    to: string;
    subject: string;
    booking?: BookingWithRelations;
    settings: SalonSettings;
    appUrl: string;
    situation?: EmailTemplateSituation;
    template?: ResendTemplateDispatchPayload;
    idempotencyKey?: string;
  };
  settingsTimezone?: string;
  monthKey?: string;
  fetchImpl?: typeof fetch;
}

const HTTP_TIMEOUT_MS = 8_000;

function createRequestSignal(timeoutMs = HTTP_TIMEOUT_MS): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  return undefined;
}

async function resolveWhatsAppTemplateAndQuota(params: {
  triggerKey?: WhatsAppTemplateTriggerKey;
  templateName?: string;
  monthKey: string;
}): Promise<{
  hasTemplate: boolean;
  resolvedTemplateName: string | undefined;
  quotaAlertLevel: 'ok' | 'warning_80' | 'limit_100';
  sentCount: number;
  quotaLimit: number;
}> {
  let sentCount = 0;
  let quotaLimit = 500;
  let resolvedTemplateName = params.templateName?.trim() || undefined;
  let hasTemplate = Boolean(resolvedTemplateName);

  try {
    const dbRepo = await import('../repositories/db');
    const usage = await dbRepo.getWhatsAppMonthlyUsage(params.monthKey);
    sentCount = usage.sentCount;
    quotaLimit = usage.quotaLimit;

    if (params.triggerKey && !resolvedTemplateName) {
      const templates = await dbRepo.getWhatsAppTemplates();
      const matched = templates.find((t) => t.triggerKey === params.triggerKey);
      if (matched) {
        if (matched.isActive) {
          resolvedTemplateName = matched.templateName;
          hasTemplate = true;
        } else {
          hasTemplate = false;
        }
      } else {
        resolvedTemplateName = getOfficialWhatsAppTemplateSpec(
          params.triggerKey,
        ).defaultTemplateName;
        hasTemplate = true;
      }
    }
  } catch (err) {
    logWarn('notification_whatsapp_repo_lookup_failed', { error: err });
    if (params.triggerKey && !resolvedTemplateName) {
      resolvedTemplateName = getOfficialWhatsAppTemplateSpec(
        params.triggerKey,
      ).defaultTemplateName;
      hasTemplate = true;
    }
  }

  const quota = evaluateWhatsAppQuota(sentCount, quotaLimit);
  return {
    hasTemplate,
    resolvedTemplateName,
    quotaAlertLevel: quota.alertLevel,
    sentCount: quota.sentCount,
    quotaLimit: quota.quotaLimit,
  };
}

async function recordWhatsAppMonthlyUsageOnce(
  monthKey: string,
  providerMessageId: string,
): Promise<void> {
  try {
    const dbRepo = await import('../repositories/db');
    const claimed = await dbRepo.claimWebhookEventIdempotent(
      'whatsapp_usage',
      providerMessageId,
    );
    if (claimed) {
      await dbRepo.incrementWhatsAppMonthlyUsage(monthKey, 1);
    }
  } catch (err) {
    logWarn('notification_whatsapp_usage_record_failed', {
      monthKey,
      providerMessageId,
      error: err,
    });
  }
}

async function persistOutboundWhatsAppMessageIfNeeded(params: {
  dispatchParams: WhatsAppDispatchParams;
  result: NotificationDispatchResult;
  resolvedTemplateName?: string;
  persistedMode: WhatsAppMessageDeliveryMode;
}): Promise<void> {
  const ctx = params.dispatchParams.threadContext;
  if (!ctx || ctx.skipPersist) return;

  try {
    const dbRepo = await import('../repositories/db');
    if (typeof dbRepo.recordWhatsAppMessage !== 'function') return;
    const isTemplate = Boolean(
      params.resolvedTemplateName || params.dispatchParams.triggerKey,
    );
    await dbRepo.recordWhatsAppMessage({
      phoneE164: params.dispatchParams.toPhoneE164,
      contactName: ctx.contactName ?? null,
      clientId: ctx.clientId ?? null,
      bookingId: ctx.bookingId ?? null,
      notificationId: ctx.notificationId ?? null,
      direction: 'outbound',
      senderKind: ctx.senderKind ?? 'automation',
      senderName: ctx.senderName ?? null,
      messageType: isTemplate
        ? 'template'
        : (params.dispatchParams.interactiveButtons?.length ?? 0) > 0
          ? 'interactive'
          : 'text',
      bodyText: params.dispatchParams.bodyText,
      templateName: isTemplate ? (params.resolvedTemplateName ?? null) : null,
      templateTriggerKey: isTemplate
        ? (params.dispatchParams.triggerKey ?? null)
        : null,
      templateParams: params.dispatchParams.templateParameters
        ? [...params.dispatchParams.templateParameters]
        : [],
      deliveryStatus: params.result.status === 'sent' ? 'sent' : 'failed',
      deliveryMode: params.persistedMode,
      providerMessageId: params.result.providerMessageId,
      errorCode: params.result.errorCode ?? null,
      errorMessage: params.result.errorMessage,
    });
  } catch (err) {
    logWarn('notification_whatsapp_thread_persist_failed', {
      error: err,
    });
  }
}

export async function dispatchWhatsAppNotification(
  params: WhatsAppDispatchParams,
): Promise<NotificationDispatchResult> {
  const env = getRuntimeIntegrationStatus();
  const waMeUrl = buildWhatsAppLink(params.toPhoneE164, params.bodyText);
  const monthKey =
    params.monthKey ??
    getWhatsAppMonthKey(new Date(), params.settingsTimezone || 'America/Mexico_City');

  const resolved = await resolveWhatsAppTemplateAndQuota({
    triggerKey: params.triggerKey,
    templateName: params.templateName,
    monthKey,
  });

  if (!env.whatsappCloudConfigured && params.threadContext?.enforcePolicyInDemo) {
    if (resolved.quotaAlertLevel === 'limit_100') {
      const blocked: NotificationDispatchResult = {
        status: 'failed',
        providerMessageId: null,
        errorCode: 'QUOTA_EXCEEDED',
        errorMessage:
          'Alcanzaste tu límite de mensajes automáticos de este mes. Usa WhatsApp directo o correo electrónico.',
        deliveryMode: 'fallback_email_wame',
        fallbackWaMeUrl: waMeUrl,
      };
      await persistOutboundWhatsAppMessageIfNeeded({
        dispatchParams: params,
        result: blocked,
        resolvedTemplateName: resolved.resolvedTemplateName,
        persistedMode: 'fallback_email_wame',
      });
      return blocked;
    }

    if (!resolved.hasTemplate && !params.withinServiceWindow) {
      const blocked: NotificationDispatchResult = {
        status: 'failed',
        providerMessageId: null,
        errorCode: 'WINDOW_CLOSED',
        errorMessage:
          'Pasaron más de 24 horas desde el último mensaje de la clienta. Usa un mensaje preaprobado o abre WhatsApp directo.',
        deliveryMode: 'fallback_email_wame',
        fallbackWaMeUrl: waMeUrl,
      };
      await persistOutboundWhatsAppMessageIfNeeded({
        dispatchParams: params,
        result: blocked,
        resolvedTemplateName: resolved.resolvedTemplateName,
        persistedMode: 'fallback_email_wame',
      });
      return blocked;
    }

    const demoId = `demo-wamid-${crypto.randomUUID().slice(0, 12)}`;
    if (resolved.hasTemplate) {
      await recordWhatsAppMonthlyUsageOnce(monthKey, demoId);
    }
    const demoResult: NotificationDispatchResult = {
      status: 'sent',
      providerMessageId: demoId,
      errorMessage: null,
      deliveryMode: resolved.hasTemplate ? 'template' : 'text',
      fallbackWaMeUrl: waMeUrl,
    };
    await persistOutboundWhatsAppMessageIfNeeded({
      dispatchParams: params,
      result: demoResult,
      resolvedTemplateName: resolved.resolvedTemplateName,
      persistedMode: 'demo',
    });
    return demoResult;
  }

  const deliveryMode = selectWhatsAppDeliveryMode({
    hasTemplate: resolved.hasTemplate,
    withinServiceWindow: Boolean(params.withinServiceWindow),
    quotaAlertLevel: resolved.quotaAlertLevel,
    whatsappCloudConfigured: env.whatsappCloudConfigured,
  });

  if (deliveryMode === 'fallback_email_wame') {
    if (!env.whatsappCloudConfigured) {
      if (params.fallbackEmail && env.resendConfigured) {
        const emailFallback = await dispatchPlainFallbackEmail({
          to: params.fallbackEmail.to,
          subject: params.fallbackEmail.subject,
          bodyText: params.bodyText,
          booking: params.fallbackEmail.booking,
          settings: params.fallbackEmail.settings,
          appUrl: params.fallbackEmail.appUrl,
          situation: params.fallbackEmail.situation,
          template: params.fallbackEmail.template,
          idempotencyKey: params.fallbackEmail.idempotencyKey,
        });
        const out: NotificationDispatchResult = {
          ...emailFallback,
          deliveryMode,
          fallbackWaMeUrl: waMeUrl,
        };
        await persistOutboundWhatsAppMessageIfNeeded({
          dispatchParams: params,
          result: out,
          resolvedTemplateName: resolved.resolvedTemplateName,
          persistedMode: 'fallback_email_wame',
        });
        return out;
      }
      const demoFallback: NotificationDispatchResult = {
        status: 'sent',
        providerMessageId: `demo-wamid-${crypto.randomUUID().slice(0, 12)}`,
        errorMessage: null,
        deliveryMode,
        fallbackWaMeUrl: waMeUrl,
      };
      await persistOutboundWhatsAppMessageIfNeeded({
        dispatchParams: params,
        result: demoFallback,
        resolvedTemplateName: resolved.resolvedTemplateName,
        persistedMode: 'demo',
      });
      return demoFallback;
    }

    logWarn('notification_whatsapp_degraded_to_fallback', {
      phone: params.toPhoneE164,
      monthKey,
      sentCount: resolved.sentCount,
      quotaLimit: resolved.quotaLimit,
      quotaAlertLevel: resolved.quotaAlertLevel,
      hasTemplate: resolved.hasTemplate,
      withinServiceWindow: Boolean(params.withinServiceWindow),
    });

    if (params.fallbackEmail) {
      const emailFallback = await dispatchPlainFallbackEmail({
        to: params.fallbackEmail.to,
        subject: params.fallbackEmail.subject,
        bodyText: params.bodyText,
        booking: params.fallbackEmail.booking,
        settings: params.fallbackEmail.settings,
        appUrl: params.fallbackEmail.appUrl,
        situation: params.fallbackEmail.situation,
        template: params.fallbackEmail.template,
        idempotencyKey: params.fallbackEmail.idempotencyKey,
      });
      const out: NotificationDispatchResult = {
        ...emailFallback,
        deliveryMode,
        fallbackWaMeUrl: waMeUrl,
      };
      await persistOutboundWhatsAppMessageIfNeeded({
        dispatchParams: params,
        result: out,
        resolvedTemplateName: resolved.resolvedTemplateName,
        persistedMode: 'fallback_email_wame',
      });
      return out;
    }

    const degradedFail: NotificationDispatchResult = {
      status: 'failed',
      providerMessageId: null,
      errorCode:
        resolved.quotaAlertLevel === 'limit_100'
          ? 'QUOTA_EXCEEDED'
          : 'WINDOW_CLOSED',
      errorMessage:
        resolved.quotaAlertLevel === 'limit_100'
          ? 'Se alcanzó el límite mensual de mensajes de WhatsApp; envía el aviso manualmente o por correo.'
          : 'Pasaron más de 24 horas desde el último mensaje de la clienta. Elige un mensaje preaprobado o abre WhatsApp directo.',
      deliveryMode,
      fallbackWaMeUrl: waMeUrl,
    };
    await persistOutboundWhatsAppMessageIfNeeded({
      dispatchParams: params,
      result: degradedFail,
      resolvedTemplateName: resolved.resolvedTemplateName,
      persistedMode: 'fallback_email_wame',
    });
    return degradedFail;
  }

  try {
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
    const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    if (!phoneId || !token) {
      const missingCredsFallback: NotificationDispatchResult = {
        status: 'sent',
        providerMessageId: `demo-wamid-${crypto.randomUUID().slice(0, 12)}`,
        errorMessage: null,
        deliveryMode: 'fallback_email_wame',
        fallbackWaMeUrl: waMeUrl,
      };
      await persistOutboundWhatsAppMessageIfNeeded({
        dispatchParams: params,
        result: missingCredsFallback,
        resolvedTemplateName: resolved.resolvedTemplateName,
        persistedMode: 'demo',
      });
      return missingCredsFallback;
    }

    const fetcher = params.fetchImpl ?? globalThis.fetch;
    const cleanTo = params.toPhoneE164.replace(/\D/g, '');
    const cleanButtons = (params.interactiveButtons ?? [])
      .slice(0, 3)
      .map((btn) => ({
        type: 'reply' as const,
        reply: {
          id: btn.id.slice(0, 256),
          title: btn.title.slice(0, 20),
        },
      }));
    const requestPayload =
      deliveryMode === 'template'
        ? buildWhatsAppTemplatePayload({
            triggerKey: params.triggerKey ?? 'booking_confirmed',
            templateName: resolved.resolvedTemplateName,
            languageCode: 'es_MX',
            toPhoneDigits: cleanTo,
            parameters:
              params.templateParameters && params.templateParameters.length > 0
                ? params.templateParameters
                : [params.bodyText],
            quickReplyPayloads: params.interactiveButtons?.map((btn) => btn.id),
            authOtpCode: params.authOtpCode,
          })
        : cleanButtons.length > 0
          ? {
              messaging_product: 'whatsapp' as const,
              recipient_type: 'individual' as const,
              to: cleanTo,
              type: 'interactive' as const,
              interactive: {
                type: 'button' as const,
                body: { text: params.bodyText },
                action: { buttons: cleanButtons },
              },
            }
          : {
              messaging_product: 'whatsapp' as const,
              recipient_type: 'individual' as const,
              to: cleanTo,
              type: 'text' as const,
              text: { body: params.bodyText },
            };

    const res = await fetcher(
      `https://graph.facebook.com/${WHATSAPP_GRAPH_API_VERSION}/${encodeURIComponent(phoneId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal: createRequestSignal(),
        body: JSON.stringify(requestPayload),
      },
    );

    const data = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id: string }>;
      error?: { message?: string; code?: number };
    };
    if (!res.ok) {
      logError('notification_whatsapp_provider_error', {
        phone: params.toPhoneE164,
        status: res.status,
        deliveryMode,
        error: data.error?.message,
      });
      const providerErr: NotificationDispatchResult = {
        status: 'failed',
        providerMessageId: null,
        errorCode: data.error?.code ? String(data.error.code) : String(res.status),
        errorMessage: humanizeExternalProviderError(
          data.error?.message || `HTTP ${res.status}`,
          'whatsapp',
        ),
        deliveryMode,
        fallbackWaMeUrl: waMeUrl,
      };
      await persistOutboundWhatsAppMessageIfNeeded({
        dispatchParams: params,
        result: providerErr,
        resolvedTemplateName: resolved.resolvedTemplateName,
        persistedMode: deliveryMode,
      });
      return providerErr;
    }

    const providerMessageId =
      data.messages?.[0]?.id ?? `wamid-${crypto.randomUUID().slice(0, 12)}`;
    if (deliveryMode === 'template') {
      await recordWhatsAppMonthlyUsageOnce(monthKey, providerMessageId);
    }

    const okResult: NotificationDispatchResult = {
      status: 'sent',
      providerMessageId,
      errorMessage: null,
      deliveryMode,
      fallbackWaMeUrl: waMeUrl,
    };
    await persistOutboundWhatsAppMessageIfNeeded({
      dispatchParams: params,
      result: okResult,
      resolvedTemplateName: resolved.resolvedTemplateName,
      persistedMode: deliveryMode,
    });
    return okResult;
  } catch (err) {
    logError('notification_whatsapp_dispatch_exception', {
      phone: params.toPhoneE164,
      deliveryMode,
      error: err,
    });
    const excResult: NotificationDispatchResult = {
      status: 'failed',
      providerMessageId: null,
      errorCode: 'NETWORK_ERROR',
      errorMessage: humanizeExternalProviderError(
        err instanceof Error ? err.message : null,
        'whatsapp',
      ),
      deliveryMode,
      fallbackWaMeUrl: waMeUrl,
    };
    await persistOutboundWhatsAppMessageIfNeeded({
      dispatchParams: params,
      result: excResult,
      resolvedTemplateName: resolved.resolvedTemplateName,
      persistedMode: deliveryMode,
    });
    return excResult;
  }
}

export async function dispatchSmsNotification(params: {
  toPhoneE164: string;
  bodyText: string;
}): Promise<NotificationDispatchResult> {
  const env = getRuntimeIntegrationStatus();

  if (!env.twilioSmsConfigured) {
    return {
      status: 'sent',
      providerMessageId: `demo-twilio-sms-${Date.now()}`,
      errorMessage: null,
    };
  }

  try {
    const sid = process.env.TWILIO_ACCOUNT_SID!;
    const authToken = process.env.TWILIO_AUTH_TOKEN!;
    const from = process.env.TWILIO_FROM_NUMBER!;
    const auth = Buffer.from(`${sid}:${authToken}`).toString('base64');

    const form = new URLSearchParams({
      To: params.toPhoneE164,
      From: from,
      Body: params.bodyText.slice(0, 320),
    });

    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        signal: createRequestSignal(),
        body: form.toString(),
      },
    );

    const data = (await res.json()) as { sid?: string; message?: string };
    if (!res.ok) {
      logError('notification_sms_provider_error', {
        phone: params.toPhoneE164,
        status: res.status,
        error: data.message,
      });
      return {
        status: 'failed',
        providerMessageId: null,
        errorMessage: humanizeExternalProviderError(
          data.message || `HTTP ${res.status}`,
          'sms',
        ),
      };
    }

    return {
      status: 'sent',
      providerMessageId: data.sid ?? `SM-${Date.now()}`,
      errorMessage: null,
    };
  } catch (err) {
    logError('notification_sms_dispatch_exception', {
      phone: params.toPhoneE164,
      error: err,
    });
    return {
      status: 'failed',
      providerMessageId: null,
      errorMessage: humanizeExternalProviderError(
        err instanceof Error ? err.message : null,
        'sms',
      ),
    };
  }
}
