'use client';

import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';
import { getDateKeyInTimezone } from '@/lib/format';
import { humanizeError } from '@/lib/errors/humanize';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { isImeComposingKeyEvent } from '@/lib/keyboard/ime';
import type { BookingStatus, BookingWithRelations } from '@/lib/types';
import type { AdminOverviewPayload } from '@/components/admin/AdminProvider';

export type AdminDomainScope = 'loyalty' | 'brand' | 'settings' | 'integrations';

export const ADMIN_CACHE_KEYS = {
  overview: '/api/admin/overview',
  overviewLite: '/api/admin/overview?scope=lite',
  bookings: '/api/admin/bookings',
  cash: '/api/admin/cash',
  inventory: '/api/admin/inventory',
  domain: (scope: AdminDomainScope) => `/api/admin/domain?scope=${scope}`,
  clients: '/api/admin/clients',
  clientsInactive: (days: number) => `/api/admin/clients?inactiveDays=${days}`,
  packages: '/api/admin/packages',
  campaigns: '/api/admin/campaigns?birthdayWindowDays=7&inactiveDays=45',
  reports: (period: string) => `/api/admin/reports?period=${encodeURIComponent(period)}`,
  reportsVitals: '/api/admin/reports/vitals',
  whatsappThreadsBase: '/api/admin/whatsapp/threads',
  whatsappThreads: (filter = 'all', q = '') => {
    const params = new URLSearchParams();
    if (filter && filter !== 'all') params.set('filter', filter);
    if (q.trim()) params.set('q', q.trim());
    params.set('limit', '100');
    return `/api/admin/whatsapp/threads?${params.toString()}`;
  },
  whatsappThreadDetail: (threadId: string) =>
    `/api/admin/whatsapp/threads/${encodeURIComponent(threadId)}`,
  whatsappReminders: '/api/admin/whatsapp/reminders',
  whatsappSettings: '/api/admin/whatsapp/settings',
} as const;

export type AdminCacheDomain =
  | 'bookings'
  | 'cash'
  | 'clients'
  | 'inventory'
  | 'loyalty'
  | 'packages'
  | 'campaigns'
  | 'staff'
  | 'services'
  | 'availability'
  | 'whatsapp'
  | 'settings';

const REPORTS_CACHE_PREFIX = '/api/admin/reports';
const CAMPAIGNS_CACHE_PREFIX = '/api/admin/campaigns';
const DOMAIN_CACHE_PREFIX = '/api/admin/domain';

const DOMAIN_CACHE_PREFIXES: Record<AdminCacheDomain, readonly string[]> = {
  bookings: [
    ADMIN_CACHE_KEYS.bookings,
    ADMIN_CACHE_KEYS.cash,
    REPORTS_CACHE_PREFIX,
    ADMIN_CACHE_KEYS.clients,
    ADMIN_CACHE_KEYS.packages,
    CAMPAIGNS_CACHE_PREFIX,
    ADMIN_CACHE_KEYS.whatsappThreadsBase,
    ADMIN_CACHE_KEYS.whatsappReminders,
    ADMIN_CACHE_KEYS.domain('loyalty'),
    ADMIN_CACHE_KEYS.domain('settings'),
    ADMIN_CACHE_KEYS.domain('integrations'),
  ],
  cash: [ADMIN_CACHE_KEYS.cash, ADMIN_CACHE_KEYS.bookings, REPORTS_CACHE_PREFIX],
  clients: [
    ADMIN_CACHE_KEYS.clients,
    ADMIN_CACHE_KEYS.bookings,
    CAMPAIGNS_CACHE_PREFIX,
    ADMIN_CACHE_KEYS.packages,
    ADMIN_CACHE_KEYS.whatsappThreadsBase,
    ADMIN_CACHE_KEYS.domain('loyalty'),
  ],
  inventory: [ADMIN_CACHE_KEYS.inventory],
  loyalty: [
    ADMIN_CACHE_KEYS.domain('loyalty'),
    ADMIN_CACHE_KEYS.domain('settings'),
    ADMIN_CACHE_KEYS.packages,
    ADMIN_CACHE_KEYS.clients,
    ADMIN_CACHE_KEYS.cash,
    CAMPAIGNS_CACHE_PREFIX,
  ],
  packages: [
    ADMIN_CACHE_KEYS.packages,
    ADMIN_CACHE_KEYS.clients,
    ADMIN_CACHE_KEYS.cash,
    ADMIN_CACHE_KEYS.bookings,
    ADMIN_CACHE_KEYS.domain('loyalty'),
    REPORTS_CACHE_PREFIX,
  ],
  campaigns: [
    CAMPAIGNS_CACHE_PREFIX,
    ADMIN_CACHE_KEYS.clients,
    ADMIN_CACHE_KEYS.whatsappThreadsBase,
  ],
  staff: [
    ADMIN_CACHE_KEYS.bookings,
    ADMIN_CACHE_KEYS.cash,
    REPORTS_CACHE_PREFIX,
    ADMIN_CACHE_KEYS.domain('settings'),
    ADMIN_CACHE_KEYS.domain('integrations'),
  ],
  services: [
    ADMIN_CACHE_KEYS.bookings,
    REPORTS_CACHE_PREFIX,
    ADMIN_CACHE_KEYS.packages,
    ADMIN_CACHE_KEYS.domain('brand'),
    ADMIN_CACHE_KEYS.domain('loyalty'),
  ],
  availability: [REPORTS_CACHE_PREFIX, ADMIN_CACHE_KEYS.bookings],
  whatsapp: [
    ADMIN_CACHE_KEYS.whatsappThreadsBase,
    ADMIN_CACHE_KEYS.whatsappReminders,
    ADMIN_CACHE_KEYS.whatsappSettings,
    ADMIN_CACHE_KEYS.domain('integrations'),
  ],
  settings: [
    REPORTS_CACHE_PREFIX,
    ADMIN_CACHE_KEYS.whatsappSettings,
    CAMPAIGNS_CACHE_PREFIX,
    ADMIN_CACHE_KEYS.bookings,
    DOMAIN_CACHE_PREFIX,
  ],
};

