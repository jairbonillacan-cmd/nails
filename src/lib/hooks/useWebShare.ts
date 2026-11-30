'use client';

import { useCallback, useSyncExternalStore } from 'react';

export type WebShareOutcome = 'shared' | 'aborted' | 'unsupported';

export interface WebSharePayload {
  title: string;
  text?: string;
  url: string;
}

type ShareNavigatorLike = {
  share?: (data?: ShareData) => Promise<void>;
};

const emptySubscribe = () => () => {};
const getServerSnapshot = () => false;

export function supportsWebShare(
  nav: ShareNavigatorLike | undefined = typeof navigator !== 'undefined'
    ? navigator
    : undefined,
): boolean {
  return typeof nav?.share === 'function';
}

export async function shareWithNavigator(
  payload: WebSharePayload,
  nav: ShareNavigatorLike | undefined = typeof navigator !== 'undefined'
    ? navigator
    : undefined,
): Promise<WebShareOutcome> {
  if (!supportsWebShare(nav) || typeof nav?.share !== 'function') {
    return 'unsupported';
  }
  try {
    await nav.share({
      title: payload.title,
      text: payload.text,
      url: payload.url,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'aborted';
    }
    return 'unsupported';
  }
}

export function useWebShare() {
  const canShare = useSyncExternalStore(
    emptySubscribe,
    () => supportsWebShare(),
    getServerSnapshot,
  );

  const shareUrl = useCallback(async (payload: WebSharePayload): Promise<WebShareOutcome> => {
    return shareWithNavigator(payload);
  }, []);

  return { canShare, shareUrl };
}
