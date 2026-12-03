import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  clearAdminCacheForTests,
  fetchAdminCached,
  getAdminCacheSnapshot,
  isAdminCacheStale,
  setAdminCacheScope,
} from './useAdminCache';

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('admin cache scope adoption', () => {
  afterEach(() => {
    clearAdminCacheForTests();
  });

  it('keeps a response that started before the session scope was set', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 1, maxLength: 40 }), fc.integer(), async (scope, payload) => {
        clearAdminCacheForTests();
        const response = deferred<{ value: number }>();
        const pending = fetchAdminCached('/api/admin/reports?period=month', () => response.promise);
        setAdminCacheScope(scope);
        response.resolve({ value: payload });
        await pending;
        expect(getAdminCacheSnapshot<{ value: number }>('/api/admin/reports?period=month')).toEqual({
          value: payload,
        });
        expect(isAdminCacheStale('/api/admin/reports?period=month', 60_000)).toBe(false);
      }),
    );
  });

  it('still drops a response when the session switches to another account mid-flight', async () => {
    setAdminCacheScope('owner-a');
    const response = deferred<{ value: number }>();
    const pending = fetchAdminCached('/api/admin/reports?period=month', () => response.promise).catch(
      () => undefined,
    );
    setAdminCacheScope('owner-b');
    response.resolve({ value: 1 });
    await pending;
    expect(getAdminCacheSnapshot('/api/admin/reports?period=month')).toBeUndefined();
  });
});