export class AdminFetchError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = 'AdminFetchError';
    this.status = status;
    this.code = code;
  }
}

export async function fetchAdminJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetchJsonWithTimeout<T>(url, { cache: 'no-store', signal });
  if (res.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  if (!res.ok) {
    const rawCode =
      res.data && typeof res.data === 'object' && 'code' in res.data
        ? (res.data as { code?: unknown }).code
        : null;
    const code = typeof rawCode === 'string' && rawCode.trim() ? rawCode.trim() : null;
    throw new AdminFetchError(
      humanizeError(
        res.error,
        'No pudimos cargar esta información. Intenta actualizar la vista.',
      ),
      res.status,
      code,
    );
  }
  return res.data;
}

interface CacheEntry<T> {
  data: T | undefined;
  hasData: boolean;
  error: Error | null;
  isValidating: boolean;
  updatedAt: number;
  scope: string;
  invalidatedSeq: number;
}

interface InFlightEntry {
  promise: Promise<unknown>;
  controller: AbortController;
  scope: string;
  consumers: number;
  isPrefetch: boolean;
}

let activeScope: string | null = null;
const cacheStore = new Map<string, CacheEntry<unknown>>();
const inFlightStore = new Map<string, InFlightEntry>();
const keyListeners = new Map<string, Set<() => void>>();

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof Error && err.name === 'AbortError') ||
    (typeof DOMException !== 'undefined' &&
      err instanceof DOMException &&
      err.name === 'AbortError')
  );
}

function notifyKey(key: string): void {
  const listeners = keyListeners.get(key);
  if (!listeners) return;
  for (const listener of Array.from(listeners)) {
    listener();
  }
}

function notifyAll(): void {
  for (const listeners of Array.from(keyListeners.values())) {
    for (const listener of Array.from(listeners)) {
      listener();
    }
  }
}

function subscribeKey(key: string, listener: () => void): () => void {
  let listeners = keyListeners.get(key);
  if (!listeners) {
    listeners = new Set();
    keyListeners.set(key, listeners);
  }
  listeners.add(listener);
  return () => {
    const current = keyListeners.get(key);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      keyListeners.delete(key);
    }
  };
}

