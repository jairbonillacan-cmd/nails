import { agendaHref, withAdminBaseUrl } from '../admin-links';
import {
  buildTouchUpBookingUrl,
  computeSuggestedTouchUpDateKey,
} from '../booking/recurrence';
import { generateId } from '../clock';
import { getRuntimeIntegrationStatus } from '../env';
import {
  collapseDoublePeriods,
  formatDateLongInTimezone,
  formatTimeInTimezone,
  getDateKeyInTimezone,
} from '../format';
import {
  resolveClientDeliveryEmail,
  resolveSalonContactEmail,
  resolveWorkerNotificationEmail,
} from '../notifications/worker-email';
import { inferReminderTriggerKey } from '../notifications/whatsapp-inbox';
import type {
  AdminUser,
  BookingWithRelations,
  NotificationChannel,
  NotificationWorkflow,
  SalonSettings,
  ScheduledNotification,
  StaffMember,
} from '../types';
import {
  buildBookingWhatsAppFallbackUrl,
  dispatchEmailNotification,
  dispatchRetentionWarningEmail,
  dispatchSalonAlertEmail,
  renderBookingEmailHtml,
  renderRetentionWarningEmailHtml,
  type BookingEmailSpeiDetails,
  type NotificationDispatchResult,
  type RetentionWarningAsset,
} from './notifications-email';
import {
  dispatchSmsNotification,
  dispatchWhatsAppNotification,
  type WhatsAppDispatchParams,
  type WhatsAppDispatchThreadContext,
} from './notifications-whatsapp';
import {
  resolveBookingEmailSituation,
  type EmailTemplateSituation,
  type SalonAlertKind,
} from './resend-templates';
import type { WhatsAppTemplateTriggerKey } from './whatsapp-templates';

export {
  buildBookingWhatsAppFallbackUrl,
  dispatchEmailNotification,
  dispatchRetentionWarningEmail,
  dispatchSalonAlertEmail,
  dispatchSmsNotification,
  dispatchWhatsAppNotification,
  renderBookingEmailHtml,
  renderRetentionWarningEmailHtml,
};
export type {
  BookingEmailSpeiDetails,
  NotificationDispatchResult,
  RetentionWarningAsset,
  WhatsAppDispatchParams,
  WhatsAppDispatchThreadContext,
};

function renderNotificationTemplate(
  template: string,
  booking: BookingWithRelations,
  settings: SalonSettings,
  appUrl: string,
): string {
  const normalizedUrl = appUrl.replace(/\/+$/, '');
  const manageUrl = `${normalizedUrl}/cita/${booking.manageToken}`;
  const confirmUrl = `${manageUrl}?action=confirm`;
  const rescheduleUrl = `${manageUrl}?action=reschedule`;
  const bookingUrl = `${normalizedUrl}/reservar`;
  const tz = settings.timezone || 'America/Mexico_City';
  const suggestedTouchUpDate = computeSuggestedTouchUpDateKey({
    startAt: booking.endAt || booking.startAt,
    daysAhead: 21,
    timezone: tz,
  });
  const touchUpUrl = `${normalizedUrl}${buildTouchUpBookingUrl({
    serviceSlug: booking.service.slug,
    staffSlug: booking.staff.bookingSlug,
    suggestedDateKey: suggestedTouchUpDate,
    utmSource: 'retoque',
  })}`;
  const addonsText =
    booking.addons.length > 0
      ? ` + ${booking.addons.map((a) => a.name).join(', ')}`
      : '';

  const replacements: Record<string, string> = {
    '{{salon_name}}': settings.name,
    '{{booking_code}}': booking.bookingCode,
    '{{client_name}}': booking.client.fullName,
    '{{service_name}}': `${booking.service.name}${addonsText}`,
    '{{staff_name}}': booking.staff.name,
    '{{date_label}}': formatDateLongInTimezone(booking.startAt, tz),
    '{{time_label}}': formatTimeInTimezone(booking.startAt, tz, false),
    '{{address}}': settings.address,
    '{{manage_url}}': manageUrl,
    '{{confirm_url}}': confirmUrl,
    '{{reschedule_url}}': rescheduleUrl,
    '{{booking_url}}': bookingUrl,
    '{{touchup_url}}': touchUpUrl,
  };

  let out = template;
  for (const [token, val] of Object.entries(replacements)) {
    out = out.split(token).join(val);
  }
  return collapseDoublePeriods(out);
}

