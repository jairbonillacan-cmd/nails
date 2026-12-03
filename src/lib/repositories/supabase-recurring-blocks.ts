import type { SupabaseClient } from '@supabase/supabase-js';
import { humanizeError } from '../errors/humanize';
import type { RecurringBlock } from '../types';
import { dispatchOutboxEvent } from '../use-cases/outbox';
import type { Database } from './database.types';
import { PolicyError } from './port';
import { mapRecurringBlockRow } from './supabase-mappers';

export function createSupabaseRecurringBlockMethods(getClient: () => SupabaseClient<Database>) {
  return {
  async listRecurringBlocks(staffId?: string | null): Promise<RecurringBlock[]> {
    const supabase = getClient();
    const cleanStaffId = staffId?.trim() || null;
    let query = supabase.from('recurring_blocks').select('*');
    if (cleanStaffId) {
      query = query.eq('staff_id', cleanStaffId);
    }
    const { data } = await query;
    const blocks = (data ?? []).map(mapRecurringBlockRow);
    return cleanStaffId ? blocks.filter((b) => b.staffId === cleanStaffId) : blocks;
  },

  async toggleRecurringBlock(id: string, isActive: boolean): Promise<RecurringBlock> {
    const supabase = getClient();
    const { data, error } = await supabase
      .from('recurring_blocks')
      .update({ is_active: isActive })
      .eq('id', id)
      .select('*')
      .single();
    if (error || !data) {
      throw new PolicyError('BLOCK_NOT_FOUND', 'Bloqueo recurrente no encontrado.');
    }
    return mapRecurringBlockRow(data);
  },

  async upsertRecurringBlock(
    input: Omit<RecurringBlock, 'id'> & { id?: string },
  ): Promise<RecurringBlock> {
    const supabase = getClient();
    const payload = {
      staff_id: input.staffId,
      reason: input.reason,
      frequency: input.frequency,
      weekdays: input.weekdays,
      day_of_month: input.dayOfMonth,
      start_time: input.startTime,
      end_time: input.endTime,
      until_date: input.untilDate,
      is_active: input.isActive,
    };
    const query = input.id
      ? supabase
          .from('recurring_blocks')
          .update(payload)
          .eq('id', input.id)
          .select('*')
          .single()
      : supabase.from('recurring_blocks').insert(payload).select('*').single();

    const { data, error } = await query;
    if (error || !data) {
      throw new PolicyError(
        'RECURRING_BLOCK_FAILED',
        humanizeError(error?.message, 'No se pudo guardar el bloqueo recurrente.'),
      );
    }
    await dispatchOutboxEvent({
      type: 'Realtime',
      eventType: 'schedule_changed',
      payload: { staffId: input.staffId },
    });
    return mapRecurringBlockRow(data);
  },

  async deleteRecurringBlock(id: string): Promise<void> {
    const supabase = getClient();
    await supabase.from('recurring_blocks').delete().eq('id', id);
    await dispatchOutboxEvent({ type: 'Realtime', eventType: 'schedule_changed' });
  },
  };
}
