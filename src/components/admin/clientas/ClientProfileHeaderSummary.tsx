'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Link } from '@astryxdesign/core/Link';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { AlertTriangle, Award, ExternalLink, MessageCircle, Wallet } from 'lucide-react';
import { StatusTag, SurfaceCard } from '@/components/ui';
import { cajaHref, fidelizacionHref, whatsappHref } from '@/lib/admin-links';
import {
  buildWhatsAppLink,
  formatCurrency,
  formatDateShortInTimezone,
  formatPhoneDisplay,
} from '@/lib/format';
import type { computeClientLoyaltySummary } from '@/lib/loyalty/stamps';
import type { ClientProfile } from '@/lib/types';
import type { ClientNoShowStats } from './clientasActions';
import type { EnrichedClientMetrics } from './clientasMetrics';
import { formatInstagramDisplay, formatInstagramUrl } from './clientasTypes';
import type { formatNailTechBadges } from './nailTechProfile';

type LoyaltySummary = ReturnType<typeof computeClientLoyaltySummary>;
type TechBadge = ReturnType<typeof formatNailTechBadges>[number];

interface ClientProfileHeaderSummaryProps {
  client: ClientProfile;
  salonName: string;
  tz: string;
  currency: 'MXN' | 'USD';
  canManageClients: boolean;
  resolvedMetrics: EnrichedClientMetrics;
  pendingCollectionCents: number;
  noShowStats: ClientNoShowStats | null;
  loyalty: LoyaltySummary | null;
  headerTechBadges: readonly TechBadge[];
}

