import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { clientIdsWhoDeclinedMarketing, latestMarketingOptIn } from './marketing-consent';

const consent = (clientId: string, acceptedAt: string, marketingOptIn: boolean) => ({
  clientId,
  acceptedAt,
  marketingOptIn,
});

describe('marketing consent', () => {
  it('defaults to no marketing when the client never answered, without marking her as declined', () => {
    expect(latestMarketingOptIn([], 'cli_1')).toBe(false);
    expect(clientIdsWhoDeclinedMarketing([]).has('cli_1')).toBe(false);
  });

  it('honors the most recent answer, so an opt-out wins over an older opt-in', () => {
    const records = [
      consent('cli_1', '2026-01-01T00:00:00Z', true),
      consent('cli_1', '2026-03-01T00:00:00Z', false),
      consent('cli_1', '2026-02-01T00:00:00Z', true),
    ];
    expect(latestMarketingOptIn(records, 'cli_1')).toBe(false);
    expect(clientIdsWhoDeclinedMarketing(records).has('cli_1')).toBe(true);
  });

  it('a client who answered is either opted in or declined, never both, in any order', () => {
    const recordArb = fc.record({
      clientId: fc.constantFrom('a', 'b', 'c'),
      acceptedAt: fc
        .integer({ min: 0, max: 10_000 })
        .map((n) => new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString()),
      marketingOptIn: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.uniqueArray(recordArb, { maxLength: 30, selector: (r) => r.acceptedAt }), (records) => {
        const declined = clientIdsWhoDeclinedMarketing(records);
        const reversedDeclined = clientIdsWhoDeclinedMarketing([...records].reverse());
        for (const id of ['a', 'b', 'c']) {
          const answered = records.some((r) => r.clientId === id);
          const optedIn = latestMarketingOptIn(records, id);
          expect(declined.has(id)).toBe(answered && !optedIn);
          expect(reversedDeclined.has(id)).toBe(declined.has(id));
        }
      }),
    );
  });
});
