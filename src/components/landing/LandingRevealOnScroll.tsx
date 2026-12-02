'use client';

import { useRevealOnScroll } from '@/lib/hooks/useRevealOnScroll';

export function LandingRevealOnScroll({ rootSelector }: { rootSelector: string }) {
  useRevealOnScroll(rootSelector);
  return null;
}
