import type { SupabaseClient } from '@supabase/supabase-js';
import type { Clock } from '../clock';
import type { MediaAccessOwner, MediaAssetFolder, MediaAssetRecord } from '../types';
import type { Database } from './database.types';
import {
  inferMediaFolder,
  mapMediaAssetRow,
  normalizeMediaStoragePath,
  type Tables,
} from './supabase-mappers';

export function createSupabaseMediaRetentionMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
) {
  return {
    async getMediaAccessOwner(rawStoragePath: string): Promise<MediaAccessOwner | null> {
      const supabase = getClient();
      const storagePath = normalizeMediaStoragePath(rawStoragePath);
      if (!storagePath) return null;

      const mediaRes = await supabase
        .from('media_assets')
        .select('*')
        .eq('storage_path', storagePath)
        .maybeSingle();

      if (mediaRes.data) {
        const asset = mediaRes.data;
        let bookingRow: {
          id: string;
          staff_id: string;
          client_id: string;
          manage_token: string;
        } | null = null;

        if (asset.booking_id) {
          const bookingRes = await supabase
            .from('bookings')
            .select('id, staff_id, client_id, manage_token')
            .eq('id', asset.booking_id)
            .maybeSingle();
          bookingRow = bookingRes.data ?? null;
        }

        const effectiveClientId = asset.client_id ?? bookingRow?.client_id ?? null;
        let clientPhoneE164: string | null = null;
        if (effectiveClientId) {
          const clientRes = await supabase
            .from('clients')
            .select('phone_e164')
            .eq('id', effectiveClientId)
            .maybeSingle();
          clientPhoneE164 = clientRes.data?.phone_e164 ?? null;
        }

        return {
          storagePath,
          folder: asset.folder,
          bookingId: bookingRow?.id ?? asset.booking_id,
          staffId: bookingRow?.staff_id ?? null,
          manageToken: bookingRow?.manage_token ?? null,
          clientPhoneE164,
        };
      }

      const apiMediaPath = `/api/media/${storagePath}`;
      const [proofMatch, inspoMatch, resultMatch] = await Promise.all([
        supabase
          .from('bookings')
          .select('id, staff_id, client_id, manage_token')
          .in('payment_proof_url', [storagePath, apiMediaPath])
          .limit(1)
          .maybeSingle(),
        supabase
          .from('bookings')
          .select('id, staff_id, client_id, manage_token')
          .in('inspo_photo_url', [storagePath, apiMediaPath])
          .limit(1)
          .maybeSingle(),
        supabase
          .from('bookings')
          .select('id, staff_id, client_id, manage_token')
          .in('result_photo_url', [storagePath, apiMediaPath])
          .limit(1)
          .maybeSingle(),
      ]);

      const booking = proofMatch.data ?? inspoMatch.data ?? resultMatch.data ?? null;
      if (!booking) return null;

      const clientRes = await supabase
        .from('clients')
        .select('phone_e164')
        .eq('id', booking.client_id)
        .maybeSingle();

      const folder: MediaAssetFolder =
        inferMediaFolder(storagePath) ??
        (inspoMatch.data || resultMatch.data ? 'inspo' : 'proofs');

      return {
        storagePath,
        folder,
        bookingId: booking.id,
        staffId: booking.staff_id,
        manageToken: booking.manage_token,
        clientPhoneE164: clientRes.data?.phone_e164 ?? null,
      };
    },

    async listMediaAssetsForRetention(): Promise<MediaAssetRecord[]> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('media_assets')
        .select('*')
        .is('purged_at', null)
        .order('created_at', { ascending: true });
      if (error || !data) {
        return [];
      }
      return data.map(mapMediaAssetRow);
    },

    async markMediaRetentionWarned(
      id: string,
      stage: '30d' | '7d',
      atIso = clock.now().toISOString(),
    ): Promise<MediaAssetRecord | null> {
      const supabase = getClient();
      const existingRes = await supabase
        .from('media_assets')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!existingRes.data || existingRes.data.purged_at !== null) {
        return null;
      }

      const existing = existingRes.data;
      if (stage === '30d' && existing.retention_warned_30d_at !== null) {
        return mapMediaAssetRow(existing);
      }
      if (stage === '7d' && existing.retention_warned_7d_at !== null) {
        return mapMediaAssetRow(existing);
      }

      const updatePatch: Tables['media_assets']['Update'] =
        stage === '30d'
          ? { retention_warned_30d_at: atIso }
          : { retention_warned_7d_at: atIso };

      const colToGuard =
        stage === '30d' ? 'retention_warned_30d_at' : 'retention_warned_7d_at';

      const updated = await supabase
        .from('media_assets')
        .update(updatePatch)
        .eq('id', id)
        .is(colToGuard, null)
        .is('purged_at', null)
        .select('*')
        .maybeSingle();

      if (!updated.data) {
        const refreshed = await supabase
          .from('media_assets')
          .select('*')
          .eq('id', id)
          .maybeSingle();
        return refreshed.data ? mapMediaAssetRow(refreshed.data) : null;
      }

      await supabase.from('audit_logs').insert({
        actor_id: 'system-retention-cron',
        actor_email: 'cron@laikonanails.mx',
        actor_role: 'owner',
        action: 'media_retention_warned',
        entity_type: 'media_asset',
        entity_id: updated.data.id,
        metadata: {
          stage,
          storagePath: updated.data.storage_path,
          folder: updated.data.folder,
          bookingId: updated.data.booking_id,
        },
      });

      return mapMediaAssetRow(updated.data);
    },

    async markMediaAssetPurged(
      id: string,
      atIso = clock.now().toISOString(),
    ): Promise<MediaAssetRecord | null> {
      const supabase = getClient();
      const existingRes = await supabase
        .from('media_assets')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (!existingRes.data) {
        return null;
      }
      if (existingRes.data.purged_at !== null) {
        return mapMediaAssetRow(existingRes.data);
      }

      const updated = await supabase
        .from('media_assets')
        .update({ purged_at: atIso })
        .eq('id', id)
        .is('purged_at', null)
        .select('*')
        .maybeSingle();

      if (!updated.data) {
        const refreshed = await supabase
          .from('media_assets')
          .select('*')
          .eq('id', id)
          .maybeSingle();
        return refreshed.data ? mapMediaAssetRow(refreshed.data) : null;
      }

      const asset = updated.data;
      const apiMediaPath = `/api/media/${asset.storage_path}`;

      if (asset.folder === 'proofs') {
        await supabase
          .from('bookings')
          .update({ payment_proof_url: null, updated_at: atIso })
          .in('payment_proof_url', [asset.storage_path, apiMediaPath]);
      } else if (asset.folder === 'inspo') {
        await Promise.all([
          supabase
            .from('bookings')
            .update({ inspo_photo_url: null, updated_at: atIso })
            .in('inspo_photo_url', [asset.storage_path, apiMediaPath]),
          supabase
            .from('bookings')
            .update({ result_photo_url: null, updated_at: atIso })
            .in('result_photo_url', [asset.storage_path, apiMediaPath]),
        ]);
      }

      await supabase.from('audit_logs').insert({
        actor_id: 'system-retention-cron',
        actor_email: 'cron@laikonanails.mx',
        actor_role: 'owner',
        action: 'media_retention_purged',
        entity_type: 'media_asset',
        entity_id: asset.id,
        metadata: {
          storagePath: asset.storage_path,
          folder: asset.folder,
          bookingId: asset.booking_id,
        },
      });

      return mapMediaAssetRow(asset);
    },
  };
}
