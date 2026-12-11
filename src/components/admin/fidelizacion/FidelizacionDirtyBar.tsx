'use client';

import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { RotateCcw, Save } from 'lucide-react';
import { StatusTag } from '@/components/ui';
import type { FidelizacionTabParam } from '@/lib/admin-links';

interface FidelizacionDirtyBarProps {
  activeTab: FidelizacionTabParam;
  savingLoyalty: boolean;
  onGoToStamps: () => void;
  onDiscard: () => void;
  onSave: () => void;
}

export function FidelizacionDirtyBar({
  activeTab,
  savingLoyalty,
  onGoToStamps,
  onDiscard,
  onSave,
}: FidelizacionDirtyBarProps) {
  return (
    <HStack
      className="ad-sticky-bar fx-sheet-in"
      justify="between"
      align="center"
      gap={3}
      wrap="wrap"
      role="region"
      aria-label="Cambios sin guardar en tarjeta de sellos"
    >
      <HStack gap={2} align="center" wrap="wrap">
        <StatusTag label="Sin guardar" tone="warning" />
        <Text size="sm" weight="medium">
          Tienes cambios pendientes en tu tarjeta de sellos.
        </Text>
      </HStack>
      <HStack gap={2} align="center" wrap="wrap">
        {activeTab !== 'sellos' ? (
          <Button
            type="button"
            label="Ir a Sellos"
            variant="ghost"
            size="sm"
            onClick={onGoToStamps}
          />
        ) : null}
        <Button
          type="button"
          label="Descartar"
          variant="ghost"
          size="sm"
          icon={<RotateCcw size={14} aria-hidden="true" />}
          isDisabled={savingLoyalty}
          onClick={onDiscard}
        />
        <Button
          type="button"
          label={savingLoyalty ? 'Guardando…' : 'Guardar cambios'}
          variant="primary"
          size="sm"
          icon={<Save size={14} aria-hidden="true" />}
          isLoading={savingLoyalty}
          isDisabled={savingLoyalty}
          onClick={onSave}
        />
      </HStack>
    </HStack>
  );
}
