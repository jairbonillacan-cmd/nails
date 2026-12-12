import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseSafeOpsWebhookUrl,
  reportOperationalFailure,
  resetOpsAlertCooldownsForTest,
} from './ops-alerts';

const originalWebhookUrl = process.env.OPS_ALERT_WEBHOOK_URL;
const originalResendKey = process.env.RESEND_API_KEY;

describe('Production Ops Failure Alerting', () => {
  beforeEach(() => {
    resetOpsAlertCooldownsForTest();
    delete process.env.OPS_ALERT_WEBHOOK_URL;
    delete process.env.RESEND_API_KEY;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalWebhookUrl !== undefined) {
      process.env.OPS_ALERT_WEBHOOK_URL = originalWebhookUrl;
    } else {
      delete process.env.OPS_ALERT_WEBHOOK_URL;
    }
    if (originalResendKey !== undefined) {
      process.env.RESEND_API_KEY = originalResendKey;
    } else {
      delete process.env.RESEND_API_KEY;
    }
  });

  it('rejects non-HTTPS, localhost, and private-network webhook URLs to prevent SSRF', () => {
    expect(parseSafeOpsWebhookUrl('https://hooks.slack.com/services/T00/B00/XXX')).toBe(
      'https://hooks.slack.com/services/T00/B00/XXX',
    );
    expect(parseSafeOpsWebhookUrl('http://hooks.slack.com/services/T00/B00/XXX')).toBeNull();
    expect(parseSafeOpsWebhookUrl('https://127.0.0.1/hook')).toBeNull();
    expect(parseSafeOpsWebhookUrl('https://localhost:8080/hook')).toBeNull();
    expect(parseSafeOpsWebhookUrl('https://169.254.169.254/latest/meta-data')).toBeNull();
    expect(parseSafeOpsWebhookUrl('https://10.0.0.1/hook')).toBeNull();
    expect(parseSafeOpsWebhookUrl('https://192.168.1.2/hook')).toBeNull();
    expect(parseSafeOpsWebhookUrl('https://user:pass@hooks.slack.com/x')).toBeNull();
  });

  it('posts to OPS_ALERT_WEBHOOK_URL, records audit log, and throttles repeat failures', async () => {
    process.env.OPS_ALERT_WEBHOOK_URL = 'https://hooks.example.com/laikona-ops';
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const first = await reportOperationalFailure({
      source: 'cron:reminders',
      summary: 'Error procesando recordatorios',
      httpStatus: 500,
      error: new Error('Supabase timeout'),
    });

    expect(first.audited).toBe(true);
    expect(first.throttled).toBe(false);
    expect(first.webhookSent).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const second = await reportOperationalFailure({
      source: 'cron:reminders',
      summary: 'Error procesando recordatorios',
      httpStatus: 500,
      error: new Error('Supabase timeout'),
    });

    expect(second.audited).toBe(true);
    expect(second.throttled).toBe(true);
    expect(second.webhookSent).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
