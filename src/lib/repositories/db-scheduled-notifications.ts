import type { WhatsAppReminderItemDTO } from '../contracts/whatsapp';
import { phonesMatchE164 } from '../format';
import { inferReminderTriggerKey } from '../notifications/whatsapp-inbox';
import type { ScheduledNotification } from '../types';
import { isNotificationVisibleToActor } from './db-whatsapp';
import { getSnapshot, withWriteLock } from './demo-store';
import {
  PolicyError,
  type ListScheduledNotificationsParams,
  type UpdateScheduledNotificationStatusInput,
} from './port';
import { isSupabaseEnabled } from './supabase-client';
import { createSupabaseRepository } from './supabase-repo';

export async function listScheduledNotifications(
  params?: ListScheduledNotificationsParams,
): Promise<WhatsAppReminderItemDTO[]> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().listScheduledNotifications(params);
  }
  const db = getSnapshot();
  const limit = Math.max(1, Math.min(200, params?.limit ?? 100));

  const filtered = db.notifications.filter((n) => {
    if (!isNotificationVisibleToActor(db, n, params?.role, params?.staffMemberId)) {
      return false;
    }
    if (params?.status && n.status !== params.status) return false;
    if (params?.channel && n.channel !== params.channel) return false;
    if (params?.bookingId && n.bookingId !== params.bookingId) return false;
    return true;
  });

  const sorted =
    params?.status === 'pending'
      ? filtered.toSorted(
          (a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor),
        )
      : filtered.toSorted((a, b) => {
          const aKey = Date.parse(a.sentAt ?? a.scheduledFor ?? a.createdAt);
          const bKey = Date.parse(b.sentAt ?? b.scheduledFor ?? b.createdAt);
          return bKey - aKey;
        });

  return sorted.slice(0, limit).map((item) => {
    const booking = item.bookingId
      ? db.bookings.find((b) => b.id === item.bookingId)
      : undefined;
    const client =
      (booking ? db.clients.find((c) => c.id === booking.clientId) : undefined) ??
      (item.clientId ? db.clients.find((c) => c.id === item.clientId) : undefined) ??
      db.clients.find((c) => phonesMatchE164(c.phoneE164, item.recipient));
    const staff = booking ? db.staff.find((s) => s.id === booking.staffId) : undefined;
    const service = booking
      ? db.services.find((s) => s.id === booking.serviceId)
      : undefined;
    const workflow = item.workflowId
      ? db.workflows.find((w) => w.id === item.workflowId)
      : undefined;

    const deliveryStatus =
      item.deliveryStatus ??
      (item.status === 'sent'
        ? 'sent'
        : item.status === 'failed'
          ? 'failed'
          : item.status === 'pending'
            ? 'queued'
            : null);

    return {
      id: item.id,
      bookingId: item.bookingId,
      bookingCode: booking?.bookingCode ?? null,
      clientId: client?.id ?? item.clientId ?? null,
      clientName: client?.fullName ?? null,
      staffName: staff?.name ?? null,
      serviceName: service?.name ?? null,
      bookingStartAt: booking?.startAt ?? null,
      workflowId: item.workflowId,
      workflowName: workflow?.name ?? null,
      triggerKey: inferReminderTriggerKey(workflow, item, booking),
      channel: item.channel,
      recipient: item.recipient,
      scheduledFor: item.scheduledFor,
      status: item.status,
      deliveryStatus,
      subject: item.subject,
      previewText: item.previewText,
      bodyText: item.bodyText || item.previewText,
      providerMessageId: item.providerMessageId,
      errorMessage: item.errorMessage,
      attempts: item.attempts ?? (item.status === 'pending' ? 0 : 1),
      maxAttempts: item.maxAttempts ?? 3,
      nextRetryAt: item.nextRetryAt ?? null,
      lastAttemptAt: item.lastAttemptAt ?? null,
      sentAt: item.sentAt,
      createdAt: item.createdAt,
    };
  });
}

export async function getScheduledNotificationById(
  id: string,
): Promise<ScheduledNotification | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getScheduledNotificationById(id);
  }
  const db = getSnapshot();
  const found = db.notifications.find((n) => n.id === id);
  return found ? { ...found } : null;
}

export async function retryScheduledNotification(
  id: string,
  atIso?: string,
): Promise<ScheduledNotification> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().retryScheduledNotification(id, atIso);
  }
  const scheduledAt = atIso ?? new Date().toISOString();
  return withWriteLock((db) => {
    const item = db.notifications.find((n) => n.id === id);
    if (!item) {
      throw new PolicyError('NOTIFICATION_NOT_FOUND', 'Recordatorio no encontrado.');
    }
    item.status = 'pending';
    item.deliveryStatus = 'queued';
    item.errorMessage = null;
    item.scheduledFor = scheduledAt;
    item.nextRetryAt = null;
    item.maxAttempts = Math.max(item.maxAttempts ?? 3, (item.attempts ?? 0) + 1);
    return { ...item };
  });
}

export async function cancelScheduledNotification(
  id: string,
  reason?: string,
): Promise<ScheduledNotification> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().cancelScheduledNotification(id, reason);
  }
  return withWriteLock((db) => {
    const item = db.notifications.find((n) => n.id === id);
    if (!item) {
      throw new PolicyError('NOTIFICATION_NOT_FOUND', 'Recordatorio no encontrado.');
    }
    item.status = 'canceled';
    item.nextRetryAt = null;
    if (reason?.trim()) {
      item.errorMessage = reason.trim();
    }
    return { ...item };
  });
}

export async function updateScheduledNotificationStatus(
  id: string,
  patch: UpdateScheduledNotificationStatusInput,
): Promise<ScheduledNotification | null> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateScheduledNotificationStatus(id, patch);
  }
  return withWriteLock((db) => {
    const item = db.notifications.find((n) => n.id === id);
    if (!item) return null;
    item.status = patch.status;
    if (patch.deliveryStatus !== undefined) item.deliveryStatus = patch.deliveryStatus;
    if (patch.providerMessageId !== undefined) {
      item.providerMessageId = patch.providerMessageId;
    }
    if (patch.errorMessage !== undefined) item.errorMessage = patch.errorMessage;
    if (patch.sentAt !== undefined) item.sentAt = patch.sentAt;
    if (patch.attempts !== undefined) item.attempts = patch.attempts;
    if (patch.nextRetryAt !== undefined) item.nextRetryAt = patch.nextRetryAt;
    if (patch.lastAttemptAt !== undefined) item.lastAttemptAt = patch.lastAttemptAt;
    return { ...item };
  });
}
