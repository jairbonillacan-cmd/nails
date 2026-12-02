import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isManageLinkExpired, MANAGE_LINK_TTL_DAYS } from './manage-link';

const DAY_MS = 86_400_000;
const END = '2026-03-10T18:00:00.000Z';
const END_MS = Date.parse(END);

describe('isManageLinkExpired', () => {
  it('keeps the link alive before and right after the appointment', () => {
    expect(isManageLinkExpired(END, END_MS - DAY_MS)).toBe(false);
    expect(isManageLinkExpired(END, END_MS + DAY_MS)).toBe(false);
  });

  it('keeps the link alive exactly at the edge of the window', () => {
    expect(isManageLinkExpired(END, END_MS + MANAGE_LINK_TTL_DAYS * DAY_MS)).toBe(false);
  });

  it('expires the link once the window has passed', () => {
    expect(isManageLinkExpired(END, END_MS + MANAGE_LINK_TTL_DAYS * DAY_MS + 1)).toBe(true);
  });

  it('does not lock clients out when the end date cannot be read', () => {
    expect(isManageLinkExpired('not-a-date', END_MS + 1000 * DAY_MS)).toBe(false);
  });

  it('is monotonic: once expired it stays expired', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 400 * DAY_MS }),
        fc.integer({ min: 0, max: 400 * DAY_MS }),
        (a, b) => {
          const earlier = END_MS + Math.min(a, b);
          const later = END_MS + Math.max(a, b);
          if (isManageLinkExpired(END, earlier)) {
            expect(isManageLinkExpired(END, later)).toBe(true);
          }
        },
      ),
    );
  });
});
