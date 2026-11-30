'use client';

import { useEffect, useRef } from 'react';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import {
  buildClientPortalTabUrl,
  parseClientPortalTabParam,
  type ClientPortalTab,
} from '@/lib/portal-tabs';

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
