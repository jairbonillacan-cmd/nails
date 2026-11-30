import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('uses history.replaceState/pushState synchronously on same pathname without calling Next router', () => {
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
          state: { idx: 1 },
          replaceState,
          pushState,
        },
      },
      configurable: true,
      writable: true,
    });

    const fallback = vi.fn();
    shallowReplaceUrl('/admin/citas?view=day', fallback);
    expect(replaceState).not.toHaveBeenCalled();
    expect(fallback).not.toHaveBeenCalled();

    shallowReplaceUrl('/admin/citas?view=week', fallback);
    expect(replaceState).toHaveBeenCalledWith(
      { idx: 1 },
      '',
      '/admin/citas?view=week',
    );
    expect(fallback).not.toHaveBeenCalled();

    shallowPushUrl('/admin/citas?view=list&date=2026-12-01', fallback);
    expect(pushState).toHaveBeenCalledWith(
      { idx: 1 },
      '',
      '/admin/citas?view=list&date=2026-12-01',
    );
    expect(fallback).not.toHaveBeenCalled();

    shallowReplaceUrl('/admin/fidelizacion?tab=cupones', fallback);
    expect(fallback).toHaveBeenCalledWith('/admin/fidelizacion?tab=cupones', {
      scroll: false,
    });
  });
});
