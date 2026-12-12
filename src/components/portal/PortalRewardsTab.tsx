'use client';

import { BrandIcon } from '@/components/brand/BrandIcon';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Package } from 'lucide-react';
import { EmptyStateCard } from '@/components/ui/EmptyStateCard';
import { PackageStatusTag } from '@/components/ui/StatusTag';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { formatDateShortInTimezone } from '@/lib/format';
import type { PublicClientPackageDTO, PublicLoyaltySummaryDTO } from '@/lib/public-dto';
import { LoyaltyStampCard } from '../LoyaltyStampCard';

interface PortalRewardsTabProps {
  panelId?: string;
  studioName: string;
  timezone: string;
  loyaltySummary: PublicLoyaltySummaryDTO | null;
  packages: PublicClientPackageDTO[];
}

export function PortalRewardsTab({
  panelId,
  studioName,
  timezone,
  loyaltySummary,
  packages,
}: PortalRewardsTabProps) {
  return (
    <VStack id={panelId} role="tabpanel" gap={4} className="pt-tab-panel pt-rewards-grid" aria-label="Sellos y paquetes">
      {loyaltySummary ? (
        <LoyaltyStampCard loyaltySummary={loyaltySummary} />
      ) : (
        <SurfaceCard
          headingLevel={2}
          title="Tarjeta de sellos"
          icon={<BrandIcon name="cupon" size={1.25} className="lk-cereza-text" />}
          padded
          className="pt-card"
        >
          <EmptyStateCard
            title="Aún no tienes sellos acumulados"
            description="Al completar tu primera cita aparecerá tu progreso aquí."
            framed={false}
            isCompact
          />
        </SurfaceCard>
      )}

      <SurfaceCard
        id="pt-pkg-title"
        headingLevel={2}
        title="Paquetes de sesiones"
        subtitle="Tus sesiones prepagadas vigentes"
        icon={<Package size={18} aria-hidden="true" className="lk-cereza-text" />}
        count={packages.length}
        padded
        className="pt-card fx-fade-up"
      >
        {packages.length === 0 ? (
          <EmptyStateCard
            title="Sin paquetes activos"
            description={`Pregunta en ${studioName} por los paquetes de retoque: pagas varias sesiones y ahorras.`}
            framed={false}
            isCompact
          />
        ) : (
          <VStack gap={3} className="fx-stagger">
            {packages.map((pkg) => {
              const pipIndices = Array.from({ length: pkg.totalSessions }, (_, i) => i);
              return (
                <VStack key={pkg.id} className="ad-pkg-card">
                  <HStack justify="between" align="center" wrap="wrap" gap={2}>
                    <VStack gap={0}>
                      <Text weight="bold">{pkg.packageName}</Text>
                      <Text type="supporting" color="secondary">
                        {pkg.serviceName}
                      </Text>
                    </VStack>
                    <PackageStatusTag status={pkg.status} size="sm" />
                  </HStack>

                  <ul
                    className="ad-pkg-pips"
                    aria-label={`${pkg.remainingSessions} de ${pkg.totalSessions} sesiones disponibles`}
                  >
                    {pipIndices.map((idx) => (
                      <li
                        key={idx}
                        className="ad-pkg-pip"
                        data-available={idx < pkg.remainingSessions ? 'true' : 'false'}
                      />
                    ))}
                  </ul>

                  <HStack justify="between" align="center" wrap="wrap" gap={2}>
                    <Text type="supporting" weight="semibold" hasTabularNumbers>
                      {pkg.remainingSessions} de {pkg.totalSessions} disponibles
                      {pkg.usedSessions > 0
                        ? ` · ${pkg.usedSessions} ${pkg.usedSessions === 1 ? 'usada' : 'usadas'}`
                        : ''}
                    </Text>
                    {pkg.expiresAt ? (
                      <HStack gap={1} align="center">
                        <BrandIcon name="duracion" size={1} />
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          Vence {formatDateShortInTimezone(pkg.expiresAt, timezone)}
                        </Text>
                      </HStack>
                    ) : null}
                  </HStack>

                  {pkg.status === 'active' && pkg.remainingSessions > 0 && pkg.serviceSlug ? (
                    <HStack justify="end">
                      <Button
                        variant="primary"
                        size="md"
                        className="fx-press"
                        label="Usar 1 sesión"
                        icon={<BrandIcon name="calendario" size={1.125} />}
                        href={`/reservar/${encodeURIComponent(pkg.serviceSlug)}?paquete=${encodeURIComponent(pkg.id)}&paso=horario`}
                      />
                    </HStack>
                  ) : null}
                </VStack>
              );
            })}
          </VStack>
        )}
      </SurfaceCard>
    </VStack>
  );
}