function mapImmediateTriggerToEmailSituation(
  trigger: 'booking_created' | 'booking_confirmed' | 'booking_canceled' | 'booking_rescheduled',
  booking: BookingWithRelations,
  settings: SalonSettings,
): EmailTemplateSituation {
  if (trigger === 'booking_canceled') return 'canceled';
  if (trigger === 'booking_rescheduled') return 'rescheduled';
  if (trigger === 'booking_confirmed') return 'confirmed';
  return resolveBookingEmailSituation({ booking, settings });
}

function mapImmediateTriggerToWhatsAppTemplate(
  trigger: 'booking_created' | 'booking_confirmed' | 'booking_canceled' | 'booking_rescheduled',
): WhatsAppTemplateTriggerKey {
  if (trigger === 'booking_canceled') return 'booking_canceled';
  if (trigger === 'booking_rescheduled') return 'booking_rescheduled';
  return 'booking_confirmed';
}

export function buildBookingTemplateParameters(params: {
  triggerKey: WhatsAppTemplateTriggerKey;
  booking: BookingWithRelations;
  settings: SalonSettings;
  appUrl: string;
  touchUpUrl?: string;
}): string[] {
  const normalizedUrl = params.appUrl.replace(/\/+$/, '');
  const manageUrl = `${normalizedUrl}/cita/${params.booking.manageToken}`;
  const tz = params.settings.timezone || 'America/Mexico_City';
  const dateLabel = formatDateLongInTimezone(params.booking.startAt, tz);
  const timeLabel = formatTimeInTimezone(params.booking.startAt, tz, false);
  const serviceName = params.booking.service.name;

  if (params.triggerKey === 'booking_canceled') {
    return [params.booking.client.fullName, serviceName, dateLabel];
  }
  if (params.triggerKey === 'booking_rescheduled') {
    return [params.booking.client.fullName, serviceName, dateLabel, timeLabel, manageUrl];
  }
  if (params.triggerKey === 'reminder_2h') {
    return [params.booking.client.fullName, timeLabel, params.settings.address];
  }
  if (params.triggerKey === 'reminder_24h') {
    return [
      params.booking.client.fullName,
      serviceName,
      timeLabel,
      params.booking.staff.name,
      manageUrl,
    ];
  }
  if (params.triggerKey === 'deposit_rejected') {
    return [
      params.booking.client.fullName,
      params.booking.bookingCode,
      serviceName,
      manageUrl,
    ];
  }
  if (params.triggerKey === 'touchup_invite') {
    const suggestedTouchUpDate = computeSuggestedTouchUpDateKey({
      startAt: params.booking.endAt || params.booking.startAt,
      daysAhead: 21,
      timezone: tz,
    });
    const resolvedTouchUpUrl =
      params.touchUpUrl ??
      `${normalizedUrl}${buildTouchUpBookingUrl({
        serviceSlug: params.booking.service.slug,
        staffSlug: params.booking.staff.bookingSlug,
        suggestedDateKey: suggestedTouchUpDate,
        utmSource: 'retoque',
      })}`;
    return [
      params.booking.client.fullName,
      serviceName,
      params.booking.staff.name,
      resolvedTouchUpUrl,
    ];
  }
  return [
    params.booking.client.fullName,
    serviceName,
    dateLabel,
    timeLabel,
    params.booking.staff.name,
    manageUrl,
  ];
}

