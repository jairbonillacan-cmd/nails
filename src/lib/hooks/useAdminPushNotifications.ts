'use client';

import { useCallback, useEffect, useState } from 'react';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';

interface PushSubscriptionStatusPayload {
  configured: boolean;
  vapidPublicKey: string | null;
  subscribed: boolean;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export function useAdminPushNotifications() {
  const [isSupported, setIsSupported] = useState(false);
  const [isConfigured, setIsConfigured] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState<string | null>(null);
  const [permission, setPermission] = useState<NotificationPermission>('default');
  const [isBusy, setIsBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    const supported =
      typeof window !== 'undefined' &&
      'Notification' in window &&
      'serviceWorker' in navigator &&
      'PushManager' in window;
    if (!supported) return;

    let cancelled = false;

    async function loadPushState() {
      const res = await fetchJsonWithTimeout<PushSubscriptionStatusPayload>(
        '/api/admin/push-subscriptions',
      );
      if (cancelled || !res.ok) return;
      setIsSupported(true);
      setPermission(Notification.permission);
      setIsConfigured(Boolean(res.data.configured && res.data.vapidPublicKey));
      setVapidPublicKey(res.data.vapidPublicKey ?? null);

      try {
        const reg = await navigator.serviceWorker.ready;
        const browserSub = await reg.pushManager.getSubscription();
        if (!cancelled) {
          setIsSubscribed(Boolean(browserSub && res.data.subscribed));
        }
      } catch {
        if (!cancelled) {
          setIsSubscribed(Boolean(res.data.subscribed));
        }
      }
    }

    void loadPushState();
    return () => {
      cancelled = true;
    };
  }, []);

  const toggleSubscription = useCallback(async () => {
    if (!isSupported || !isConfigured || !vapidPublicKey || isBusy) return;
    setIsBusy(true);
    setStatusMessage(null);

    try {
      const reg = await navigator.serviceWorker.ready;
      if (isSubscribed) {
        const existing = await reg.pushManager.getSubscription();
        const endpoint = existing?.endpoint;
        if (existing) {
          await existing.unsubscribe();
        }
        if (endpoint) {
          await fetchJsonWithTimeout('/api/admin/push-subscriptions', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint }),
          });
        }
        setIsSubscribed(false);
        setStatusMessage('Alertas push desactivadas en este dispositivo.');
        return;
      }

      const nextPermission = await Notification.requestPermission();
      setPermission(nextPermission);
      if (nextPermission !== 'granted') {
        setStatusMessage(
          'Permiso de notificaciones bloqueado en el navegador.',
        );
        return;
      }

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
      const json = sub.toJSON();
      const p256dh = json.keys?.p256dh;
      const auth = json.keys?.auth;
      if (!sub.endpoint || !p256dh || !auth) {
        setStatusMessage('Tu navegador no devolvió llaves Push válidas.');
        return;
      }

      const saveRes = await fetchJsonWithTimeout('/api/admin/push-subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: sub.endpoint,
          keys: { p256dh, auth },
        }),
      });
      if (!saveRes.ok) {
        setStatusMessage(saveRes.error);
        return;
      }

      setIsSubscribed(true);
      setStatusMessage('Alertas push activadas para este dispositivo.');
    } catch {
      setStatusMessage('No pudimos actualizar la suscripción push.');
    } finally {
      setIsBusy(false);
    }
  }, [isBusy, isConfigured, isSubscribed, isSupported, vapidPublicKey]);

  return {
    isSupported,
    isConfigured,
    isSubscribed,
    permission,
    isBusy,
    statusMessage,
    toggleSubscription,
  };
}
