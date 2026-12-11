'use client';

import { useCallback, useSyncExternalStore } from 'react';

interface SharedClockTicker {
  nowMs: number;
  intervalId: number | null;
  listeners: Set<() => void>;
  onVisibilityChange: () => void;
}

const sharedTickers = new Map<number, SharedClockTicker>();

function stopTickerInterval(ticker: SharedClockTicker): void {
  if (ticker.intervalId !== null) {
    window.clearInterval(ticker.intervalId);
    ticker.intervalId = null;
  }
}

function startTickerInterval(ticker: SharedClockTicker, intervalMs: number): void {
  if (ticker.intervalId !== null) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  ticker.intervalId = window.setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      stopTickerInterval(ticker);
      return;
    }
    ticker.nowMs = Date.now();
    for (const listener of ticker.listeners) {
      listener();
    }
  }, intervalMs);
}

function getOrCreateTicker(intervalMs: number): SharedClockTicker {
  let ticker = sharedTickers.get(intervalMs);
  if (ticker) return ticker;

  const created: SharedClockTicker = {
    nowMs: Date.now(),
    intervalId: null,
    listeners: new Set(),
    onVisibilityChange: () => {
      if (typeof document === 'undefined') return;
      if (document.visibilityState === 'visible') {
        created.nowMs = Date.now();
        for (const listener of created.listeners) {
          listener();
        }
        startTickerInterval(created, intervalMs);
      } else {
        stopTickerInterval(created);
      }
    },
  };
  sharedTickers.set(intervalMs, created);
  return created;
}

export function useCurrentClockTick(initialIso: string, intervalMs = 60_000): number {
  const initialMs = Date.parse(initialIso) || 0;
  const safeIntervalMs = Math.max(1_000, Math.round(intervalMs));

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window === 'undefined') return () => {};
      const ticker = getOrCreateTicker(safeIntervalMs);
      const wasEmpty = ticker.listeners.size === 0;
      ticker.listeners.add(onStoreChange);
      if (wasEmpty) {
        ticker.nowMs = Date.now();
        startTickerInterval(ticker, safeIntervalMs);
        if (typeof document !== 'undefined') {
          document.addEventListener('visibilitychange', ticker.onVisibilityChange);
        }
      }
      return () => {
        ticker.listeners.delete(onStoreChange);
        if (ticker.listeners.size === 0) {
          stopTickerInterval(ticker);
          if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', ticker.onVisibilityChange);
          }
          sharedTickers.delete(safeIntervalMs);
        }
      };
    },
    [safeIntervalMs],
  );

  const getSnapshot = useCallback(
    () => sharedTickers.get(safeIntervalMs)?.nowMs ?? initialMs,
    [initialMs, safeIntervalMs],
  );

  const getServerSnapshot = useCallback(() => initialMs, [initialMs]);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
