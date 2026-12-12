'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import { SlidersHorizontal } from 'lucide-react';
import { SurfaceCard } from '@/components/ui';
import {
  NAIL_ALERTS,
  NAIL_BASES,
  NAIL_LENGTHS,
  NAIL_SHAPES,
  type NailAlert,
  type NailBase,
  type NailLength,
  type NailShape,
  type NailTechProfile,
} from './nailTechProfile';

function toggleSingleChoice<T extends string>(current: T | null, next: T): T | null {
  return current === next ? null : next;
}

function toggleAlertChoice(current: readonly NailAlert[], alert: NailAlert): NailAlert[] {
  if (current.includes(alert)) {
    return current.filter((item) => item !== alert);
  }
  return [...current, alert];
}

interface TechChipGroupProps<T extends string> {
  title: string;
  options: readonly T[];
  isSelected: (option: T) => boolean;
  isDisabled: boolean;
  onToggle: (option: T) => void;
}

function TechChipGroup<T extends string>({
  title,
  options,
  isSelected,
  isDisabled,
  onToggle,
}: TechChipGroupProps<T>) {
  return (
    <VStack gap={1.5}>
      <Text type="supporting" weight="semibold">
        {title}
      </Text>
      <HStack gap={1.5} wrap="wrap" role="group" aria-label={title}>
        {options.map((option) => (
          <ToggleButton
            key={option}
            size="sm"
            label={option}
            isPressed={isSelected(option)}
            isDisabled={isDisabled}
            onPressedChange={() => onToggle(option)}
          >
            {option}
          </ToggleButton>
        ))}
      </HStack>
    </VStack>
  );
}

interface ClientNailTechEditorProps {
  value: NailTechProfile;
  canEdit: boolean;
  onChange: (next: NailTechProfile) => void;
}

export function ClientNailTechEditor({
  value,
  canEdit,
  onChange,
}: ClientNailTechEditorProps) {
  const handleShapeToggle = (shape: NailShape) => {
    onChange({
      ...value,
      shape: toggleSingleChoice(value.shape, shape),
    });
  };

  const handleLengthToggle = (length: NailLength) => {
    onChange({
      ...value,
      length: toggleSingleChoice(value.length, length),
    });
  };

  const handleBaseToggle = (base: NailBase) => {
    onChange({
      ...value,
      base: toggleSingleChoice(value.base, base),
    });
  };

  const handleAlertToggle = (alert: NailAlert) => {
    onChange({
      ...value,
      alerts: toggleAlertChoice(value.alerts, alert),
    });
  };

  return (
    <SurfaceCard
      title="Ficha técnica de uñas"
      headingLevel={3}
      icon={<SlidersHorizontal size={15} aria-hidden="true" />}
      tone="subtle"
      padded
    >
      <VStack gap={3}>
        <TechChipGroup
          title="Forma"
          options={NAIL_SHAPES}
          isSelected={(shape) => value.shape === shape}
          isDisabled={!canEdit}
          onToggle={handleShapeToggle}
        />
        <TechChipGroup
          title="Largo"
          options={NAIL_LENGTHS}
          isSelected={(length) => value.length === length}
          isDisabled={!canEdit}
          onToggle={handleLengthToggle}
        />
        <TechChipGroup
          title="Base favorita"
          options={NAIL_BASES}
          isSelected={(base) => value.base === base}
          isDisabled={!canEdit}
          onToggle={handleBaseToggle}
        />
        <TechChipGroup
          title="Alertas y sensibilidad"
          options={NAIL_ALERTS}
          isSelected={(alert) => value.alerts.includes(alert)}
          isDisabled={!canEdit}
          onToggle={handleAlertToggle}
        />
      </VStack>
    </SurfaceCard>
  );
}