function buildTeamAlertMessage(params: {
  kind: SalonAlertKind;
  booking: BookingWithRelations;
  settings: SalonSettings;
  reason?: string;
  targetStaffName?: string;
}): { subject: string; bodyText: string; includeCalendar: boolean } {
  const tz = params.settings.timezone || 'America/Mexico_City';
  const dateLabel = formatDateLongInTimezone(params.booking.startAt, tz);
  const timeLabel = formatTimeInTimezone(params.booking.startAt, tz, false);
  const code = params.booking.bookingCode;
  const clientName = params.booking.client.fullName;
  const serviceName = params.booking.service.name;
  const staffName = params.targetStaffName ?? params.booking.staff.name;
  const cleanNotes = params.booking.clientNotes.trim();
  const notesSuffix = cleanNotes ? ` Nota: "${cleanNotes}".` : '';

  if (params.kind === 'created') {
    const isConfirmed = params.booking.status === 'confirmed';
    return {
      subject: isConfirmed
        ? `Nueva cita confirmada para ${staffName} · ${dateLabel} ${timeLabel} (${code})`
        : `Nueva cita agendada para ${staffName} · ${dateLabel} ${timeLabel} (${code})`,
      bodyText: isConfirmed
        ? `${clientName} agendó ${serviceName} con ${staffName} para el ${dateLabel} a las ${timeLabel}.${notesSuffix}`
        : `${clientName} apartó ${serviceName} con ${staffName} para el ${dateLabel} a las ${timeLabel} (pendiente de anticipo).${notesSuffix}`,
      includeCalendar: true,
    };
  }

  if (params.kind === 'confirmed') {
    return {
      subject: `Cita confirmada para ${staffName} · ${dateLabel} ${timeLabel} (${code})`,
      bodyText: `La cita ${code} de ${clientName} (${serviceName} con ${staffName}, ${dateLabel} a las ${timeLabel}) quedó confirmada.${notesSuffix}`,
      includeCalendar: true,
    };
  }

  if (params.kind === 'proof_uploaded') {
    return {
      subject: `Comprobante de anticipo recibido (${code}) · ${clientName}`,
      bodyText: `${clientName} subió su comprobante de anticipo para la cita ${code} (${serviceName} con ${staffName}, ${dateLabel} a las ${timeLabel}). Revísalo en el panel para confirmar su espacio.`,
      includeCalendar: false,
    };
  }

  if (params.kind === 'canceled') {
    return {
      subject: `Aviso al estudio: cita cancelada (${code}) · ${staffName}`,
      bodyText: `La cita ${code} de ${clientName} (${serviceName} con ${staffName}, ${dateLabel} a las ${timeLabel}) fue cancelada. Motivo: ${params.reason || 'Sin motivo especificado'}. El horario quedó libre.`,
      includeCalendar: false,
    };
  }

  if (params.kind === 'reassigned_away') {
    return {
      subject: `Horario liberado en tu agenda (${code}) · ${staffName}`,
      bodyText: `La cita ${code} de ${clientName} pasó con ${params.booking.staff.name} (${dateLabel} a las ${timeLabel}). Tu espacio anterior quedó disponible.`,
      includeCalendar: false,
    };
  }

  return {
    subject: `Aviso al estudio: cita reagendada (${code}) · ${staffName}`,
    bodyText: `La cita ${code} de ${clientName} (${serviceName}) quedó programada para el ${dateLabel} a las ${timeLabel} con ${params.booking.staff.name}.`,
    includeCalendar: true,
  };
}

