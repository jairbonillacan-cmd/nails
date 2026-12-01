import {
  formatCurrency,
  formatPaymentMethodLabel,
  formatPaymentSplitMethodLabel,
} from '../format';
import type {
  AdminRole,
  AuditAction,
  AuditLogEntry,
  BookingSource,
  BookingWithRelations,
  CashRegisterEntry,
  NotificationChannel,
  PaymentSplit,
  ScheduledNotificationStatus,
  WhatsAppNotificationDeliveryStatus,
} from '../types';

type BookingActivityTone = 'success' | 'warning' | 'danger' | 'neutral' | 'info';

export type BookingActivityKind = 'booking' | 'payment' | 'message' | 'change';

export interface BookingActivityEntry {
  readonly id: string;
  readonly at: string;
  readonly kind: BookingActivityKind;
  readonly title: string;
  readonly detail: string | null;
  readonly statusLabel: string | null;
  readonly tone: BookingActivityTone;
}

export interface BookingActivityNotification {
  readonly id: string;
  readonly channel: NotificationChannel;
  readonly recipient: string;
  readonly status: ScheduledNotificationStatus;
  readonly deliveryStatus?: WhatsAppNotificationDeliveryStatus | null;
  readonly subject: string;
  readonly workflowId: string | null;
  readonly workflowName?: string | null;
  readonly triggerKey?: string | null;
  readonly scheduledFor: string;
  readonly sentAt: string | null;
  readonly createdAt: string;
  readonly errorMessage: string | null;
}

export type BookingActivityAudit = Pick<
  AuditLogEntry,
  'id' | 'actorRole' | 'action' | 'entityType' | 'entityId' | 'metadata' | 'createdAt'
>;

export interface BookingActivityResponseDTO {
  readonly notifications: readonly BookingActivityNotification[];
  readonly auditLogs: readonly BookingActivityAudit[];
}

export interface BookingActivityTimeline {
  readonly upcoming: readonly BookingActivityEntry[];
  readonly history: readonly BookingActivityEntry[];
}

const SOURCE_LABELS: Record<BookingSource, string> = {
  web: 'Agendada en línea',
  whatsapp: 'Agendada por WhatsApp',
  manual: 'Agendada desde el panel',
  walk_in: 'Llegó sin cita',
};

const ROLE_LABELS: Record<AdminRole, string> = {
  owner: 'Dueña',
  admin: 'Recepción',
  specialist: 'Especialista',
};

const AUDIT_TITLES: Partial<Record<AuditAction, string>> = {
  booking_canceled: 'Cita cancelada',
  booking_price_override: 'Precio ajustado',
  past_booking_override: 'Cambio en una cita pasada',
  deposit_approved: 'Anticipo aprobado',
  deposit_rejected: 'Comprobante rechazado',
  booking_rescheduled: 'Cita reagendada',
  loyalty_redeemed: 'Premio de lealtad canjeado',
  whatsapp_message_sent: 'WhatsApp enviado desde el panel',
  reminder_retried: 'Aviso reenviado',
};

const CHANNEL_LABELS: Record<NotificationChannel, string> = {
  email: 'Correo',
  whatsapp: 'WhatsApp',
  sms: 'SMS',
};

