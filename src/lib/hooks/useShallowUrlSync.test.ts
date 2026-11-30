import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { agendaHref, fidelizacionHref } from '@/lib/admin-links';
import { shallowPushUrl, shallowReplaceUrl } from './useShallowUrlSync';

describe('useShallowUrlSync helpers', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
  });

  it('passes null state to history.replaceState/pushState so Next App Router updates useSearchParams cleanly', () => {
    const replaceState = vi.fn();
    const pushState = vi.fn();
    Object.defineProperty(globalThis, 'window', {
      value: {
        location: {
          origin: 'https://laikona.devand.net',
          pathname: '/admin/citas',
          search: '?view=day',
          hash: '',
        },
        history: {
          state: { __NA: true, _N: true, idx: 1 },
          replaceState,
          pushState,
        },
      },
      configurable: true,
      writable: true,
    });

    const fallback = vi.fn();
    shallowReplaceUrl(agendaHref({ view: 'day' }), fallback);
    expect(replaceState).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();

    const weekUrl = agendaHref({ view: 'week' });
    shallowReplaceUrl(weekUrl, fallback);
    expect(replaceState).toHaveBeenCalledWith(null, '', weekUrl);
    expect(fallback).not.toHaveBeenCalled();

    const listUrl = agendaHref({ view: 'list', date: '2026-12-01' });
    shallowPushUrl(listUrl, fallback);
    expect(pushState).toHaveBeenCalledWith(null, '', listUrl);
    expect(fallback).not.toHaveBeenCalled();

    const loyaltyUrl = fidelizacionHref({ tab: 'cupones' });
    shallowReplaceUrl(loyaltyUrl, fallback);
    expect(fallback).toHaveBeenCalledWith(loyaltyUrl, {
      scroll: false,
    });
  });

  it('satisfies same-route null state and cross-route fallback across arbitrary agenda transitions', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<'day' | 'week' | 'list'>('day', 'week', 'list'),
        fc.constantFrom('2026-11-30', '2026-12-01', '2026-12-05'),
        (view, date) => {
          const replaceState = vi.fn();
          const pushState = vi.fn();
          Object.defineProperty(globalThis, 'window', {
            value: {
              location: {
                origin: 'https://laikona.devand.net',
                pathname: '/admin/citas',
                search: '',
                hash: '',
              },
              history: {
                state: { __NA: true, _N: true },
                replaceState,
                pushState,
              },
            },
            configurable: true,
            writable: true,
          });

          const fallback = vi.fn();
          const sameHref = agendaHref({ view, date });
          shallowPushUrl(sameHref, fallback);
          expect(pushState).toHaveBeenCalledWith(null, '', sameHref);
          expect(fallback).not.toHaveBeenCalled();

          shallowReplaceUrl(sameHref, fallback);
          expect(replaceState).toHaveBeenCalledWith(null, '', sameHref);
          expect(fallback).not.toHaveBeenCalled();

          const crossHref = fidelizacionHref({ tab: 'paquetes' });
          shallowReplaceUrl(crossHref, fallback);
          expect(fallback).toHaveBeenCalledWith(crossHref, { scroll: false });
        },
      ),
      { numRuns: 20 },
    );
  });
});
