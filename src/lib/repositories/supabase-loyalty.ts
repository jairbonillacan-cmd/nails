import type { SupabaseClient } from '@supabase/supabase-js';
import { humanizeError } from '../errors/humanize';
import type { LoyaltyProgram, LoyaltyStamp } from '../types';
import type { Database } from './database.types';
import { PolicyError, type AwardLoyaltyStampInput } from './port';
import { mapLoyaltyProgramRow, mapLoyaltyStampRow } from './supabase-mappers';

export function createSupabaseLoyaltyMethods(getClient: () => SupabaseClient<Database>) {
  return {
  async upsertLoyaltyProgram(
    patch: Partial<LoyaltyProgram>,
  ): Promise<LoyaltyProgram> {
    const supabase = getClient();
    const existingQuery = patch.id
      ? supabase.from('loyalty_programs').select('*').eq('id', patch.id).maybeSingle()
      : supabase
          .from('loyalty_programs')
          .select('*')
          .order('is_active', { ascending: false })
          .limit(1)
          .maybeSingle();
    const existingRes = await existingQuery;
    const existing = existingRes.data ? mapLoyaltyProgramRow(existingRes.data) : null;

    const payload = {
      is_active: patch.isActive ?? existing?.isActive ?? true,
      name: patch.name ?? existing?.name ?? 'Tarjeta de Sellos',
      stamps_required: patch.stampsRequired ?? existing?.stampsRequired ?? 8,
      reward_type: patch.rewardType ?? existing?.rewardType ?? 'percent_discount',
      reward_service_id:
        patch.rewardServiceId !== undefined
          ? patch.rewardServiceId
          : (existing?.rewardServiceId ?? null),
      discount_percent: patch.discountPercent ?? existing?.discountPercent ?? 50,
      max_discount_cents: patch.maxDiscountCents ?? existing?.maxDiscountCents ?? 25000,
      valid_days: patch.validDays ?? existing?.validDays ?? 90,
    };
    const targetId = patch.id ?? existing?.id;
    const query = targetId
      ? supabase
          .from('loyalty_programs')
          .update(payload)
          .eq('id', targetId)
          .select('*')
          .single()
      : supabase.from('loyalty_programs').insert(payload).select('*').single();

    const { data, error } = await query;
    if (error || !data) {
      throw new PolicyError(
        'LOYALTY_PROGRAM_FAILED',
        humanizeError(error?.message, 'No se pudo guardar el programa de lealtad.'),
      );
    }
    return mapLoyaltyProgramRow(data);
  },

  async awardLoyaltyStamp(params: AwardLoyaltyStampInput): Promise<LoyaltyStamp> {
    const supabase = getClient();
    const { data, error } = await supabase
      .from('loyalty_stamps')
      .insert({
        client_id: params.clientId,
        booking_id: params.bookingId,
        program_id: params.programId,
        stamped_date: params.stampedDate,
      })
      .select('*')
      .single();
    if (error || !data) {
      throw new PolicyError(
        error?.code === '23505' ? 'STAMP_ALREADY_AWARDED' : 'LOYALTY_STAMP_FAILED',
        error?.code === '23505'
          ? 'La clienta ya recibió su sello del día.'
          : humanizeError(error?.message, 'No se pudo registrar el sello de lealtad.'),
      );
    }
    return mapLoyaltyStampRow(data);
  },
  };
}
