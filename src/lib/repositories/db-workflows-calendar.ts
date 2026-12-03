import { publishRealtimeEvent } from '../realtime';
import type { CalendarConnection, NotificationWorkflow } from '../types';
import { withWriteLock } from './demo-store';
import { PolicyError } from './port';
import { isSupabaseEnabled } from './supabase-client';
import { createSupabaseRepository } from './supabase-repo';

export async function updateWorkflow(
  id: string,
  patch: Partial<NotificationWorkflow>,
): Promise<NotificationWorkflow> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateWorkflow(id, patch);
  }
  return withWriteLock((db) => {
    const wf = db.workflows.find((w) => w.id === id);
    if (!wf) throw new PolicyError('WORKFLOW_NOT_FOUND', 'Recordatorio automático no encontrado.');
    Object.assign(wf, patch);
    return wf;
  });
}

export async function updateCalendarConnection(
  staffId: string,
  patch: Partial<CalendarConnection>,
): Promise<CalendarConnection> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateCalendarConnection(staffId, patch);
  }
  return withWriteLock((db) => {
    let conn = db.calendarConnections.find((c) => c.staffId === staffId);
    if (!conn) {
      conn = {
        id: `gcal-${staffId}`,
        staffId,
        provider: 'google',
        accountEmail: 'calendario@nails.studio',
        destinationCalendarId: 'primary',
        conflictCalendarIds: ['primary'],
        availableCalendars: [{ id: 'primary', summary: 'Principal', primary: true }],
        isConnected: false,
        lastSyncedAt: null,
        externalBusyBlocks: [],
      };
      db.calendarConnections.push(conn);
    }
    Object.assign(conn, patch, { lastSyncedAt: new Date().toISOString() });
    publishRealtimeEvent('availability_updated', { staffId });
    return conn;
  });
}

export async function syncCalendarConnectionBusyBlocks(params: {
  staffId: string;
  busyBlocks: Array<{ startAt: string; endAt: string; summary?: string }>;
  refreshedAccessTokenEncrypted?: string;
  refreshedTokenExpiresAt?: string;
}): Promise<void> {
  if (isSupabaseEnabled()) {
    await createSupabaseRepository().updateCalendarConnection(params.staffId, {
      externalBusyBlocks: params.busyBlocks,
      lastSyncedAt: new Date().toISOString(),
      ...(params.refreshedAccessTokenEncrypted
        ? { accessTokenEncrypted: params.refreshedAccessTokenEncrypted }
        : {}),
      ...(params.refreshedTokenExpiresAt
        ? { tokenExpiresAt: params.refreshedTokenExpiresAt }
        : {}),
    });
    return;
  }
  await withWriteLock((db) => {
    const conn = db.calendarConnections.find((c) => c.staffId === params.staffId);
    if (!conn) return;
    conn.externalBusyBlocks = params.busyBlocks;
    conn.lastSyncedAt = new Date().toISOString();
    if (params.refreshedAccessTokenEncrypted) {
      conn.accessTokenEncrypted = params.refreshedAccessTokenEncrypted;
    }
    if (params.refreshedTokenExpiresAt) {
      conn.tokenExpiresAt = params.refreshedTokenExpiresAt;
    }
    publishRealtimeEvent('availability_updated', { staffId: params.staffId });
  });
}