async function dispatchTeamBookingAlertLogs(params: {
  booking: BookingWithRelations;
  settings: SalonSettings;
  appUrl: string;
  nowIso: string;
  trigger:
    | 'booking_created'
    | 'booking_confirmed'
    | 'proof_uploaded'
    | 'booking_canceled'
    | 'booking_rescheduled';
  reason?: string;
  previousStaff?: StaffMember;
  adminUsers?: readonly AdminUser[];
  skipContactEmail?: boolean;
}): Promise<ScheduledNotification[]> {
  const logs: ScheduledNotification[] = [];
  const normalizedUrl = params.appUrl.replace(/\/+$/, '');
  const tz = params.settings.timezone || 'America/Mexico_City';
  const bookingDateKey = getDateKeyInTimezone(new Date(params.booking.startAt), tz);
  const seenEmails = new Set<string>();

  const primaryKind: SalonAlertKind =
    params.trigger === 'booking_created'
      ? 'created'
      : params.trigger === 'booking_confirmed'
        ? 'confirmed'
        : params.trigger === 'proof_uploaded'
          ? 'proof_uploaded'
          : params.trigger === 'booking_canceled'
            ? 'canceled'
            : 'rescheduled';

  const primaryRecipients: string[] = [];
  const workerEmail = resolveWorkerNotificationEmail(
    params.booking.staff,
    params.adminUsers,
  );
  if (workerEmail) {
    seenEmails.add(workerEmail);
    primaryRecipients.push(workerEmail);
  }

  if (!params.skipContactEmail) {
    const contactEmail = resolveSalonContactEmail(params.settings);
    if (contactEmail && !seenEmails.has(contactEmail)) {
      seenEmails.add(contactEmail);
      primaryRecipients.push(contactEmail);
    }
  }

  const primaryAdminUrl = withAdminBaseUrl(
    normalizedUrl,
    agendaHref({ date: bookingDateKey, staff: params.booking.staffId }),
  );
  const primaryMsg = buildTeamAlertMessage({
    kind: primaryKind,
    booking: params.booking,
    settings: params.settings,
    reason: params.reason,
  });

  for (const recipient of primaryRecipients) {
    const res = await dispatchSalonAlertEmail({
      to: recipient,
      subject: primaryMsg.subject,
      bodyText: primaryMsg.bodyText,
      kind: primaryKind,
      reason: params.reason,
      booking: params.booking,
      settings: params.settings,
      appUrl: normalizedUrl,
      adminUrl: primaryAdminUrl,
      includeCalendar: primaryMsg.includeCalendar,
      idempotencyKey: `team-${primaryKind}-${params.booking.id}-${params.booking.updatedAt}-${recipient}`,
    });
    logs.push({
      id: generateId('ntf'),
      bookingId: params.booking.id,
      clientId: params.booking.clientId,
      workflowId: null,
      triggerKey: null,
      channel: 'email',
      recipient,
      scheduledFor: params.nowIso,
      status: res.status,
      deliveryStatus: res.status === 'sent' ? 'sent' : 'failed',
      subject: primaryMsg.subject,
      previewText: primaryMsg.bodyText.slice(0, 160),
      bodyText: primaryMsg.bodyText,
      providerMessageId: res.providerMessageId,
      errorMessage: res.errorMessage,
      attempts: 1,
      maxAttempts: 1,
      nextRetryAt: null,
      lastAttemptAt: params.nowIso,
      sentAt: res.status === 'sent' ? params.nowIso : null,
      createdAt: params.nowIso,
    });
  }

  if (
    params.trigger === 'booking_rescheduled' &&
    params.previousStaff &&
    params.previousStaff.id !== params.booking.staffId
  ) {
    const prevEmail = resolveWorkerNotificationEmail(
      params.previousStaff,
      params.adminUsers,
    );
    if (prevEmail && !seenEmails.has(prevEmail)) {
      seenEmails.add(prevEmail);
      const prevAdminUrl = withAdminBaseUrl(
        normalizedUrl,
        agendaHref({ date: bookingDateKey, staff: params.previousStaff.id }),
      );
      const prevMsg = buildTeamAlertMessage({
        kind: 'reassigned_away',
        booking: params.booking,
        settings: params.settings,
        targetStaffName: params.previousStaff.name,
      });
      const res = await dispatchSalonAlertEmail({
        to: prevEmail,
        subject: prevMsg.subject,
        bodyText: prevMsg.bodyText,
        kind: 'reassigned_away',
        booking: params.booking,
        settings: params.settings,
        appUrl: normalizedUrl,
        adminUrl: prevAdminUrl,
        includeCalendar: false,
        idempotencyKey: `team-reassigned-${params.booking.id}-${params.booking.updatedAt}-${prevEmail}`,
      });
      logs.push({
        id: generateId('ntf'),
        bookingId: params.booking.id,
        clientId: params.booking.clientId,
        workflowId: null,
        triggerKey: null,
        channel: 'email',
        recipient: prevEmail,
        scheduledFor: params.nowIso,
        status: res.status,
        deliveryStatus: res.status === 'sent' ? 'sent' : 'failed',
        subject: prevMsg.subject,
        previewText: prevMsg.bodyText.slice(0, 160),
        bodyText: prevMsg.bodyText,
        providerMessageId: res.providerMessageId,
        errorMessage: res.errorMessage,
        attempts: 1,
        maxAttempts: 1,
        nextRetryAt: null,
        lastAttemptAt: params.nowIso,
        sentAt: res.status === 'sent' ? params.nowIso : null,
        createdAt: params.nowIso,
      });
    }
  }

  return logs;
}

