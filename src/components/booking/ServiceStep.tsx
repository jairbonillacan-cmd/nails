'use client';

import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Check } from 'lucide-react';
import { formatCurrency, formatDuration } from '@/lib/format';
import type { PublicServiceDTO, PublicSettingsDTO } from '@/lib/public-dto';
import type { ServiceAddon, ServiceCategory } from '@/lib/types';
import { landingPhoto, servicePhoto } from '../landing/landingContent';
import { formatServicePrice } from './bookingHelpers';
import { ServiceExtrasSection } from './ExtrasStep';
import { findRemovalOptionForService } from './serviceCombos';

interface ServiceStepProps {
  currency: PublicSettingsDTO['currency'];
  categories: ServiceCategory[];
  services: PublicServiceDTO[];
  selectedService: PublicServiceDTO | undefined;
  extraServices: PublicServiceDTO[];
  selectedExtraServiceIds: string[];
  compatibleAddons: ServiceAddon[];
  selectedAddonIds: string[];
  onSelectService: (serviceId: string) => void;
  onPrefetchService?: (serviceId: string) => void;
  onToggleExtraService: (serviceId: string, checked: boolean) => void;
  onToggleAddon: (addonId: string, checked: boolean) => void;
}

const UNCATEGORIZED = 'otros';

