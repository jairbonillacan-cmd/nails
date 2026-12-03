import type { SupabaseClient } from '@supabase/supabase-js';
import type { Clock } from '../clock';
import { humanizeError } from '../errors/humanize';
import {
  canRedeemPackageSession,
  computeClientPackageBalance,
} from '../loyalty/packages';
import type { ClientPackage, ServicePackage } from '../types';
import { dispatchOutboxEvent } from '../use-cases/outbox';
import type { Database } from './database.types';
import { PolicyError } from './port';
import {
  mapClientPackageRow,
  mapServicePackageRow,
  type Tables,
} from './supabase-mappers';

export function createSupabasePackageMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
) {
  return {
    async listServicePackages(): Promise<ServicePackage[]> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('service_packages')
        .select('*')
        .order('created_at', { ascending: false });
      if (error || !data) return [];
      return data.map(mapServicePackageRow);
    },

    async upsertServicePackage(input: {
      id?: string;
      name: string;
      description?: string;
      serviceId: string;
      totalSessions: number;
      priceCents: number;
      validDays: number | null;
      isActive?: boolean;
    }): Promise<ServicePackage> {
      const supabase = getClient();
      const serviceRes = await supabase
        .from('services')
        .select('id')
        .eq('id', input.serviceId)
        .maybeSingle();
      if (!serviceRes.data) {
        throw new PolicyError(
          'SERVICE_NOT_FOUND',
          'Servicio no encontrado para este paquete.',
        );
      }

      if (input.id) {
        const updatePayload: Tables['service_packages']['Update'] = {
          name: input.name.trim(),
          service_id: input.serviceId,
          total_sessions: input.totalSessions,
          price_cents: input.priceCents,
          valid_days: input.validDays,
          ...(input.description !== undefined
            ? { description: input.description.trim() }
            : {}),
          ...(input.isActive !== undefined ? { is_active: input.isActive } : {}),
        };
        const { data, error } = await supabase
          .from('service_packages')
          .update(updatePayload)
          .eq('id', input.id)
          .select('*')
          .maybeSingle();
        if (error || !data) {
          throw new PolicyError('PACKAGE_NOT_FOUND', 'Paquete no encontrado.');
        }
        await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
        return mapServicePackageRow(data);
      }

      const { data, error } = await supabase
        .from('service_packages')
        .insert({
          name: input.name.trim(),
          description: input.description?.trim() ?? '',
          service_id: input.serviceId,
          total_sessions: input.totalSessions,
          price_cents: input.priceCents,
          valid_days: input.validDays,
          is_active: input.isActive ?? true,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'PACKAGE_UPSERT_FAILED',
          humanizeError(error?.message, 'No se pudo guardar el paquete.'),
        );
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapServicePackageRow(data);
    },

    async toggleServicePackage(
      packageId: string,
      isActive: boolean,
    ): Promise<ServicePackage> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('service_packages')
        .update({ is_active: isActive })
        .eq('id', packageId)
        .select('*')
        .maybeSingle();
      if (error || !data) {
        throw new PolicyError('PACKAGE_NOT_FOUND', 'Paquete no encontrado.');
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapServicePackageRow(data);
    },

    async listClientPackages(clientId?: string) {
      const supabase = getClient();
      const nowMs = clock.nowMs();
      const baseQuery = supabase
        .from('client_packages')
        .select('*')
        .order('purchased_at', { ascending: false });
      const pkgRes = clientId
        ? await baseQuery.eq('client_id', clientId)
        : await baseQuery;
      const pkgRows = pkgRes.data ?? [];
      if (pkgRows.length === 0) return [];

      const clientIds = Array.from(new Set(pkgRows.map((r) => r.client_id)));
      const serviceIds = Array.from(new Set(pkgRows.map((r) => r.service_id)));
      const [clientsRes, servicesRes] = await Promise.all([
        supabase.from('clients').select('id, full_name').in('id', clientIds),
        supabase.from('services').select('id, name').in('id', serviceIds),
      ]);
      const clientNameById = new Map(
        (clientsRes.data ?? []).map((c) => [c.id, c.full_name]),
      );
      const serviceNameById = new Map(
        (servicesRes.data ?? []).map((s) => [s.id, s.name]),
      );

      return pkgRows.map((row) => {
        const mapped = mapClientPackageRow(row);
        const balance = computeClientPackageBalance(mapped, nowMs);
        return {
          ...mapped,
          status: balance.effectiveStatus,
          clientName: clientNameById.get(mapped.clientId) ?? 'Clienta',
          serviceName: serviceNameById.get(mapped.serviceId) ?? 'Servicio',
          remainingSessions: balance.remainingSessions,
          isExpired: balance.isExpired,
        };
      });
    },

    async assignClientPackage(params: {
      clientId: string;
      packageId: string;
      notes?: string;
    }): Promise<ClientPackage> {
      const supabase = getClient();
      const [clientRes, pkgRes] = await Promise.all([
        supabase.from('clients').select('id').eq('id', params.clientId).maybeSingle(),
        supabase
          .from('service_packages')
          .select('*')
          .eq('id', params.packageId)
          .eq('is_active', true)
          .maybeSingle(),
      ]);
      if (!clientRes.data) {
        throw new PolicyError('CLIENT_NOT_FOUND', 'Clienta no encontrada.');
      }
      if (!pkgRes.data) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'Paquete no encontrado o inactivo.',
        );
      }
      const pkgDef = mapServicePackageRow(pkgRes.data);
      const nowMs = clock.nowMs();
      const purchasedAt = new Date(nowMs).toISOString();
      const expiresAt =
        pkgDef.validDays !== null
          ? new Date(nowMs + pkgDef.validDays * 86_400_000).toISOString()
          : null;
      const { data, error } = await supabase
        .from('client_packages')
        .insert({
          client_id: clientRes.data.id,
          package_id: pkgDef.id,
          package_name: pkgDef.name,
          service_id: pkgDef.serviceId,
          total_sessions: pkgDef.totalSessions,
          used_sessions: 0,
          purchased_at: purchasedAt,
          expires_at: expiresAt,
          status: 'active',
          notes: params.notes?.trim() ?? '',
          redeemed_booking_ids: [],
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new PolicyError(
          'PACKAGE_ASSIGN_FAILED',
          humanizeError(error?.message, 'No se pudo asignar el paquete.'),
        );
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapClientPackageRow(data);
    },

    async redeemClientPackageSession(params: {
      clientPackageId: string;
      bookingId?: string | null;
    }): Promise<ClientPackage> {
      const supabase = getClient();
      const { data: row } = await supabase
        .from('client_packages')
        .select('*')
        .eq('id', params.clientPackageId)
        .maybeSingle();
      if (!row) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'Paquete de clienta no encontrado.',
        );
      }
      const pkg = mapClientPackageRow(row);
      const bookingId = params.bookingId?.trim() || null;
      if (bookingId && (pkg.redeemedBookingIds ?? []).includes(bookingId)) {
        throw new PolicyError(
          'PACKAGE_ALREADY_REDEEMED',
          'Esta cita ya descontó una sesión de este paquete.',
        );
      }
      if (!canRedeemPackageSession(pkg, clock.nowMs())) {
        throw new PolicyError(
          'PACKAGE_NOT_REDEEMABLE',
          'Este paquete ya no tiene sesiones disponibles o expiró.',
        );
      }

      const nextUsed = pkg.usedSessions + 1;
      const nextIds = bookingId
        ? [...(pkg.redeemedBookingIds ?? []), bookingId]
        : [...(pkg.redeemedBookingIds ?? [])];
      const nextStatus: ClientPackage['status'] =
        nextUsed >= pkg.totalSessions ? 'exhausted' : pkg.status;
      const { data: updated, error } = await supabase
        .from('client_packages')
        .update({
          used_sessions: nextUsed,
          redeemed_booking_ids: nextIds,
          status: nextStatus,
        })
        .eq('id', pkg.id)
        .eq('used_sessions', pkg.usedSessions)
        .select('*')
        .maybeSingle();
      if (error || !updated) {
        throw new PolicyError(
          'PACKAGE_NOT_REDEEMABLE',
          'No se pudo descontar la sesión del paquete; verifica el saldo.',
        );
      }
      if (bookingId) {
        await supabase
          .from('bookings')
          .update({
            package_redemption_id: pkg.id,
            updated_at: clock.now().toISOString(),
          })
          .eq('id', bookingId);
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapClientPackageRow(updated);
    },

    async cancelClientPackage(clientPackageId: string): Promise<ClientPackage> {
      const supabase = getClient();
      const { data, error } = await supabase
        .from('client_packages')
        .update({ status: 'canceled' })
        .eq('id', clientPackageId)
        .select('*')
        .maybeSingle();
      if (error || !data) {
        throw new PolicyError(
          'PACKAGE_NOT_FOUND',
          'Paquete de clienta no encontrado.',
        );
      }
      await dispatchOutboxEvent({ type: 'Realtime', eventType: 'settings_updated' });
      return mapClientPackageRow(data);
    },
  };
}
