'use client';

import { useCallback, useMemo } from 'react';
import type { AdminOverviewPayload } from '@/components/admin/AdminProvider';
import {
  buildReturningClients,
  buildVisitCountByClient,
} from '@/components/admin/clientas/clientasActions';
import type {
  CampaignsPayload,
  ClientPackageRow,
  InactiveClientRow,
} from '@/components/admin/clientas/clientasTypes';
import { DEFAULT_LOYALTY_PROGRAM } from '@/components/admin/marca/brandFormUtils';
import type { FidelizacionTabParam } from '@/lib/admin-links';
import { findUpcomingBirthdayClients } from '@/lib/campaigns/retention';
import { normalizeSearchText } from '@/lib/format';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  useAdminCachedQuery,
} from '@/lib/hooks/useAdminCache';
import { roleCanAccess } from '@/lib/rbac';
import type {
  Coupon,
  LoyaltyProgram,
  LoyaltyStamp,
  ServicePackage,
} from '@/lib/types';

interface PackagesQueryPayload {
  supported?: boolean;
  servicePackages?: ServicePackage[];
  clientPackages?: ClientPackageRow[];
}

interface InactiveClientsQueryPayload {
  inactiveDays?: number;
  clients?: InactiveClientRow[];
}

interface UseFidelizacionDataOptions {
  data: AdminOverviewPayload | null;
  activeTab: FidelizacionTabParam;
  inactiveDays: number;
  urlQuery: string;
  packagesSeq: number;
  campaignsSeq: number;
  bookingEventSeq: number;
}

