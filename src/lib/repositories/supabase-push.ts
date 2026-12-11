import type { SupabaseClient } from '@supabase/supabase-js';
import { humanizeError } from '../errors/humanize';
import type { PushSubscriptionRecord } from '../types';
import type { Database } from './database.types';
import { PolicyError } from './port';
import { mapPushSubscriptionRow, toUuidOrNull } from './supabase-mappers';

const MAX_PUSH_SUBSCRIPTIONS_PER_ADMIN = 8;

export function createSupabasePushMethods(getClient: () => SupabaseClient<Database>) {
  return {
    async listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('*')
        .order('created_at', { ascending: false });
      if (error || !data) return [];
      return data.map(mapPushSubscriptionRow);
    },

    async hasPushSubscriptionForAdmin(adminEmail: string): Promise<boolean> {
      const normalized = adminEmail.trim().toLowerCase();
      if (!normalized) return false;
      const supabase = getClient();
      const { data, error } = await supabase
        .from('push_subscriptions')
        .select('id')
        .ilike('admin_email', normalized)
        .limit(1);
      if (error || !data) return false;
      return data.length > 0;
    },

    async upsertPushSubscription(
      input: Omit<PushSubscriptionRecord, 'id' | 'createdAt' | 'lastNotifiedAt'>,
    ): Promise<PushSubscriptionRecord> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('push_subscriptions')
        .upsert(
          {
            admin_email: input.adminEmail.trim().toLowerCase(),
            admin_role: input.adminRole,
            staff_member_id: toUuidOrNull(input.staffMemberId),
            endpoint: input.endpoint.trim(),
            p256dh: input.p256dh.trim(),
            auth: input.auth.trim(),
            user_agent: input.userAgent?.trim() || null,
          },
          { onConflict: 'endpoint' },
        )
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'PUSH_SUBSCRIPTION_FAILED',
          humanizeError(error?.message, 'No se pudo activar la suscripción de alertas.'),
        );
      }
      const normalizedEmail = input.adminEmail.trim().toLowerCase();
      const existingList = await supabase
        .from('push_subscriptions')
        .select('id')
        .ilike('admin_email', normalizedEmail)
        .order('created_at', { ascending: false });
      const overflowIds = (existingList.data ?? [])
        .slice(MAX_PUSH_SUBSCRIPTIONS_PER_ADMIN)
        .map((row) => row.id);
      if (overflowIds.length > 0) {
        await supabase.from('push_subscriptions').delete().in('id', overflowIds);
      }
      return mapPushSubscriptionRow(data);
    },

    async deletePushSubscription(
      endpoint: string,
      adminEmail?: string,
    ): Promise<boolean> {
      const supabase = getClient();
      const baseQuery = supabase
        .from('push_subscriptions')
        .delete()
        .eq('endpoint', endpoint.trim());
      const res = adminEmail?.trim()
        ? await baseQuery.ilike('admin_email', adminEmail.trim().toLowerCase()).select('id')
        : await baseQuery.select('id');
      if (res.error) return false;
      return (res.data ?? []).length > 0;
    },
  };
}