function normalizeContact(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function isClientRecipient(
  notification: BookingActivityNotification,
  booking: BookingWithRelations,
): boolean {
  const recipient = normalizeContact(notification.recipient);
  if (!recipient) return false;
  if (notification.channel === 'email') {
    return recipient === normalizeContact(booking.client.email);
  }
  return recipient === normalizeContact(booking.client.phoneE164);
}

function describeNotificationStatus(
  notification: BookingActivityNotification,
): { statusLabel: string; tone: BookingActivityTone } {
  if (notification.status === 'pending') {
    return { statusLabel: 'Programado', tone: 'info' };
  }
  if (notification.status === 'canceled') {
    return { statusLabel: 'Cancelado', tone: 'neutral' };
  }
  if (notification.status === 'failed') {
    return { statusLabel: 'No se envió', tone: 'danger' };
  }
  if (notification.deliveryStatus === 'read') {
    return { statusLabel: 'Leído', tone: 'success' };
  }
  if (notification.deliveryStatus === 'delivered') {
    return { statusLabel: 'Entregado', tone: 'success' };
  }
  if (notification.deliveryStatus === 'failed') {
    return { statusLabel: 'No se entregó', tone: 'danger' };
  }
  return { statusLabel: 'Enviado', tone: 'success' };
}

function notificationTitle(
  notification: BookingActivityNotification,
  booking: BookingWithRelations,
): string {
  const channel = CHANNEL_LABELS[notification.channel];
  if (isClientRecipient(notification, booking)) {
    return `${channel} a la clienta`;
  }
  const recipient = normalizeContact(notification.recipient);
  if (recipient && recipient === normalizeContact(booking.staff.notificationEmail)) {
    return `Aviso a ${booking.staff.name}`;
  }
  return `Aviso al equipo (${notification.recipient})`;
}

function toNotificationEntry(
  notification: BookingActivityNotification,
  booking: BookingWithRelations,
): BookingActivityEntry {
  const { statusLabel, tone } = describeNotificationStatus(notification);
  const at =
    notification.status === 'pending'
      ? notification.scheduledFor
      : (notification.sentAt ?? notification.createdAt);
  const failureDetail =
    notification.status === 'failed' && notification.errorMessage
      ? notification.errorMessage
      : null;
  return {
    id: `ntf:${notification.id}`,
    at,
    kind: 'message',
    title: notificationTitle(notification, booking),
    detail: failureDetail ?? (notification.subject.trim() || notification.workflowName || null),
    statusLabel,
    tone,
  };
}

function auditDetail(entry: BookingActivityAudit): string {
  const reason = entry.metadata.reason;
  const who = `Por ${ROLE_LABELS[entry.actorRole]}`;
  return typeof reason === 'string' && reason.trim() ? `${who} · ${reason.trim()}` : who;
}

function toAuditEntry(entry: BookingActivityAudit): BookingActivityEntry {
  const tone: BookingActivityTone =
    entry.action === 'booking_canceled' || entry.action === 'deposit_rejected'
      ? 'warning'
      : entry.action === 'deposit_approved'
        ? 'success'
        : 'neutral';
  return {
    id: `aud:${entry.id}`,
    at: entry.createdAt,
    kind: 'change',
    title: AUDIT_TITLES[entry.action] ?? 'Cambio registrado',
    detail: auditDetail(entry),
    statusLabel: null,
    tone,
  };
}

function toPaymentEntries(
  booking: BookingWithRelations,
  paymentSplits: readonly PaymentSplit[],
  cashEntries: readonly CashRegisterEntry[],
  currency: 'MXN' | 'USD',
): BookingActivityEntry[] {
  const bookingSplits = paymentSplits.filter((split) => split.bookingId === booking.id);
  const matchedSplitIds = new Set<string>();
  const deposits = cashEntries
    .filter((entry) => entry.bookingId === booking.id && entry.entryType === 'deposit')
    .map<BookingActivityEntry>((entry) => {
      const sameMoneySplit = bookingSplits.find(
        (split) => !matchedSplitIds.has(split.id) && split.amountCents === entry.amountCents,
      );
      if (sameMoneySplit) matchedSplitIds.add(sameMoneySplit.id);
      return {
        id: `dep:${entry.id}`,
        at: entry.occurredAt,
        kind: 'payment',
        title: `Anticipo ${formatCurrency(entry.amountCents, currency)}`,
        detail: sameMoneySplit
          ? formatPaymentSplitMethodLabel(sameMoneySplit.method)
          : formatPaymentMethodLabel(entry.paymentMethod),
        statusLabel: null,
        tone: 'success',
      };
    });
  const splits = bookingSplits
    .filter((split) => !matchedSplitIds.has(split.id))
    .map<BookingActivityEntry>((split) => ({
      id: `pay:${split.id}`,
      at: split.createdAt,
      kind: 'payment',
      title: `${split.method === 'online' ? 'Anticipo' : 'Cobro'} ${formatCurrency(split.amountCents, currency)}`,
      detail:
        split.tipCents > 0
          ? `${formatPaymentSplitMethodLabel(split.method)} · propina ${formatCurrency(split.tipCents, currency)}`
          : formatPaymentSplitMethodLabel(split.method),
      statusLabel: null,
      tone: 'success',
    }));
  return [...deposits, ...splits];
}

function toBookingEntries(
  booking: BookingWithRelations,
  auditLogs: readonly BookingActivityAudit[],
): BookingActivityEntry[] {
  const entries: BookingActivityEntry[] = [
    {
      id: `bk:${booking.id}:created`,
      at: booking.createdAt,
      kind: 'booking',
      title: SOURCE_LABELS[booking.source],
      detail: `${booking.service.name} con ${booking.staff.name}`,
      statusLabel: null,
      tone: 'neutral',
    },
  ];
  if (booking.attendanceConfirmedAt) {
    entries.push({
      id: `bk:${booking.id}:attendance`,
      at: booking.attendanceConfirmedAt,
      kind: 'booking',
      title: 'La clienta confirmó su asistencia',
      detail: null,
      statusLabel: null,
      tone: 'success',
    });
  }
  const hasRejectionAudit = auditLogs.some((entry) => entry.action === 'deposit_rejected');
  if (booking.proofRejectedAt && !hasRejectionAudit) {
    entries.push({
      id: `bk:${booking.id}:proof-rejected`,
      at: booking.proofRejectedAt,
      kind: 'change',
      title: 'Comprobante rechazado',
      detail: booking.proofRejectionReason?.trim() || null,
      statusLabel: null,
      tone: 'warning',
    });
  }
  return entries;
}

function byNewestFirst(a: BookingActivityEntry, b: BookingActivityEntry): number {
  const diff = Date.parse(b.at) - Date.parse(a.at);
  return diff !== 0 ? diff : a.id.localeCompare(b.id);
}

function bySoonestFirst(a: BookingActivityEntry, b: BookingActivityEntry): number {
  const diff = Date.parse(a.at) - Date.parse(b.at);
  return diff !== 0 ? diff : a.id.localeCompare(b.id);
}

export function buildBookingActivityTimeline(params: {
  readonly booking: BookingWithRelations;
  readonly notifications: readonly BookingActivityNotification[];
  readonly auditLogs: readonly BookingActivityAudit[];
  readonly paymentSplits: readonly PaymentSplit[];
  readonly cashEntries: readonly CashRegisterEntry[];
  readonly currency: 'MXN' | 'USD';
}): BookingActivityTimeline {
  const { booking } = params;
  const auditLogs = params.auditLogs.filter(
    (entry) => entry.entityType === 'booking' && entry.entityId === booking.id,
  );
  const upcoming: BookingActivityEntry[] = [];
  const history: BookingActivityEntry[] = [
    ...toBookingEntries(booking, auditLogs),
    ...toPaymentEntries(booking, params.paymentSplits, params.cashEntries, params.currency),
    ...auditLogs.map(toAuditEntry),
  ];
  const seen = new Set<string>();
  for (const notification of params.notifications) {
    if (seen.has(notification.id)) continue;
    seen.add(notification.id);
    const entry = toNotificationEntry(notification, booking);
    if (notification.status === 'pending') {
      upcoming.push(entry);
    } else {
      history.push(entry);
    }
  }
  return {
    upcoming: upcoming.sort(bySoonestFirst),
    history: history.sort(byNewestFirst),
  };
}
