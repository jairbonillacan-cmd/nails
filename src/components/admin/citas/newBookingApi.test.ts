import { describe, expect, it } from 'vitest';
import { validateNewBookingInput } from './newBookingApi';
import type { QuickSlotOption } from './NewBookingSlotStep';

const slot = { staffId: 'staff-tere', startAt: '2026-12-02T16:00:00.000Z' } as QuickSlotOption;

describe('validateNewBookingInput', () => {
  const base = {
    serviceId: 'svc-rubber',
    selectedSlot: slot,
    clientName: 'Ana López',
    clientPhone: '222 123 4567',
  };

  it('accepts an empty or valid optional client email', () => {
    expect(validateNewBookingInput(base)).toBeNull();
    expect(validateNewBookingInput({ ...base, clientEmail: '   ' })).toBeNull();
    expect(validateNewBookingInput({ ...base, clientEmail: 'ana@gmail.com' })).toBeNull();
  });

  it('rejects a malformed client email with a friendly message', () => {
    expect(validateNewBookingInput({ ...base, clientEmail: 'ana@' })).toBe(
      'Revisa el correo de la clienta o déjalo vacío.',
    );
  });
});
