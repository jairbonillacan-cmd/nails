import { describe, expect, it, vi } from 'vitest';
import { shareWithNavigator, supportsWebShare } from './useWebShare';

describe('useWebShare helpers', () => {
  it('detects navigator.share availability without throwing on undefined navigator', () => {
    expect(supportsWebShare(undefined)).toBe(false);
    expect(supportsWebShare({})).toBe(false);
    expect(supportsWebShare({ share: vi.fn(async () => {}) })).toBe(true);
  });

  it('returns shared on successful share invocation', async () => {
    const share = vi.fn(async () => {});
    const outcome = await shareWithNavigator(
      {
        title: 'LAIKONA NAILS',
        text: 'Tu enlace',
        url: 'https://laikona.devand.net/reservar',
      },
      { share },
    );
    expect(outcome).toBe('shared');
    expect(share).toHaveBeenCalledWith({
      title: 'LAIKONA NAILS',
      text: 'Tu enlace',
      url: 'https://laikona.devand.net/reservar',
    });
  });

  it('handles AbortError cleanly as aborted and returns unsupported when missing', async () => {
    const abortError = new Error('User cancelled');
    abortError.name = 'AbortError';
    const outcome = await shareWithNavigator(
      { title: 'Cita', url: 'https://laikona.devand.net/cita/abc' },
      { share: vi.fn(async () => Promise.reject(abortError)) },
    );
    expect(outcome).toBe('aborted');

    const unsupported = await shareWithNavigator(
      { title: 'Cita', url: 'https://laikona.devand.net/cita/abc' },
      {},
    );
    expect(unsupported).toBe('unsupported');
  });
});