export function setAdminCacheScope(nextScope: string | null): void {
  if (nextScope === activeScope) return;
  if (activeScope === null && nextScope !== null) {
    activeScope = nextScope;
    for (const [key, entry] of Array.from(cacheStore.entries())) {
      if (entry.scope === '') {
        cacheStore.set(key, { ...entry, scope: nextScope });
      }
    }
    for (const entry of Array.from(inFlightStore.values())) {
      if (entry.scope === '') {
        entry.scope = nextScope;
      }
    }
    return;
  }
  for (const entry of Array.from(inFlightStore.values())) {
    entry.controller.abort();
  }
  inFlightStore.clear();
  cacheStore.clear();
  activeScope = nextScope;
  notifyAll();
}

export function getAdminCacheSnapshot<T>(key: string): T | undefined {
  const entry = cacheStore.get(key);
  if (!entry || !entry.hasData) return undefined;
  return entry.data as T;
}

function getCacheRecord<T>(key: string): CacheEntry<T> | undefined {
  return cacheStore.get(key) as CacheEntry<T> | undefined;
}

export function mutateAdminCache<T>(
  key: string,
  updater: T | ((previous: T | undefined) => T | undefined),
): T | undefined {
  const existing = cacheStore.get(key);
  const previous = existing?.hasData ? (existing.data as T) : undefined;
  const next =
    typeof updater === 'function'
      ? (updater as (prev: T | undefined) => T | undefined)(previous)
      : updater;

  if (next === undefined) {
    cacheStore.delete(key);
  } else {
    cacheStore.set(key, {
      data: next,
      hasData: true,
      error: null,
      isValidating: existing?.isValidating ?? false,
      updatedAt: Date.now(),
      scope: activeScope ?? '',
      invalidatedSeq: existing?.invalidatedSeq ?? 0,
    });
  }
  notifyKey(key);
  return next;
}

export function getAdminOverviewCacheSnapshot(): AdminOverviewPayload | undefined {
  return (
    getAdminCacheSnapshot<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite) ??
    getAdminCacheSnapshot<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview)
  );
}

export function mutateAdminOverviewCache(
  updater:
    | AdminOverviewPayload
    | ((previous: AdminOverviewPayload | undefined) => AdminOverviewPayload | undefined),
): AdminOverviewPayload | undefined {
  const next = mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite, updater);
  if (cacheStore.has(ADMIN_CACHE_KEYS.overview)) {
    mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, () => next);
  }
  return next;
}

export function isAdminCacheStale(key: string, staleTimeMs = 0): boolean {
  const entry = cacheStore.get(key);
  const currentScope = activeScope ?? '';
  if (!entry || !entry.hasData || entry.scope !== currentScope || entry.updatedAt === 0) {
    return true;
  }
  if (staleTimeMs <= 0) return false;
  return Date.now() - entry.updatedAt >= staleTimeMs;
}

export function invalidateAdminCache(prefix?: string): void {
  if (!prefix) {
    for (const entry of Array.from(inFlightStore.values())) {
      entry.controller.abort();
    }
    inFlightStore.clear();
    cacheStore.clear();
    notifyAll();
    return;
  }

  const touched = new Set<string>();
  for (const [key, entry] of Array.from(cacheStore.entries())) {
    if (key.startsWith(prefix)) {
      if (entry.hasData) {
        cacheStore.set(key, {
          ...entry,
          updatedAt: 0,
          isValidating: false,
          invalidatedSeq: entry.invalidatedSeq + 1,
        });
      } else {
        cacheStore.delete(key);
      }
      touched.add(key);
    }
  }
  for (const [key, entry] of Array.from(inFlightStore.entries())) {
    if (key.startsWith(prefix)) {
      entry.controller.abort();
      inFlightStore.delete(key);
      touched.add(key);
    }
  }
  for (const key of Array.from(touched)) {
    notifyKey(key);
  }
}

export function invalidateAdminDomain(
  domain: AdminCacheDomain,
  ...extraDomains: AdminCacheDomain[]
): void {
  const prefixes = new Set<string>();
  for (const prefix of DOMAIN_CACHE_PREFIXES[domain]) {
    prefixes.add(prefix);
  }
  for (const extra of extraDomains) {
    for (const prefix of DOMAIN_CACHE_PREFIXES[extra]) {
      prefixes.add(prefix);
    }
  }
  for (const prefix of Array.from(prefixes)) {
    invalidateAdminCache(prefix);
  }
}

export function clearAdminCacheForTests(): void {
  for (const entry of Array.from(inFlightStore.values())) {
    entry.controller.abort();
  }
  inFlightStore.clear();
  cacheStore.clear();
  keyListeners.clear();
  activeScope = null;
}

