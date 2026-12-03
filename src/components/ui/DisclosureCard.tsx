'use client';

import type { ComponentProps } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';

type DisclosureCardProps = Omit<ComponentProps<typeof Collapsible>, 'className'>;

export function DisclosureCard({ children, trigger, ...props }: DisclosureCardProps) {
  return (
    <Card padding={0} width="100%">
      <VStack paddingInline={4} paddingBlock={1} width="100%">
        <Collapsible
          {...props}
          trigger={
            <HStack align="center" paddingBlock={3} width="100%">
              {trigger}
            </HStack>
          }
        >
          <VStack paddingBlockEnd={3} width="100%">
            {children}
          </VStack>
        </Collapsible>
      </VStack>
    </Card>
  );
}
