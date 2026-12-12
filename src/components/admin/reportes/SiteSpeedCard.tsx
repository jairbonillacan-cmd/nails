'use client';

import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { RefreshCw } from 'lucide-react';
import { EmptyStateCard, StatusTag, SurfaceCard } from '@/components/ui';
import type { StatusTagTone } from '@/components/ui/StatusTag';
import { whatsappHref } from '@/lib/admin-links';
import type { WebVitalRating, WebVitalsSummary } from '@/lib/analytics/web-vitals';

export interface SiteSpeedResponse extends WebVitalsSummary {
  isAvailable: boolean;
}

interface DeliveryHealthSummary {
  sentCount: number;
  failedCount: number;
  pendingCount: number;
  whatsappQuotaUsed: number;
  whatsappQuotaLimit: number;
}

interface SiteSpeedCardProps {
  summary: SiteSpeedResponse | null;
  deliveryHealth?: DeliveryHealthSummary | null;
  isLoading: boolean;
  errorMessage?: string | null;
  onRetry?: () => void;
}

const RATING_TONE: Record<WebVitalRating, StatusTagTone> = {
  good: 'success',
  'needs-improvement': 'warning',
  poor: 'danger',
};

const RATING_LABEL: Record<WebVitalRating, string> = {
  good: 'Rápido',
  'needs-improvement': 'Puede mejorar',
  poor: 'Lento',
};

export function SiteSpeedCard({
  summary,
  deliveryHealth = null,
  isLoading,
  errorMessage = null,
  onRetry,
}: SiteSpeedCardProps) {
  const lcp = summary?.metrics.find((metric) => metric.metric === 'LCP') ?? null;
  const hasSamples = Boolean(summary && summary.totalSamples > 0);
  const totalAttempted =
    (deliveryHealth?.sentCount ?? 0) + (deliveryHealth?.failedCount ?? 0);
  const deliverySuccessRate =
    totalAttempted > 0
      ? Math.round(((deliveryHealth?.sentCount ?? 0) / totalAttempted) * 100)
      : null;

  return (
    <SurfaceCard
      id="reports-speed-heading"
      title="Velocidad de tu página"
      subtitle={`Lo que vivieron tus clientas al abrir tu página en los últimos ${summary?.windowDays ?? 28} días (el 75% tuvo esta experiencia o mejor).`}
      badge={
        lcp?.rating ? (
          <StatusTag tone={RATING_TONE[lcp.rating]} label={RATING_LABEL[lcp.rating]} />
        ) : undefined
      }
    >
      {errorMessage ? (
        <VStack padding={4} gap={2}>
          <Banner
            status="error"
            role="alert"
            collapsible={false}
            title={errorMessage}
            endContent={
              onRetry ? (
                <Button
                  type="button"
                  label="Reintentar"
                  variant="secondary"
                  size="sm"
                  icon={<RefreshCw size={14} aria-hidden="true" />}
                  onClick={onRetry}
                />
              ) : undefined
            }
          />
        </VStack>
      ) : !summary || !hasSamples ? (
        <VStack className="ad-empty" gap={2}>
          <EmptyStateCard
            framed={false}
            isCompact
            title={
              isLoading
                ? 'Cargando la velocidad de tu página…'
                : summary && !summary.isAvailable
                  ? 'La medición de velocidad aún no está activa'
                  : 'Aún no hay visitas medidas'
            }
            description="Cada visita a tu página pública registra qué tan rápido cargó, sin guardar datos de tus clientas."
          />
        </VStack>
      ) : (
        <VStack gap={4}>
          <VStack as="ul" className="ad-row-list" gap={0} aria-label="Indicadores de velocidad">
            {summary.metrics
              .filter((metric) => metric.samplesCount > 0)
              .map((metric) => (
                <VStack as="li" key={metric.metric} className="ad-rank-row" gap={0}>
                  <HStack justify="between" align="center" gap={2} wrap="wrap">
                    <VStack gap={0.5}>
                      <Text weight="semibold" size="sm">
                        {metric.label}
                      </Text>
                      <Text type="supporting" color="secondary" hasTabularNumbers>
                        {metric.goodSharePercent}% de {metric.samplesCount}{' '}
                        {metric.samplesCount === 1 ? 'visita' : 'visitas'} fue rápida
                      </Text>
                    </VStack>
                    <HStack gap={2} align="center">
                      <Text weight="semibold" hasTabularNumbers>
                        {metric.p75Display}
                      </Text>
                      {metric.rating ? (
                        <StatusTag
                          tone={RATING_TONE[metric.rating]}
                          label={RATING_LABEL[metric.rating]}
                        />
                      ) : null}
                    </HStack>
                  </HStack>
                </VStack>
              ))}
          </VStack>
          {summary.slowestPaths.length > 0 ? (
            <VStack gap={2}>
              <Text weight="semibold" size="sm">
                Páginas que más tardan en cargar
              </Text>
              <VStack as="ul" className="ad-row-list" gap={0}>
                {summary.slowestPaths.map((row) => (
                  <VStack as="li" key={row.path} className="ad-rank-row" gap={0}>
                    <HStack justify="between" align="center" gap={2} wrap="wrap">
                      <Text size="sm">{row.path}</Text>
                      <Text type="supporting" color="secondary" weight="semibold" hasTabularNumbers>
                        {row.lcpDisplay} · {row.samplesCount} visitas
                      </Text>
                    </HStack>
                  </VStack>
                ))}
              </VStack>
            </VStack>
          ) : null}
        </VStack>
      )}
      {deliveryHealth ? (
        <VStack gap={2} paddingInline={5} paddingBlockEnd={4}>
          <Divider />
          <HStack justify="between" align="center" gap={2} wrap="wrap">
            <VStack gap={0.5}>
              <Text weight="semibold" size="sm">
                Salud de avisos (WhatsApp y correo)
              </Text>
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {deliverySuccessRate !== null
                  ? `${deliverySuccessRate}% entregados (${deliveryHealth.sentCount} de ${totalAttempted})`
                  : `${deliveryHealth.pendingCount} programados`}{' '}
                · Cuota WhatsApp {deliveryHealth.whatsappQuotaUsed}/{deliveryHealth.whatsappQuotaLimit}
              </Text>
            </VStack>
            <HStack gap={2} align="center">
              <StatusTag
                tone={deliveryHealth.failedCount > 0 ? 'warning' : 'success'}
                label={
                  deliveryHealth.failedCount > 0
                    ? `${deliveryHealth.failedCount} sin enviar`
                    : 'Sin fallos'
                }
                hasTabularNumbers
              />
              <Button
                label="Ver avisos"
                variant="ghost"
                size="sm"
                href={whatsappHref({ tab: 'recordatorios' })}
              />
            </HStack>
          </HStack>
        </VStack>
      ) : null}
    </SurfaceCard>
  );
}
