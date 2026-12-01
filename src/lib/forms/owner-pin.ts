export const OWNER_PIN_MIN_LENGTH = 4;
export const OWNER_PIN_MAX_LENGTH = 6;

export function normalizeOwnerPinInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, OWNER_PIN_MAX_LENGTH);
}

export function isOwnerPinReady(pin: string): boolean {
  return (
    /^\d+$/.test(pin) &&
    pin.length >= OWNER_PIN_MIN_LENGTH &&
    pin.length <= OWNER_PIN_MAX_LENGTH
  );
}
