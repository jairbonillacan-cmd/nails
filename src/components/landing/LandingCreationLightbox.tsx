'use client';

import { useCallback } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Dialog } from '@astryxdesign/core/Dialog';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { PublicServiceDTO } from '@/lib/public-dto';
import { useGalleryLightbox } from '@/lib/hooks/useGalleryLightbox';
import { landingPhoto, type LandingCreation } from './landingContent';

interface LandingCreationLightboxProps {
  salonName?: string;
  creations: readonly LandingCreation[];
  activeIndex: number;
  services: readonly PublicServiceDTO[];
  onChangeIndex: (index: number | null) => void;
}

export function LandingCreationLightbox({
  salonName = 'LAIKONA NAILS',
  creations,
  activeIndex,
  services,
  onChangeIndex,
}: LandingCreationLightboxProps) {
  const resolvePreloadItem = useCallback(
    (index: number) => {
      const item = creations[index];
      return item ? landingPhoto(item.src) : null;
    },
    [creations],
  );

  const { hasMultiple, direction, counterLabel, goPrev, goNext, close, swipeHandlers } =
    useGalleryLightbox({
      total: creations.length,
      activeIndex,
      onChangeIndex,
      resolvePreloadItem,
    });

  const activeCreation = creations[activeIndex] ?? null;
  if (!activeCreation) {
    return null;
  }

  const matchedService =
    services.find((service) => service.slug === activeCreation.suggestedServiceSlug) ?? null;
  const bookingHref = matchedService
    ? `/reservar/${encodeURIComponent(matchedService.slug)}?inspo=${encodeURIComponent(activeCreation.title)}`
    : `/reservar?inspo=${encodeURIComponent(activeCreation.title)}`;

  return (
    <Dialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) close();
      }}
      aria-labelledby="lk-lightbox-title"
      width="min(54rem, 92vw)"
      maxHeight="90dvh"
      padding={0}
    >
      <VStack gap={0} className="lk-portal lk-lightbox-shell">
        <VStack className="lk-lightbox-split">
          <VStack className="lk-lightbox-media-col">
            <VStack
              className="lk-lightbox-stage"
              data-direction={direction}
              onTouchStart={swipeHandlers.onTouchStart}
              onTouchEnd={swipeHandlers.onTouchEnd}
              onTouchCancel={swipeHandlers.onTouchCancel}
            >
              <img
                key={activeCreation.src}
                {...landingPhoto(activeCreation.src)}
                alt={`Set de uñas ${activeCreation.title} (${activeCreation.styleTag}) en ${salonName}`}
                width={activeCreation.width}
                height={activeCreation.height}
                loading="eager"
                decoding="async"
                className="lk-lightbox-img"
              />
            </VStack>
          </VStack>

          <VStack gap={4} justify="between" className="lk-lightbox-info-col">
            <HStack justify="between" align="start" gap={3}>
              <VStack gap={0.5} style={{ minWidth: 0 }}>
                <Heading level={2} id="lk-lightbox-title" className="lk-serif" style={{ fontSize: '1.75rem' }}>
                  {activeCreation.title}
                </Heading>
                <Text type="supporting" color="secondary">
                  {matchedService ? matchedService.name : activeCreation.styleTag}
                </Text>
              </VStack>
              <Button
                label="Cerrar"
                variant="ghost"
                size="md"
                className="lk-icon-touch fx-press"
                isIconOnly
                icon={<X size={18} aria-hidden="true" />}
                onClick={close}
              />
            </HStack>

            <VStack gap={3} className="lk-lightbox-actions">
              <HStack justify="between" align="center" gap={2}>
                <button
                  type="button"
                  className="lk-lightbox-nav fx-press"
                  aria-label="Diseño anterior"
                  disabled={!hasMultiple}
                  onClick={goPrev}
                >
                  <ChevronLeft size={18} aria-hidden="true" />
                  Anterior
                </button>
                <Text
                  type="supporting"
                  color="accent"
                  weight="bold"
                  hasTabularNumbers
                  className="lk-lightbox-counter"
                  aria-hidden="true"
                >
                  {counterLabel}
                </Text>
                <Text className="rb-sr-only" role="status" aria-live="polite" aria-atomic="true">
                  {`${activeCreation.title}, diseño ${counterLabel}`}
                </Text>
                <button
                  type="button"
                  className="lk-lightbox-nav fx-press"
                  aria-label="Siguiente diseño"
                  disabled={!hasMultiple}
                  onClick={goNext}
                >
                  Siguiente
                  <ChevronRight size={18} aria-hidden="true" />
                </button>
              </HStack>
              <Button
                label="Quiero este diseño"
                variant="primary"
                size="lg"
                width="100%"
                className="fx-press"
                href={bookingHref}
              />
              <Text type="supporting" color="secondary" justify="center" textWrap="pretty">
                Desliza o usa las flechas · Guardamos esta referencia automáticamente en tu reserva.
              </Text>
            </VStack>
          </VStack>
        </VStack>
      </VStack>
    </Dialog>
  );
}
