import type { SupabaseClient } from '@supabase/supabase-js';
import type { Clock } from '../clock';
import { createDefaultWhatsAppTemplates } from '../demo-seed';
import { humanizeError } from '../errors/humanize';
import {
  getConfiguredWhatsAppMonthlyQuota,
  getWhatsAppTemplateNameOverrides,
} from '../env';
import { getDateKeyInTimezone } from '../format';
import {
  getOfficialWhatsAppTemplateSpec,
  sanitizeWhatsAppTemplateName,
} from '../integrations/whatsapp-templates';
import type {
  WhatsAppMonthlyUsageSummary,
  WhatsAppQuotaAlertLevel,
  WhatsAppTemplateConfig,
  WhatsAppTemplateTriggerKey,
} from '../types';
import type { Database } from './database.types';
import { PolicyError } from './port';
import { MONTH_KEY_RE, mapWhatsAppTemplateRow } from './supabase-mappers';

export function buildWhatsAppUsageSummary(usage: {
  monthKey: string;
  sentCount: number;
  quotaLimit: number;
  warned80At: string | null;
  warned100At: string | null;
}): WhatsAppMonthlyUsageSummary {
  const quotaLimit = Math.max(1, Math.floor(usage.quotaLimit));
  const sentCount = Math.max(0, Math.floor(usage.sentCount));
  const percentUsed = Math.round((sentCount / quotaLimit) * 100);
  const alertLevel: WhatsAppQuotaAlertLevel =
    sentCount >= quotaLimit
      ? 'limit_100'
      : sentCount * 100 >= quotaLimit * 80
        ? 'warning_80'
        : 'ok';
  return {
    monthKey: usage.monthKey,
    sentCount,
    quotaLimit,
    percentUsed,
    alertLevel,
    warned80At: usage.warned80At,
    warned100At: usage.warned100At,
  };
}

