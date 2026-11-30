import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  OWNER_PIN_MAX_LENGTH,
  OWNER_PIN_MIN_LENGTH,
  isOwnerPinReady,
  normalizeOwnerPinInput,
} from './owner-pin';

describe('owner PIN input', () => {
  it('keeps only digits and caps the length so pasted or autofilled values still work', () => {
    expect(normalizeOwnerPinInput(' 12-34 ')).toBe('1234');
    expect(normalizeOwnerPinInput('1234567890')).toBe('123456');
    expect(normalizeOwnerPinInput('abc')).toBe('');
  });

  it('is ready only with 4 to 6 digits', () => {
    expect(isOwnerPinReady('123')).toBe(false);
    expect(isOwnerPinReady('1234')).toBe(true);
    expect(isOwnerPinReady('123456')).toBe(true);
    expect(isOwnerPinReady('1234567')).toBe(false);
    expect(isOwnerPinReady('12a4')).toBe(false);
  });

  it('normalized input is always digits within the allowed length', () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const pin = normalizeOwnerPinInput(raw);
        expect(/^\d*$/.test(pin)).toBe(true);
        expect(pin.length).toBeLessThanOrEqual(OWNER_PIN_MAX_LENGTH);
        expect(isOwnerPinReady(pin)).toBe(pin.length >= OWNER_PIN_MIN_LENGTH);
      }),
    );
  });
});
