import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  parseAnalyticsConsent,
  shouldAskAnalyticsConsent,
  shouldLoadTrackers,
  type AnalyticsConsentState,
} from './analytics-consent';

const STATES: AnalyticsConsentState[] = ['granted', 'denied', 'unset', 'unknown'];

describe('analytics consent', () => {
  it('parses only explicit choices', () => {
    expect(parseAnalyticsConsent('granted')).toBe('granted');
    expect(parseAnalyticsConsent('denied')).toBe('denied');
    fc.assert(
      fc.property(fc.string(), (value) => {
        fc.pre(value !== 'granted' && value !== 'denied');
        expect(parseAnalyticsConsent(value)).toBeNull();
      }),
    );
  });

  it('loads trackers only after an explicit yes', () => {
    for (const state of STATES) {
      expect(shouldLoadTrackers(state)).toBe(state === 'granted');
    }
  });

  it('asks only when trackers exist and nothing was chosen yet', () => {
    for (const state of STATES) {
      expect(shouldAskAnalyticsConsent(state, false)).toBe(false);
      expect(shouldAskAnalyticsConsent(state, true)).toBe(state === 'unset');
    }
  });

  it('never asks and loads at the same time', () => {
    for (const state of STATES) {
      expect(shouldAskAnalyticsConsent(state, true) && shouldLoadTrackers(state)).toBe(false);
    }
  });
});
