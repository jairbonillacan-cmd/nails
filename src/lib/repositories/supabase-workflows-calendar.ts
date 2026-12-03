import type { SupabaseClient } from '@supabase/supabase-js';
import type { Clock } from '../clock';
import { humanizeError } from '../errors/humanize';
import type { CalendarConnection, NotificationWorkflow } from '../types';
import { dispatchOutboxEvent } from '../use-cases/outbox';
import type { Database } from './database.types';
import { PolicyError } from './port';
import { mapCalendarConnectionRow, mapWorkflowRow, type Tables } from './supabase-mappers';

export function createSupabaseWorkflowCalendarMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
) {
  return {
  async updateWorkflow(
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

  async updateCalendarConnection(
    staffId: string,
    patch: Partial<CalendarConnection>,
  ): Promise<CalendarConnection> {
    const supabase = getClient();
    const nowIso = clock.now().toISOString();
    const existing = await supabase
      .from('calendar_connections')
      .select('id')
      .eq('staff_id', staffId)
      .maybeSingle();

    const dbPatch: Tables['calendar_connections']['Update'] = {
      last_synced_at: nowIso,
      updated_at: nowIso,
    };
    if (patch.accountEmail !== undefined) dbPatch.account_email = patch.accountEmail;
    if (patch.destinationCalendarId !== undefined) {
      dbPatch.destination_calendar_id = patch.destinationCalendarId;
    }
    if (patch.conflictCalendarIds !== undefined) {
      dbPatch.conflict_calendar_ids = patch.conflictCalendarIds;
    }
    if (patch.availableCalendars !== undefined) {
      dbPatch.available_calendars = patch.availableCalendars;
    }
    if (patch.externalBusyBlocks !== undefined) {
      dbPatch.external_busy_blocks = patch.externalBusyBlocks;
    }
    if (patch.isConnected !== undefined) dbPatch.is_connected = patch.isConnected;
    if (patch.accessTokenEncrypted !== undefined) {
      dbPatch.access_token_encrypted = patch.accessTokenEncrypted;
    }
    if (patch.refreshTokenEncrypted !== undefined) {
      dbPatch.refresh_token_encrypted = patch.refreshTokenEncrypted;
    }
    if (patch.tokenExpiresAt !== undefined) {
      dbPatch.token_expires_at = patch.tokenExpiresAt;
    }
    if (patch.watchChannelId !== undefined) {
      dbPatch.watch_channel_id = patch.watchChannelId;
    }
    if (patch.watchResourceId !== undefined) {
      dbPatch.watch_resource_id = patch.watchResourceId;
    }
    if (patch.watchExpiration !== undefined) {
      dbPatch.watch_expiration = patch.watchExpiration;
    }

    const query = existing.data
      ? supabase
          .from('calendar_connections')
          .update(dbPatch)
          .eq('staff_id', staffId)
          .select('*')
          .single()
      : supabase
          .from('calendar_connections')
          .insert({
            staff_id: staffId,
            account_email: patch.accountEmail ?? 'calendario@nails.studio',
            destination_calendar_id: patch.destinationCalendarId ?? 'primary',
            conflict_calendar_ids: patch.conflictCalendarIds ?? ['primary'],
            is_connected: patch.isConnected ?? false,
            access_token_encrypted: patch.accessTokenEncrypted ?? null,
            refresh_token_encrypted: patch.refreshTokenEncrypted ?? null,
            token_expires_at: patch.tokenExpiresAt ?? null,
            watch_channel_id: patch.watchChannelId ?? null,
            watch_resource_id: patch.watchResourceId ?? null,
            watch_expiration: patch.watchExpiration ?? null,
            last_synced_at: nowIso,
            updated_at: nowIso,
          })
          .select('*')
          .single();

    const { data, error } = await query;
    if (error || !data) {
      throw new PolicyError(
        'CALENDAR_UPDATE_FAILED',
        humanizeError(error?.message, 'No se pudo actualizar la conexión con Google Calendar.'),
      );
    }
    await dispatchOutboxEvent({
      type: 'Realtime',
      eventType: 'schedule_changed',
      payload: { staffId },
    });
    return mapCalendarConnectionRow(data);
  },
  };
}
