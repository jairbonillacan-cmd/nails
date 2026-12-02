import type { ConsentRecord } from './types';

type ConsentLike = Pick<ConsentRecord, 'clientId' | 'acceptedAt' | 'marketingOptIn'>;

function latestConsentByClient(consents: readonly ConsentLike[]): Map<string, ConsentLike> {
  const latestByClient = new Map<string, ConsentLike>();
  for (const consent of consents) {
    const current = latestByClient.get(consent.clientId);
    if (!current || consent.acceptedAt > current.acceptedAt) {
      latestByClient.set(consent.clientId, consent);
    }
  }
  return latestByClient;
}

export function latestMarketingOptIn(
  consents: readonly ConsentLike[],
  clientId: string,
): boolean {
  return latestConsentByClient(consents).get(clientId)?.marketingOptIn ?? false;
}

export function clientIdsWhoDeclinedMarketing(consents: readonly ConsentLike[]): Set<string> {
  const declined = new Set<string>();
  for (const [clientId, consent] of latestConsentByClient(consents)) {
    if (!consent.marketingOptIn) declined.add(clientId);
  }
  return declined;
}
