'use client';

import type { ReactNode } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/VStack';

export function TaskIcon({ tone, children }: { tone?: string; children: ReactNode }) {
  const isHighlighted = tone === 'warning' || tone === 'accent';
  return (
    <Card variant={isHighlighted ? 'pink' : 'default'} padding={2}>
      <VStack align="center" justify="center" aria-hidden="true">
        {children}
      </VStack>
    </Card>
  );
}
