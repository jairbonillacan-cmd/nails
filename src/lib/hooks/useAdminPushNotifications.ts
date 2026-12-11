'use client';

import { useCallback, useEffect, useState } from 'react';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';

interface PushSubscriptionStatusPayload {
  configured: boolean;
  vapidPublicKey: string | null;
  subscribed: boolean;
}

interface PushClientSnapshot {
  isSupported: boolean;
  isConfigured: boolean;
  isSubscribed: boolean;
  vapidPublicKey: string | null;
  permission: NotificationPermission;
  isBusy: boolean;
  statusMessage: string | null;
  loaded: boolean;
}

const INITIAL_SNAPSHOT: PushClientSnapshot = {
  isSupported: false,
  isConfigured: false,
  isSubscribed: false,
  vapidPublicKey: null,
  permission: 'default',
  isBusy: false,
  statusMessage: null,
  loaded: false,
};

let sharedSnapshot: PushClientSnapshot = INITIAL_SNAPSHOT;
let isInitialFetchRunning = false;
const listeners = new Set<() => void>();

function emitSnapshot(patch: Partial<PushClientSnapshot>): void {
  sharedSnapshot = { ...sharedSnapshot, ...patch };
  for (const listener of listeners) {
    listener();
  }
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

async function ensurePushStateLoaded(): Promise<void> {
  if (sharedSnapshot.loaded || isInitialFetchRunning) return;
  const supported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;
  if (!supported) {
    emitSnapshot({ isSupported: false, loaded: true });
    return;
  }

  isInitialFetchRunning = true;
  try {
    const res = await fetchJsonWithTimeout<PushSubscriptionStatusPayload>(
      '/api/admin/push-subscriptions',
    );
    if (!res.ok) {
      emitSnapshot({ loaded: true });
      return;
    }

    let subscribed = Boolean(res.data.subscribed);
    try {
      const reg = await navigator.serviceWorker.ready;
      const browserSub = await reg.pushManager.getSubscription();
      subscribed = Boolean(browserSub && res.data.subscribed);
    } catch {
      subscribed = Boolean(res.data.subscribed);
    }

    emitSnapshot({
      isSupported: true,
      permission: Notification.permission,
      isConfigured: Boolean(res.data.configured && res.data.vapidPublicKey),
      vapidPublicKey: res.data.vapidPublicKey ?? null,
      isSubscribed: subscribed,
      loaded: true,
    });
  } finally {
    isInitialFetchRunning = false;
  }
}

export function useAdminPushNotifications() {
  const [snapshot, setSnapshot] = useState<PushClientSnapshot>(sharedSnapshot);

  useEffect(() => {
    const sync = () => setSnapshot(sharedSnapshot);
    listeners.add(sync);
    sync();
    void ensurePushStateLoaded();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const toggleSubscription = useCallback(async () => {
    const current = sharedSnapshot;
    if (!current.isSupported || !current.isConfigured || !current.vapidPublicKey || current.isBusy) {
      return;
    }
    emitSnapshot({ isBusy: true, statusMessage: null });

    try {
      const reg = await navigator.serviceWorker.ready;
      if (current.isSubscribed) {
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
        emitSnapshot({
          isSubscribed: false,
          statusMessage: 'Alertas push desactivadas en este dispositivo.',
        });
        return;
      }

      const nextPermission = await Notification.requestPermission();
      emitSnapshot({ permission: nextPermission });
      if (nextPermission !== 'granted') {
        emitSnapshot({
          statusMessage: 'Permiso de notificaciones bloqueado en el navegador.',
        });
        return;
      }

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(current.vapidPublicKey),
      });
      const json = sub.toJSON();
      const p256dh = json.keys?.p256dh;
      const auth = json.keys?.auth;
      if (!sub.endpoint || !p256dh || !auth) {
        emitSnapshot({ statusMessage: 'Tu navegador no devolvió llaves Push válidas.' });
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
        emitSnapshot({ statusMessage: saveRes.error });
        return;
      }

      emitSnapshot({
        isSubscribed: true,
        statusMessage: 'Alertas push activadas para este dispositivo.',
      });
    } catch {
      emitSnapshot({ statusMessage: 'No pudimos actualizar la suscripción push.' });
    } finally {
      emitSnapshot({ isBusy: false });
    }
  }, []);

  return {
    isSupported: snapshot.isSupported,
    isConfigured: snapshot.isConfigured,
    isSubscribed: snapshot.isSubscribed,
    permission: snapshot.permission,
    isBusy: snapshot.isBusy,
    statusMessage: snapshot.statusMessage,
    toggleSubscription,
  };
}
