import { Buffer } from 'node:buffer';
import { Resend } from 'resend';
import { cajaHref, withAdminBaseUrl } from '../admin-links';
import { getRuntimeIntegrationStatus } from '../env';
import {
  buildWhatsAppLink,
  collapseDoublePeriods,
  formatCurrency,
  formatDateLongInTimezone,
  formatDateShortInTimezone,
  formatTimeInTimezone,
} from '../format';
import { humanizeExternalProviderError } from '../http/admin-errors';
import { generateBookingIcs } from '../ics';
import { logError, logWarn } from '../logger';
import { isSyntheticSeedEmail } from '../notifications/worker-email';
import { escapeHtml } from '../sanitize';
import type { BookingWithRelations, SalonSettings } from '../types';
import {
  buildBookingTemplatePayload,
  buildRetentionWarningTemplatePayload,
  buildSalonAlertTemplatePayload,
  resolveBookingEmailSituation,
  shouldAttachBookingCalendarIcs,
  type EmailTemplateSituation,
  type ResendTemplateDispatchPayload,
  type SalonAlertKind,
} from './resend-templates';
import type { WhatsAppDeliveryMode } from './whatsapp-templates';

export interface NotificationDispatchResult {
  status: 'sent' | 'failed';
  providerMessageId: string | null;
  errorMessage: string | null;
  errorCode?: string | null;
  deliveryMode?: WhatsAppDeliveryMode;
  fallbackWaMeUrl?: string;
}

export interface BookingEmailSpeiDetails {
  bankName: string;
  beneficiary: string;
  clabe: string;
  depositAmountLabel: string;
}

export interface RetentionWarningAsset {
  id: string;
  storagePath: string;
  folder: 'proofs' | 'inspo' | 'gallery';
  bookingId: string | null;
  createdAt: string;
  sizeBytes: number;
}

export function buildBookingWhatsAppFallbackUrl(
  booking: BookingWithRelations,
  settings: SalonSettings,
  appUrl: string,
): string {
  const normalizedUrl = appUrl.replace(/\/+$/, '');
  const tz = settings.timezone || 'America/Mexico_City';
  const msg = collapseDoublePeriods(
    `Hola ${settings.name}, acabo de agendar mi cita (${booking.bookingCode}) de ${booking.service.name} el ${formatDateLongInTimezone(
      booking.startAt,
      tz,
    )} a las ${formatTimeInTimezone(booking.startAt, tz, false)}. Link de mi cita: ${normalizedUrl}/cita/${booking.manageToken}`,
  );
  return buildWhatsAppLink(settings.whatsappNumber, msg);
}

function sanitizeEmailHref(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch (err) {
    logWarn('notification_invalid_email_href', { error: err });
    return '#';
  }
  return '#';
}

function formatByteSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function friendlyAssetFolderLabel(folder: RetentionWarningAsset['folder']): string {
  if (folder === 'proofs') return 'Comprobante SPEI';
  if (folder === 'inspo') return 'Foto de referencia';
  return 'Galería';
}

