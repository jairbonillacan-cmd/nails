import { generateId } from '../clock';
import { publishRealtimeEvent } from '../realtime';
import type { RecurringBlock } from '../types';
import { ensurePhase3Collections, withWriteLock } from './demo-store';
import { PolicyError } from './port';
import { isSupabaseEnabled } from './supabase-client';
import { createSupabaseRepository } from './supabase-repo';

export async function upsertRecurringBlock(
  input: Omit<RecurringBlock, 'id'> & { id?: string },
): Promise<RecurringBlock> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertRecurringBlock(input);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    if (!db.staff.some((s) => s.id === input.staffId)) {
      throw new PolicyError('STAFF_NOT_FOUND', 'Profesional no encontrada.');
    }
    const existing = input.id
      ? cols.recurringBlocks.find((b) => b.id === input.id)
      : null;
    if (existing) {
      Object.assign(existing, {
        ...input,
        id: existing.id,
      });
      publishRealtimeEvent('availability_updated', { staffId: existing.staffId });
      return existing;
    }
    const created: RecurringBlock = {
      ...input,
      id: generateId('rblk'),
    };
    cols.recurringBlocks.push(created);
    publishRealtimeEvent('availability_updated', { staffId: created.staffId });
    return created;
  });
}

export async function toggleRecurringBlock(
  id: string,
  isActive: boolean,
): Promise<RecurringBlock> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().toggleRecurringBlock(id, isActive);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const block = cols.recurringBlocks.find((b) => b.id === id);
    if (!block) {
      throw new PolicyError('BLOCK_NOT_FOUND', 'Bloqueo recurrente no encontrado.');
    }
    block.isActive = isActive;
    publishRealtimeEvent('availability_updated', { staffId: block.staffId });
    return block;
  });
}

export async function deleteRecurringBlock(id: string): Promise<void> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().deleteRecurringBlock(id);
  }
  await withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    cols.recurringBlocks = cols.recurringBlocks.filter((b) => b.id !== id);
    db.recurringBlocks = cols.recurringBlocks;
    publishRealtimeEvent('availability_updated');
  });
}
