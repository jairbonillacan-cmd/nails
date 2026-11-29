'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      theme?: 'auto' | 'light' | 'dark';
      callback: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ): string;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export function useTurnstileChallenge(params: {
  siteKey: string | null | undefined;
  action: string;
  isActive?: boolean;
}) {
  const cleanSiteKey = params.siteKey?.trim() || null;
  const active = params.isActive !== false && Boolean(cleanSiteKey);
  const containerRef = useRef<HTMLElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [token, setToken] = useState<string | null>(null);

  const reset = useCallback(() => {
    setToken(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        return;
      }
    }
  }, []);

  useEffect(() => {
    if (!active || !cleanSiteKey) {
      return;
    }

    let cancelled = false;

    const mountWidget = () => {
      if (cancelled || !containerRef.current || !window.turnstile || !cleanSiteKey) {
        return;
      }
      if (widgetIdRef.current) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          widgetIdRef.current = null;
        }
      }
      widgetIdRef.current = window.turnstile.render(containerRef.current, {
        sitekey: cleanSiteKey,
        action: params.action,
        theme: 'auto',
        callback: (nextToken) => {
          if (!cancelled) setToken(nextToken);
        },
        'expired-callback': () => {
          if (!cancelled) setToken(null);
        },
        'error-callback': () => {
          if (!cancelled) setToken(null);
        },
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
      );
      if (existingScript) {
        existingScript.addEventListener('load', mountWidget, { once: true });
      } else {
        const script = document.createElement('script');
        script.src = TURNSTILE_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        script.addEventListener('load', mountWidget, { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          widgetIdRef.current = null;
        }
      }
      widgetIdRef.current = null;
    };
  }, [active, cleanSiteKey, params.action]);

  return {
    isEnabled: Boolean(cleanSiteKey),
    containerRef,
    token: active ? token : null,
    reset,
  };
}
