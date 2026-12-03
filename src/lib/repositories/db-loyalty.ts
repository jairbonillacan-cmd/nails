import { generateId } from '../clock';
import { publishRealtimeEvent } from '../realtime';
import type { LoyaltyProgram } from '../types';
import { ensurePhase3Collections, withWriteLock } from './demo-store';
import { isSupabaseEnabled } from './supabase-client';
import { createSupabaseRepository } from './supabase-repo';

export async function upsertLoyaltyProgram(
  patch: Partial<LoyaltyProgram>,
): Promise<LoyaltyProgram> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().upsertLoyaltyProgram(patch);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const existing = patch.id
      ? cols.loyaltyPrograms.find((p) => p.id === patch.id)
      : (cols.loyaltyPrograms.find((p) => p.isActive) ?? cols.loyaltyPrograms[0] ?? null);
    if (existing) {
      if (patch.isActive !== undefined) existing.isActive = patch.isActive;
      if (patch.name !== undefined) existing.name = patch.name;
      if (patch.stampsRequired !== undefined) existing.stampsRequired = patch.stampsRequired;
      if (patch.rewardType !== undefined) existing.rewardType = patch.rewardType;
      if (patch.rewardServiceId !== undefined) existing.rewardServiceId = patch.rewardServiceId;
      if (patch.discountPercent !== undefined) existing.discountPercent = patch.discountPercent;
      if (patch.maxDiscountCents !== undefined) existing.maxDiscountCents = patch.maxDiscountCents;
      if (patch.validDays !== undefined) existing.validDays = patch.validDays;
      publishRealtimeEvent('settings_updated');
      return existing;
    }
    const created: LoyaltyProgram = {
      id: generateId('loy'),
      isActive: patch.isActive ?? true,
      name: patch.name ?? 'Tarjeta de Sellos',
      stampsRequired: patch.stampsRequired ?? 8,
      rewardType: patch.rewardType ?? 'percent_discount',
      rewardServiceId: patch.rewardServiceId ?? null,
      discountPercent: patch.discountPercent ?? 50,
      maxDiscountCents: patch.maxDiscountCents ?? 25000,
      validDays: patch.validDays ?? 90,
    };
    cols.loyaltyPrograms.push(created);
    publishRealtimeEvent('settings_updated');
    return created;
  });
}
