'use client';

import type { ReactNode } from 'react';
import { useId } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { SurfaceCard } from './SurfaceCard';

interface InlineConfirmProps {
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: 'destructive' | 'primary';
  isLoading?: boolean;
  isConfirmDisabled?: boolean;
  error?: string | null;
  formId?: string;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}

function focusOnMount(element: HTMLButtonElement | null) {
  element?.focus({ preventScroll: false });
}

export function InlineConfirm({
  title,
  description,
  confirmLabel,
  cancelLabel = 'No, volver',
  variant = 'destructive',
  isLoading = false,
  isConfirmDisabled = false,
  error = null,
  formId,
  onConfirm,
  onCancel,
  children,
}: InlineConfirmProps) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <SurfaceCard tone="warning" padded>
      <VStack
        gap={3}
        role="group"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
      >
        <VStack gap={1}>
          <Text id={titleId} weight="semibold" size="base">
            {title}
          </Text>
          {description ? (
            <Text id={descriptionId} type="supporting" color="secondary">
              {description}
            </Text>
          ) : null}
        </VStack>
        {error ? <Banner status="error" role="alert" title={error} /> : null}
        {children}
        <HStack gap={2} justify="end" wrap="wrap">
          <Button
            type="button"
            label={cancelLabel}
            variant="secondary"
            ref={children ? undefined : focusOnMount}
            isDisabled={isLoading}
            onClick={onCancel}
          />
          <Button
            type={formId ? 'submit' : 'button'}
            form={formId}
            label={confirmLabel}
            variant={variant}
            isLoading={isLoading}
            isDisabled={isConfirmDisabled || isLoading}
            onClick={formId ? undefined : onConfirm}
          />
        </HStack>
      </VStack>
    </SurfaceCard>
  );
}
