'use client';

import React, { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Banner } from '@astryxdesign/core/Banner';
import { KeyRound } from 'lucide-react';
import { OwnerPinField } from '@/components/ui';
import { isOwnerPinReady } from '@/lib/forms/owner-pin';

interface OwnerPinDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  actionLabel?: string;
  isSubmitting?: boolean;
  error?: string | null;
  onConfirm: (pin: string) => Promise<void> | void;
}

export function OwnerPinDialog({
  isOpen,
  onOpenChange,
  title = 'Se necesita el PIN de dueña',
  description = 'Pide a la dueña que escriba su PIN para continuar.',
  actionLabel = 'Autorizar y continuar',
  isSubmitting = false,
  error = null,
  onConfirm,
}: OwnerPinDialogProps) {
  const [pin, setPin] = useState('');

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      setPin('');
    }
    onOpenChange(open);
  };

  const isPinReady = isOwnerPinReady(pin);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isPinReady || isSubmitting) return;
    await onConfirm(pin);
  };

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={handleOpenChange}
      purpose="form"
      width="min(26.25rem, 94vw)"
      maxHeight="min(90dvh, calc(100dvh - 2rem))"
      padding={5}
    >
      <Layout
        header={
          <DialogHeader
            title={title}
            subtitle={description}
            hasDivider
            onOpenChange={handleOpenChange}
          />
        }
        content={
          <LayoutContent>
            <form id="owner-pin-form" onSubmit={(e) => void handleSubmit(e)}>
              <VStack gap={4}>
                {error ? <Banner status="error" role="alert" title={error} /> : null}
                <OwnerPinField value={pin} onChange={setPin} isDisabled={isSubmitting} />
              </VStack>
            </form>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider>
            <HStack gap={2} justify="end" wrap="wrap">
              <Button
                type="button"
                label="Cancelar"
                variant="secondary"
                isDisabled={isSubmitting}
                onClick={() => handleOpenChange(false)}
              />
              <Button
                type="submit"
                form="owner-pin-form"
                label={actionLabel}
                variant="primary"
                icon={<KeyRound size={14} aria-hidden="true" />}
                isLoading={isSubmitting}
                isDisabled={!isPinReady || isSubmitting}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
