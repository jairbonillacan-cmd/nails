'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { SIDEBAR_COLLAPSED_COOKIE } from '@/lib/theme-presets';

const STORAGE_KEY = 'laikona.admin.sidebarCollapsed';
const COOKIE_MAX_AGE_SECONDS = 31_536_000;
const listeners = new Set<() => void>();
let memoryFallback: boolean | null = null;

function readCollapsedCookie(): boolean | null {
  if (typeof document === 'undefined') return null;
  const parts = document.cookie ? document.cookie.split(';') : [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${SIDEBAR_COLLAPSED_COOKIE}=`)) {
      return trimmed.slice(SIDEBAR_COLLAPSED_COOKIE.length + 1) === '1';
    }
  }
  return null;
}

function writeCollapsedCookie(collapsed: boolean): void {
  if (typeof document === 'undefined') return;
  const secure =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? '; Secure'
      : '';
  document.cookie = `${SIDEBAR_COLLAPSED_COOKIE}=${collapsed ? '1' : '0'}; Path=/admin; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) callback();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(callback);
    window.removeEventListener('storage', onStorage);
  };
}

function getClientSnapshot(initialCollapsed: boolean): boolean {
  if (memoryFallback !== null) return memoryFallback;
  const fromCookie = readCollapsedCookie();
  if (fromCookie !== null) return fromCookie;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === '1' || raw === '0') {
      const next = raw === '1';
      writeCollapsedCookie(next);
      return next;
    }
  } catch {
    return initialCollapsed;
  }
  return initialCollapsed;
}

export function useSidebarCollapsed(
  initialCollapsed = false,
): [boolean, () => void] {
  const getSnapshot = useCallback(
    () => getClientSnapshot(initialCollapsed),
    [initialCollapsed],
  );
  const getServerSnapshot = useCallback(() => initialCollapsed, [initialCollapsed]);
  const collapsed = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const toggle = useCallback(() => {
    const next = !getClientSnapshot(initialCollapsed);
    memoryFallback = next;
    writeCollapsedCookie(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
    } catch {
      memoryFallback = next;
    }
    for (const listener of listeners) {
      listener();
    }
  }, [initialCollapsed]);

  return [collapsed, toggle];
}