function resolveFromAddress(salonName: string): string {
  const safeFromName = salonName.replace(/[\r\n<>"]/g, '').trim() || 'Laikona Nails';
  return process.env.RESEND_FROM_EMAIL?.trim() || `${safeFromName} <onboarding@resend.dev>`;
}

function resolveReplyToAddress(settings: SalonSettings): string | undefined {
  const candidate =
    settings.retentionNoticeEmail?.trim() || settings.contactEmail?.trim() || '';
  return candidate.includes('@') ? candidate : undefined;
}

function isResendTemplateError(message: string | undefined): boolean {
  return Boolean(message && /template/i.test(message));
}

export function renderBookingEmailHtml(params: {
  salonName: string;
  bodyText: string;
  manageUrl: string;
  primaryCtaLabel?: string;
  secondaryAction?: { label: string; href: string } | null;
  address: string;
  instagramHandle?: string;
  bookingCode?: string;
  whatsappUrl?: string;
  speiDetails?: BookingEmailSpeiDetails | null;
  hasCalendarAttachment?: boolean;
}): string {
  const safeHref = escapeHtml(sanitizeEmailHref(params.manageUrl));
  const safePrimaryCtaLabel = escapeHtml(
    params.primaryCtaLabel?.trim() || 'Ver, agregar al calendario o reagendar',
  );
  const safeSecondaryHref = params.secondaryAction?.href
    ? escapeHtml(sanitizeEmailHref(params.secondaryAction.href))
    : '';
  const secondaryCtaHtml =
    safeSecondaryHref && safeSecondaryHref !== '#' && params.secondaryAction?.label
      ? `<a href="${safeSecondaryHref}" style="display: inline-block; margin-left: 8px; margin-top: 8px; padding: 12px 20px; background: #FFFFFF; color: #8B1E2B; border: 1px solid #8B1E2B; text-decoration: none; border-radius: 999px; font-size: 14px; font-weight: 600;">${escapeHtml(params.secondaryAction.label)}</a>`
      : '';
  const safeSalonName = escapeHtml(params.salonName);
  const safeAddress = escapeHtml(params.address);
  const safeInstagram = escapeHtml(params.instagramHandle?.trim() || '@laikona.nailsss');
  const escapedBodyHtml = params.bodyText
    .split(/\r?\n/)
    .map((line) => escapeHtml(line))
    .join('<br/>');

  const bookingCodeBadgeHtml = params.bookingCode?.trim()
    ? `<p style="margin: 10px 0 0; display: inline-block; padding: 4px 12px; border-radius: 999px; background: #FCF5F6; border: 1px solid #EFE0E2; color: #8B1E2B; font-size: 12px; font-weight: 600; letter-spacing: 0.04em;">Cita ${escapeHtml(params.bookingCode.trim())}</p>`
    : '';

  const speiBlockHtml = params.speiDetails
    ? [
        '<div style="margin-top: 20px; padding: 16px 18px; background: #FCF5F6; border: 1px solid #EFE0E2; border-radius: 12px;">',
        '  <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #8B1E2B;">Anticipo por transferencia SPEI</p>',
        `  <p style="margin: 0 0 4px; font-size: 14px; color: #241C1E;"><strong>Monto:</strong> ${escapeHtml(params.speiDetails.depositAmountLabel)}</p>`,
        `  <p style="margin: 0 0 4px; font-size: 14px; color: #241C1E;"><strong>Banco:</strong> ${escapeHtml(params.speiDetails.bankName)} · <strong>Titular:</strong> ${escapeHtml(params.speiDetails.beneficiary)}</p>`,
        `  <p style="margin: 0; font-size: 14px; color: #241C1E; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;"><strong>CLABE:</strong> ${escapeHtml(params.speiDetails.clabe)}</p>`,
        '</div>',
      ].join('\n')
    : '';

  const safeWhatsappHref = params.whatsappUrl
    ? escapeHtml(sanitizeEmailHref(params.whatsappUrl))
    : '';
  const whatsappLinkHtml =
    safeWhatsappHref && safeWhatsappHref !== '#'
      ? `<p style="margin: 12px 0 0;"><a href="${safeWhatsappHref}" style="color: #8B1E2B; font-size: 14px; font-weight: 600; text-decoration: underline;">Escribir por WhatsApp al estudio</a></p>`
      : '';

  const calendarHintHtml =
    params.hasCalendarAttachment !== false
      ? '<p style="margin: 16px 0 0; font-size: 13px; color: #6C6063;">Adjuntamos tu invitación de calendario (.ics) para guardarla en Apple Calendar, Google Calendar u Outlook.</p>'
      : '';

  return [
    '<div style="margin: 0; padding: 24px 12px; background: #FCF5F6; font-family: \'DM Sans\', -apple-system, BlinkMacSystemFont, \'Segoe UI\', Arial, sans-serif; color: #241C1E;">',
    '  <div style="max-width: 580px; margin: 0 auto; background: #FFFFFF; border: 1px solid #EFE0E2; border-radius: 16px; overflow: hidden;">',
    '    <div style="height: 4px; background: #8B1E2B;"></div>',
    '    <div style="padding: 28px 26px 24px;">',
    '      <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: #8B1E2B;">LAIKONA NAILS BY KARLA · PUEBLA</p>',
    `      <h2 style="font-family: 'Source Serif 4', Georgia, 'Times New Roman', serif; font-size: 24px; line-height: 1.2; font-weight: 600; margin: 0; color: #241C1E;">${safeSalonName}</h2>`,
    `      ${bookingCodeBadgeHtml}`,
    `      <p style="margin: 20px 0 0; font-size: 15px; line-height: 1.65; color: #241C1E;">${escapedBodyHtml}</p>`,
    `      ${speiBlockHtml}`,
    '      <div style="margin-top: 24px;">',
    `        <a href="${safeHref}" style="display: inline-block; padding: 13px 22px; background: #8B1E2B; color: #FFFFFF; text-decoration: none; border-radius: 999px; font-size: 14px; font-weight: 600;">${safePrimaryCtaLabel}</a>`,
    `        ${secondaryCtaHtml}`,
    `        ${whatsappLinkHtml}`,
    '      </div>',
    `      ${calendarHintHtml}`,
    '    </div>',
    '    <div style="padding: 16px 26px; background: #FCF5F6; border-top: 1px solid #EFE0E2;">',
    `      <p style="margin: 0; font-size: 13px; color: #6C6063;">${safeAddress}</p>`,
    `      <p style="margin: 4px 0 0; font-size: 12px; color: #8B1E2B; font-weight: 600;">Instagram ${safeInstagram}</p>`,
    '    </div>',
    '  </div>',
    '</div>',
  ].join('\n');
}

export function renderRetentionWarningEmailHtml(params: {
  stage: '30d' | '7d';
  assets: readonly RetentionWarningAsset[];
  settings: SalonSettings;
  appUrl: string;
}): string {
  const cajaLink = escapeHtml(
    sanitizeEmailHref(withAdminBaseUrl(params.appUrl, cajaHref({ tab: 'anticipos' }))),
  );
  const safeSalonName = escapeHtml(params.settings.name || 'Laikona Nails by Karla');
  const safeAddress = escapeHtml(params.settings.address);
  const safeInstagram = escapeHtml(params.settings.instagramHandle?.trim() || '@laikona.nailsss');
  const tz = params.settings.timezone || 'America/Mexico_City';

  const daysRemainingLabel = params.stage === '7d' ? '7 días' : '30 días';
  const headingText =
    params.stage === '7d'
      ? 'Último aviso: respalda tus comprobantes en los próximos 7 días'
      : 'Aviso preventivo: respalda tus comprobantes antes de la limpieza anual';
  const introText =
    params.stage === '7d'
      ? `En 7 días se cumplirán 12 meses desde la carga de ${params.assets.length} archivo(s) de comprobantes o referencias y se eliminarán automáticamente del almacenamiento.`
      : `Dentro de 30 días se cumplirán 12 meses desde la carga de ${params.assets.length} archivo(s) de comprobantes o referencias y se eliminarán automáticamente del almacenamiento.`;

  const safeAssetsCount = Number(params.assets.length);
  const safeProofsCount = Number(params.assets.filter((a) => a.folder === 'proofs').length);
  const safeInspoCount = Number(params.assets.filter((a) => a.folder === 'inspo').length);
  const totalBytes = params.assets.reduce((sum, a) => sum + Math.max(0, a.sizeBytes), 0);
  const safeTotalSize = escapeHtml(formatByteSizeLabel(totalBytes));

  const visibleAssets = params.assets.slice(0, 20);
  const safeExtraCount = Number(Math.max(0, params.assets.length - visibleAssets.length));
  const rowsHtml = visibleAssets
    .map((asset) => {
      const safePath = escapeHtml(asset.storagePath);
      const safeFolder = escapeHtml(friendlyAssetFolderLabel(asset.folder));
      const safeDate = escapeHtml(formatDateShortInTimezone(asset.createdAt, tz));
      const safeSize = escapeHtml(formatByteSizeLabel(asset.sizeBytes));
      return `<tr><td style="padding: 8px 10px; border-bottom: 1px solid #EFE0E2; font-size: 13px; color: #241C1E;">${safeFolder}</td><td style="padding: 8px 10px; border-bottom: 1px solid #EFE0E2; font-size: 12px; color: #6C6063; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;">${safePath}</td><td style="padding: 8px 10px; border-bottom: 1px solid #EFE0E2; font-size: 13px; color: #241C1E;">${safeDate}</td><td style="padding: 8px 10px; border-bottom: 1px solid #EFE0E2; font-size: 13px; color: #6C6063; text-align: right;">${safeSize}</td></tr>`;
    })
    .join('\n');

  const extraRowHtml =
    safeExtraCount > 0
      ? `<p style="margin: 10px 0 0; font-size: 13px; color: #6C6063;">Y ${safeExtraCount} archivo(s) adicional(es) en este lote.</p>`
      : '';

  return [
    '<div style="margin: 0; padding: 24px 12px; background: #FCF5F6; font-family: \'DM Sans\', -apple-system, BlinkMacSystemFont, \'Segoe UI\', Arial, sans-serif; color: #241C1E;">',
    '  <div style="max-width: 620px; margin: 0 auto; background: #FFFFFF; border: 1px solid #EFE0E2; border-radius: 16px; overflow: hidden;">',
    '    <div style="height: 4px; background: #8B1E2B;"></div>',
    '    <div style="padding: 28px 26px 24px;">',
    `      <p style="margin: 0 0 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: #8B1E2B;">RESPALDO CONTABLE · ${escapeHtml(daysRemainingLabel.toUpperCase())}</p>`,
    `      <h2 style="font-family: 'Source Serif 4', Georgia, 'Times New Roman', serif; font-size: 24px; line-height: 1.25; font-weight: 600; margin: 0; color: #241C1E;">${escapeHtml(headingText)}</h2>`,
    `      <p style="margin: 16px 0 0; font-size: 15px; line-height: 1.65; color: #241C1E;">${escapeHtml(introText)}</p>`,
    '      <div style="margin-top: 18px; padding: 14px 16px; background: #FCF5F6; border: 1px solid #EFE0E2; border-radius: 12px;">',
    `        <p style="margin: 0 0 6px; font-size: 14px; color: #241C1E;"><strong>Resumen del lote:</strong> ${safeAssetsCount} archivo(s) · ${safeProofsCount} comprobante(s) SPEI · ${safeInspoCount} foto(s) de referencia · ${safeTotalSize}</p>`,
    '        <p style="margin: 0; font-size: 13px; color: #6C6063;">Tu historial de citas, pagos, reportes de caja y datos de clientas permanecen intactos; solo se depuran las imágenes mayores a 12 meses.</p>',
    '      </div>',
    '      <table style="width: 100%; border-collapse: collapse; margin-top: 18px;">',
    '        <thead><tr><th style="text-align: left; padding: 8px 10px; border-bottom: 2px solid #EFE0E2; font-size: 12px; color: #6C6063;">Tipo</th><th style="text-align: left; padding: 8px 10px; border-bottom: 2px solid #EFE0E2; font-size: 12px; color: #6C6063;">Archivo</th><th style="text-align: left; padding: 8px 10px; border-bottom: 2px solid #EFE0E2; font-size: 12px; color: #6C6063;">Fecha</th><th style="text-align: right; padding: 8px 10px; border-bottom: 2px solid #EFE0E2; font-size: 12px; color: #6C6063;">Tamaño</th></tr></thead>',
    `        <tbody>${rowsHtml}</tbody>`,
    '      </table>',
    `      ${extraRowHtml}`,
    '      <div style="margin-top: 24px;">',
    `        <a href="${cajaLink}" style="display: inline-block; padding: 13px 22px; background: #8B1E2B; color: #FFFFFF; text-decoration: none; border-radius: 999px; font-size: 14px; font-weight: 600;">Abrir Caja y respaldar comprobantes</a>`,
    '      </div>',
    '    </div>',
    '    <div style="padding: 16px 26px; background: #FCF5F6; border-top: 1px solid #EFE0E2;">',
    `      <p style="margin: 0; font-size: 13px; color: #6C6063;">${safeSalonName} · ${safeAddress}</p>`,
    `      <p style="margin: 4px 0 0; font-size: 12px; color: #8B1E2B; font-weight: 600;">Instagram ${safeInstagram}</p>`,
    '    </div>',
    '  </div>',
    '</div>',
  ].join('\n');
}

const SYNTHETIC_RECIPIENT_MESSAGE =
  'El correo es de ejemplo (sin buzón real), así que no se envió.';

function skipSyntheticRecipient(to: string): NotificationDispatchResult | null {
  if (!isSyntheticSeedEmail(to.trim())) return null;
  logWarn('notification_email_synthetic_recipient_skipped', {
    domain: to.slice(to.lastIndexOf('@') + 1),
  });
  return {
    status: 'failed',
    providerMessageId: null,
    errorMessage: SYNTHETIC_RECIPIENT_MESSAGE,
  };
}

export async function dispatchEmailNotification(params: {
  to: string;
  subject: string;
  bodyText: string;
  booking: BookingWithRelations;
  settings: SalonSettings;
  appUrl: string;
  situation?: EmailTemplateSituation;
  touchUpUrl?: string;
  idempotencyKey?: string;
}): Promise<NotificationDispatchResult> {
  const env = getRuntimeIntegrationStatus();
  const normalizedUrl = params.appUrl.replace(/\/+$/, '');
  const manageUrl = `${normalizedUrl}/cita/${params.booking.manageToken}`;

  if (!env.resendConfigured || !process.env.RESEND_API_KEY) {
    return {
      status: 'sent',
      providerMessageId: `demo-resend-${Date.now()}`,
      errorMessage: null,
    };
  }

  const syntheticSkip = skipSyntheticRecipient(params.to);
  if (syntheticSkip) return syntheticSkip;

  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const situation = resolveBookingEmailSituation({
      booking: params.booking,
      settings: params.settings,
      situation: params.situation,
    });
    const includeCalendar = shouldAttachBookingCalendarIcs(situation);
    const attachments = includeCalendar
      ? [
          {
            filename: `cita-${params.booking.bookingCode}.ics`,
            content: Buffer.from(
              generateBookingIcs(params.booking, params.settings, manageUrl),
              'utf-8',
            ),
          },
        ]
      : undefined;
    const fromEmail = resolveFromAddress(params.settings.name);
    const replyTo = resolveReplyToAddress(params.settings);
    const whatsappUrl = buildBookingWhatsAppFallbackUrl(
      params.booking,
      params.settings,
      normalizedUrl,
    );
    const templatePayload = buildBookingTemplatePayload({
      booking: params.booking,
      settings: params.settings,
      appUrl: normalizedUrl,
      whatsappUrl,
      situation,
      touchUpUrl: params.touchUpUrl,
    });
    const requestOptions = params.idempotencyKey
      ? { idempotencyKey: params.idempotencyKey }
      : undefined;

    let result = await resend.emails.send(
      {
        from: fromEmail,
        to: params.to,
        subject: params.subject,
        ...(replyTo ? { replyTo } : {}),
        ...(attachments ? { attachments } : {}),
        template: templatePayload,
      },
      requestOptions,
    );

    if (result.error && isResendTemplateError(result.error.message)) {
      logWarn('notification_email_template_fallback', {
        templateId: templatePayload.id,
        bookingCode: params.booking.bookingCode,
        error: result.error.message,
      });
      const isPendingDeposit =
        situation === 'pending_spei' &&
        params.settings.paymentMode === 'manual_transfer' &&
        Boolean(params.settings.depositClabe.trim());
      const depositCents =
        params.booking.depositAmountCents > 0
          ? params.booking.depositAmountCents
          : (params.settings.depositAmountCents ?? 20000);
      const speiDetails: BookingEmailSpeiDetails | null = isPendingDeposit
        ? {
            bankName: params.settings.depositBankName || 'Mercado Pago',
            beneficiary:
              params.settings.depositBeneficiary || params.settings.depositAccountHolder,
            clabe: params.settings.depositClabe,
            depositAmountLabel: formatCurrency(depositCents, params.settings.currency),
          }
        : null;
      const htmlPrimaryUrl =
        situation === 'reminder_24h'
          ? `${manageUrl}?action=confirm`
          : situation === 'touchup' && params.touchUpUrl
            ? params.touchUpUrl
            : manageUrl;
      const htmlPrimaryLabel =
        situation === 'reminder_24h'
          ? 'Confirmo asistencia'
          : situation === 'touchup'
            ? 'Agendar mi retoque'
            : undefined;
      const htmlSecondaryAction =
        situation === 'reminder_24h'
          ? { label: 'Necesito reagendar', href: `${manageUrl}?action=reschedule` }
          : null;
      result = await resend.emails.send(
        {
          from: fromEmail,
          to: params.to,
          subject: params.subject,
          ...(replyTo ? { replyTo } : {}),
          html: renderBookingEmailHtml({
            salonName: params.settings.name,
            bodyText: params.bodyText,
            manageUrl: htmlPrimaryUrl,
            primaryCtaLabel: htmlPrimaryLabel,
            secondaryAction: htmlSecondaryAction,
            address: params.settings.address,
            instagramHandle: params.settings.instagramHandle,
            bookingCode: params.booking.bookingCode,
            whatsappUrl,
            speiDetails,
            hasCalendarAttachment: includeCalendar,
          }),
          ...(attachments ? { attachments } : {}),
        },
        params.idempotencyKey
          ? { idempotencyKey: `${params.idempotencyKey}-html` }
          : undefined,
      );
    }

    if (result.error) {
      logError('notification_email_provider_error', {
        to: params.to,
        bookingCode: params.booking.bookingCode,
        error: result.error.message,
      });
      return {
        status: 'failed',
        providerMessageId: null,
        errorMessage: humanizeExternalProviderError(result.error.message, 'email'),
      };
    }

    return {
      status: 'sent',
      providerMessageId: result.data?.id ?? `resend-${Date.now()}`,
      errorMessage: null,
    };
  } catch (err) {
    logError('notification_email_dispatch_exception', {
      to: params.to,
      bookingCode: params.booking.bookingCode,
      error: err,
    });
    return {
      status: 'failed',
      providerMessageId: null,
      errorMessage: humanizeExternalProviderError(
        err instanceof Error ? err.message : null,
        'email',
      ),
    };
  }
}

export async function dispatchSalonAlertEmail(params: {
  to: string;
  subject: string;
  bodyText: string;
  kind: SalonAlertKind;
  reason?: string;
  booking: BookingWithRelations;
  settings: SalonSettings;
  appUrl: string;
  adminUrl?: string;
  includeCalendar?: boolean;
  idempotencyKey?: string;
}): Promise<NotificationDispatchResult> {
  const env = getRuntimeIntegrationStatus();
  const normalizedUrl = params.appUrl.replace(/\/+$/, '');
  const targetAdminUrl = params.adminUrl || `${normalizedUrl}/admin/citas`;
  if (!env.resendConfigured || !process.env.RESEND_API_KEY) {
    return {
      status: 'sent',
      providerMessageId: `demo-resend-alert-${Date.now()}`,
      errorMessage: null,
    };
  }

  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const fromEmail = resolveFromAddress(params.settings.name);
    const replyTo = resolveReplyToAddress(params.settings);
    const attachments = params.includeCalendar
      ? [
          {
            filename: `cita-${params.booking.bookingCode}.ics`,
            content: Buffer.from(
              generateBookingIcs(params.booking, params.settings, targetAdminUrl),
              'utf-8',
            ),
          },
        ]
      : undefined;
    const templatePayload = buildSalonAlertTemplatePayload({
      kind: params.kind,
      reason: params.reason,
      booking: params.booking,
      settings: params.settings,
      appUrl: normalizedUrl,
      adminUrl: targetAdminUrl,
    });

    let result = await resend.emails.send(
      {
        from: fromEmail,
        to: params.to,
        subject: params.subject,
        ...(replyTo ? { replyTo } : {}),
        ...(attachments ? { attachments } : {}),
        template: templatePayload,
      },
      params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined,
    );

    if (result.error && isResendTemplateError(result.error.message)) {
      result = await resend.emails.send(
        {
          from: fromEmail,
          to: params.to,
          subject: params.subject,
          ...(replyTo ? { replyTo } : {}),
          html: renderBookingEmailHtml({
            salonName: params.settings.name,
            bodyText: params.bodyText,
            manageUrl: targetAdminUrl,
            primaryCtaLabel: 'Abrir en mi agenda',
            address: params.settings.address,
            instagramHandle: params.settings.instagramHandle,
            bookingCode: params.booking.bookingCode,
            hasCalendarAttachment: Boolean(attachments),
          }),
          ...(attachments ? { attachments } : {}),
        },
        params.idempotencyKey
          ? { idempotencyKey: `${params.idempotencyKey}-html` }
          : undefined,
      );
    }

    if (result.error) {
      logError('notification_salon_alert_provider_error', {
        bookingId: params.booking.id,
        kind: params.kind,
        error: result.error.message,
      });
      return {
        status: 'failed',
        providerMessageId: null,
        errorMessage: humanizeExternalProviderError(result.error.message, 'email'),
      };
    }

    return {
      status: 'sent',
      providerMessageId: result.data?.id ?? `resend-alert-${Date.now()}`,
      errorMessage: null,
    };
  } catch (err) {
    logError('notification_salon_alert_exception', {
      bookingId: params.booking.id,
      kind: params.kind,
      error: err,
    });
    return {
      status: 'failed',
      providerMessageId: null,
      errorMessage: humanizeExternalProviderError(
        err instanceof Error ? err.message : null,
        'email',
      ),
    };
  }
}

