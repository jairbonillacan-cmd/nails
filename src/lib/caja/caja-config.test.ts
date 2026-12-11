import { describe, expect, it } from 'vitest';
import { DEFAULT_CAJA_CONFIG, resolveCajaConfig } from './caja-config';

describe('caja-config defaults and resolution', () => {
  it('defaults caja period to today when no preference is stored', () => {
    expect(DEFAULT_CAJA_CONFIG.defaultPeriod).toBe('today');
    expect(resolveCajaConfig(undefined).defaultPeriod).toBe('today');
    expect(resolveCajaConfig({ cajaConfig: undefined }).defaultPeriod).toBe('today');
  });

  it('honors a valid saved defaultPeriod preference', () => {
    const resolved = resolveCajaConfig({
      cajaConfig: {
        ...DEFAULT_CAJA_CONFIG,
        defaultPeriod: 'month',
      },
    });
    expect(resolved.defaultPeriod).toBe('month');
  });
});