export function ServiceStep({
  currency,
  categories,
  services,
  selectedService,
  extraServices,
  selectedExtraServiceIds,
  compatibleAddons,
  selectedAddonIds,
  onSelectService,
  onPrefetchService,
  onToggleExtraService,
  onToggleAddon,
}: ServiceStepProps) {
  const tabs = categories
    .filter((category) => services.some((service) => service.categoryId === category.id))
    .map((category) => ({ id: category.id, label: category.name }));
  if (services.some((service) => !service.categoryId || !categories.some((c) => c.id === service.categoryId))) {
    tabs.push({ id: UNCATEGORIZED, label: 'Otros' });
  }
  const categoryOf = (service: PublicServiceDTO): string =>
    service.categoryId && categories.some((c) => c.id === service.categoryId) ? service.categoryId : UNCATEGORIZED;

  const [activeTab, setActiveTab] = useState<string>(
    selectedService ? categoryOf(selectedService) : (tabs[0]?.id ?? UNCATEGORIZED),
  );
  const visibleServices = tabs.length > 1 ? services.filter((service) => categoryOf(service) === activeTab) : services;
  const activeTabLabel = tabs.find((tab) => tab.id === activeTab)?.label ?? 'Servicios';
  const removalOption = findRemovalOptionForService({
    selectedService,
    compatibleAddons,
    extraServices,
  });
  const isRemovalSelected = removalOption
    ? removalOption.kind === 'addon'
      ? selectedAddonIds.includes(removalOption.addon.id)
      : selectedExtraServiceIds.includes(removalOption.service.id)
    : false;
  const removalDetailsLabel = removalOption
    ? removalOption.kind === 'addon'
      ? `${removalOption.addon.name} (+${formatDuration(removalOption.addon.extraMinutes)} · +${formatCurrency(removalOption.addon.extraPriceCents, currency)})`
      : `${removalOption.service.name} (+${formatDuration(removalOption.service.durationMinutes)} · +${formatCurrency(removalOption.service.priceCents, currency)})`
    : '';
  const handleToggleRemoval = () => {
    if (!removalOption) return;
    if (removalOption.kind === 'addon') {
      onToggleAddon(removalOption.addon.id, !isRemovalSelected);
      return;
    }
    onToggleExtraService(removalOption.service.id, !isRemovalSelected);
  };

  return (
    <VStack gap={4} className="fx-step-in rb-step-section">
      <VStack gap={0.5} className="rb-step-head">
        <Heading level={2} className="lk-serif rb-h2">
          Servicios
        </Heading>
        <Text color="secondary" className="rb-step-sub">
          {selectedService
            ? 'Si deseas, agrega nail art o extras abajo y pulsa Continuar.'
            : 'Elige un servicio para ver fechas y horarios disponibles.'}
        </Text>
      </VStack>

      {tabs.length > 1 ? (
        <VStack className="rb-srv-tabs" style={{ maxWidth: '100%', minWidth: 0 }}>
          <TabList value={activeTab} onChange={setActiveTab} size="md" role="tablist">
            {tabs.map((tab) => (
              <Tab
                key={tab.id}
                value={tab.id}
                label={tab.label}
                panelId={`rb-srv-panel-${tab.id}`}
              />
            ))}
          </TabList>
        </VStack>
      ) : null}

      <VStack
        key={activeTab}
        gap={0}
        id={`rb-srv-panel-${activeTab}`}
        role={tabs.length > 1 ? 'tabpanel' : undefined}
        aria-label={tabs.length > 1 ? activeTabLabel : undefined}
      >
        <ul className="rb-services fx-step-in fx-stagger" aria-label="Servicios">
          {visibleServices.map((service, index) => {
            const isSelected = service.id === selectedService?.id;
            const photoSrc = servicePhoto(service.slug, service.imageUrl);
            const isAboveFold = index < 3;
            return (
              <li key={service.id}>
                <button
                  type="button"
                  className="rb-opt rb-service fx-card-lift fx-press"
                  aria-pressed={isSelected}
                  onMouseEnter={() => onPrefetchService?.(service.id)}
                  onPointerDown={() => onPrefetchService?.(service.id)}
                  onFocus={() => onPrefetchService?.(service.id)}
                  onClick={() => onSelectService(service.id)}
                >
                  <img
                    className="rb-service-img"
                    {...landingPhoto(photoSrc, '(max-width: 47.5rem) 5.5rem, 16rem')}
                    alt=""
                    width={320}
                    height={240}
                    loading={isAboveFold ? 'eager' : 'lazy'}
                    fetchPriority={index === 0 ? 'high' : undefined}
                    decoding="async"
                  />
                  <VStack gap={1} className="rb-service-body">
                    <Text weight="medium" className="lk-serif rb-service-name">
                      {service.name}
                    </Text>
                    {service.description ? (
                      <Text type="supporting" color="secondary" textWrap="pretty" className="rb-service-desc">
                        {service.description}
                      </Text>
                    ) : null}
                    <HStack justify="between" gap={2} wrap="wrap" className="rb-service-meta">
                      <Text type="supporting" color="secondary" hasTabularNumbers>
                        {formatDuration(service.durationMinutes)}
                      </Text>
                      <Text weight="bold" color="accent" hasTabularNumbers>
                        {formatServicePrice(service.priceCents, service.isStartingPrice, currency)}
                      </Text>
                    </HStack>
                  </VStack>
                  <Text color="inherit" className="rb-check rb-check-round" data-on={isSelected ? 'true' : 'false'} aria-hidden="true">
                    <Check size={16} />
                  </Text>
                </button>
              </li>
            );
          })}
        </ul>
      </VStack>

      {selectedService && removalOption ? (
        <HStack
          justify="between"
          align="center"
          gap={3}
          wrap="wrap"
          className="rb-removal-prompt"
          data-selected={isRemovalSelected ? 'true' : 'false'}
        >
          <VStack gap={0.5} className="rb-grow">
            <Text weight="semibold" size="sm">
              ¿Traes gel o acrílico puesto?
            </Text>
            <Text type="supporting" color="secondary" hasTabularNumbers textWrap="pretty">
              {removalDetailsLabel}
            </Text>
          </VStack>
          <button
            type="button"
            className="rb-opt rb-removal-btn fx-press"
            aria-pressed={isRemovalSelected}
            onClick={handleToggleRemoval}
          >
            <Text
              color="inherit"
              className="rb-check"
              data-on={isRemovalSelected ? 'true' : 'false'}
              aria-hidden="true"
            >
              <Check size={14} />
            </Text>
            <Text color="inherit" weight="semibold" size="sm">
              {isRemovalSelected ? 'Retiro agregado' : 'Sí, agregar retiro'}
            </Text>
          </button>
        </HStack>
      ) : null}

      {selectedService ? (
        <ServiceExtrasSection
          currency={currency}
          selectedServiceName={selectedService.name}
          extraServices={extraServices}
          selectedExtraServiceIds={selectedExtraServiceIds}
          compatibleAddons={compatibleAddons}
          selectedAddonIds={selectedAddonIds}
          onToggleExtraService={onToggleExtraService}
          onToggleAddon={onToggleAddon}
        />
      ) : null}
    </VStack>
  );
}