function runCachedFetch<T>(
  key: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
  options: { force?: boolean; staleTimeMs?: number; isPrefetch?: boolean },
): { promise: Promise<T>; release: () => void } {
  const requestScope = activeScope ?? '';
  const staleTimeMs = options.staleTimeMs ?? 0;

  if (!options.force && staleTimeMs > 0) {
    const existing = cacheStore.get(key);
    if (
      existing &&
      existing.hasData &&
      existing.scope === requestScope &&
      existing.updatedAt > 0 &&
      Date.now() - existing.updatedAt < staleTimeMs
    ) {
      return {
        promise: Promise.resolve(existing.data as T),
        release: () => undefined,
      };
    }
  }

  const existingInFlight = inFlightStore.get(key);
  if (
    existingInFlight &&
    existingInFlight.scope === requestScope &&
    !existingInFlight.controller.signal.aborted
  ) {
    if (!options.isPrefetch) {
      existingInFlight.consumers += 1;
    }
    return {
      promise: existingInFlight.promise as Promise<T>,
      release: () => {
        if (options.isPrefetch) return;
        existingInFlight.consumers = Math.max(0, existingInFlight.consumers - 1);
        if (existingInFlight.consumers === 0 && !existingInFlight.isPrefetch) {
          existingInFlight.controller.abort();
          if (inFlightStore.get(key) === existingInFlight) {
            inFlightStore.delete(key);
          }
          const latest = cacheStore.get(key);
          if (latest && latest.isValidating) {
            cacheStore.set(key, { ...latest, isValidating: false });
            notifyKey(key);
          }
        }
      },
    };
  }

  const controller = new AbortController();
  const prevRecord = cacheStore.get(key);
  cacheStore.set(key, {
    data: prevRecord?.hasData ? prevRecord.data : undefined,
    hasData: Boolean(prevRecord?.hasData),
    error: prevRecord?.error ?? null,
    isValidating: true,
    updatedAt: prevRecord?.updatedAt ?? 0,
    scope: requestScope,
    invalidatedSeq: prevRecord?.invalidatedSeq ?? 0,
  });
  notifyKey(key);

  let rawPromise: Promise<T>;
  try {
    rawPromise = fetcher(controller.signal);
  } catch (err: unknown) {
    rawPromise = Promise.reject(err);
  }

  const entry: InFlightEntry = {
    promise: Promise.resolve(),
    controller,
    scope: requestScope,
    consumers: options.isPrefetch ? 0 : 1,
    isPrefetch: Boolean(options.isPrefetch),
  };

  const promise = rawPromise
    .then((data) => {
      if (!controller.signal.aborted && (activeScope ?? '') === entry.scope) {
        const current = cacheStore.get(key);
        cacheStore.set(key, {
          data,
          hasData: true,
          error: null,
          isValidating: false,
          updatedAt: Date.now(),
          scope: entry.scope,
          invalidatedSeq: current?.invalidatedSeq ?? 0,
        });
        notifyKey(key);
      }
      return data;
    })
    .catch((err: unknown) => {
      if (!controller.signal.aborted && (activeScope ?? '') === entry.scope) {
        const latest = cacheStore.get(key);
        const nextError =
          !options.isPrefetch && !isAbortError(err)
            ? err instanceof AdminFetchError
              ? err
              : new Error(
                  humanizeError(
                    err,
                    'Error de conexión. Revisa tu internet e intenta de nuevo.',
                  ),
                )
            : (latest?.error ?? null);
        cacheStore.set(key, {
          data: latest?.hasData ? latest.data : undefined,
          hasData: Boolean(latest?.hasData),
          error: nextError,
          isValidating: false,
          updatedAt: latest?.updatedAt ?? 0,
          scope: entry.scope,
          invalidatedSeq: latest?.invalidatedSeq ?? 0,
        });
        notifyKey(key);
      }
      throw err;
    })
    .finally(() => {
      if (inFlightStore.get(key) === entry) {
        inFlightStore.delete(key);
      }
    });

  entry.promise = promise;
  inFlightStore.set(key, entry);

  return {
    promise,
    release: () => {
      if (options.isPrefetch) return;
      entry.consumers = Math.max(0, entry.consumers - 1);
      if (entry.consumers === 0 && !entry.isPrefetch) {
        controller.abort();
        if (inFlightStore.get(key) === entry) {
          inFlightStore.delete(key);
        }
        const latest = cacheStore.get(key);
        if (latest && latest.isValidating) {
          cacheStore.set(key, { ...latest, isValidating: false });
          notifyKey(key);
        }
      }
    },
  };
}