export async function buildAndSendImmediateNotifications(params: {
  booking: BookingWithRelations;
  workflows: NotificationWorkflow[];
  settings: SalonSettings;
  trigger:
    | 'booking_created'
    | 'booking_confirmed'
    | 'proof_uploaded'
    | 'booking_canceled'
    | 'booking_rescheduled';
  reason?: string;
  previousStaff?: StaffMember;
  adminUsers?: readonly AdminUser[];
  skipContactEmail?: boolean;
}): Promise<ScheduledNotification[]> {
  const env = getRuntimeIntegrationStatus();
  const created: ScheduledNotification[] = [];
  const nowIso = new Date().toISOString();
  const clientEmail = resolveClientDeliveryEmail(params.booking.client.email);

  if (params.trigger !== 'proof_uploaded') {
    const clientTrigger = params.trigger;
    const matching = params.workflows.filter(
      (w) => w.isEnabled && w.triggerEvent === clientTrigger,
    );

    for (const wf of matching) {
      const subject = renderNotificationTemplate(
        wf.subjectTemplate || `Actualización de cita (${params.booking.bookingCode})`,
        params.booking,
        params.settings,
        env.appUrl,
      );
      const bodyText = renderNotificationTemplate(
        wf.messageTemplate,
        params.booking,
        params.settings,
        env.appUrl,
      );

      const workflowIncludesEmail = wf.channels.includes('email');
      for (const channel of wf.channels) {
        if (channel === 'sms' && !params.settings.smsRemindersEnabled) continue;
        if (channel === 'email' && !clientEmail) continue;

        const recipient =
          channel === 'email' && clientEmail ? clientEmail : params.booking.client.phoneE164;

        const emailSituation = mapImmediateTriggerToEmailSituation(
          clientTrigger,
          params.booking,
          params.settings,
        );
        const notificationId = generateId('ntf');
        const immediateTriggerKey = mapImmediateTriggerToWhatsAppTemplate(clientTrigger);
        let res: NotificationDispatchResult;
        if (channel === 'email') {
          res = await dispatchEmailNotification({
            to: recipient,
            subject,
            bodyText,
            booking: params.booking,
            settings: params.settings,
            appUrl: env.appUrl,
            situation: emailSituation,
            idempotencyKey: `${clientTrigger}-${params.booking.id}-${params.booking.updatedAt}-${wf.id}-email`,
          });
        } else if (channel === 'whatsapp') {
          res = await dispatchWhatsAppNotification({
            toPhoneE164: recipient,
            bodyText,
            triggerKey: immediateTriggerKey,
            templateParameters: buildBookingTemplateParameters({
              triggerKey: immediateTriggerKey,
              booking: params.booking,
              settings: params.settings,
              appUrl: env.appUrl,
            }),
            withinServiceWindow: false,
            settingsTimezone: params.settings.timezone,
            threadContext: {
              clientId: params.booking.clientId,
              bookingId: params.booking.id,
              notificationId: null,
              contactName: params.booking.client.fullName,
              senderKind: 'automation',
              senderName: wf.name,
            },
            fallbackEmail:
              clientEmail && !workflowIncludesEmail
              ? {
                  to: clientEmail,
                  subject,
                  booking: params.booking,
                  settings: params.settings,
                  appUrl: env.appUrl,
                  situation: emailSituation,
                  idempotencyKey: `${clientTrigger}-${params.booking.id}-${params.booking.updatedAt}-${wf.id}-wa-fallback`,
                }
              : undefined,
          });
        } else {
          res = await dispatchSmsNotification({
            toPhoneE164: recipient,
            bodyText,
          });
        }

        created.push({
          id: notificationId,
          bookingId: params.booking.id,
          clientId: params.booking.clientId,
          workflowId: wf.id,
          triggerKey: channel === 'whatsapp' ? immediateTriggerKey : null,
          channel,
          recipient,
          scheduledFor: nowIso,
          status: res.status,
          deliveryStatus: res.status === 'sent' ? 'sent' : 'failed',
          subject,
          previewText: bodyText.slice(0, 160),
          bodyText,
          providerMessageId: res.providerMessageId,
          errorMessage: res.errorMessage,
          attempts: 1,
          maxAttempts: 3,
          nextRetryAt: null,
          lastAttemptAt: nowIso,
          sentAt: res.status === 'sent' ? nowIso : null,
          createdAt: nowIso,
        });
      }
    }
  }

  if (params.trigger === 'booking_created' || params.trigger === 'booking_rescheduled') {
    const startMs = new Date(params.booking.startAt).getTime();
    const endMs = new Date(params.booking.endAt).getTime();
    const nowMs = Date.now();

    const scheduledWorkflows = params.workflows.filter(
      (w) =>
        w.isEnabled &&
        (w.triggerEvent === 'before_booking' || w.triggerEvent === 'after_booking'),
    );

    for (const wf of scheduledWorkflows) {
      const targetMs =
        wf.triggerEvent === 'before_booking'
          ? startMs - wf.offsetMinutes * 60_000
          : endMs + wf.offsetMinutes * 60_000;
      if (targetMs <= nowMs) continue;

      const subject = renderNotificationTemplate(
        wf.subjectTemplate,
        params.booking,
        params.settings,
        env.appUrl,
      );
      const bodyText = renderNotificationTemplate(
        wf.messageTemplate,
        params.booking,
        params.settings,
        env.appUrl,
      );
      const scheduledIso = new Date(targetMs).toISOString();
      const inferredTrigger = inferReminderTriggerKey(
        wf,
        { triggerKey: null, subject, scheduledFor: scheduledIso },
        params.booking,
      );

      for (const channel of wf.channels) {
        if (channel === 'sms' && !params.settings.smsRemindersEnabled) continue;
        if (channel === 'email' && !clientEmail) continue;

        created.push({
          id: generateId('ntf'),
          bookingId: params.booking.id,
          clientId: params.booking.clientId,
          workflowId: wf.id,
          triggerKey: inferredTrigger,
          channel: channel as NotificationChannel,
          recipient:
            channel === 'email' && clientEmail ? clientEmail : params.booking.client.phoneE164,
          scheduledFor: scheduledIso,
          status: 'pending',
          deliveryStatus: 'queued',
          subject,
          previewText: bodyText.slice(0, 160),
          bodyText,
          providerMessageId: null,
          errorMessage: null,
          attempts: 0,
          maxAttempts: 3,
          nextRetryAt: null,
          lastAttemptAt: null,
          sentAt: null,
          createdAt: nowIso,
        });
      }
    }
  }

  const teamLogs = await dispatchTeamBookingAlertLogs({
    booking: params.booking,
    settings: params.settings,
    appUrl: env.appUrl,
    nowIso,
    trigger: params.trigger,
    reason: params.reason,
    previousStaff: params.previousStaff,
    adminUsers: params.adminUsers,
    skipContactEmail: params.skipContactEmail,
  });
  created.push(...teamLogs);

  return created;
}

