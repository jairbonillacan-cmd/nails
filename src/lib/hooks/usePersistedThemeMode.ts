'use client';

import { useCallback, useSyncExternalStore } from 'react';
import {
  ADMIN_THEME_COLOR_DARK,
  ADMIN_THEME_COLOR_LIGHT,
  ADMIN_THEME_MODE_COOKIE,
} from '../theme-presets';
import type { ThemeModePreference } from '../types';

const THEME_MODE_STORAGE_KEY = 'laikona.themeMode';
const THEME_COOKIE_MAX_AGE_SECONDS = 31_536_000;

const listeners = new Set<() => void>();
let memoryOverride: ThemeModePreference | null = null;

function readThemeModeCookie(): ThemeModePreference | null {
  if (typeof document === 'undefined') return null;
  const parts = document.cookie ? document.cookie.split(';') : [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${ADMIN_THEME_MODE_COOKIE}=`)) {
      return parseThemeModePreference(trimmed.slice(ADMIN_THEME_MODE_COOKIE.length + 1));
    }
  }
  return null;
}

function writeThemeModeCookie(next: ThemeModePreference): void {
  if (typeof document === 'undefined') return;
  const secure =
    typeof window !== 'undefined' && window.location.protocol === 'https:'
      ? '; Secure'
      : '';
  document.cookie = `${ADMIN_THEME_MODE_COOKIE}=${next}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

export function parseThemeModePreference(value: unknown): ThemeModePreference | null {
  if (value === 'light' || value === 'dark' || value === 'system') {
    return value;
  }
  return null;
}

export function readStoredThemeMode(): ThemeModePreference | null {
  if (typeof window === 'undefined') return memoryOverride;
  if (memoryOverride !== null) return memoryOverride;
  try {
    const raw = window.localStorage.getItem(THEME_MODE_STORAGE_KEY);
    const parsed = parseThemeModePreference(raw);
    if (parsed) return parsed;
  } catch {
    return readThemeModeCookie();
  }
  return readThemeModeCookie();
}

export function writeStoredThemeMode(next: ThemeModePreference): void {
  memoryOverride = next;
  if (typeof window !== 'undefined') {
    writeThemeModeCookie(next);
    try {
      window.localStorage.setItem(THEME_MODE_STORAGE_KEY, next);
    } catch {
      memoryOverride = next;
    }
    if (window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/')) {
      if (next === 'dark' || next === 'light') {
        document.documentElement.dataset.theme = next;
      } else {
        delete document.documentElement.dataset.theme;
      }
      const resolvedDark =
        next === 'dark' ||
        (next === 'system' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-color-scheme: dark)').matches);
      const targetColor = resolvedDark ? ADMIN_THEME_COLOR_DARK : ADMIN_THEME_COLOR_LIGHT;
      const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]:not([media])') ??
        document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', targetColor);
      }
    }
  }
  for (const listener of listeners) {
    listener();
  }
}

export function resetThemeModeMemoryForTest(): void {
  memoryOverride = null;
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_MODE_STORAGE_KEY) {
      memoryOverride = parseThemeModePreference(event.newValue);
      callback();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(callback);
    window.removeEventListener('storage', onStorage);
  };
}

export function usePersistedThemeMode(
  fallbackMode: ThemeModePreference,
): [ThemeModePreference, (next: ThemeModePreference) => void] {
  const getSnapshot = useCallback(
    () => readStoredThemeMode() ?? fallbackMode,
    [fallbackMode],
  );
  const getServerSnapshot = useCallback(() => fallbackMode, [fallbackMode]);

  const mode = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setMode = useCallback((next: ThemeModePreference) => {
    writeStoredThemeMode(next);
  }, []);

  return [mode, setMode];
}
