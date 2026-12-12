'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { ExternalLink } from 'lucide-react';
import { SurfaceCard } from '@/components/ui';
import { LANDING_ASSETS } from '@/components/landing/landingContent';
import { ajustesHref } from '@/lib/admin-links';
import { formatCurrency } from '@/lib/format';
import { resolveLandingContent, type DerivedVisitHours } from '@/lib/landing-config';
import { countVisibleLandingSections } from './brandFormUtils';
import type { SalonSettings } from '@/lib/types';

type ActiveServiceMode = NonNullable<SalonSettings['serviceMode']>;

interface BrandLivePreviewCardProps {
  draft: SalonSettings;
  derivedHours: DerivedVisitHours | null;
  activeServiceMode: ActiveServiceMode;
  isDepositEnabled: boolean;
  depositAmountCents: number;
}

function serviceModeLabel(mode: ActiveServiceMode): string {
  if (mode === 'home') return 'A domicilio';
  if (mode === 'online') return 'Solo en línea';
  return 'En estudio';
}

export function BrandLivePreviewCard({
  draft,
  derivedHours,
  activeServiceMode,
  isDepositEnabled,
  depositAmountCents,
}: BrandLivePreviewCardProps) {
  const resolved = resolveLandingContent(draft, derivedHours);
  const visibleSections = countVisibleLandingSections(draft);
  const heroLogoSrc = resolved.customLogoUrl ?? LANDING_ASSETS.logoWhite;
  const marqueePreview =
    resolved.marqueeItems.length > 0
      ? resolved.marqueeItems.slice(0, 2).join(' · ')
      : `${draft.name} · ${resolved.visitHoursDays}`;

  return (
    <SurfaceCard
      id="brand-live-preview-heading"
      tone="subtle"
      padded
      title="Vista previa en vivo"
      subtitle="Refleja los cambios antes de guardar"
      actions={
        <Button
          label="Abrir"
          variant="ghost"
          size="sm"
          icon={<ExternalLink size={14} aria-hidden="true" />}
          href="/"
          target="_blank"
          rel="noopener noreferrer"
        />
      }
    >
      <VStack className="ad-live-frame" gap={0}>
        {resolved.sections.showMarquee ? (
          <HStack className="ad-live-marquee" justify="center" align="center">
            <Text className="ad-live-marquee-txt" color="inherit">
              {marqueePreview}
            </Text>
          </HStack>
        ) : null}

        <VStack className="ad-live-hero" justify="between">
          <img
            src={resolved.heroImageDesktopUrl}
            alt=""
            className="ad-live-hero-img"
            aria-hidden="true"
          />
          <VStack className="ad-live-hero-scrim" aria-hidden="true" />
          <VStack className="ad-live-hero-body" gap={2} justify="between">
            <HStack justify="between" align="center" gap={2}>
              <img
                src={heroLogoSrc}
                alt={draft.name}
                className="ad-live-hero-logo"
              />
              <Text className="ad-live-mode-tag" color="inherit">
                {serviceModeLabel(activeServiceMode)}
              </Text>
            </HStack>

            <VStack gap={1}>
              <Heading level={3} className="lk-serif ad-live-hero-title">
                {resolved.heroTitle}
              </Heading>
              <Text className="ad-live-hero-sub" color="inherit">
                {resolved.heroSubtitle}
              </Text>
            </VStack>

            <HStack gap={2} wrap="wrap" className="ad-live-hero-actions">
              <Text className="ad-live-cta-primary" color="inherit">
                {resolved.heroPrimaryCta}
              </Text>
              <Text className="ad-live-cta-ghost" color="inherit">
                {resolved.heroSecondaryCta}
              </Text>
            </HStack>
          </VStack>
        </VStack>

        <VStack gap={3} padding={4}>
          <HStack justify="between" align="center" gap={2} wrap="wrap">
            <Text type="supporting" weight="semibold">
              {visibleSections} de 8 secciones visibles
            </Text>
            <Text type="supporting" color="secondary">
              {resolved.visitHoursDays}
            </Text>
          </HStack>

          {resolved.menuBannerText ? (
            <VStack className="ad-subpanel">
              <Text type="supporting">{resolved.menuBannerText}</Text>
            </VStack>
          ) : null}

          {isDepositEnabled ? (
            <HStack justify="between" align="center" gap={2} wrap="wrap" className="ad-subpanel">
              <Text type="supporting" weight="semibold" hasTabularNumbers>
                Anticipo activo: {formatCurrency(depositAmountCents, draft.currency)}
              </Text>
              <Button
                label="Editar cobro"
                variant="ghost"
                size="sm"
                href={ajustesHref({ tab: 'cobro' })}
              />
            </HStack>
          ) : null}

          <Text type="supporting" color="secondary">
            {draft.address} · {draft.instagramHandle}
          </Text>
        </VStack>
      </VStack>
    </SurfaceCard>
  );
}
