'use client';

import type React from 'react';
import { useEffect, useRef } from 'react';

function tryFocusStepHeading(container: HTMLElement | null): boolean {
  if (!container) return false;
  const heading = container.querySelector('h2, h1');
  if (!(heading instanceof HTMLElement)) return false;
  if (!heading.hasAttribute('tabindex')) {
    heading.setAttribute('tabindex', '-1');
  }
  heading.focus({ preventScroll: true });
  return true;
}

export function useStepHeadingFocus<T extends string>(
  containerRef: React.RefObject<HTMLElement | null>,
  step: T,
): void {
  const previousStepRef = useRef(step);

  useEffect(() => {
    if (previousStepRef.current === step) return;
    previousStepRef.current = step;
    if (typeof window === 'undefined') return;

    let observer: MutationObserver | null = null;
    const rafId = window.requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      if (tryFocusStepHeading(container)) return;
      if (typeof MutationObserver === 'undefined') return;
      observer = new MutationObserver(() => {
        if (tryFocusStepHeading(containerRef.current)) {
          observer?.disconnect();
          observer = null;
        }
      });
      observer.observe(container, { childList: true, subtree: true });
    });

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [containerRef, step]);
}