export async function dispatchDepositRejectedNotification(params: {
  booking: BookingWithRelations;
  settings: SalonSettings;
  appUrl: string;
  reason?: string | null;
}): Promise<NotificationDispatchResult> {
  const normalizedUrl = params.appUrl.replace(/\/+$/, '');
  const manageUrl = `${normalizedUrl}/cita/${params.booking.manageToken}`;
  const reasonNote = params.reason?.trim()
    ? ` Motivo: ${params.reason.trim()}.`
    : '';
  const bodyText = `Hola ${params.booking.client.fullName}, no pudimos validar el comprobante de tu anticipo para tu cita ${params.booking.bookingCode} (${params.booking.service.name}) en ${params.settings.name}.${reasonNote} Sube tu comprobante o pega el enlace aquí para confirmar tu lugar: ${manageUrl}`;
  const subject = `Revisa tu comprobante de anticipo (${params.booking.bookingCode}) · ${params.settings.name}`;

  return dispatchWhatsAppNotification({
    toPhoneE164: params.booking.client.phoneE164,
    bodyText,
    triggerKey: 'deposit_rejected',
    templateParameters: buildBookingTemplateParameters({
      triggerKey: 'deposit_rejected',
      booking: params.booking,
      settings: params.settings,
      appUrl: normalizedUrl,
    }),
    withinServiceWindow: false,
    settingsTimezone: params.settings.timezone,
    threadContext: {
      clientId: params.booking.clientId,
      bookingId: params.booking.id,
      contactName: params.booking.client.fullName,
      senderKind: 'automation',
      senderName: 'Validación de anticipo',
    },
    fallbackEmail: params.booking.client.email
      ? {
          to: params.booking.client.email,
          subject,
          booking: params.booking,
          settings: params.settings,
          appUrl: normalizedUrl,
          situation: 'pending_spei',
          idempotencyKey: `deposit-rejected-${params.booking.id}-${Date.now()}`,
        }
      : undefined,
  });
}

