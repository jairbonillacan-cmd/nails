'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { MessageCircle } from 'lucide-react';
import { StatusTag, SurfaceCard } from '@/components/ui';
import { whatsappHref } from '@/lib/admin-links';
import { selectWhatsAppAttentionCounts } from '@/lib/metrics';
import type { WhatsAppInboxSummaryDTO } from '@/lib/contracts';
import type { RuntimeIntegrationStatus } from '@/lib/env';
import type { WhatsAppMonthlyUsageSummary } from '@/lib/types';

interface WhatsAppSectionProps {
  integration: RuntimeIntegrationStatus;
  whatsappUsage: WhatsAppMonthlyUsageSummary;
  activeRemindersCount: number;
  inboxSummary?: WhatsAppInboxSummaryDTO;
}

export function WhatsAppSection({
  integration,
  whatsappUsage,
  activeRemindersCount,
  inboxSummary,
}: WhatsAppSectionProps) {
  const { unreadCount, totalFailedCount } = selectWhatsAppAttentionCounts(inboxSummary);

  return (
    <SurfaceCard
      id="whatsapp-reminders-heading"
      icon={<MessageCircle size={18} aria-hidden="true" />}
      title="WhatsApp y recordatorios"
      subtitle="Bandeja, avisos automáticos, plantillas y cuota mensual se administran en WhatsApp"
      badge={
        <StatusTag
          tone={
            integration.whatsappCloudConfigured
              ? 'success'
              : integration.mode === 'demo'
                ? 'info'
                : 'warning'
          }
          showDot
          label={
            integration.whatsappCloudConfigured
              ? 'Conectado'
              : integration.mode === 'demo'
                ? 'Modo prueba'
                : 'Por conectar'
          }
        />
      }
      actions={
        <Button
          label="Abrir WhatsApp"
          variant="secondary"
          size="sm"
          icon={<MessageCircle size={14} aria-hidden="true" />}
          href={whatsappHref({ tab: 'conexion' })}
        />
      }
    >
      <VStack gap={2} className="ad-card-body" paddingBlockStart={3}>
        <HStack justify="between" align="center" gap={2} wrap="wrap" className="ad-subpanel">
          <HStack gap={2} align="center" wrap="wrap">
            <Text size="sm" weight="medium" hasTabularNumbers>
              Cuota: {whatsappUsage.sentCount}/{whatsappUsage.quotaLimit} este mes
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              · {activeRemindersCount} {activeRemindersCount === 1 ? 'aviso activo' : 'avisos activos'}
            </Text>
            {integration.whatsappCoexistenceEnabled ? (
              <StatusTag tone="success" showDot label="Celular vinculado" />
            ) : null}
          </HStack>
          <HStack gap={1.5} align="center" wrap="wrap">
            {unreadCount > 0 ? (
              <StatusTag
                tone="accent"
                hasTabularNumbers
                label={`${unreadCount} sin leer`}
              />
            ) : null}
            {totalFailedCount > 0 ? (
              <StatusTag
                tone="danger"
                hasTabularNumbers
                label={`${totalFailedCount} sin enviar`}
              />
            ) : (
              <StatusTag tone="success" label="Sin fallos" />
            )}
          </HStack>
        </HStack>
      </VStack>
    </SurfaceCard>
  );
}
