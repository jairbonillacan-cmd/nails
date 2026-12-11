'use client';

import { useCallback, useSyncExternalStore } from 'react';

const PUSH_PROMPT_DISMISSED_KEY = 'laikona.admin.pushPromptDismissed';
const listeners = new Set<() => void>();

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key === PUSH_PROMPT_DISMISSED_KEY) {
      callback();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }
  return () => {
    listeners.delete(callback);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}

function getClientSnapshot(): boolean {
  try {
    return window.localStorage.getItem(PUSH_PROMPT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function getServerSnapshot(): boolean {
  return true;
}

export function usePushPromptDismissed() {
  const isDismissed = useSyncExternalStore(
    subscribe,
    getClientSnapshot,
    getServerSnapshot,
  );

  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(PUSH_PROMPT_DISMISSED_KEY, '1');
    } catch {
      return;
    }
    for (const listener of listeners) {
      listener();
    }
  }, []);

  return { isDismissed, dismiss };
}
