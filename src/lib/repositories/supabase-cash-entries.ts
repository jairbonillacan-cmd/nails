import type { SupabaseClient } from '@supabase/supabase-js';
import type { Clock } from '../clock';
import { humanizeError } from '../errors/humanize';
import type { CashRegisterEntry } from '../types';
import type { Database } from './database.types';
import { PolicyError, type UpdateCashEntryInput } from './port';
import { mapCashEntryRow, type Tables } from './supabase-mappers';

export function createSupabaseCashEntryMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
) {
  return {
  async listCashEntries(): Promise<CashRegisterEntry[]> {
    const supabase = getClient();
    const { data } = await supabase.from('cash_register_entries').select('*');
    return (data ?? []).map(mapCashEntryRow);
  },

  async addCashEntry(
    input: Omit<CashRegisterEntry, 'id' | 'occurredAt'>,
  ): Promise<CashRegisterEntry> {
    const supabase = getClient();
    const { data, error } = await supabase
      .from('cash_register_entries')
      .insert({
        booking_id: input.bookingId,
        staff_id: input.staffId,
        entry_type: input.entryType,
        description: input.description,
        amount_cents: input.amountCents,
        tip_cents: input.tipCents,
        commission_cents: input.commissionCents,
        payment_method: input.paymentMethod,
        occurred_at: clock.now().toISOString(),
        recorded_by: input.recordedBy,
      })
      .select('*')
      .single();
    if (error || !data) {
      throw new PolicyError(
        'CASH_ENTRY_FAILED',
        humanizeError(error?.message, 'No se pudo registrar en caja.'),
      );
    }
    return mapCashEntryRow(data);
  },

  async updateCashEntry(
    id: string,
    patch: UpdateCashEntryInput,
  ): Promise<CashRegisterEntry> {
    const cleanId = id.trim();
    if (!cleanId) {
      throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
    }
    const supabase = getClient();
    const existingRes = await supabase
      .from('cash_register_entries')
      .select('*')
      .eq('id', cleanId)
      .maybeSingle();
    if (!existingRes.data) {
      throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
    }
    if (existingRes.data.booking_id !== null) {
      throw new PolicyError(
        'BOOKING_LINKED_ENTRY_IMMUTABLE',
        'Los cobros vinculados a una cita no se pueden editar ni eliminar manualmente.',
      );
    }

    const dbPatch: Tables['cash_register_entries']['Update'] = {};
    if (patch.staffId !== undefined) dbPatch.staff_id = patch.staffId;
    if (patch.entryType !== undefined) dbPatch.entry_type = patch.entryType;
    if (patch.description !== undefined) dbPatch.description = patch.description.trim();
    if (patch.amountCents !== undefined) dbPatch.amount_cents = patch.amountCents;
    if (patch.tipCents !== undefined) dbPatch.tip_cents = patch.tipCents;
    if (patch.commissionCents !== undefined) {
      dbPatch.commission_cents = patch.commissionCents;
    }
    if (patch.paymentMethod !== undefined) dbPatch.payment_method = patch.paymentMethod;

    const { data, error } = await supabase
      .from('cash_register_entries')
      .update(dbPatch)
      .eq('id', cleanId)
      .is('booking_id', null)
      .select('*')
      .single();
    if (error || !data) {
      throw new PolicyError(
        'CASH_ENTRY_UPDATE_FAILED',
        humanizeError(error?.message, 'No se pudo actualizar el movimiento de caja.'),
      );
    }
    return mapCashEntryRow(data);
  },

  async deleteCashEntry(id: string): Promise<CashRegisterEntry> {
    const cleanId = id.trim();
    if (!cleanId) {
      throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
    }
    const supabase = getClient();
    const existingRes = await supabase
      .from('cash_register_entries')
      .select('*')
      .eq('id', cleanId)
      .maybeSingle();
    if (!existingRes.data) {
      throw new PolicyError('CASH_ENTRY_NOT_FOUND', 'Movimiento de caja no encontrado.');
    }
    if (existingRes.data.booking_id !== null) {
      throw new PolicyError(
        'BOOKING_LINKED_ENTRY_IMMUTABLE',
        'Los cobros vinculados a una cita no se pueden editar ni eliminar manualmente.',
      );
    }

    const { error } = await supabase
      .from('cash_register_entries')
      .delete()
      .eq('id', cleanId)
      .is('booking_id', null);
    if (error) {
      throw new PolicyError(
        'CASH_ENTRY_DELETE_FAILED',
        humanizeError(error.message, 'No se pudo eliminar el movimiento de caja.'),
      );
    }
    return mapCashEntryRow(existingRes.data);
  },
  };
}
