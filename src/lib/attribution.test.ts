import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ATTRIBUTION_CHANNEL_LABELS,
  appendUtmParams,
  classifyAttributionChannel,
  sanitizeUtmToken,
} from './attribution';

describe('attribution domain', () => {
  it('sanitizes tokens, drops phone-like digits, and preserves safe slugs', () => {
    expect(sanitizeUtmToken('  IG Bio / Links!! ')).toBe('ig_bio_links');
    expect(sanitizeUtmToken('2224123987')).toBeNull();
    expect(sanitizeUtmToken('   ')).toBeNull();
    expect(sanitizeUtmToken('a'.repeat(90))).toHaveLength(60);
  });

  it('classifies salon channels deterministically', () => {
    expect(classifyAttributionChannel({ source: 'manual' })).toBe('recepcion');
    expect(classifyAttributionChannel({ source: 'walk_in' })).toBe('recepcion');
    expect(classifyAttributionChannel({ source: 'whatsapp' })).toBe('whatsapp');
    expect(
      classifyAttributionChannel({
        source: 'web',
        utmSource: 'ig_bio',
        utmMedium: 'links',
      }),
    ).toBe('ig_bio');
    expect(
      classifyAttributionChannel({
        source: 'web',
        utmSource: 'ig_reel',
        utmMedium: 'social',
      }),
    ).toBe('ig_social');
    expect(
      classifyAttributionChannel({
        source: 'web',
        utmSource: 'qr_mostrador',
        utmMedium: 'qr',
      }),
    ).toBe('qr_salon');
    expect(
      classifyAttributionChannel({
        source: 'web',
        utmSource: 'retoque',
        utmMedium: 'link_cita',
      }),
    ).toBe('retoque');
    expect(
      classifyAttributionChannel({
        source: 'web',
        utmSource: 'google',
        utmMedium: 'maps',
      }),
    ).toBe('google');
    expect(classifyAttributionChannel({ source: 'web' })).toBe('directo');
  });

  it('appends sanitized UTM params without losing existing query parameters or hashes', () => {
    expect(
      appendUtmParams('/reservar/rubber?staff=karla#paso-1', {
        utmSource: 'ig_bio',
        utmMedium: 'links',
      }),
    ).toBe('/reservar/rubber?staff=karla&utm_source=ig_bio&utm_medium=links#paso-1');
    expect(
      appendUtmParams('https://laikonanails.com/reservar', {
        utmSource: 'qr_mesa',
        utmMedium: 'qr',
      }),
    ).toBe('https://laikonanails.com/reservar?utm_source=qr_mesa&utm_medium=qr');
  });

  it('guarantees idempotent sanitization and always maps to a labeled channel', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 100 }),
        fc.constantFrom<'web' | 'whatsapp' | 'manual' | 'walk_in'>(
          'web',
          'whatsapp',
          'manual',
          'walk_in',
        ),
        (raw, source) => {
          const once = sanitizeUtmToken(raw);
          if (once !== null) {
            expect(once.length).toBeLessThanOrEqual(60);
            expect(once).toMatch(/^[a-z0-9_-]+$/);
            expect(sanitizeUtmToken(once)).toBe(once);
          }
          const channel = classifyAttributionChannel({ source, utmSource: raw });
          expect(ATTRIBUTION_CHANNEL_LABELS[channel]).toBeTruthy();
        },
      ),
    );
  });
});
