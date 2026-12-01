'use client';

import { TextInput } from '@astryxdesign/core/TextInput';
import { normalizeOwnerPinInput } from '@/lib/forms/owner-pin';

interface OwnerPinFieldProps {
  value: string;
  onChange: (pin: string) => void;
  isDisabled?: boolean;
  hasAutoFocus?: boolean;
  onEnter?: () => void;
}

export function OwnerPinField({
  value,
  onChange,
  isDisabled = false,
  hasAutoFocus = true,
  onEnter,
}: OwnerPinFieldProps) {
  return (
    <TextInput
      type="password"
      label="PIN de dueña"
      description="De 4 a 6 números. Lo cambias en Ajustes › Seguridad."
      placeholder="••••"
      inputMode="numeric"
      autoComplete="off"
      enterKeyHint="done"
      containerClassName="ad-pin-input"
      hasAutoFocus={hasAutoFocus}
      isRequired
      isDisabled={isDisabled}
      value={value}
      onEnter={onEnter}
      onChange={(next) => onChange(normalizeOwnerPinInput(next))}
    />
  );
}
