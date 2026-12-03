import { createDefaultWhatsAppTemplates } from '../demo-seed';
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
  SalonSettings,
  WhatsAppMonthlyUsageSummary,
  WhatsAppQuotaAlertLevel,
  WhatsAppTemplateConfig,
  WhatsAppTemplateTriggerKey,
} from '../types';
import { ensurePhase3Collections, getSnapshot, withWriteLock } from './demo-store';
import { isSupabaseEnabled } from './supabase-client';
import { createSupabaseRepository } from './supabase-repo';

const MONTH_KEY_RE = /^\d{4}-\d{2}$/;

function resolveCurrentMonthKey(timezone: string, now = new Date()): string {
  return getDateKeyInTimezone(now, timezone || 'America/Mexico_City').slice(0, 7);
}

function resolveEffectiveMonthKey(
  timezone: string,
  monthKey?: string,
  now = new Date(),
): string {
  const trimmed = monthKey?.trim();
  if (trimmed && MONTH_KEY_RE.test(trimmed)) {
    return trimmed;
  }
  return resolveCurrentMonthKey(timezone, now);
}

function resolveWhatsAppQuotaLimit(settings: SalonSettings): number {
  const envQuota = getConfiguredWhatsAppMonthlyQuota();
  if (envQuota !== undefined && envQuota >= 1) {
    return envQuota;
  }
  if (
    typeof settings.whatsappMonthlyQuota === 'number' &&
    Number.isFinite(settings.whatsappMonthlyQuota) &&
    settings.whatsappMonthlyQuota >= 1
  ) {
    return Math.floor(settings.whatsappMonthlyQuota);
  }
  return 500;
}

function buildWhatsAppUsageSummary(usage: {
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

export async function getWhatsAppTemplates(): Promise<WhatsAppTemplateConfig[]> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getWhatsAppTemplates();
  }
  const db = getSnapshot();
  const defaults = createDefaultWhatsAppTemplates();
  const byTrigger = new Map<WhatsAppTemplateTriggerKey, WhatsAppTemplateConfig>();
  for (const tpl of defaults) {
    byTrigger.set(tpl.triggerKey, tpl);
  }
  for (const tpl of db.whatsappTemplates ?? []) {
    byTrigger.set(tpl.triggerKey, tpl);
  }
  const overrides = getWhatsAppTemplateNameOverrides();
  return Array.from(byTrigger.values()).map((tpl) => ({
    ...tpl,
    templateName: overrides[tpl.triggerKey] ?? tpl.templateName,
  }));
}

export async function updateWhatsAppTemplate(
  triggerKey: WhatsAppTemplateTriggerKey,
  patch: { templateName?: string; isActive?: boolean },
): Promise<WhatsAppTemplateConfig> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateWhatsAppTemplate(triggerKey, patch);
  }
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const nowIso = new Date().toISOString();
    const spec = getOfficialWhatsAppTemplateSpec(triggerKey);
    const existingIdx = cols.whatsappTemplates.findIndex(
      (tpl) => tpl.triggerKey === triggerKey,
    );
    const existing = existingIdx >= 0 ? cols.whatsappTemplates[existingIdx] : undefined;
    const updated: WhatsAppTemplateConfig = {
      id: existing?.id ?? `watpl-${triggerKey.replace(/_/g, '-')}`,
      triggerKey,
      templateName:
        patch.templateName !== undefined
          ? sanitizeWhatsAppTemplateName(patch.templateName, triggerKey)
          : existing?.templateName ?? spec.defaultTemplateName,
      category: existing?.category ?? spec.category,
      languageCode: existing?.languageCode ?? spec.languageCode,
      isActive: patch.isActive !== undefined ? patch.isActive : existing?.isActive ?? true,
      updatedAt: nowIso,
    };
    if (existingIdx >= 0) {
      cols.whatsappTemplates[existingIdx] = updated;
    } else {
      cols.whatsappTemplates.push(updated);
    }
    return updated;
  });
}

export async function updateNotificationDeliveryByProviderId(
  providerMessageId: string,
  status: 'sent' | 'failed',
  errorMessage: string | null = null,
): Promise<boolean> {
  const cleanId = providerMessageId.trim();
  if (!cleanId) return false;
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().updateNotificationDeliveryByProviderId(
      cleanId,
      status,
      errorMessage,
    );
  }
  return withWriteLock((db) => {
    let matched = false;
    const nowIso = new Date().toISOString();
    for (const notif of db.notifications) {
      if (notif.providerMessageId === cleanId) {
        notif.status = status;
        notif.deliveryStatus = status === 'sent' ? 'sent' : 'failed';
        notif.errorMessage = errorMessage;
        if (status === 'sent' && !notif.sentAt) {
          notif.sentAt = nowIso;
        }
        matched = true;
      }
    }
    return matched;
  });
}

export async function getWhatsAppMonthlyUsage(
  monthKey?: string,
): Promise<WhatsAppMonthlyUsageSummary> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().getWhatsAppMonthlyUsage(monthKey);
  }
  const db = getSnapshot();
  const targetMonthKey = resolveEffectiveMonthKey(db.settings.timezone, monthKey);
  const quotaLimit = resolveWhatsAppQuotaLimit(db.settings);
  const existing = (db.whatsappMonthlyUsage ?? []).find(
    (u) => u.monthKey === targetMonthKey,
  );
  return buildWhatsAppUsageSummary({
    monthKey: targetMonthKey,
    sentCount: existing?.sentCount ?? 0,
    quotaLimit: existing?.quotaLimit ?? quotaLimit,
    warned80At: existing?.warned80At ?? null,
    warned100At: existing?.warned100At ?? null,
  });
}

export async function incrementWhatsAppMonthlyUsage(
  monthKey?: string,
  count = 1,
): Promise<WhatsAppMonthlyUsageSummary> {
  if (isSupabaseEnabled()) {
    return createSupabaseRepository().incrementWhatsAppMonthlyUsage(monthKey, count);
  }
  const increment = Math.max(0, Math.floor(count));
  return withWriteLock((db) => {
    const cols = ensurePhase3Collections(db);
    const now = new Date();
    const nowIso = now.toISOString();
    const targetMonthKey = resolveEffectiveMonthKey(db.settings.timezone, monthKey, now);
    const quotaLimit = resolveWhatsAppQuotaLimit(db.settings);
    let record = cols.whatsappMonthlyUsage.find((u) => u.monthKey === targetMonthKey);
    if (!record) {
      record = {
        monthKey: targetMonthKey,
        sentCount: 0,
        quotaLimit,
        warned80At: null,
        warned100At: null,
        updatedAt: nowIso,
      };
      cols.whatsappMonthlyUsage.push(record);
    }
    record.sentCount += increment;
    record.quotaLimit = quotaLimit;
    if (record.warned80At === null && record.sentCount * 100 >= quotaLimit * 80) {
      record.warned80At = nowIso;
    }
    if (record.warned100At === null && record.sentCount >= quotaLimit) {
      record.warned100At = nowIso;
    }
    record.updatedAt = nowIso;
    return buildWhatsAppUsageSummary(record);
  });
}
