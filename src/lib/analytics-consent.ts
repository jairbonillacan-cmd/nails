export const ANALYTICS_CONSENT_STORAGE_KEY = 'laikona.analyticsConsent';

export type AnalyticsConsentChoice = 'granted' | 'denied';
export type AnalyticsConsentState = AnalyticsConsentChoice | 'unset' | 'unknown';

export function parseAnalyticsConsent(value: unknown): AnalyticsConsentChoice | null {
  if (value === 'granted' || value === 'denied') return value;
  return null;
}

export function shouldAskAnalyticsConsent(
  state: AnalyticsConsentState,
  hasTrackers: boolean,
): boolean {
  return hasTrackers && state === 'unset';
}

export function shouldLoadTrackers(state: AnalyticsConsentState): boolean {
  return state === 'granted';
}
