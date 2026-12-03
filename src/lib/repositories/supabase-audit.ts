import type { SupabaseClient } from '@supabase/supabase-js';
import type { Clock } from '../clock';
import { humanizeError } from '../errors/humanize';
import type { AuditLogEntry, ConsentRecord } from '../types';
import type { Database } from './database.types';
import {
  PolicyError,
  type RecordConsentInput,
  type SalonRepository,
  type WriteAuditLogInput,
} from './port';
import { mapAuditLogRow, mapConsentRow } from './supabase-mappers';

export function createSupabaseAuditMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
) {
  return {
  async recordConsent(params: RecordConsentInput): Promise<ConsentRecord> {
    const supabase = getClient();
    const { data, error } = await supabase
      .from('consents')
      .insert({
        client_id: params.clientId,
        booking_id: params.bookingId ?? null,
        policy_version: params.policyVersion,
        accepted_at: clock.now().toISOString(),
        marketing_opt_in: Boolean(params.marketingOptIn),
      })
      .select('*')
      .single();
    if (error || !data) {
      throw new PolicyError(
        'CONSENT_RECORD_FAILED',
        humanizeError(error?.message, 'No se pudo registrar el consentimiento de privacidad.'),
      );
    }
    return mapConsentRow(data);
  },

  async writeAuditLog(params: WriteAuditLogInput): Promise<AuditLogEntry> {
    const supabase = getClient();
    const { data, error } = await supabase
      .from('audit_logs')
      .insert({
        actor_id: params.actorId,
        actor_email: params.actorEmail,
        actor_role: params.actorRole,
        action: params.action,
        entity_type: params.entityType,
        entity_id: params.entityId,
        metadata: params.metadata ?? {},
      })
      .select('*')
      .single();
    if (error || !data) {
      throw new PolicyError(
        'AUDIT_LOG_FAILED',
        humanizeError(error?.message, 'No se pudo guardar el historial del cambio.'),
      );
    }
    return mapAuditLogRow(data);
  },

  async listAuditLogsForEntity(
      params: Parameters<SalonRepository['listAuditLogsForEntity']>[0],
    ): Promise<AuditLogEntry[]> {
    const supabase = getClient();
    const limit = Math.min(Math.max(params.limit ?? 50, 1), 200);
    const { data, error } = await supabase
      .from('audit_logs')
      .select('*')
      .eq('entity_type', params.entityType)
      .eq('entity_id', params.entityId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) {
      throw new PolicyError(
        'AUDIT_LOG_READ_FAILED',
        humanizeError(error.message, 'No se pudo leer el historial de la cita.'),
      );
    }
    return (data ?? []).map(mapAuditLogRow);
  },
  };
}
