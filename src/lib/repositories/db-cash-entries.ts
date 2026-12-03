import type { CashRegisterEntry } from '../types';
import { withWriteLock } from './demo-store';
import { PolicyError, type UpdateCashEntryInput } from './port';
import { isSupabaseEnabled } from './supabase-client';
import { createSupabaseRepository } from './supabase-repo';

export async function addCashEntry(
  input: Omit<CashRegisterEntry, 'id' | 'occurredAt'>,
): Promise<CashRegisterEntry> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().addCashEntry(input);
  }
  return withWriteLock((db) => {
    const created: CashRegisterEntry = {
      ...input,
      id: `cash-${crypto.randomUUID().slice(0, 8)}`,
      occurredAt: new Date().toISOString(),
    };
    db.cashEntries.unshift(created);
    return created;
  });
}

export async function updateCashEntry(
  id: string,
  patch: UpdateCashEntryInput,
): Promise<CashRegisterEntry> {
  const cleanId = id.trim();
  if (!cleanId) {
    throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
  }
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateCashEntry(cleanId, patch);
  }
  return withWriteLock((db) => {
    const entry = db.cashEntries.find((e) => e.id === cleanId);
    if (!entry) {
      throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
    }
    if (entry.bookingId !== null) {
      throw new PolicyError(
        'BOOKING_LINKED_ENTRY_IMMUTABLE',
        'Los cobros vinculados a una cita no se pueden editar ni eliminar manualmente.',
      );
    }
    if (patch.staffId !== undefined) entry.staffId = patch.staffId;
    if (patch.entryType !== undefined) entry.entryType = patch.entryType;
    if (patch.description !== undefined) entry.description = patch.description.trim();
    if (patch.amountCents !== undefined) entry.amountCents = patch.amountCents;
    if (patch.tipCents !== undefined) entry.tipCents = patch.tipCents;
    if (patch.commissionCents !== undefined) entry.commissionCents = patch.commissionCents;
    if (patch.paymentMethod !== undefined) entry.paymentMethod = patch.paymentMethod;
    return { ...entry };
  });
}

export async function deleteCashEntry(id: string): Promise<CashRegisterEntry> {
  const cleanId = id.trim();
  if (!cleanId) {
    throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
  }
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().deleteCashEntry(cleanId);
  }
  return withWriteLock((db) => {
    const idx = db.cashEntries.findIndex((e) => e.id === cleanId);
    if (idx === -1) {
      throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
    }
    const existing = db.cashEntries[idx];
    if (!existing) {
      throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
    }
    if (existing.bookingId !== null) {
      throw new PolicyError(
        'BOOKING_LINKED_ENTRY_IMMUTABLE',
        'Los cobros vinculados a una cita no se pueden editar ni eliminar manualmente.',
      );
    }
    db.cashEntries.splice(idx, 1);
    return { ...existing };
  });
}