export async function dispatchRetentionWarningEmail(params: {
  to: string;
  stage: '30d' | '7d';
  assets: readonly RetentionWarningAsset[];
  settings: SalonSettings;
  appUrl: string;
}): Promise<NotificationDispatchResult> {
  const env = getRuntimeIntegrationStatus();
  const subject =
    params.stage === '7d'
      ? `Último aviso (7 días): respalda ${params.assets.length} comprobante(s) en ${params.settings.name}`
      : `Aviso preventivo (30 días): respalda ${params.assets.length} comprobante(s) en ${params.settings.name}`;

  if (!env.resendConfigured || !process.env.RESEND_API_KEY) {
    return {
      status: 'sent',
      providerMessageId: `demo-resend-retention-${params.stage}-${Date.now()}`,
      errorMessage: null,
    };
  }

  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const fromEmail = resolveFromAddress(params.settings.name);
    const replyTo = resolveReplyToAddress(params.settings);
    const templatePayload = buildRetentionWarningTemplatePayload({
      stage: params.stage,
      assets: params.assets,
      settings: params.settings,
      appUrl: params.appUrl,
    });

    let result = await resend.emails.send({
      from: fromEmail,
      to: params.to,
      subject,
      ...(replyTo ? { replyTo } : {}),
      template: templatePayload,
    });

    if (result.error && isResendTemplateError(result.error.message)) {
      result = await resend.emails.send({
        from: fromEmail,
        to: params.to,
        subject,
        ...(replyTo ? { replyTo } : {}),
        html: renderRetentionWarningEmailHtml({
          stage: params.stage,
          assets: params.assets,
          settings: params.settings,
          appUrl: params.appUrl,
        }),
      });
    }

    if (result.error) {
      logError('notification_retention_email_provider_error', {
        to: params.to,
        stage: params.stage,
        assetsCount: params.assets.length,
        error: result.error.message,
      });
      return {
        status: 'failed',
        providerMessageId: null,
        errorMessage: humanizeExternalProviderError(result.error.message, 'email'),
      };
    }

    return {
      status: 'sent',
      providerMessageId: result.data?.id ?? `resend-retention-${Date.now()}`,
      errorMessage: null,
    };
  } catch (err) {
    logError('notification_retention_email_exception', {
      to: params.to,
      stage: params.stage,
      assetsCount: params.assets.length,
      error: err,
    });
    return {
      status: 'failed',
      providerMessageId: null,
      errorMessage: humanizeExternalProviderError(
        err instanceof Error ? err.message : null,
        'email',
      ),
    };
  }
}