export function ClientProfileHeaderSummary({
  client,
  salonName,
  tz,
  currency,
  canManageClients,
  resolvedMetrics,
  pendingCollectionCents,
  noShowStats,
  loyalty,
  headerTechBadges,
}: ClientProfileHeaderSummaryProps) {
  return (
    <>
      <HStack
        className="ad-contact-head"
        justify="between"
        align="center"
        wrap="wrap"
        gap={3}
      >
        <HStack gap={3} align="center" className="rb-grow">
          <Avatar name={client.fullName} size="lg" />
          <VStack gap={0.5} className="rb-grow">
            <Heading level={3} className="lk-serif ad-h3">
              {client.fullName}
            </Heading>
            <Text type="supporting" color="secondary" hasTabularNumbers>
              {formatPhoneDisplay(client.phoneE164)}
            </Text>
            <HStack gap={1.5} wrap="wrap" align="center">
              {client.instagramHandle ? (
                <Link
                  href={formatInstagramUrl(client.instagramHandle)}
                  isExternalLink
                  type="supporting"
                >
                  {formatInstagramDisplay(client.instagramHandle)}
                </Link>
              ) : null}
              {resolvedMetrics.isVip ? <StatusTag tone="accent" label="VIP" /> : null}
              <StatusTag
                tone="neutral"
                hasTabularNumbers
                label={`${resolvedMetrics.nonCanceledVisits} ${resolvedMetrics.nonCanceledVisits === 1 ? 'cita' : 'citas'}`}
              />
              {resolvedMetrics.effectiveNoShows > 0 ? (
                <StatusTag
                  tone={resolvedMetrics.hasNoShowAlert ? 'warning' : 'neutral'}
                  hasTabularNumbers
                  label={`Faltó ${resolvedMetrics.effectiveNoShows} ${resolvedMetrics.effectiveNoShows === 1 ? 'vez' : 'veces'}`}
                />
              ) : null}
              {headerTechBadges.map((badge) => (
                <StatusTag
                  key={`${badge.tone}-${badge.label}`}
                  tone={badge.tone}
                  label={badge.label}
                />
              ))}
            </HStack>
          </VStack>
        </HStack>

        <HStack gap={1.5} align="center" wrap="wrap">
          <Button
            label="Abrir chat"
            variant="secondary"
            size="md"
            icon={<MessageCircle size={14} aria-hidden="true" />}
            href={whatsappHref({ phone: client.phoneE164, clientId: client.id })}
          />
          <Button
            label="WhatsApp directo"
            variant="ghost"
            size="md"
            icon={<ExternalLink size={13} aria-hidden="true" />}
            href={buildWhatsAppLink(
              client.phoneE164,
              `Hola ${client.fullName}, te saludamos de ${salonName}!`,
            )}
            target="_blank"
            rel="noopener noreferrer"
          />
          {canManageClients ? (
            <Button
              label="Ver cobros"
              variant="ghost"
              size="md"
              icon={<Wallet size={13} aria-hidden="true" />}
              href={cajaHref({ period: 'all', q: client.fullName })}
            />
          ) : null}
        </HStack>
      </HStack>

      <Grid columns={{ minWidth: 112, max: 5 }} gap={2} className="ad-client-kpi-grid">
        <VStack gap={0.5} className="ad-client-kpi-cell">
          <Text type="supporting" color="secondary">
            Valor de sus visitas
          </Text>
          <Text weight="semibold" size="sm" hasTabularNumbers>
            {formatCurrency(resolvedMetrics.totalSpentCents, currency)}
          </Text>
          {pendingCollectionCents > 0 ? (
            <Text type="supporting" color="accent" hasTabularNumbers>
              Por cobrar {formatCurrency(pendingCollectionCents, currency)}
            </Text>
          ) : null}
        </VStack>
        <VStack gap={0.5} className="ad-client-kpi-cell">
          <Text type="supporting" color="secondary">
            Completadas
          </Text>
          <Text weight="semibold" size="sm" hasTabularNumbers>
            {resolvedMetrics.completedVisits}{' '}
            {resolvedMetrics.completedVisits === 1 ? 'visita' : 'visitas'}
          </Text>
        </VStack>
        <VStack gap={0.5} className="ad-client-kpi-cell">
          <Text type="supporting" color="secondary">
            Gasto promedio por visita
          </Text>
          <Text weight="semibold" size="sm" hasTabularNumbers>
            {resolvedMetrics.completedVisits > 0
              ? formatCurrency(resolvedMetrics.avgTicketCents, currency)
              : '—'}
          </Text>
        </VStack>
        <VStack gap={0.5} className="ad-client-kpi-cell">
          <Text type="supporting" color="secondary">
            Profesional
          </Text>
          <Text weight="semibold" size="sm" textWrap="pretty">
            {resolvedMetrics.usualStaffName ?? 'Sin preferencia'}
          </Text>
        </VStack>
        <VStack gap={0.5} className="ad-client-kpi-cell">
          <Text type="supporting" color="secondary">
            Última visita
          </Text>
          <Text weight="semibold" size="sm" hasTabularNumbers>
            {resolvedMetrics.lastVisitAt
              ? formatDateShortInTimezone(resolvedMetrics.lastVisitAt, tz)
              : 'Sin visitas'}
          </Text>
        </VStack>
      </Grid>

      {resolvedMetrics.hasNoShowAlert ? (
        <SurfaceCard tone="warning" padded>
          <HStack gap={2} align="center">
            <AlertTriangle size={15} aria-hidden="true" />
            <Text type="supporting" weight="semibold" hasTabularNumbers>
              {resolvedMetrics.effectiveNoShows} inasistencias registradas
              {noShowStats && noShowStats.evaluatedCount > 0
                ? ` (${noShowStats.ratePercent}% de inasistencias)`
                : ''}{' '}
              · Al agendar se le solicita anticipo para apartar su lugar.
            </Text>
          </HStack>
        </SurfaceCard>
      ) : null}

      {loyalty ? (
        <SurfaceCard tone={loyalty.isRewardReady ? 'accent' : 'subtle'} padded>
          <VStack gap={2}>
            <HStack justify="between" align="center" wrap="wrap" gap={2}>
              <HStack gap={1.5} align="center">
                <Award size={15} aria-hidden="true" />
                <Text weight="semibold">{loyalty.programName}</Text>
              </HStack>
              <StatusTag
                tone={loyalty.isRewardReady ? 'success' : 'accent'}
                hasTabularNumbers
                label={`${loyalty.currentStamps}/${loyalty.stampsRequired} sellos`}
              />
            </HStack>
            <ProgressBar
              label="Progreso de sellos"
              isLabelHidden
              value={loyalty.currentStamps}
              max={loyalty.stampsRequired}
              variant={loyalty.isRewardReady ? 'success' : 'accent'}
            />
            <HStack justify="between" align="center" wrap="wrap" gap={2}>
              <Text type="supporting" color="secondary">
                {loyalty.isRewardReady
                  ? `¡Premio listo para canjear! (${loyalty.rewardLabel})`
                  : `Le ${loyalty.remainingForReward === 1 ? 'falta 1 visita' : `faltan ${loyalty.remainingForReward} visitas`} para: ${loyalty.rewardLabel}`}
              </Text>
              <Button
                label="Ver en Fidelización"
                variant="ghost"
                size="sm"
                href={fidelizacionHref({ tab: 'sellos', q: client.phoneE164 })}
              />
            </HStack>
          </VStack>
        </SurfaceCard>
      ) : null}
    </>
  );
}
