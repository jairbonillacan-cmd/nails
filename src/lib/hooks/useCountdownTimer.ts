'use client';

import { useEffect, useRef, useState } from 'react';

interface ClockState {
  expiresAtMs: number | null;
  nowMs: number;
}

export function useCountdownTimer(
  expiresAtMs: number | null,
  onExpire?: () => void,
): number {
  const [clock, setClock] = useState<ClockState | null>(null);
  const onExpireRef = useRef(onExpire);
  const expiredForRef = useRef<number | null>(null);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    if (!expiresAtMs) return;
    let id = 0;
    const tick = () => {
      const current = Date.now();
      setClock({ expiresAtMs, nowMs: current });
      if (current >= expiresAtMs && expiredForRef.current !== expiresAtMs) {
        expiredForRef.current = expiresAtMs;
        window.clearInterval(id);
        onExpireRef.current?.();
      }
    };
    id = window.setInterval(tick, 1000);
    tick();
    return () => {
      window.clearInterval(id);
    };
  }, [expiresAtMs]);

  if (!expiresAtMs || !clock || clock.expiresAtMs !== expiresAtMs) return 0;
  return Math.max(0, Math.ceil((expiresAtMs - clock.nowMs) / 1000));
}

export function useHoldExpirationWatcher(
  expiresAtMs: number | null,
  onExpire: () => void,
): void {
  const onExpireRef = useRef(onExpire);
  const expiredForRef = useRef<number | null>(null);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    if (!expiresAtMs) return;
    const fire = () => {
      if (Date.now() < expiresAtMs) return;
      if (expiredForRef.current === expiresAtMs) return;
      expiredForRef.current = expiresAtMs;
      onExpireRef.current();
    };
    const remainingMs = expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      const id = window.setTimeout(fire, 0);
      return () => window.clearTimeout(id);
    }
    const id = window.setTimeout(fire, remainingMs + 50);
    const onVisible = () => {
      if (document.visibilityState === 'visible') fire();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [expiresAtMs]);
}

export function useHoldPromptGate(
  expiresAtMs: number | null,
  thresholdSec: number,
): boolean {
  const [triggeredFor, setTriggeredFor] = useState<number | null>(null);

  useEffect(() => {
    if (!expiresAtMs) return;
    const triggerAtMs = expiresAtMs - thresholdSec * 1000;
    const delayMs = Math.max(0, triggerAtMs - Date.now());
    const id = window.setTimeout(() => {
      if (Date.now() < expiresAtMs) {
        setTriggeredFor(expiresAtMs);
      }
    }, delayMs);
    return () => {
      window.clearTimeout(id);
    };
  }, [expiresAtMs, thresholdSec]);

  return expiresAtMs !== null && triggeredFor === expiresAtMs;
}

export function useHoldMilestoneAnnouncement(
  expiresAtMs: number | null,
  slotHoldMinutes: number,
): string {
  const [announcement, setAnnouncement] = useState<{
    expiresAtMs: number;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!expiresAtMs) return;
    const timers: number[] = [];
    const schedule = (delayMs: number, message: string) => {
      if (delayMs < 0) return;
      timers.push(
        window.setTimeout(() => {
          setAnnouncement({ expiresAtMs, message });
        }, delayMs),
      );
    };
    const now = Date.now();
    schedule(
      0,
      `Horario apartado por ${slotHoldMinutes || 5} minutos mientras terminas.`,
    );
    schedule(
      expiresAtMs - 60_000 - now,
      'Te queda 1 minuto para terminar tu reserva.',
    );
    schedule(
      expiresAtMs - 30_000 - now,
      'Te quedan 30 segundos para terminar tu reserva.',
    );
    schedule(expiresAtMs - 10_000 - now, 'Te quedan 10 segundos de apartado.');
    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
    };
  }, [expiresAtMs, slotHoldMinutes]);

  if (!expiresAtMs || announcement?.expiresAtMs !== expiresAtMs) return '';
  return announcement.message;
}
