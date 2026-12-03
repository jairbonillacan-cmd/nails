import type { SupabaseClient } from '@supabase/supabase-js';
import type { Clock } from '../clock';
import { humanizeError } from '../errors/humanize';
import type { Database } from './database.types';
import { PolicyError, type OutboxEventRecord, type OutboxSummary } from './port';
import { mapOutboxRow } from './supabase-mappers';
export async function countOutboxEventsByStatus(
  supabase: SupabaseClient<Database>,
): Promise<OutboxSummary> {
  const [pendingRes, processingRes, failedRes, processedRes] = await Promise.all([
    supabase
      .from('outbox_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending'),
    supabase
      .from('outbox_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'processing'),
    supabase
      .from('outbox_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'failed'),
    supabase
      .from('outbox_events')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'processed'),
  ]);
  return {
    pendingCount: pendingRes.count ?? 0,
    processingCount: processingRes.count ?? 0,
    failedCount: failedRes.count ?? 0,
    processedCount: processedRes.count ?? 0,
  };
}

export function createSupabaseOutboxMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
) {
  return {
    async enqueueOutboxEvent(
      eventType: string,
      payload: Record<string, unknown>,
      availableAt?: string,
    ): Promise<OutboxEventRecord> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('outbox_events')
        .insert({
          event_type: eventType,
          payload: JSON.parse(JSON.stringify(payload)),
          status: 'pending',
          available_at: availableAt ?? clock.now().toISOString(),
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'OUTBOX_ENQUEUE_FAILED',
          humanizeError(
            error?.message,
            'No pudimos programar el aviso automático en este momento.',
          ),
        );
      }
      return mapOutboxRow(data);
    },

    async dequeueOutboxEvents(
      limit = 20,
      nowMs = clock.nowMs(),
    ): Promise<OutboxEventRecord[]> {
      const supabase = getClient();
      const nowIso = new Date(nowMs).toISOString();
      const { data, error } = await supabase
        .from('outbox_events')
        .select('*')
        .in('status', ['pending', 'failed'])
        .lte('available_at', nowIso)
        .order('available_at', { ascending: true })
        .limit(limit);
      if (error || !data) return [];

      const claimed: OutboxEventRecord[] = [];
      for (const row of data) {
        const updated = await supabase
          .from('outbox_events')
          .update({
            status: 'processing',
            attempts: row.attempts + 1,
          })
          .eq('id', row.id)
          .in('status', ['pending', 'failed'])
          .select('*')
          .maybeSingle();
        if (updated.data) {
          claimed.push(mapOutboxRow(updated.data));
        }
      }
      return claimed;
    },

    async ackOutboxEvent(id: string): Promise<void> {
      const supabase = getClient();
      await supabase
        .from('outbox_events')
        .update({
          status: 'processed',
          processed_at: clock.now().toISOString(),
          last_error: null,
        })
        .eq('id', id);
    },

    async failOutboxEvent(
      id: string,
      errorMessage: string,
      retryAfterMs = 60_000,
    ): Promise<void> {
      const supabase = getClient();
      await supabase
        .from('outbox_events')
        .update({
          status: 'failed',
          last_error: errorMessage,
          available_at: new Date(clock.nowMs() + retryAfterMs).toISOString(),
        })
        .eq('id', id);
    },

    async getOutboxSummary(): Promise<OutboxSummary> {
      return countOutboxEventsByStatus(getClient());
    },

    async drainStaleOutboxEvents(
      olderThanMs = 5 * 60_000,
      nowMs = clock.nowMs(),
    ): Promise<{ drainedCount: number }> {
      const supabase = getClient();
      const nowIso = new Date(nowMs).toISOString();
      const cutoffIso = new Date(nowMs - Math.max(0, olderThanMs)).toISOString();
      const { data } = await supabase
        .from('outbox_events')
        .update({
          status: 'pending',
          available_at: nowIso,
        })
        .eq('status', 'processing')
        .lte('available_at', cutoffIso)
        .select('id');
      return { drainedCount: data?.length ?? 0 };
    },
  };
}
