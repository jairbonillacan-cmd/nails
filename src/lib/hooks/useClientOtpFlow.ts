'use client';

import { useEffect, useRef, useState } from 'react';
import { ClientPortalOtpResponseSchema, type ClientPortalOtpResponse } from '@/lib/contracts';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';

type OtpStep = 'phone' | 'code';
type OtpChannel = NonNullable<ClientPortalOtpResponse['channel']>;

type RequestOtpResult =
  | { ok: true; channel: OtpChannel; phoneE164: string }
  | { ok: false };

type OtpCredentialRequestOptions = CredentialRequestOptions & {
  otp: { transport: string[] };
};

const OTP_ENDPOINT = '/api/client-portal/otp';

async function postOtp(
  body: Record<string, string>,
): Promise<{ ok: boolean; status: number; data: ClientPortalOtpResponse; error?: string }> {
  const res = await fetchJsonWithTimeout<unknown>(OTP_ENDPOINT, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const parsed = ClientPortalOtpResponseSchema.safeParse(res.data ?? {});
  const data = parsed.success ? parsed.data : {};
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      data,
      error: res.status === 429 ? res.error : (data.error || res.error),
    };
  }
  return { ok: data.ok === true, status: res.status, data };
}

function sanitizeOtpCode(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

export function useClientOtpFlow(
  initialPhone: string,
  options?: {
    turnstileToken?: string | null;
    onResetTurnstile?: () => void;
  },
) {
  const [step, setStep] = useState<OtpStep>('phone');
  const [phone, setPhone] = useState(initialPhone);
  const [sentToPhone, setSentToPhone] = useState('');
  const [code, setCode] = useState('');
  const [webOtpAttempt, setWebOtpAttempt] = useState(0);
  const latestCodeRef = useRef('');
  const codeFormRef = useRef<HTMLFormElement | null>(null);
  const webOtpAbortRef = useRef<AbortController | null>(null);
  const [channel, setChannel] = useState<OtpChannel>('whatsapp');
  const [demoCode, setDemoCode] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const busyLockRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (
      step !== 'code' ||
      webOtpAttempt < 1 ||
      typeof window === 'undefined' ||
      !('OTPCredential' in window) ||
      typeof navigator === 'undefined' ||
      !navigator.credentials ||
      typeof navigator.credentials.get !== 'function'
    ) {
      return;
    }

    const controller = new AbortController();
    webOtpAbortRef.current?.abort();
    webOtpAbortRef.current = controller;
    const requestOptions: OtpCredentialRequestOptions = {
      otp: { transport: ['sms'] },
      signal: controller.signal,
    };

    navigator.credentials
      .get(requestOptions)
      .then((credential) => {
        if (controller.signal.aborted) return;
        const rawCode =
          typeof credential === 'object' &&
          credential !== null &&
          'code' in credential &&
          typeof credential.code === 'string'
            ? credential.code
            : '';
        const digits = sanitizeOtpCode(rawCode);
        if (digits.length === 6) {
          latestCodeRef.current = digits;
          setCode(digits);
          setError(null);
          queueMicrotask(() => {
            codeFormRef.current?.requestSubmit();
          });
        }
      })
      .catch(() => {});

    return () => {
      controller.abort();
      if (webOtpAbortRef.current === controller) {
        webOtpAbortRef.current = null;
      }
    };
  }, [step, webOtpAttempt]);

  const requestCode = async (): Promise<RequestOtpResult> => {
    if (busyLockRef.current || isBusy) return { ok: false };
    webOtpAbortRef.current?.abort();
    webOtpAbortRef.current = null;
    setError(null);
    if (phone.replace(/\D/g, '').length < 10) {
      setError('Escribe tu WhatsApp a 10 dígitos.');
      return { ok: false };
    }
    busyLockRef.current = true;
    setIsBusy(true);
    try {
      const cleanToken = options?.turnstileToken?.trim();
      const res = await postOtp({
        action: 'request',
        phone,
        ...(cleanToken ? { turnstileToken: cleanToken } : {}),
      });
      if (!res.ok) {
        options?.onResetTurnstile?.();
        setError(res.error || res.data.error || 'No pudimos mandar tu código. Intenta de nuevo.');
        return { ok: false };
      }
      const nextPhone = res.data.phoneE164 || phone;
      const nextChannel = res.data.channel ?? 'whatsapp';
      setSentToPhone(nextPhone);
      setChannel(nextChannel);
      setDemoCode(res.data.demoCode ?? null);
      latestCodeRef.current = '';
      setCode('');
      setStep('code');
      setWebOtpAttempt((prev) => prev + 1);
      return { ok: true, channel: nextChannel, phoneE164: nextPhone };
    } finally {
      busyLockRef.current = false;
      setIsBusy(false);
    }
  };

  const verifyCode = async (codeOverride?: string): Promise<boolean> => {
    if (busyLockRef.current || isBusy) return false;
    webOtpAbortRef.current?.abort();
    webOtpAbortRef.current = null;
    setError(null);
    const targetCode = sanitizeOtpCode(codeOverride ?? latestCodeRef.current);
    if (targetCode.length !== 6) {
      setError('Escribe los 6 dígitos de tu código.');
      return false;
    }
    busyLockRef.current = true;
    setIsBusy(true);
    try {
      const res = await postOtp({
        action: 'verify',
        phone: sentToPhone || phone,
        code: targetCode,
      });
      if (!res.ok) {
        const remaining =
          typeof res.data.attemptsRemaining === 'number' && res.data.attemptsRemaining > 0
            ? res.data.attemptsRemaining === 1
              ? ' Te queda 1 intento.'
              : ` Te quedan ${res.data.attemptsRemaining} intentos.`
            : '';
        setError(`${res.error || res.data.error || 'Código incorrecto.'}${remaining}`);
        return false;
      }
      setDemoCode(null);
      return true;
    } finally {
      busyLockRef.current = false;
      setIsBusy(false);
    }
  };

  return {
    step,
    phone,
    sentToPhone,
    code,
    codeFormRef,
    channel,
    demoCode,
    isBusy,
    error,
    setPhone: (value: string) => {
      setPhone(value);
      setError(null);
    },
    setCode: (value: string) => {
      const next = sanitizeOtpCode(value);
      latestCodeRef.current = next;
      setCode(next);
      setError(null);
    },
    clearError: () => setError(null),
    fillDemoCode: () => {
      if (demoCode) {
        const next = sanitizeOtpCode(demoCode);
        latestCodeRef.current = next;
        setCode(next);
        setError(null);
      }
    },
    changePhone: () => {
      setStep('phone');
      setDemoCode(null);
      latestCodeRef.current = '';
      setCode('');
      setError(null);
    },
    requestCode,
    verifyCode,
  };
}
