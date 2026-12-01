import { humanizeError } from '../errors/humanize';
import { syncBookingToGoogleCalendar } from '../integrations/google-calendar';
import { buildAndSendImmediateNotifications } from '../integrations/notifications';
import { logError } from '../logger';
import {
  publishRealtimeEvent,
  type PublishableRealtimeEventType,
} from '../realtime';
import type {
  AdminUser,
  BookingWithRelations,
  CalendarConnection,
  NotificationWorkflow,
  SalonSettings,
  ScheduledNotification,
  StaffMember,
} from '../types';

export type OutboxEventInput =
  | {
      type: 'SyncCalendar';
      booking: BookingWithRelations;
      connection: CalendarConnection | undefined;
      settings: SalonSettings;
      action: 'create' | 'update' | 'delete';
      onSynced?: (googleEventId: string | null) => Promise<void> | void;
    }
  | {
      type: 'Notify';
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
      onLogs?: (logs: ScheduledNotification[]) => Promise<void> | void;
    }
  | {
      type: 'Realtime';
      eventType: PublishableRealtimeEventType;
      payload?: Record<string, unknown>;
    };

export async function dispatchOutboxEvent(
  event: OutboxEventInput,
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (event.type === 'SyncCalendar') {
      const result = await syncBookingToGoogleCalendar({
        booking: event.booking,
        connection: event.connection,
        settings: event.settings,
        action: event.action,
      });
      if (event.onSynced) {
        await event.onSynced(result.googleEventId);
      }
      return { ok: true };
    }

    if (event.type === 'Notify') {
      const logs = await buildAndSendImmediateNotifications({
        booking: event.booking,
        workflows: event.workflows,
        settings: event.settings,
        trigger: event.trigger,
        reason: event.reason,
        previousStaff: event.previousStaff,
        adminUsers: event.adminUsers,
        skipContactEmail: event.skipContactEmail,
      });
      if (event.onLogs && logs.length > 0) {
        await event.onLogs(logs);
      }
      return { ok: true };
    }

    publishRealtimeEvent(event.eventType, event.payload);
    return { ok: true };
  } catch (err) {
    logError('outbox_dispatch_failed', {
      eventType: event.type,
      error: err,
    });
    return {
      ok: false,
      error: humanizeError(err, 'No pudimos completar el envío automático. Intenta de nuevo.'),
    };
  }
}
