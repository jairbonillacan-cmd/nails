'use client';

import { useCallback, useSyncExternalStore } from 'react';
import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  parseAnalyticsConsent,
  type AnalyticsConsentChoice,
  type AnalyticsConsentState,
} from '../analytics-consent';

const listeners = new Set<() => void>();
let memoryChoice: AnalyticsConsentChoice | null = null;

function readAnalyticsConsent(): AnalyticsConsentState {
  if (typeof window === 'undefined') return 'unknown';
  try {
    return (
      parseAnalyticsConsent(window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY)) ??
      memoryChoice ??
      'unset'
    );
  } catch {
    return memoryChoice ?? 'unset';
  }
}

function writeAnalyticsConsent(choice: AnalyticsConsentChoice): void {
  memoryChoice = choice;
  try {
    window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, choice);
  } catch {
    memoryChoice = choice;
  }
  for (const listener of listeners) listener();
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback);
  const onStorage = (event: StorageEvent) => {
    if (event.key === ANALYTICS_CONSENT_STORAGE_KEY) callback();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(callback);
    window.removeEventListener('storage', onStorage);
  };
}

function getServerSnapshot(): AnalyticsConsentState {
  return 'unknown';
}

export function useAnalyticsConsent(): [
  AnalyticsConsentState,
  (choice: AnalyticsConsentChoice) => void,
] {
  const state = useSyncExternalStore(subscribe, readAnalyticsConsent, getServerSnapshot);
  const setChoice = useCallback((choice: AnalyticsConsentChoice) => {
    writeAnalyticsConsent(choice);
  }, []);
  return [state, setChoice];
}
