import { agendaHref, withAdminBaseUrl } from '../admin-links';
import { generateId } from '../clock';
import { getRuntimeIntegrationStatus } from '../env';
import {
  formatDateLongInTimezone,
  formatTimeInTimezone,
  getDateKeyInTimezone,
} from '../format';
import {
  buildBookingTemplateParameters,
  dispatchSalonAlertEmail,
  dispatchWhatsAppNotification,
} from '../integrations/notifications';
import { resolveSalonContactEmail } from '../notifications/worker-email';
import { buildWaitlistOfferTemplatePayload } from '../integrations/resend-templates';
import { WAITLIST_OFFER_TTL_MINUTES } from '../notifications/cascade';
import { publishRealtimeEvent } from '../realtime';
import type {
  BookingWithRelations,
  SalonSettings,
  ScheduledNotification,
  WhatsAppTemplateTriggerKey,
} from '../types';

export interface WaitlistOfferDispatchPayload {
  entryId: string;
  bookingId: string | null;
  clientId?: string | null;
  clientName: string;
  clientPhoneE164: string;
  clientEmail: string | null;
  serviceName: string;
  serviceSlug: string;
  staffName: string;
  slotStartAt: string;
  dateKey: string;
  offerToken: string;
  offerExpiresAt: string;
  settings: SalonSettings;
}

export async function dispatchSalonBookingAlert(params: {
  booking: BookingWithRelations;
  settings: SalonSettings;
  kind: 'canceled' | 'rescheduled';
  reason?: string;
  onLogs?: (logs: ScheduledNotification[]) => Promise<void>;
}): Promise<void> {
  const env = getRuntimeIntegrationStatus();
  const tz = params.settings.timezone || 'America/Mexico_City';
  const dateLabel = formatDateLongInTimezone(params.booking.startAt, tz);
  const timeLabel = formatTimeInTimezone(params.booking.startAt, tz, false);
  const subject =
    params.kind === 'canceled'
      ? `Aviso al estudio: cita cancelada (${params.booking.bookingCode})`
      : `Aviso al estudio: cita reagendada (${params.booking.bookingCode})`;
  const bodyText =
    params.kind === 'canceled'
      ? `La clienta ${params.booking.client.fullName} canceló su cita ${params.booking.bookingCode} (${params.booking.service.name} con ${params.booking.staff.name}). Motivo: ${params.reason || 'Sin motivo especificado'}.`
      : `La clienta ${params.booking.client.fullName} reagendó su cita ${params.booking.bookingCode} (${params.booking.service.name} con ${params.booking.staff.name}) para el ${dateLabel} a las ${timeLabel}.`;

  const createdLogs: ScheduledNotification[] = [];
  const nowIso = new Date().toISOString();

  if (params.settings.whatsappNumber.trim()) {
    const salonAlertTrigger: WhatsAppTemplateTriggerKey =
      params.kind === 'canceled' ? 'booking_canceled' : 'booking_rescheduled';
    const waRes = await dispatchWhatsAppNotification({
      toPhoneE164: params.settings.whatsappNumber,
      bodyText,
      triggerKey: salonAlertTrigger,
      templateParameters: buildBookingTemplateParameters({
        triggerKey: salonAlertTrigger,
        booking: params.booking,
        settings: params.settings,
        appUrl: env.appUrl,
      }),
      withinServiceWindow: false,
      settingsTimezone: tz,
    });
    createdLogs.push({
      id: generateId('ntf'),
      bookingId: params.booking.id,
      workflowId: null,
      channel: 'whatsapp',
      recipient: params.settings.whatsappNumber,
      scheduledFor: nowIso,
      status: waRes.status,
      subject,
      previewText: bodyText.slice(0, 160),
      providerMessageId: waRes.providerMessageId,
      errorMessage: waRes.errorMessage,
      sentAt: waRes.status === 'sent' ? nowIso : null,
      createdAt: nowIso,
    });
  }

  const contactEmail = resolveSalonContactEmail(params.settings);
  if (contactEmail) {
    const normalizedUrl = env.appUrl.replace(/\/+$/, '');
    const emailRes = await dispatchSalonAlertEmail({
      to: contactEmail,
      subject,
      bodyText,
      kind: params.kind,
      reason: params.reason,
      booking: params.booking,
      settings: params.settings,
      appUrl: normalizedUrl,
      adminUrl: withAdminBaseUrl(
        normalizedUrl,
        agendaHref({
          date: getDateKeyInTimezone(new Date(params.booking.startAt), tz),
          staff: params.booking.staffId,
        }),
      ),
      includeCalendar: params.kind === 'rescheduled',
      idempotencyKey: `salon-${params.kind}-${params.booking.id}-${params.booking.updatedAt}-${contactEmail}`,
    });
    createdLogs.push({
      id: generateId('ntf'),
      bookingId: params.booking.id,
      workflowId: null,
      channel: 'email',
      recipient: contactEmail,
      scheduledFor: nowIso,
      status: emailRes.status,
      subject,
      previewText: bodyText.slice(0, 160),
      providerMessageId: emailRes.providerMessageId,
      errorMessage: emailRes.errorMessage,
      sentAt: emailRes.status === 'sent' ? nowIso : null,
      createdAt: nowIso,
    });
  }

  if (createdLogs.length > 0 && params.onLogs) {
    await params.onLogs(createdLogs);
  }
}

