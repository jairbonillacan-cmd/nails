import type { FunnelEventType } from './types';
import { sendBestEffortRequest } from '@/lib/http/client-fetch';

const SESSION_KEY = 'laikona_funnel_sid';

function getOrCreateFunnelSessionId(): string {
  if (typeof window === 'undefined') return '';
  try {
    const existing = window.sessionStorage.getItem(SESSION_KEY)?.trim();
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof window.crypto?.randomUUID === 'function'
        ? `fnl-${window.crypto.randomUUID()}`
        : `fnl-${Date.now().toString(36)}-${Math.floor(performance.now() * 1000).toString(36)}`;
    window.sessionStorage.setItem(SESSION_KEY, generated);
    return generated;
  } catch {
    return `fnl-${Date.now().toString(36)}`;
  }
}

export function sendFunnelEvent(
  eventType: FunnelEventType,
  slugs: { serviceSlug?: string | null; staffSlug?: string | null } = {},
): void {
  if (typeof window === 'undefined') return;
  const sessionId = getOrCreateFunnelSessionId();
  if (!sessionId) return;
  sendBestEffortRequest('/api/analytics/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId,
      eventType,
      serviceSlug: slugs.serviceSlug ?? null,
      staffSlug: slugs.staffSlug ?? null,
    }),
    keepalive: true,
  });
}
