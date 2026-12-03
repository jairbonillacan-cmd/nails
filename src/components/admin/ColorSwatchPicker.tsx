'use client';

import { HStack } from '@astryxdesign/core/HStack';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import { Check } from 'lucide-react';
import type { AccentPreset } from '@/lib/theme-presets';

interface ColorSwatchPickerProps {
  presets: readonly AccentPreset[];
  selectedLight: string;
  selectedDark: string;
  onSelect: (preset: AccentPreset) => void;
}

export function ColorSwatchPicker({
  presets,
  selectedLight,
  selectedDark,
  onSelect,
}: ColorSwatchPickerProps) {
  const normalizedLight = selectedLight.trim().toLowerCase();
  const normalizedDark = selectedDark.trim().toLowerCase();

  return (
    <VStack gap={2}>
      <Text type="label" color="secondary" weight="semibold">
        Colores recomendados
      </Text>
      <HStack gap={2} wrap="wrap" role="group" aria-label="Colores recomendados para tu salón">
        {presets.map((preset) => {
          const isSelected =
            normalizedLight === preset.light.toLowerCase() &&
            normalizedDark === preset.dark.toLowerCase();
          return (
            <ToggleButton
              key={preset.label}
              size="sm"
              label={preset.label}
              isPressed={isSelected}
              onPressedChange={() => onSelect(preset)}
              icon={isSelected ? <Check size={13} aria-hidden="true" /> : undefined}
            >
              <HStack gap={1.5} align="center">
                <HStack gap={0.5} align="center" aria-hidden="true">
                  <Text
                    className="ad-swatch"
                    style={{ backgroundColor: preset.light }}
                  >
                    {'\u200B'}
                  </Text>
                  <Text
                    className="ad-swatch"
                    style={{ backgroundColor: preset.dark, marginInlineStart: '-0.45rem' }}
                  >
                    {'\u200B'}
                  </Text>
                </HStack>
                <Text color="inherit" size="sm" weight="semibold">
                  {preset.label}
                </Text>
              </HStack>
            </ToggleButton>
          );
        })}
      </HStack>
    </VStack>
  );
}