export async function fetchAdminCached<T>(
  key: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
  options?: { force?: boolean; staleTimeMs?: number; signal?: AbortSignal },
): Promise<T> {
  const externalSignal = options?.signal;
  if (externalSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const { promise, release } = runCachedFetch(key, fetcher, {
    force: options?.force ?? true,
    staleTimeMs: options?.staleTimeMs ?? 0,
  });

  if (!externalSignal) {
    return promise;
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      release();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    externalSignal.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (value) => {
        externalSignal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        externalSignal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export async function prefetchAdminData<T>(
  key: string,
  fetcher: (signal: AbortSignal) => Promise<T>,
  options?: { staleTimeMs?: number },
): Promise<T | undefined> {
  try {
    const { promise } = runCachedFetch(key, fetcher, {
      staleTimeMs: options?.staleTimeMs ?? 30_000,
      isPrefetch: true,
    });
    return await promise;
  } catch {
    return undefined;
  }
}

export function prefetchAdminWhatsAppData(): void {
  const threadsKey = ADMIN_CACHE_KEYS.whatsappThreads('all', '');
  void prefetchAdminData(threadsKey, (signal) =>
    fetchAdminJson<unknown>(threadsKey, signal),
  );
  void prefetchAdminData(ADMIN_CACHE_KEYS.whatsappReminders, (signal) =>
    fetchAdminJson<unknown>(ADMIN_CACHE_KEYS.whatsappReminders, signal),
  );
}

export interface UseAdminCachedQueryOptions<T> {
  enabled?: boolean;
  initialData?: T;
  staleTimeMs?: number;
  revalidateKey?: string | number;
}

export interface UseAdminCachedQueryResult<T> {
  data: T | undefined;
  error: Error | null;
  isLoading: boolean;
  isValidating: boolean;
  revalidate: () => Promise<T | undefined>;
  mutate: (
    updater: T | ((previous: T | undefined) => T | undefined),
  ) => T | undefined;
}

export function useAdminCachedQuery<T>(
  key: string | null,
  fetcher: (signal: AbortSignal) => Promise<T>,
  options?: UseAdminCachedQueryOptions<T>,
): UseAdminCachedQueryResult<T> {
  const enabled = options?.enabled ?? true;
  const staleTimeMs = options?.staleTimeMs ?? 0;
  const revalidateKey = options?.revalidateKey ?? 0;
  const initialData = options?.initialData;
  const fetcherRef = useRef(fetcher);
  const initialDataRef = useRef(initialData);
  const lastRevalidateKeyRef = useRef<string | number>(revalidateKey);

  useEffect(() => {
    fetcherRef.current = fetcher;
  }, [fetcher]);

  useEffect(() => {
    initialDataRef.current = initialData;
  }, [initialData]);

  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      key ? subscribeKey(key, onStoreChange) : () => undefined,
    [key],
  );

  const getSnapshot = useCallback(
    (): CacheEntry<T> | undefined => (key ? getCacheRecord<T>(key) : undefined),
    [key],
  );

  const getServerSnapshot = useCallback((): CacheEntry<T> | undefined => undefined, []);

  const record = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const data = record?.hasData ? record.data : initialData;
  const error = record?.error ?? null;
  const isValidating = Boolean(enabled && key && record?.isValidating);
  const invalidatedSeq = record?.invalidatedSeq ?? 0;
  const lastInvalidatedSeqRef = useRef<number>(invalidatedSeq);

  useEffect(() => {
    const invalidatedChanged = lastInvalidatedSeqRef.current !== invalidatedSeq;
    lastInvalidatedSeqRef.current = invalidatedSeq;
    const force = lastRevalidateKeyRef.current !== revalidateKey || invalidatedChanged;
    lastRevalidateKeyRef.current = revalidateKey;

    if (!enabled || !key) {
      return;
    }

    const requestScope = activeScope ?? '';
    const existing = cacheStore.get(key);
    if (
      !force &&
      staleTimeMs > 0 &&
      initialDataRef.current !== undefined &&
      (!existing || !existing.hasData)
    ) {
      cacheStore.set(key, {
        data: initialDataRef.current,
        hasData: true,
        error: null,
        isValidating: false,
        updatedAt: Date.now(),
        scope: requestScope,
        invalidatedSeq: existing?.invalidatedSeq ?? 0,
      });
      notifyKey(key);
      return;
    }

    const { promise, release } = runCachedFetch(
      key,
      (signal) => fetcherRef.current(signal),
      { force, staleTimeMs },
    );
    void promise.catch(() => undefined);

    return () => {
      release();
    };
  }, [enabled, invalidatedSeq, key, revalidateKey, staleTimeMs]);

  const revalidate = useCallback(async (): Promise<T | undefined> => {
    if (!key) return undefined;
    try {
      const { promise } = runCachedFetch(
        key,
        (signal) => fetcherRef.current(signal),
        { force: true },
      );
      return await promise;
    } catch {
      return undefined;
    }
  }, [key]);

  const mutate = useCallback(
    (updater: T | ((previous: T | undefined) => T | undefined)): T | undefined => {
      if (!key) return undefined;
      return mutateAdminCache<T>(key, updater);
    },
    [key],
  );

  const isLoading = Boolean(enabled && key && data === undefined && error === null);

  return {
    data,
    error,
    isLoading,
    isValidating,
    revalidate,
    mutate,
  };
}

export function useAdminCacheSessionSync(
  scopeKey: string | null,
  overviewData: AdminOverviewPayload | null,
): void {
  const lastSeededScopeRef = useRef<string | null>(null);
  const lastSeededOverviewRef = useRef<AdminOverviewPayload | null>(null);

  useEffect(() => {
    if (lastSeededScopeRef.current !== scopeKey) {
      lastSeededScopeRef.current = scopeKey;
      lastSeededOverviewRef.current = null;
      setAdminCacheScope(scopeKey);
    }

    if (scopeKey && overviewData && lastSeededOverviewRef.current !== overviewData) {
      lastSeededOverviewRef.current = overviewData;
      if (
        getAdminCacheSnapshot<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite) !==
        overviewData
      ) {
        mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite, overviewData);
      }
      const cachedBookings = getAdminCacheSnapshot<{ bookings: BookingWithRelations[] }>(
        ADMIN_CACHE_KEYS.bookings,
      );
      if (cachedBookings?.bookings !== overviewData.bookings) {
        mutateAdminCache<{ bookings: BookingWithRelations[] }>(ADMIN_CACHE_KEYS.bookings, {
          bookings: overviewData.bookings,
        });
      }
    }
  }, [scopeKey, overviewData]);
}

export function applyOptimisticBookingStatus(
  overview: AdminOverviewPayload,
  bookingId: string,
  nextStatus: BookingStatus,
): AdminOverviewPayload {
  const tz = overview.settings.timezone || 'America/Mexico_City';
  const todayKey =
    overview.serverTodayKey || getDateKeyInTimezone(new Date(overview.serverNowIso), tz);

  const nextBookings = overview.bookings.map((booking) =>
    booking.id === bookingId ? { ...booking, status: nextStatus } : booking,
  );

  const isStillPending =
    nextStatus === 'pending_confirmation' || nextStatus === 'pending_payment';
  const nextPendingDeposits = isStillPending
    ? overview.pendingDeposits.map((dep) =>
        dep.bookingId === bookingId ? { ...dep, status: nextStatus } : dep,
      )
    : overview.pendingDeposits.filter((dep) => dep.bookingId !== bookingId);

  const nextUncollected =
    nextStatus === 'canceled' || nextStatus === 'no_show'
      ? overview.uncollectedBookings.filter((item) => item.bookingId !== bookingId)
      : overview.uncollectedBookings.map((item) =>
          item.bookingId === bookingId ? { ...item, status: nextStatus } : item,
        );

  const todayBookingsCount = nextBookings.filter(
    (b) =>
      getDateKeyInTimezone(new Date(b.startAt), tz) === todayKey &&
      b.status !== 'canceled',
  ).length;
  const pendingConfirmationsCount = nextBookings.filter(
    (b) => b.status === 'pending_confirmation' || b.status === 'pending_payment',
  ).length;
  const completedCount = nextBookings.filter((b) => b.status === 'completed').length;
  const noShowCount = nextBookings.filter((b) => b.status === 'no_show').length;
  const noShowRatePercent =
    completedCount + noShowCount > 0
      ? Math.round((noShowCount / (completedCount + noShowCount)) * 100)
      : 0;

  return {
    ...overview,
    bookings: nextBookings,
    pendingDeposits: nextPendingDeposits,
    uncollectedBookings: nextUncollected,
    kpis: {
      ...overview.kpis,
      todayBookingsCount,
      pendingConfirmationsCount,
      noShowRatePercent,
    },
  };
}

export function applyOptimisticBookingStatusToList(
  payload: { bookings: BookingWithRelations[] },
  bookingId: string,
  nextStatus: BookingStatus,
): { bookings: BookingWithRelations[] } {
  return {
    bookings: payload.bookings.map((booking) =>
      booking.id === bookingId ? { ...booking, status: nextStatus } : booking,
    ),
  };
}

export function applyOptimisticBookingReschedule(
  overview: AdminOverviewPayload,
  params: {
    bookingId: string;
    startAt: string;
    endAt: string;
    staffId: string;
    durationMinutes: number;
  },
): AdminOverviewPayload {
  const targetStaff = overview.staff.find((s) => s.id === params.staffId);
  const nextBookings = overview.bookings.map((booking) => {
    if (booking.id !== params.bookingId) return booking;
    return {
      ...booking,
      staffId: params.staffId,
      staff: targetStaff ?? booking.staff,
      startAt: params.startAt,
      endAt: params.endAt,
      occupiedStartAt: params.startAt,
      occupiedEndAt: params.endAt,
      totalDurationMinutes: params.durationMinutes,
    };
  });
  return {
    ...overview,
    bookings: nextBookings,
  };
}

export function applyOptimisticBookingRescheduleToList(
  payload: { bookings: BookingWithRelations[] },
  params: {
    bookingId: string;
    startAt: string;
    endAt: string;
    staffId: string;
    staffName?: string;
    durationMinutes: number;
  },
): { bookings: BookingWithRelations[] } {
  return {
    bookings: payload.bookings.map((booking) => {
      if (booking.id !== params.bookingId) return booking;
      return {
        ...booking,
        staffId: params.staffId,
        staff: params.staffName
          ? { ...booking.staff, id: params.staffId, name: params.staffName }
          : booking.staff,
        startAt: params.startAt,
        endAt: params.endAt,
        occupiedStartAt: params.startAt,
        occupiedEndAt: params.endAt,
        totalDurationMinutes: params.durationMinutes,
      };
    }),
  };
}

interface QuickSearchKeyboardNavOptions {
  isOpen: boolean;
  itemCount: number;
  inputRef: RefObject<HTMLInputElement | null>;
  onMove: (delta: -1 | 1 | 'first' | 'last') => void;
  onSelectActive: () => void;
  onClose: () => void;
}

export function useQuickSearchKeyboardNav({
  isOpen,
  itemCount,
  inputRef,
  onMove,
  onSelectActive,
  onClose,
}: QuickSearchKeyboardNavOptions): void {
  const callbacksRef = useRef({ onMove, onSelectActive, onClose, itemCount });

  useEffect(() => {
    callbacksRef.current = { onMove, onSelectActive, onClose, itemCount };
  }, [onMove, onSelectActive, onClose, itemCount]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;

    const focusInput = () => {
      inputRef.current?.focus();
    };
    focusInput();
    const rafId = window.requestAnimationFrame(focusInput);

    const handleKeyDown = (event: KeyboardEvent) => {
      const {
        onMove: move,
        onSelectActive: selectActive,
        onClose: close,
        itemCount: count,
      } = callbacksRef.current;

      if (event.key === 'Escape') {
        event.preventDefault();
        close();
        return;
      }

      if (count <= 0) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        move(1);
        focusInput();
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        move(-1);
        focusInput();
        return;
      }

      if (event.key === 'Home' && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        move('first');
        focusInput();
        return;
      }

      if (event.key === 'End' && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        move('last');
        focusInput();
        return;
      }

      if (
        event.key === 'Enter' &&
        !isImeComposingKeyEvent(event) &&
        !(event.target instanceof HTMLButtonElement) &&
        !(event.target instanceof HTMLAnchorElement)
      ) {
        event.preventDefault();
        selectActive();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, inputRef]);
}