export async function dispatchWaitlistPriorityOffer(
  offer: WaitlistOfferDispatchPayload,
  onLog?: (log: ScheduledNotification) => Promise<void>,
): Promise<void> {
  const env = getRuntimeIntegrationStatus();
  const tz = offer.settings.timezone || 'America/Mexico_City';
  const dateLabel = formatDateLongInTimezone(offer.slotStartAt, tz);
  const timeLabel = formatTimeInTimezone(offer.slotStartAt, tz, false);
  const offerUrl = `${env.appUrl}/reservar/${offer.serviceSlug}?date=${encodeURIComponent(offer.dateKey)}&slot=${encodeURIComponent(offer.slotStartAt)}&offer=${encodeURIComponent(offer.offerToken)}`;
  const bodyText = `Hola ${offer.clientName}, se liberó un espacio de ${offer.serviceName} con ${offer.staffName} (${dateLabel} ${timeLabel}) en ${offer.settings.name}. Tienes ${WAITLIST_OFFER_TTL_MINUTES} min de prioridad aquí: ${offerUrl}`;

  const nowIso = new Date().toISOString();
  const waRes = await dispatchWhatsAppNotification({
    toPhoneE164: offer.clientPhoneE164,
    bodyText,
    triggerKey: 'waitlist_offer',
    templateParameters: [
      offer.clientName,
      offer.serviceName,
      dateLabel,
      timeLabel,
      offerUrl,
    ],
    withinServiceWindow: false,
    settingsTimezone: tz,
    fallbackEmail: offer.clientEmail
      ? {
          to: offer.clientEmail,
          subject: `¡Se liberó un espacio en ${offer.settings.name}! (${dateLabel} ${timeLabel})`,
          settings: offer.settings,
          appUrl: env.appUrl,
          template: buildWaitlistOfferTemplatePayload({
            clientName: offer.clientName,
            serviceName: offer.serviceName,
            staffName: offer.staffName,
            dateLabel,
            timeLabel,
            ttlMinutes: WAITLIST_OFFER_TTL_MINUTES,
            offerUrl,
            settings: offer.settings,
            appUrl: env.appUrl,
          }),
          idempotencyKey: `waitlist-offer-${offer.entryId}-${offer.offerToken}`,
        }
      : undefined,
  });

  const log: ScheduledNotification = {
    id: generateId('ntf'),
    bookingId: offer.bookingId,
    clientId: offer.clientId ?? null,
    workflowId: null,
    triggerKey: 'waitlist_offer',
    channel: 'whatsapp',
    recipient: offer.clientPhoneE164,
    scheduledFor: nowIso,
    status: waRes.status,
    deliveryStatus: waRes.status === 'sent' ? 'sent' : 'failed',
    subject: `Oferta prioritaria lista de espera (${WAITLIST_OFFER_TTL_MINUTES} min)`,
    previewText: bodyText,
    bodyText,
    providerMessageId: waRes.providerMessageId,
    errorMessage: waRes.errorMessage,
    attempts: 1,
    maxAttempts: 3,
    nextRetryAt: null,
    lastAttemptAt: nowIso,
    sentAt: waRes.status === 'sent' ? nowIso : null,
    createdAt: nowIso,
  };

  if (onLog) {
    await onLog(log);
  }
  publishRealtimeEvent('waitlist_updated');
}
