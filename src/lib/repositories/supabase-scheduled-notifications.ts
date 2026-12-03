import type { SupabaseClient } from '@supabase/supabase-js';
import type { Clock } from '../clock';
import type { WhatsAppReminderItemDTO } from '../contracts/whatsapp';
import { humanizeError } from '../errors/humanize';
import { phonesMatchE164 } from '../format';
import { inferReminderTriggerKey } from '../notifications/whatsapp-inbox';
import type { Booking, NotificationWorkflow, ScheduledNotification } from '../types';
import type { Database } from './database.types';
import {
  PolicyError,
  type ListScheduledNotificationsParams,
  type UpdateScheduledNotificationStatusInput,
} from './port';
import { mapNotificationRow, mapWorkflowRow, type Tables } from './supabase-mappers';

export function createSupabaseScheduledNotificationMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
) {
  return {
    async listScheduledNotifications(
      params?: ListScheduledNotificationsParams,
    ): Promise<WhatsAppReminderItemDTO[]> {
      const supabase = getClient();
      const limit = Math.max(1, Math.min(200, params?.limit ?? 100));

      let notifQuery = supabase.from('scheduled_notifications').select('*');
      if (params?.status) notifQuery = notifQuery.eq('status', params.status);
      if (params?.channel) notifQuery = notifQuery.eq('channel', params.channel);
      if (params?.bookingId) notifQuery = notifQuery.eq('booking_id', params.bookingId);
      notifQuery = notifQuery
        .order('scheduled_for', { ascending: params?.status === 'pending' })
        .limit(limit * 2);

      const [notifsRes, workflowsRes, servicesRes, staffRes] = await Promise.all([
        notifQuery,
        supabase.from('notification_workflows').select('*'),
        supabase.from('services').select('id, name'),
        supabase.from('staff_members').select('id, name'),
      ]);

      const notifications = (notifsRes.data ?? []).map(mapNotificationRow);
      const workflows = (workflowsRes.data ?? []).map(mapWorkflowRow);

      const isSpecialist = params?.role === 'specialist';
      const staffMemberId = params?.staffMemberId ?? null;

      const referencedBookingIds = Array.from(
        new Set(
          notifications
            .map((item) => item.bookingId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const referencedClientIds = Array.from(
        new Set(
          notifications
            .map((item) => item.clientId)
            .filter((id): id is string => Boolean(id)),
        ),
      );
      const clientOnlyNotifClientIds = Array.from(
        new Set(
          notifications
            .filter((item) => !item.bookingId && Boolean(item.clientId))
            .map((item) => item.clientId)
            .filter((id): id is string => Boolean(id)),
        ),
      );

      type ProjectedReminderBookingRow = {
        id: string;
        booking_code: string;
        client_id: string;
        service_id: string;
        staff_id: string;
        start_at: string;
        end_at: string;
        status: Booking['status'];
      };

      const [bookingsRes, specialistClientBookingsRes] = await Promise.all([
        referencedBookingIds.length > 0
          ? supabase
              .from('bookings')
              .select('id, booking_code, client_id, service_id, staff_id, start_at, end_at, status')
              .in('id', referencedBookingIds)
          : Promise.resolve({ data: [] as ProjectedReminderBookingRow[] }),
        isSpecialist && staffMemberId && clientOnlyNotifClientIds.length > 0
          ? supabase
              .from('bookings')
              .select('client_id')
              .eq('staff_id', staffMemberId)
              .in('client_id', clientOnlyNotifClientIds)
          : Promise.resolve({ data: [] as Array<{ client_id: string }> }),
      ]);

      const bookings = (bookingsRes.data ?? []).map((row) => ({
        id: row.id,
        bookingCode: row.booking_code,
        manageToken: '',
        idempotencyKey: null,
        serviceId: row.service_id,
        extraServiceIds: [],
        staffId: row.staff_id,
        clientId: row.client_id,
        startAt: row.start_at,
        endAt: row.end_at,
        occupiedStartAt: row.start_at,
        occupiedEndAt: row.end_at,
        totalDurationMinutes: 0,
        subtotalCents: 0,
        discountCents: 0,
        totalPriceCents: 0,
        depositAmountCents: 0,
        couponCode: null,
        status: row.status,
        source: 'web' as const,
        clientNotes: '',
        internalNotes: '',
        inspoPhotoUrl: null,
        paymentProofUrl: null,
        googleEventId: null,
        cancellationReason: null,
        rescheduledFromId: null,
        addons: [],
        createdAt: row.start_at,
        updatedAt: row.start_at,
      }));
      const specialistClientIds = new Set(
        (specialistClientBookingsRes.data ?? []).map((row) => row.client_id),
      );
      for (const b of bookings) {
        if (isSpecialist && staffMemberId && b.staffId === staffMemberId) {
          specialistClientIds.add(b.clientId);
        }
      }

      const allClientIds = Array.from(
        new Set([
          ...referencedClientIds,
          ...bookings.map((b) => b.clientId).filter(Boolean),
        ]),
      );
      const clientsRes =
        allClientIds.length > 0
          ? await supabase
              .from('clients')
              .select('id, full_name, phone_e164')
              .in('id', allClientIds)
          : { data: [] as Array<{ id: string; full_name: string; phone_e164: string }> };

      const clients = (clientsRes.data ?? []).map((row) => ({
        id: row.id,
        fullName: row.full_name,
        phoneE164: row.phone_e164,
      }));

      const workflowById = new Map(workflows.map((w) => [w.id, w]));
      const bookingById = new Map(bookings.map((b) => [b.id, b]));
      const clientById = new Map(clients.map((c) => [c.id, c]));
      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );
      const staffNameById = new Map(
        (staffRes.data ?? []).map((s) => [s.id, s.name]),
      );

      const visible = notifications.filter((item) => {
        if (!isSpecialist) return true;
        if (!staffMemberId) return false;
        if (item.bookingId) {
          return bookingById.get(item.bookingId)?.staffId === staffMemberId;
        }
        if (item.clientId) {
          return specialistClientIds.has(item.clientId);
        }
        return false;
      });

      const sorted =
        params?.status === 'pending'
          ? visible.toSorted(
              (a, b) => Date.parse(a.scheduledFor) - Date.parse(b.scheduledFor),
            )
          : visible.toSorted((a, b) => {
              const aKey = Date.parse(a.sentAt ?? a.scheduledFor ?? a.createdAt);
              const bKey = Date.parse(b.sentAt ?? b.scheduledFor ?? b.createdAt);
              return bKey - aKey;
            });

      return sorted.slice(0, limit).map((item) => {
        const booking = item.bookingId ? bookingById.get(item.bookingId) : undefined;
        const client =
          (booking ? clientById.get(booking.clientId) : undefined) ??
          (item.clientId ? clientById.get(item.clientId) : undefined) ??
          clients.find((c) => phonesMatchE164(c.phoneE164, item.recipient));
        const workflow = item.workflowId ? workflowById.get(item.workflowId) : undefined;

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
          staffName: booking ? (staffNameById.get(booking.staffId) ?? null) : null,
          serviceName: booking ? (serviceNameById.get(booking.serviceId) ?? null) : null,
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
    },

    async getScheduledNotificationById(
      id: string,
    ): Promise<ScheduledNotification | null> {
      const supabase = getClient();
      const { data } = await supabase
        .from('scheduled_notifications')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      return data ? mapNotificationRow(data) : null;
    },

    async retryScheduledNotification(
      id: string,
      atIso?: string,
    ): Promise<ScheduledNotification> {
      const supabase = getClient();
      const existingRes = await supabase
        .from('scheduled_notifications')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!existingRes.data) {
        throw new PolicyError('NOTIFICATION_NOT_FOUND', 'Recordatorio no encontrado.');
      }
      const nextMaxAttempts = Math.max(
        existingRes.data.max_attempts ?? 3,
        (existingRes.data.attempts ?? 0) + 1,
      );
      const scheduledAt = atIso ?? clock.now().toISOString();
      const { data, error } = await supabase
        .from('scheduled_notifications')
        .update({
          status: 'pending',
          delivery_status: 'queued',
          error_message: null,
          scheduled_for: scheduledAt,
          next_retry_at: null,
          max_attempts: nextMaxAttempts,
        })
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'NOTIFICATION_RETRY_FAILED',
          humanizeError(error?.message, 'No se pudo reprogramar el recordatorio.'),
        );
      }
      return mapNotificationRow(data);
    },

    async cancelScheduledNotification(
      id: string,
      reason?: string,
    ): Promise<ScheduledNotification> {
      const supabase = getClient();
      const patch: Tables['scheduled_notifications']['Update'] = {
        status: 'canceled',
        next_retry_at: null,
      };
      if (reason?.trim()) {
        patch.error_message = reason.trim();
      }
      const { data, error } = await supabase
        .from('scheduled_notifications')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError('NOTIFICATION_NOT_FOUND', 'Recordatorio no encontrado.');
      }
      return mapNotificationRow(data);
    },

    async updateScheduledNotificationStatus(
      id: string,
      patch: UpdateScheduledNotificationStatusInput,
    ): Promise<ScheduledNotification | null> {
      const supabase = getClient();
      const dbPatch: Tables['scheduled_notifications']['Update'] = {
        status: patch.status,
      };
      if (patch.deliveryStatus !== undefined) {
        dbPatch.delivery_status = patch.deliveryStatus;
      }
      if (patch.providerMessageId !== undefined) {
        dbPatch.provider_message_id = patch.providerMessageId;
      }
      if (patch.errorMessage !== undefined) {
        dbPatch.error_message = patch.errorMessage;
      }
      if (patch.sentAt !== undefined) {
        dbPatch.sent_at = patch.sentAt;
      }
      if (patch.attempts !== undefined) {
        dbPatch.attempts = patch.attempts;
      }
      if (patch.nextRetryAt !== undefined) {
        dbPatch.next_retry_at = patch.nextRetryAt;
      }
      if (patch.lastAttemptAt !== undefined) {
        dbPatch.last_attempt_at = patch.lastAttemptAt;
      }
      const { data } = await supabase
        .from('scheduled_notifications')
        .update(dbPatch)
        .eq('id', id)
        .select('*')
        .maybeSingle();
      return data ? mapNotificationRow(data) : null;
    },

    async updateNotificationWorkflow(
      id: string,
      patch: Partial<NotificationWorkflow>,
    ): Promise<NotificationWorkflow> {
      const supabase = getClient();
      const dbPatch: Tables['notification_workflows']['Update'] = {
        updated_at: clock.now().toISOString(),
      };
      if (patch.name !== undefined) dbPatch.name = patch.name;
      if (patch.triggerEvent !== undefined) dbPatch.trigger_event = patch.triggerEvent;
      if (patch.offsetMinutes !== undefined) dbPatch.offset_minutes = patch.offsetMinutes;
      if (patch.channels !== undefined) dbPatch.channels = patch.channels;
      if (patch.isEnabled !== undefined) dbPatch.is_enabled = patch.isEnabled;
      if (patch.subjectTemplate !== undefined) {
        dbPatch.subject_template = patch.subjectTemplate;
      }
      if (patch.messageTemplate !== undefined) {
        dbPatch.message_template = patch.messageTemplate;
      }

      const { data, error } = await supabase
        .from('notification_workflows')
        .update(dbPatch)
        .eq('id', id)
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError('WORKFLOW_NOT_FOUND', 'Recordatorio automático no encontrado.');
      }
      return mapWorkflowRow(data);
    },
  };
}
