import { Resend } from 'resend';
import { getConfiguredRetentionNoticeEmail } from '../env';
import { logError, logWarn } from '../logger';
import { getRepository, recordAuditEvent } from '../repositories/db';

type OpsAlertSource =
  | 'cron:reminders'
  | 'cron:retention'
  | 'webhook:mercadopago'
  | 'webhook:whatsapp'
  | 'webhook:google-calendar';

export interface OpsFailureInput {
  source: OpsAlertSource;
  summary: string;
  httpStatus?: number;
  error?: unknown;
  details?: Record<string, string | number | boolean | null | undefined>;
}

export interface OpsAlertReportResult {
  audited: boolean;
  throttled: boolean;
  webhookSent: boolean;
  emailSent: boolean;
}

const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
const WEBHOOK_TIMEOUT_MS = 4_000;
const MAX_COOLDOWN_KEYS = 64;
const lastAlertSentBySource = new Map<string, number>();

const PRIVATE_OR_LOCAL_HOST_RE =
  /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[::1\]|::1$|172\.(1[6-9]|2\d|3[01])\.)/i;

export function parseSafeOpsWebhookUrl(raw: string | undefined | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || PRIVATE_OR_LOCAL_HOST_RE.test(host) || host.endsWith('.local') || host.endsWith('.internal')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function resetOpsAlertCooldownsForTest(): void {
  lastAlertSentBySource.clear();
}

function summarizeErrorMessage(error: unknown): string | null {
  if (!error) return null;
  if (error instanceof Error) {
    return error.message.slice(0, 220);
  }
  if (typeof error === 'string') {
    return error.slice(0, 220);
  }
  return null;
}

function sanitizeDetails(
  details?: Record<string, string | number | boolean | null | undefined>,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  if (!details) return out;
  for (const [key, value] of Object.entries(details)) {
    if (value === undefined) continue;
    if (typeof value === 'string') {
      out[key] = value.slice(0, 180);
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      out[key] = value;
    }
  }
  return out;
}

function claimAlertCooldownWindow(key: string, nowMs: number): boolean {
  const prev = lastAlertSentBySource.get(key);
  if (prev !== undefined && nowMs - prev < ALERT_COOLDOWN_MS) {
    return false;
  }
  if (lastAlertSentBySource.size >= MAX_COOLDOWN_KEYS) {
    const oldestKey = lastAlertSentBySource.keys().next().value;
    if (oldestKey) lastAlertSentBySource.delete(oldestKey);
  }
  lastAlertSentBySource.set(key, nowMs);
  return true;
}

async function resolveOpsAlertEmail(): Promise<string | null> {
  const explicit = process.env.OPS_ALERT_EMAIL?.trim();
  if (explicit && explicit.includes('@')) return explicit;
  const retentionEnv = getConfiguredRetentionNoticeEmail();
  if (retentionEnv && retentionEnv.includes('@')) return retentionEnv;
  try {
    const settings = await getRepository().getSalonSettings();
    const candidate =
      settings.retentionNoticeEmail?.trim() || settings.contactEmail?.trim() || '';
    return candidate.includes('@') ? candidate : null;
  } catch {
    return null;
  }
}

export async function reportOperationalFailure(
  input: OpsFailureInput,
): Promise<OpsAlertReportResult> {
  const nowMs = Date.now();
  const occurredAt = new Date(nowMs).toISOString();
  const errorSnippet = summarizeErrorMessage(input.error);
  const safeDetails = sanitizeDetails({
    ...input.details,
    ...(typeof input.httpStatus === 'number' ? { httpStatus: input.httpStatus } : {}),
    ...(errorSnippet ? { errorMessage: errorSnippet } : {}),
  });

  logError('ops_alert_failure', {
    source: input.source,
    summary: input.summary,
    ...safeDetails,
  });

  let audited = false;
  try {
    await recordAuditEvent({
      actor: {
        id: 'system-ops',
        email: 'ops@laikona.internal',
        role: 'owner',
      },
      action: 'ops_alert_failed',
      entityType: 'ops_alert',
      entityId: input.source,
      metadata: {
        summary: input.summary.slice(0, 180),
        ...safeDetails,
      },
    });
    audited = true;
  } catch (auditErr) {
    logWarn('ops_alert_audit_write_failed', {
      source: input.source,
      error: auditErr,
    });
  }

  const cooldownKey = `${input.source}:${input.httpStatus ?? 'err'}`;
  if (!claimAlertCooldownWindow(cooldownKey, nowMs)) {
    return { audited, throttled: true, webhookSent: false, emailSent: false };
  }

  const textLines = [
    `[LAIKONA OPS] Fallo en ${input.source}`,
    `Resumen: ${input.summary}`,
    typeof input.httpStatus === 'number' ? `HTTP: ${input.httpStatus}` : null,
    errorSnippet ? `Detalle: ${errorSnippet}` : null,
    `Fecha UTC: ${occurredAt}`,
  ].filter((line): line is string => Boolean(line));
  const plainText = textLines.join('\n');

  let webhookSent = false;
  const webhookUrl = parseSafeOpsWebhookUrl(process.env.OPS_ALERT_WEBHOOK_URL);
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: plainText,
          content: plainText,
          source: input.source,
          severity: 'error',
          summary: input.summary,
          details: safeDetails,
          occurredAt,
        }),
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      });
      webhookSent = res.ok;
      if (!res.ok) {
        logWarn('ops_alert_webhook_non_2xx', {
          source: input.source,
          status: res.status,
        });
      }
    } catch (webhookErr) {
      logWarn('ops_alert_webhook_failed', {
        source: input.source,
        error: webhookErr,
      });
    }
  }

  let emailSent = false;
  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  if (resendApiKey && !webhookSent) {
    const to = await resolveOpsAlertEmail();
    if (to) {
      try {
        const resend = new Resend(resendApiKey);
        const from =
          process.env.RESEND_FROM_EMAIL?.trim() || 'Laikona Ops <onboarding@resend.dev>';
        const { error } = await resend.emails.send({
          from,
          to,
          subject: `[Alerta LAIKONA] Fallo en ${input.source}`,
          text: plainText,
        });
        emailSent = !error;
        if (error) {
          logWarn('ops_alert_email_failed', {
            source: input.source,
            error: error.message,
          });
        }
      } catch (emailErr) {
        logWarn('ops_alert_email_exception', {
          source: input.source,
          error: emailErr,
        });
      }
    }
  }

  return { audited, throttled: false, webhookSent, emailSent };
}