export async function dispatchPlainFallbackEmail(params: {
  to: string;
  subject: string;
  bodyText: string;
  settings: SalonSettings;
  appUrl: string;
  booking?: BookingWithRelations;
  situation?: EmailTemplateSituation;
  template?: ResendTemplateDispatchPayload;
  idempotencyKey?: string;
}): Promise<NotificationDispatchResult> {
  if (params.booking) {
    return dispatchEmailNotification({
      to: params.to,
      subject: params.subject,
      bodyText: params.bodyText,
      booking: params.booking,
      settings: params.settings,
      appUrl: params.appUrl,
      situation: params.situation,
      idempotencyKey: params.idempotencyKey,
    });
  }

  const env = getRuntimeIntegrationStatus();
  const normalizedUrl = params.appUrl.replace(/\/+$/, '');
  if (!env.resendConfigured || !process.env.RESEND_API_KEY) {
    return {
      status: 'sent',
      providerMessageId: `demo-resend-fallback-${Date.now()}`,
      errorMessage: null,
    };
  }

  const syntheticSkip = skipSyntheticRecipient(params.to);
  if (syntheticSkip) return syntheticSkip;

  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const fromEmail = resolveFromAddress(params.settings.name);
    const replyTo = resolveReplyToAddress(params.settings);
    const requestOptions = params.idempotencyKey
      ? { idempotencyKey: params.idempotencyKey }
      : undefined;

    let result = params.template
      ? await resend.emails.send(
          {
            from: fromEmail,
            to: params.to,
            subject: params.subject,
            ...(replyTo ? { replyTo } : {}),
            template: params.template,
          },
          requestOptions,
        )
      : await resend.emails.send(
          {
            from: fromEmail,
            to: params.to,
            subject: params.subject,
            ...(replyTo ? { replyTo } : {}),
            html: renderBookingEmailHtml({
              salonName: params.settings.name,
              bodyText: params.bodyText,
              manageUrl: `${normalizedUrl}/mis-citas`,
              address: params.settings.address,
              instagramHandle: params.settings.instagramHandle,
              hasCalendarAttachment: false,
            }),
          },
          requestOptions,
        );

    if (params.template && result.error && isResendTemplateError(result.error.message)) {
      result = await resend.emails.send(
        {
          from: fromEmail,
          to: params.to,
          subject: params.subject,
          ...(replyTo ? { replyTo } : {}),
          html: renderBookingEmailHtml({
            salonName: params.settings.name,
            bodyText: params.bodyText,
            manageUrl: `${normalizedUrl}/mis-citas`,
            address: params.settings.address,
            instagramHandle: params.settings.instagramHandle,
            hasCalendarAttachment: false,
          }),
        },
        params.idempotencyKey
          ? { idempotencyKey: `${params.idempotencyKey}-html` }
          : undefined,
      );
    }

    if (result.error) {
      return {
        status: 'failed',
        providerMessageId: null,
        errorMessage: humanizeExternalProviderError(result.error.message, 'email'),
      };
    }
    return {
      status: 'sent',
      providerMessageId: result.data?.id ?? `resend-fallback-${Date.now()}`,
      errorMessage: null,
    };
  } catch (err) {
    return {
      status: 'failed',
      providerMessageId: null,
      errorMessage: humanizeExternalProviderError(
        err instanceof Error ? err.message : null,
        'email',
      ),
    };
  }
}
