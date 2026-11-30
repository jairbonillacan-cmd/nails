'use client';

import { useEffect, useRef } from 'react';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';

export type ClientPortalTab = 'upcoming' | 'history' | 'rewards' | 'profile';

const TAB_TO_QUERY: Readonly<Record<ClientPortalTab, string>> = {
  upcoming: '',
  history: 'historial',
  rewards: 'paquetes',
  profile: 'datos',
};

const QUERY_TO_TAB: Readonly<Record<string, ClientPortalTab>> = {
  upcoming: 'upcoming',
  proximas: 'upcoming',
  history: 'history',
  historial: 'history',
  rewards: 'rewards',
  paquetes: 'rewards',
  sellos: 'rewards',
  profile: 'profile',
  datos: 'profile',
};

export function parseClientPortalTabParam(raw: string | null | undefined): ClientPortalTab {
  if (!raw) return 'upcoming';
  const normalized = raw.trim().toLowerCase();
  return QUERY_TO_TAB[normalized] ?? 'upcoming';
}

function buildClientPortalTabUrl(pathname: string, search: string, tab: ClientPortalTab): string {
  const params = new URLSearchParams(search);
  const slug = TAB_TO_QUERY[tab];
  if (slug) {
    params.set('tab', slug);
  } else {
    params.delete('tab');
  }
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}`;
}

export function useClientPortalTabSync(
  enabled: boolean,
  activeTab: ClientPortalTab,
  onExternalTabChange: (tab: ClientPortalTab) => void,
): void {
  const callbackRef = useRef(onExternalTabChange);

  useEffect(() => {
    callbackRef.current = onExternalTabChange;
  }, [onExternalTabChange]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const nextUrl = buildClientPortalTabUrl(window.location.pathname, window.location.search, activeTab);
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (nextUrl !== currentUrl) {
      shallowReplaceUrl(nextUrl);
    }
  }, [enabled, activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      callbackRef.current(parseClientPortalTabParam(params.get('tab')));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);
}
