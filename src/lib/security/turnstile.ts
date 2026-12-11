export interface TurnstileVerifyParams {
  token: string | null | undefined;
  remoteIp?: string | null;
  expectedAction: string;
  requestHostname?: string | null;
}

export type TurnstileVerifyResult =
  | { ok: true; skipped?: boolean }
  | { ok: false; code: string; error: string };

interface TurnstileSiteverifyResponse {
  success?: boolean;
  action?: string;
  hostname?: string;
  'error-codes'?: string[];
}

function getAllowedHostnames(requestHostname?: string | null): Set<string> {
  const hosts = new Set<string>();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (appUrl) {
    try {
      hosts.add(new URL(appUrl).hostname.toLowerCase());
    } catch {
      hosts.add('laikona.devand.net');
    }
  }
  const cleanReqHost =
    process.env.NODE_ENV !== 'production'
      ? requestHostname?.trim().toLowerCase().split(':')[0]
      : '';
  if (cleanReqHost) {
    hosts.add(cleanReqHost);
  }
  if (process.env.NODE_ENV !== 'production') {
    hosts.add('localhost');
    hosts.add('127.0.0.1');
  }
  return hosts;
}

export async function verifyTurnstileToken(
  params: TurnstileVerifyParams,
): Promise<TurnstileVerifyResult> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    return { ok: true, skipped: true };
  }

  const token = params.token?.trim() ?? '';
  if (!token) {
    return {
      ok: false,
      code: 'TURNSTILE_REQUIRED',
      error: 'Completa la verificación de seguridad antes de continuar.',
    };
  }

  try {
    const payload: Record<string, string> = {
      secret,
      response: token,
    };
    const ip = params.remoteIp?.trim();
    if (ip && ip !== 'unknown') {
      payload.remoteip = ip;
    }

    const res = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (!res.ok) {
      return {
        ok: false,
        code: 'TURNSTILE_UNAVAILABLE',
        error: 'No se pudo validar la verificación de seguridad. Intenta de nuevo.',
      };
    }

    const data = (await res.json()) as TurnstileSiteverifyResponse;
    if (!data.success) {
      return {
        ok: false,
        code: 'TURNSTILE_FAILED',
        error: 'La verificación de seguridad expiró. Vuelve a intentarlo.',
      };
    }

    if (params.expectedAction && data.action !== params.expectedAction) {
      return {
        ok: false,
        code: 'TURNSTILE_ACTION_MISMATCH',
        error: 'La verificación de seguridad no coincide con esta acción.',
      };
    }

    const responseHost = data.hostname?.trim().toLowerCase();
    const allowedHosts = getAllowedHostnames(params.requestHostname);
    if (responseHost && allowedHosts.size > 0 && !allowedHosts.has(responseHost)) {
      return {
        ok: false,
        code: 'TURNSTILE_HOST_MISMATCH',
        error: 'El dominio de la verificación de seguridad no es válido.',
      };
    }

    return { ok: true };
  } catch {
    return {
      ok: false,
      code: 'TURNSTILE_TIMEOUT',
      error: 'La verificación de seguridad tardó demasiado. Intenta de nuevo.',
    };
  }
}
