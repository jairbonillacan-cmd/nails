'use client';

import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { HStack } from '@astryxdesign/core/HStack';
import { Button } from '@astryxdesign/core/Button';
import { equipoHref } from '@/lib/admin-links';
import type { Service, StaffMember } from '@/lib/types';
import { VisualTroubleshooter } from './VisualTroubleshooter';

interface VisualTroubleshooterDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  staffId: string;
  staffMembers: StaffMember[];
  services: Service[];
  todayKey: string;
  initialDate?: string | null;
  initialServiceId?: string | null;
  timezone: string;
  canEditSchedules?: boolean;
}

export function VisualTroubleshooterDialog({
  isOpen,
  onOpenChange,
  staffId,
  staffMembers,
  services,
  todayKey,
  initialDate = null,
  initialServiceId = null,
  timezone,
  canEditSchedules = true,
}: VisualTroubleshooterDialogProps) {
  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      width="min(60rem, 94vw)"
      maxHeight="min(90dvh, calc(100dvh - 2rem))"
      padding={5}
    >
      <Layout
        header={
          <DialogHeader
            title="¿Por qué no sale una hora?"
            subtitle="Revisa turnos, bloqueos y citas en tiempo real sin salir de Agenda"
            hasDivider
            onOpenChange={onOpenChange}
          />
        }
        content={
          <LayoutContent>
            {isOpen ? (
              <VisualTroubleshooter
                key={`diag-${staffId}-${initialDate ?? todayKey}-${initialServiceId ?? 'default'}`}
                staffId={staffId}
                staffMembers={staffMembers}
                services={services}
                todayKey={todayKey}
                initialDate={initialDate}
                initialServiceId={initialServiceId}
                timezone={timezone}
              />
            ) : null}
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider>
            <HStack justify="between" align="center" gap={2} wrap="wrap">
              {canEditSchedules ? (
                <Button
                  label="Editar horarios y descansos"
                  variant="ghost"
                  size="sm"
                  href={equipoHref({
                    tab: 'horarios',
                    ...(staffId ? { staffId } : {}),
                  })}
                />
              ) : (
                <Button
                  type="button"
                  label="Cerrar"
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                />
              )}
              {canEditSchedules ? (
                <Button
                  type="button"
                  label="Cerrar"
                  variant="secondary"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                />
              ) : null}
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