export function useFidelizacionData({
  data,
  activeTab,
  inactiveDays,
  urlQuery,
  packagesSeq,
  campaignsSeq,
  bookingEventSeq,
}: UseFidelizacionDataOptions) {
  const canLoadLoyaltyDomain = Boolean(
    data && roleCanAccess(data.session.user.role, 'loyalty'),
  );
  const canManage = Boolean(
    data &&
      (data.session.user.role === 'owner' || data.session.user.role === 'admin'),
  );

  const loyaltyDomainKey = ADMIN_CACHE_KEYS.domain('loyalty');
  const fetchLoyaltyDomain = useCallback(
    (signal: AbortSignal) =>
      fetchAdminJson<{
        loyaltyProgram: LoyaltyProgram | null;
        loyaltyStamps: LoyaltyStamp[];
        coupons: Coupon[];
      }>(loyaltyDomainKey, signal),
    [loyaltyDomainKey],
  );
  const loyaltyDomainQuery = useAdminCachedQuery<{
    loyaltyProgram: LoyaltyProgram | null;
    loyaltyStamps: LoyaltyStamp[];
    coupons: Coupon[];
  }>(canLoadLoyaltyDomain ? loyaltyDomainKey : null, fetchLoyaltyDomain, {
    enabled: canLoadLoyaltyDomain,
    staleTimeMs: 15_000,
  });

  const fetchPackages = useCallback(
    (signal: AbortSignal) =>
      fetchAdminJson<PackagesQueryPayload>(ADMIN_CACHE_KEYS.packages, signal),
    [],
  );
  const fetchCampaigns = useCallback(
    (signal: AbortSignal) =>
      fetchAdminJson<CampaignsPayload>(ADMIN_CACHE_KEYS.campaigns, signal),
    [],
  );
  const inactiveKey = ADMIN_CACHE_KEYS.clientsInactive(inactiveDays);
  const fetchInactive = useCallback(
    (signal: AbortSignal) =>
      fetchAdminJson<InactiveClientsQueryPayload>(inactiveKey, signal),
    [inactiveKey],
  );

  const packagesQuery = useAdminCachedQuery<PackagesQueryPayload>(
    canLoadLoyaltyDomain ? ADMIN_CACHE_KEYS.packages : null,
    fetchPackages,
    {
      enabled: canLoadLoyaltyDomain,
      staleTimeMs: 10_000,
      revalidateKey: packagesSeq,
    },
  );

  const campaignsQuery = useAdminCachedQuery<CampaignsPayload>(
    canManage && activeTab === 'campanas' ? ADMIN_CACHE_KEYS.campaigns : null,
    fetchCampaigns,
    {
      enabled: canManage && activeTab === 'campanas',
      staleTimeMs: 10_000,
      revalidateKey: campaignsSeq,
    },
  );

  const inactiveQuery = useAdminCachedQuery<InactiveClientsQueryPayload>(
    canManage && activeTab === 'campanas' ? inactiveKey : null,
    fetchInactive,
    {
      enabled: canManage && activeTab === 'campanas',
      staleTimeMs: 10_000,
      revalidateKey: bookingEventSeq,
    },
  );

  const baseLoyalty =
    loyaltyDomainQuery.data?.loyaltyProgram ??
    data?.loyaltyProgram ??
    DEFAULT_LOYALTY_PROGRAM;
  const sourceCoupons = useMemo(
    () => loyaltyDomainQuery.data?.coupons ?? data?.coupons ?? [],
    [loyaltyDomainQuery.data?.coupons, data?.coupons],
  );

  const packagesSupported = packagesQuery.data?.supported ?? true;
  const servicePackages = useMemo(
    () => packagesQuery.data?.servicePackages ?? [],
    [packagesQuery.data],
  );
  const activeCatalogPackages = useMemo(
    () => servicePackages.filter((pkg) => pkg.isActive),
    [servicePackages],
  );
  const clientPackages = useMemo(
    () => packagesQuery.data?.clientPackages ?? [],
    [packagesQuery.data],
  );
  const activeClientPackages = useMemo(
    () =>
      clientPackages.filter(
        (pkg) => pkg.status === 'active' && !pkg.isExpired && pkg.remainingSessions > 0,
      ),
    [clientPackages],
  );

  const visitCountByClient = useMemo(() => buildVisitCountByClient(data), [data]);
  const returningClients = useMemo(
    () => buildReturningClients(data, visitCountByClient),
    [data, visitCountByClient],
  );

  const lastServiceByClientId = useMemo(() => {
    const map = new Map<string, string | null>();
    if (!data) return map;
    const sorted = data.bookings.toSorted(
      (a, b) => Date.parse(b.startAt) - Date.parse(a.startAt),
    );
    for (const bk of sorted) {
      if (!map.has(bk.client.id)) {
        map.set(bk.client.id, bk.service.name);
      }
    }
    return map;
  }, [data]);

  const dispatchedTodayKeys = useMemo(
    () =>
      new Set(
        (campaignsQuery.data?.recentDispatches ?? []).map((d) => `${d.kind}:${d.clientId}`),
      ),
    [campaignsQuery.data],
  );

  const normalizedUrlQuery = useMemo(() => normalizeSearchText(urlQuery), [urlQuery]);
  const serviceNameById = useMemo(
    () => new Map((data?.services ?? []).map((srv) => [srv.id, srv.name])),
    [data?.services],
  );
  const activeServices = useMemo(
    () => (data?.services ?? []).filter((s) => s.isActive),
    [data?.services],
  );
  const filteredNearRewardClients = useMemo(() => {
    const list = data?.nearRewardClients ?? [];
    if (!normalizedUrlQuery) return list;
    return list.filter((entry) =>
      normalizeSearchText(
        `${entry.fullName} ${entry.phoneE164} ${entry.instagramHandle ?? ''}`,
      ).includes(normalizedUrlQuery),
    );
  }, [data?.nearRewardClients, normalizedUrlQuery]);
  const filteredCoupons = useMemo(() => {
    if (!normalizedUrlQuery) return sourceCoupons;
    return sourceCoupons.filter((coupon) =>
      normalizeSearchText(`${coupon.code} ${coupon.recipientName ?? ''}`).includes(
        normalizedUrlQuery,
      ),
    );
  }, [sourceCoupons, normalizedUrlQuery]);
  const filteredServicePackages = useMemo(() => {
    if (!normalizedUrlQuery) return servicePackages;
    return servicePackages.filter((pkg) => {
      const serviceName = serviceNameById.get(pkg.serviceId) ?? '';
      return normalizeSearchText(
        `${pkg.name} ${pkg.description} ${serviceName}`,
      ).includes(normalizedUrlQuery);
    });
  }, [servicePackages, serviceNameById, normalizedUrlQuery]);
  const filteredClientPackages = useMemo(() => {
    if (!normalizedUrlQuery) return clientPackages;
    return clientPackages.filter((pkg) =>
      normalizeSearchText(
        `${pkg.clientName} ${pkg.packageName} ${pkg.serviceName ?? ''}`,
      ).includes(normalizedUrlQuery),
    );
  }, [clientPackages, normalizedUrlQuery]);
  const rawInactiveClients = useMemo<InactiveClientRow[]>(
    () =>
      data?.retention
        ? (inactiveQuery.data?.clients ?? data.retention.inactiveClients)
        : [],
    [data, inactiveQuery.data],
  );
  const displayedInactiveClients = useMemo(() => {
    if (!normalizedUrlQuery) return rawInactiveClients;
    return rawInactiveClients.filter((item) =>
      normalizeSearchText(
        `${item.fullName} ${item.phoneE164} ${item.instagramHandle ?? ''}`,
      ).includes(normalizedUrlQuery),
    );
  }, [rawInactiveClients, normalizedUrlQuery]);
  const eagerUpcomingBirthdaysCount = useMemo(
    () =>
      data
        ? findUpcomingBirthdayClients(data.clients, data.serverTodayKey, 7).length
        : 0,
    [data],
  );

  return {
    canManage,
    loyaltyDomainQuery,
    packagesQuery,
    campaignsQuery,
    inactiveQuery,
    baseLoyalty,
    sourceCoupons,
    packagesSupported,
    activeCatalogPackages,
    activeClientPackages,
    returningClients,
    lastServiceByClientId,
    dispatchedTodayKeys,
    activeServices,
    filteredNearRewardClients,
    filteredCoupons,
    filteredServicePackages,
    filteredClientPackages,
    displayedInactiveClients,
    eagerUpcomingBirthdaysCount,
  };
}
