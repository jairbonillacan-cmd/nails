'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Link } from '@astryxdesign/core/Link';
import { Award, CalendarPlus, MessageCircle } from 'lucide-react';
import { ActionRow, EmptyStateCard, StatusTag, SurfaceCard } from '@/components/ui';
import { LoyaltySettingsSection } from '@/components/admin/marca/LoyaltySettingsSection';
import { buildClientNewBookingUrl } from '@/components/admin/clientas/clientasMetrics';
import {
  formatInstagramDisplay,
  formatInstagramUrl,
} from '@/components/admin/clientas/clientasTypes';
import { clientasHref, whatsappHref } from '@/lib/admin-links';
import { formatPhoneDisplay } from '@/lib/format';
import type { LoyaltyProgram, Service } from '@/lib/types';
import type { AdminOverviewPayload } from '../AdminProvider';

interface FidelizacionStampsTabProps {
  isOwner: boolean;
  baseLoyalty: LoyaltyProgram;
  loyaltyDraft: LoyaltyProgram;
  rewardSummaryText: string;
  activeServices: Service[];
  currency: 'MXN' | 'USD';
  urlQuery: string;
  filteredNearRewardClients: AdminOverviewPayload['nearRewardClients'];
  onUpdateLoyaltyDraft: (patch: Partial<LoyaltyProgram>) => void;
}

export function FidelizacionStampsTab({
  isOwner,
  baseLoyalty,
  loyaltyDraft,
  rewardSummaryText,
  activeServices,
  currency,
  urlQuery,
  filteredNearRewardClients,
  onUpdateLoyaltyDraft,
}: FidelizacionStampsTabProps) {
  return (
    <VStack gap={5}>
      {isOwner ? (
        <VStack gap={3}>
          <LoyaltySettingsSection
            loyaltyDraft={loyaltyDraft}
            activeServices={activeServices}
            currency={currency}
            onUpdateLoyaltyDraft={onUpdateLoyaltyDraft}
          />
        </VStack>
      ) : (
        <SurfaceCard
          icon={<Award size={16} aria-hidden="true" />}
          title={baseLoyalty.name}
          subtitle={`${baseLoyalty.stampsRequired} sellos para premio · ${rewardSummaryText}`}
          badge={
            <StatusTag
              tone={baseLoyalty.isActive ? 'success' : 'neutral'}
              showDot
              label={baseLoyalty.isActive ? 'Activa' : 'Pausada'}
            />
          }
        >
          <VStack className="ad-card-body" paddingBlockStart={3}>
            <Banner
              status="info"
              role="status"
              title="Solo la Dueña puede editar las reglas de sellos"
              description="Aquí puedes ver qué clientas están cerca de su premio y gestionar paquetes, cupones y campañas."
            />
          </VStack>
        </SurfaceCard>
      )}

      <SurfaceCard
        title="Clientas cerca de su premio"
        subtitle="Clientas a 2 visitas o menos de completar su tarjeta o listas para canjear."
        count={filteredNearRewardClients.length}
      >
        {filteredNearRewardClients.length === 0 ? (
          <VStack padding={4}>
            <EmptyStateCard
              framed={false}
              isCompact
              title={
                urlQuery
                  ? 'Sin clientas que coincidan con el filtro'
                  : 'Aún no hay clientas cerca de su premio'
              }
              description={
                urlQuery
                  ? 'Quita el filtro para ver todas las clientas cerca de su premio.'
                  : 'Cada cita cobrada suma un sello automáticamente. Cuando alguna esté a 2 visitas o menos aparecerá aquí.'
              }
            />
          </VStack>
        ) : (
          <VStack className="ad-row-list" gap={0}>
            {filteredNearRewardClients.map((entry) => {
              const required = Math.max(1, entry.summary.stampsRequired);
              const totalSlots = Math.min(12, required);
              const filledSlots = Math.min(
                totalSlots,
                Math.round((entry.summary.currentStamps / required) * totalSlots),
              );
              return (
                <ActionRow
                  key={entry.clientId}
                  leading={<Avatar name={entry.fullName} size="sm" />}
                  title={
                    <HStack gap={2} align="center" wrap="wrap">
                      <Text weight="semibold">{entry.fullName}</Text>
                      <StatusTag
                        tone={entry.summary.isRewardReady ? 'success' : 'accent'}
                        hasTabularNumbers
                        label={`${entry.summary.currentStamps}/${entry.summary.stampsRequired} sellos`}
                      />
                    </HStack>
                  }
                  subtitle={
                    <HStack gap={2} wrap="wrap" align="center">
                      <Text type="supporting" color="secondary" hasTabularNumbers>
                        {formatPhoneDisplay(entry.phoneE164)}
                      </Text>
                      {entry.instagramHandle ? (
                        <Link
                          href={formatInstagramUrl(entry.instagramHandle)}
                          isExternalLink
                          type="supporting"
                        >
                          {formatInstagramDisplay(entry.instagramHandle)}
                        </Link>
                      ) : null}
                      <Text type="supporting" color="secondary">
                        Premio: {entry.summary.rewardLabel}
                      </Text>
                    </HStack>
                  }
                  meta={
                    <ul className="ad-stamps" aria-hidden="true">
                      {Array.from({ length: totalSlots }, (_, idx) => (
                        <li
                          key={idx}
                          className="ad-stamp"
                          data-on={idx < filledSlots ? 'true' : 'false'}
                        />
                      ))}
                    </ul>
                  }
                  status={
                    <StatusTag
                      tone={entry.summary.isRewardReady ? 'success' : 'neutral'}
                      hasTabularNumbers
                      label={
                        entry.summary.isRewardReady
                          ? '¡Premio listo!'
                          : `Faltan ${entry.summary.remainingForReward}`
                      }
                    />
                  }
                  actions={
                    <HStack gap={2} align="center" wrap="wrap" className="ad-cl-row-actions">
                      <Button
                        label="Agendar"
                        size="sm"
                        variant="ghost"
                        className="ad-cl-touch-btn"
                        icon={<CalendarPlus size={14} aria-hidden="true" />}
                        href={buildClientNewBookingUrl({
                          fullName: entry.fullName,
                          phoneE164: entry.phoneE164,
                          instagramHandle: entry.instagramHandle,
                        })}
                      />
                      <Button
                        label="Ver ficha"
                        size="sm"
                        variant="secondary"
                        className="ad-cl-touch-btn"
                        href={clientasHref({
                          clientId: entry.clientId,
                          q: entry.phoneE164,
                        })}
                      />
                      <Button
                        label="WhatsApp"
                        size="sm"
                        variant="secondary"
                        className="ad-cl-touch-btn"
                        icon={<MessageCircle size={14} aria-hidden="true" />}
                        href={whatsappHref({
                          phone: entry.phoneE164,
                          clientId: entry.clientId,
                        })}
                      />
                    </HStack>
                  }
                />
              );
            })}
          </VStack>
        )}
      </SurfaceCard>
    </VStack>
  );
}
