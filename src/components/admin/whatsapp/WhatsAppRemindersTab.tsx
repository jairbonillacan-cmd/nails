'use client';

import { useState } from 'react';
import type { z } from 'zod';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { SkeletonBlock, StatusTag } from '@/components/ui';
import type {
  WhatsAppRemindersActionSchema,
  WhatsAppRemindersResponseDTO,
} from '@/lib/contracts';
import type { AdminRole } from '@/lib/types';
import { humanizeError } from '@/lib/errors/humanize';
import { WhatsAppAutomationCards } from './WhatsAppAutomationCards';
import { WhatsAppReminderQueue } from './WhatsAppReminderQueue';

type WhatsAppRemindersActionInput = z.infer<typeof WhatsAppRemindersActionSchema>;
export type WhatsAppReminderFilter = 'pending' | 'sent' | 'failed' | 'canceled';

export interface WhatsAppRemindersTabProps {
  data: WhatsAppRemindersResponseDTO | null;
  isLoading: boolean;
  errorMessage?: string | null;
  isSubmitting: boolean;
  role: AdminRole;
  studioName: string;
  timezone?: string;
  initialFilter?: WhatsAppReminderFilter;
  onRunAction: (action: WhatsAppRemindersActionInput) => Promise<boolean>;
  onOpenChat: (phoneE164: string) => void;
  onRefresh: () => void;
}

export function WhatsAppRemindersTab({
  data,
  isLoading,
  errorMessage = null,
  isSubmitting,
  role,
  studioName,
  timezone = 'America/Mexico_City',
  initialFilter,
  onRunAction,
  onOpenChat,
  onRefresh,
}: WhatsAppRemindersTabProps) {
  const [lastInitialFilter, setLastInitialFilter] = useState(initialFilter);
  const [activeFilter, setActiveFilter] = useState<WhatsAppReminderFilter>(
    initialFilter ?? 'pending',
  );
  const [runningDue, setRunningDue] = useState(false);

  if (lastInitialFilter !== initialFilter) {
    setLastInitialFilter(initialFilter);
    if (initialFilter) {
      setActiveFilter(initialFilter);
    }
  }

  if (isLoading && !data) {
    return (
      <VStack
        gap={4}
        role="status"
        aria-live="polite"
        aria-busy="true"
        aria-label="Cargando recordatorios"
      >
        <SkeletonBlock width="100%" height="3.5rem" radius={3} index={0} />
        <SkeletonBlock width="100%" height="14rem" radius={3} index={1} />
        <SkeletonBlock width="100%" height="12rem" radius={3} index={2} />
      </VStack>
    );
  }

  if (!data) {
    return (
      <Banner
        collapsible={false}
        status="error"
        role="alert"
        title="No pudimos cargar los recordatorios"
        description={
          errorMessage
            ? humanizeError(
                errorMessage,
                'Revisa tu conexión e intenta cargar los recordatorios de nuevo.',
              )
            : 'Revisa tu conexión e intenta cargar los recordatorios de nuevo.'
        }
      >
        <HStack justify="start" paddingBlockStart={2}>
          <Button
            type="button"
            label="Reintentar"
            variant="primary"
            size="md"
            icon={<RefreshCw size={14} aria-hidden="true" />}
            onClick={onRefresh}
          />
        </HStack>
      </Banner>
    );
  }

  const isOwner = role === 'owner';
  const { metrics, outboxSummary } = data;
  const hasOutboxAttention = outboxSummary.failedCount > 0 || outboxSummary.pendingCount > 0;

  const handleRunDueNow = async () => {
    if (!isOwner || runningDue || isSubmitting) return;
    setRunningDue(true);
    try {
      await onRunAction({ action: 'run_due_now' });
    } finally {
      setRunningDue(false);
    }
  };

  return (
    <VStack gap={4} style={{ minWidth: 0 }}>
      <HStack className="ad-subpanel" justify="between" align="center" gap={2} wrap="wrap">
        <HStack gap={2} align="center" wrap="wrap">
          <StatusTag
            tone="neutral"
            label={`${metrics.pendingCount} programados`}
            hasTabularNumbers
          />
          <StatusTag
            tone="success"
            label={`${metrics.sentCount} enviados (${metrics.deliveredCount} entregados · ${metrics.readCount} leídos)`}
            hasTabularNumbers
          />
          {metrics.failedCount > 0 ? (
            <StatusTag
              tone="warning"
              label={`${metrics.failedCount} sin enviar`}
              hasTabularNumbers
            />
          ) : null}
          {metrics.skippedCascadeCount > 0 ? (
            <StatusTag
              tone="accent"
              label={`${metrics.skippedCascadeCount} ahorrados al confirmar antes`}
              hasTabularNumbers
            />
          ) : null}
        </HStack>
        <Text type="supporting" color="secondary" size="sm">
          Ahorro automático activo al confirmar asistencia
        </Text>
      </HStack>

      {metrics.bookingsWithoutRemindersCount > 0 ? (
        <Banner
          status="warning"
          role="status"
          title={`${metrics.bookingsWithoutRemindersCount} ${metrics.bookingsWithoutRemindersCount === 1 ? 'cita próxima sin recordatorio programado' : 'citas próximas sin recordatorio programado'}`}
          description="Activa los recordatorios de 24 h y 2 h para asegurar la asistencia."
          endContent={
            <Button
              label="Ver en Agenda"
              variant="secondary"
              size="sm"
              href="/admin/citas"
              icon={<ArrowRight size={14} aria-hidden="true" />}
            />
          }
        />
      ) : null}

      {hasOutboxAttention ? (
        <Banner
          status={outboxSummary.failedCount > 0 ? 'error' : 'info'}
          role={outboxSummary.failedCount > 0 ? 'alert' : 'status'}
          title={
            outboxSummary.failedCount > 0
              ? `Envíos automáticos con error (${outboxSummary.failedCount})`
              : `Envíos automáticos en espera (${outboxSummary.pendingCount})`
          }
          description={`En espera: ${outboxSummary.pendingCount} · Enviando: ${outboxSummary.processingCount} · Con error: ${outboxSummary.failedCount} · Enviados: ${outboxSummary.processedCount}.`}
          endContent={
            isOwner && outboxSummary.failedCount > 0 ? (
              <Button
                type="button"
                label={runningDue ? 'Reintentando…' : 'Reintentar ahora'}
                variant="secondary"
                size="sm"
                isLoading={runningDue}
                isDisabled={runningDue || isSubmitting}
                onClick={() => void handleRunDueNow()}
              />
            ) : undefined
          }
        />
      ) : null}

      <WhatsAppAutomationCards
        workflows={data.workflows}
        role={role}
        studioName={studioName}
        isSubmitting={isSubmitting}
        onRunAction={onRunAction}
      />

      <WhatsAppReminderQueue
        queue={data.queue}
        history={data.history}
        metrics={metrics}
        role={role}
        timezone={timezone}
        isSubmitting={isSubmitting}
        activeFilter={activeFilter}
        onFilterChange={setActiveFilter}
        onRunAction={onRunAction}
        onOpenChat={onOpenChat}
      />
    </VStack>
  );
}