export async function dispatchTouchUpInviteNotification(params: {
  booking: BookingWithRelations;
  settings: SalonSettings;
  appUrl: string;
  touchUpUrl: string;
}): Promise<{ whatsapp: NotificationDispatchResult; email: NotificationDispatchResult | null }> {
  const normalizedUrl = params.appUrl.replace(/\/+$/, '');
  const fullTouchUpUrl = params.touchUpUrl.startsWith('http')
    ? params.touchUpUrl
    : `${normalizedUrl}${params.touchUpUrl.startsWith('/') ? '' : '/'}${params.touchUpUrl}`;
  const bodyText = `Hola ${params.booking.client.fullName}, ya casi cumplen 3 semanas tus uñas de ${params.booking.service.name} con ${params.booking.staff.name}. Aparta tu retoque con fecha sugerida en un toque aquí: ${fullTouchUpUrl}`;
  const subject = `¿Lista para tu retoque en ${params.settings.name}?`;

  const whatsapp = await dispatchWhatsAppNotification({
    toPhoneE164: params.booking.client.phoneE164,
    bodyText,
    triggerKey: 'touchup_invite',
    templateParameters: buildBookingTemplateParameters({
      triggerKey: 'touchup_invite',
      booking: params.booking,
      settings: params.settings,
      appUrl: normalizedUrl,
      touchUpUrl: fullTouchUpUrl,
    }),
    withinServiceWindow: false,
    settingsTimezone: params.settings.timezone,
    threadContext: {
      clientId: params.booking.clientId,
      bookingId: params.booking.id,
      contactName: params.booking.client.fullName,
      senderKind: 'automation',
      senderName: 'Invitación de retoque',
    },
    fallbackEmail: params.booking.client.email
      ? {
          to: params.booking.client.email,
          subject,
          booking: params.booking,
          settings: params.settings,
          appUrl: normalizedUrl,
          situation: 'touchup',
          idempotencyKey: `touchup-wa-fb-${params.booking.id}`,
        }
      : undefined,
  });

  let email: NotificationDispatchResult | null = null;
  if (params.booking.client.email) {
    email = await dispatchEmailNotification({
      to: params.booking.client.email,
      subject,
      bodyText,
      booking: params.booking,
      settings: params.settings,
      appUrl: normalizedUrl,
      situation: 'touchup',
      touchUpUrl: fullTouchUpUrl,
      idempotencyKey: `touchup-email-${params.booking.id}`,
    });
  }

  return { whatsapp, email };
}
