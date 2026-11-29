import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyTurnstileToken } from './turnstile';

describe('Cloudflare Turnstile siteverify', () => {
  const prevSecret = process.env.TURNSTILE_SECRET_KEY;
  const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;

  afterEach(() => {
    vi.unstubAllGlobals();
    if (prevSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = prevSecret;
    if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
  });

  it('skips cleanly when TURNSTILE_SECRET_KEY is not configured', async () => {
    delete process.env.TURNSTILE_SECRET_KEY;
    const res = await verifyTurnstileToken({
      token: null,
      expectedAction: 'create_booking',
    });
    expect(res).toEqual({ ok: true, skipped: true });
  });

  it('enforces fail-closed check, action match, and hostname match when configured', async () => {
    process.env.TURNSTILE_SECRET_KEY = 'secret-test-key';
    process.env.NEXT_PUBLIC_APP_URL = 'https://laikona.devand.net';

    const missing = await verifyTurnstileToken({
      token: '',
      expectedAction: 'create_booking',
    });
    expect(missing.ok).toBe(false);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            action: 'wrong_action',
            hostname: 'laikona.devand.net',
          }),
          { status: 200 },
        ),
      ),
    );
    const wrongAction = await verifyTurnstileToken({
      token: 'tok-123',
      expectedAction: 'create_booking',
    });
    expect(wrongAction.ok).toBe(false);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            action: 'create_booking',
            hostname: 'evil.example',
          }),
          { status: 200 },
        ),
      ),
    );
    const wrongHost = await verifyTurnstileToken({
      token: 'tok-123',
      expectedAction: 'create_booking',
    });
    expect(wrongHost.ok).toBe(false);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            action: 'create_booking',
            hostname: 'laikona.devand.net',
          }),
          { status: 200 },
        ),
      ),
    );
    const valid = await verifyTurnstileToken({
      token: 'tok-123',
      remoteIp: '203.0.113.10',
      expectedAction: 'create_booking',
      requestHostname: 'laikona.devand.net',
    });
    expect(valid).toEqual({ ok: true });
  });
});
