'use client';

import type { ReactNode } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { Divider } from '@astryxdesign/core/Divider';
import { Grid } from '@astryxdesign/core/Grid';
import { VStack } from '@astryxdesign/core/VStack';
import { ADMIN_MOBILE_MEDIA_QUERY, useIsNarrowScreen } from '@/lib/hooks/useIsNarrowScreen';

type StackGap = 0 | 0.5 | 1 | 1.5 | 2 | 3 | 4;

export function WideRows({
  children,
  paddingBlockStart,
}: {
  children: ReactNode;
  paddingBlockStart?: 2;
}) {
  const isNarrow = useIsNarrowScreen(ADMIN_MOBILE_MEDIA_QUERY);
  if (isNarrow) return null;
  return (
    <VStack className="ad-table-scroll" gap={0} width="100%" paddingBlockStart={paddingBlockStart}>
      {children}
    </VStack>
  );
}

export function NarrowCards({
  children,
  isFlush = false,
}: {
  children: ReactNode;
  isFlush?: boolean;
}) {
  const isNarrow = useIsNarrowScreen(ADMIN_MOBILE_MEDIA_QUERY);
  if (!isNarrow) return null;
  return (
    <VStack
      gap={3}
      width="100%"
      paddingInline={isFlush ? 0 : 4}
      paddingBlockStart={isFlush ? 2 : 3}
      paddingBlockEnd={isFlush ? 0 : 4}
    >
      {children}
    </VStack>
  );
}

export function RowCard({ gap, children }: { gap: StackGap; children: ReactNode }) {
  return (
    <Card variant="muted" padding={3} width="100%">
      <VStack gap={gap}>{children}</VStack>
    </Card>
  );
}

export function RowCardGrid({ children }: { children: ReactNode }) {
  return (
    <Grid columns={2} gap={2}>
      {children}
    </Grid>
  );
}

export function RowCardCell({ children }: { children: ReactNode }) {
  return (
    <Card padding={2}>
      <VStack gap={0.5}>{children}</VStack>
    </Card>
  );
}

export function RowCardFooter({ children }: { children: ReactNode }) {
  return (
    <VStack gap={2} width="100%">
      <Divider />
      {children}
    </VStack>
  );
}
