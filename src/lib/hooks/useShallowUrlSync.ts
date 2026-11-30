interface ShallowUrlNavOptions {
  scroll?: boolean;
}

type FallbackUrlNav = (
  href: string,
  options?: ShallowUrlNavOptions,
) => void;

function isSamePathnameClientUrl(nextHref: string): {
  isSameRoute: boolean;
  isNoop: boolean;
} {
  if (typeof window === 'undefined') {
    return { isSameRoute: false, isNoop: false };
  }
  try {
    const resolved = new URL(nextHref, window.location.origin);
    if (resolved.origin !== window.location.origin) {
      return { isSameRoute: false, isNoop: false };
    }
    const isSameRoute = resolved.pathname === window.location.pathname;
    const targetFull = `${resolved.pathname}${resolved.search}${resolved.hash}`;
    const currentFull = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    return { isSameRoute, isNoop: targetFull === currentFull };
  } catch {
    return { isSameRoute: false, isNoop: false };
  }
}

export function shallowReplaceUrl(
  nextHref: string,
  fallbackReplace?: FallbackUrlNav,
): void {
  const { isSameRoute, isNoop } = isSamePathnameClientUrl(nextHref);
  if (isSameRoute) {
    if (!isNoop) {
      window.history.replaceState(window.history.state, '', nextHref);
    }
    return;
  }
  fallbackReplace?.(nextHref, { scroll: false });
}

export function shallowPushUrl(
  nextHref: string,
  fallbackPush?: FallbackUrlNav,
): void {
  const { isSameRoute, isNoop } = isSamePathnameClientUrl(nextHref);
  if (isSameRoute) {
    if (!isNoop) {
      window.history.pushState(window.history.state, '', nextHref);
    }
    return;
  }
  fallbackPush?.(nextHref, { scroll: false });
}