export function createSupabaseWhatsAppMessagingMethods(
  getClient: () => SupabaseClient<Database>,
  clock: Clock,
) {
  async function resolveQuotaAndMonth(
    monthKey?: string,
  ): Promise<{ targetMonthKey: string; quotaLimit: number }> {
    const supabase = getClient();
    const settingsRes = await supabase
      .from('salon_settings')
      .select('timezone, whatsapp_monthly_quota')
      .eq('id', 'default')
      .maybeSingle();
    const tz = settingsRes.data?.timezone || 'America/Mexico_City';
    const trimmed = monthKey?.trim();
    const targetMonthKey =
      trimmed && MONTH_KEY_RE.test(trimmed)
        ? trimmed
        : getDateKeyInTimezone(clock.now(), tz).slice(0, 7);
    const envQuota = getConfiguredWhatsAppMonthlyQuota();
    const dbQuota =
      typeof settingsRes.data?.whatsapp_monthly_quota === 'number' &&
      settingsRes.data.whatsapp_monthly_quota >= 1
        ? Math.floor(settingsRes.data.whatsapp_monthly_quota)
        : 500;
    const quotaLimit = envQuota !== undefined && envQuota >= 1 ? envQuota : dbQuota;
    return { targetMonthKey, quotaLimit };
  }

  return {
    async getWhatsAppTemplates(): Promise<WhatsAppTemplateConfig[]> {
      const supabase = getClient();
      const { data } = await supabase.from('whatsapp_templates').select('*');
      const mapped = (data ?? [])
        .map(mapWhatsAppTemplateRow)
        .filter((tpl): tpl is WhatsAppTemplateConfig => tpl !== null);
      const defaults = createDefaultWhatsAppTemplates(clock.now().toISOString());
      const byTrigger = new Map<WhatsAppTemplateTriggerKey, WhatsAppTemplateConfig>();
      for (const tpl of defaults) {
        byTrigger.set(tpl.triggerKey, tpl);
      }
      for (const tpl of mapped) {
        byTrigger.set(tpl.triggerKey, tpl);
      }
      const overrides = getWhatsAppTemplateNameOverrides();
      return Array.from(byTrigger.values()).map((tpl) => ({
        ...tpl,
        templateName: overrides[tpl.triggerKey] ?? tpl.templateName,
      }));
    },

    async updateWhatsAppTemplate(
      triggerKey: WhatsAppTemplateTriggerKey,
      patch: { templateName?: string; isActive?: boolean },
    ): Promise<WhatsAppTemplateConfig> {
      const supabase = getClient();
      const spec = getOfficialWhatsAppTemplateSpec(triggerKey);
      const nowIso = clock.now().toISOString();
      const { data: existing } = await supabase
        .from('whatsapp_templates')
        .select('*')
        .eq('trigger_key', triggerKey)
        .maybeSingle();

      const nextName =
        patch.templateName !== undefined
          ? sanitizeWhatsAppTemplateName(patch.templateName, triggerKey)
          : existing?.template_name ?? spec.defaultTemplateName;
      const nextActive =
        patch.isActive !== undefined ? patch.isActive : existing?.is_active ?? true;

      const { data, error } = await supabase
        .from('whatsapp_templates')
        .upsert(
          {
            ...(existing?.id ? { id: existing.id } : {}),
            trigger_key: triggerKey,
            template_name: nextName,
            category: existing?.category ?? spec.category,
            language_code: existing?.language_code ?? spec.languageCode,
            is_active: nextActive,
            updated_at: nowIso,
          },
          { onConflict: 'trigger_key' },
        )
        .select('*')
        .single();

      if (error || !data) {
        throw new PolicyError(
          'WHATSAPP_TEMPLATE_UPDATE_FAILED',
          humanizeError(
            error?.message,
            'No se pudo actualizar el mensaje preaprobado de WhatsApp.',
          ),
        );
      }

      const mapped = mapWhatsAppTemplateRow(data);
      if (!mapped) {
        throw new PolicyError(
          'WHATSAPP_TEMPLATE_UPDATE_FAILED',
          'El mensaje preaprobado de WhatsApp no es válido.',
        );
      }
      return mapped;
    },

    async updateNotificationDeliveryByProviderId(
      providerMessageId: string,
      status: 'sent' | 'failed',
      errorMessage: string | null = null,
    ): Promise<boolean> {
      const cleanId = providerMessageId.trim();
      if (!cleanId) return false;
      const supabase = getClient();
      const nowIso = clock.now().toISOString();
      const { data, error } = await supabase
        .from('scheduled_notifications')
        .update({
          status,
          delivery_status: status === 'sent' ? 'sent' : 'failed',
          error_message: errorMessage,
          ...(status === 'sent' ? { sent_at: nowIso } : {}),
        })
        .eq('provider_message_id', cleanId)
        .select('id');
      return !error && Boolean(data && data.length > 0);
    },

    async getWhatsAppMonthlyUsage(
      monthKey?: string,
    ): Promise<WhatsAppMonthlyUsageSummary> {
      const supabase = getClient();
      const { targetMonthKey, quotaLimit } = await resolveQuotaAndMonth(monthKey);
      const { data } = await supabase
        .from('whatsapp_monthly_usage')
        .select('*')
        .eq('month_key', targetMonthKey)
        .maybeSingle();

      return buildWhatsAppUsageSummary({
        monthKey: targetMonthKey,
        sentCount: data?.sent_count ?? 0,
        quotaLimit: data?.quota_limit ?? quotaLimit,
        warned80At: data?.warned_80_at ?? null,
        warned100At: data?.warned_100_at ?? null,
      });
    },

    async incrementWhatsAppMonthlyUsage(
      monthKey?: string,
      count = 1,
    ): Promise<WhatsAppMonthlyUsageSummary> {
      const supabase = getClient();
      const { targetMonthKey, quotaLimit } = await resolveQuotaAndMonth(monthKey);
      const increment = Math.max(0, Math.floor(count));

      const { data, error } = await supabase.rpc('increment_whatsapp_usage', {
        p_month_key: targetMonthKey,
        p_quota_limit: quotaLimit,
        p_increment: increment,
      });
      if (error) {
        throw new PolicyError(
          'WHATSAPP_USAGE_INCREMENT_FAILED',
          humanizeError(error.message, 'No se pudo actualizar el contador mensual de WhatsApp.'),
        );
      }

      const row = Array.isArray(data) ? data[0] : data;
      if (!row) {
        return buildWhatsAppUsageSummary({
          monthKey: targetMonthKey,
          sentCount: increment,
          quotaLimit,
          warned80At: null,
          warned100At: null,
        });
      }

      return buildWhatsAppUsageSummary({
        monthKey: row.month_key,
        sentCount: row.sent_count,
        quotaLimit: row.quota_limit,
        warned80At: row.warned_80_at,
        warned100At: row.warned_100_at,
      });
    },
  };
}
