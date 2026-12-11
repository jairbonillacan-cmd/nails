'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import type { AdminOverviewPayload } from '@/components/admin/AdminProvider';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  useAdminCachedQuery,
} from '@/lib/hooks/useAdminCache';
import { useExternalSync } from '@/lib/hooks/useExternalSync';
import { roleCanAccess } from '@/lib/rbac';
import type { ServicePackage } from '@/lib/types';
import {
  buildLoyaltyByClientId,
  buildNoShowStatsByClient,
  buildReturningClients,
  buildVisitCountByClient,
  groupPackagesByClientId,
} from './clientasActions';
import type { ClientPackageRow } from './clientasTypes';

interface PackagesQueryPayload {
  supported?: boolean;
  servicePackages?: ServicePackage[];
  clientPackages?: ClientPackageRow[];
}

export function useClientasData(
  providerData: AdminOverviewPayload | null,
  paramQuery: string,
) {
  const [query, setQuery] = useState<string>(() => paramQuery);
  const [packagesSeq, setPackagesSeq] = useState(0);
  const lastUrlQueryRef = useRef(paramQuery);

  const canManageClients = Boolean(
    providerData &&
      (providerData.session.user.role === 'owner' ||
        providerData.session.user.role === 'admin'),
  );
  const canLoadPackages = Boolean(
    providerData && roleCanAccess(providerData.session.user.role, 'clients'),
  );

  useExternalSync(`clients-url|${paramQuery}`, async (signal) => {
    if (signal.aborted || lastUrlQueryRef.current === paramQuery) return;
    lastUrlQueryRef.current = paramQuery;
    setQuery(paramQuery);
  });

  const fetchPackages = useCallback(
    (signal: AbortSignal) =>
      fetchAdminJson<PackagesQueryPayload>(ADMIN_CACHE_KEYS.packages, signal),
    [],
  );

  const packagesQuery = useAdminCachedQuery<PackagesQueryPayload>(
    canLoadPackages ? ADMIN_CACHE_KEYS.packages : null,
    fetchPackages,
    {
      enabled: canLoadPackages,
      staleTimeMs: 10_000,
      revalidateKey: packagesSeq,
    },
  );

  const data = providerData;

  const servicePackages = useMemo(
    () => packagesQuery.data?.servicePackages ?? [],
    [packagesQuery.data],
  );
  const clientPackages = useMemo(
    () => packagesQuery.data?.clientPackages ?? [],
    [packagesQuery.data],
  );

  const visitCountByClient = useMemo(() => buildVisitCountByClient(data), [data]);
  const noShowStatsByClient = useMemo(() => buildNoShowStatsByClient(data), [data]);
  const loyaltyByClientId = useMemo(() => buildLoyaltyByClientId(data), [data]);
  const returningClients = useMemo(
    () => buildReturningClients(data, visitCountByClient),
    [data, visitCountByClient],
  );
  const packagesByClientId = useMemo(
    () => groupPackagesByClientId(clientPackages),
    [clientPackages],
  );
  const activeClientPackages = useMemo(
    () =>
      clientPackages.filter(
        (pkg) => pkg.status === 'active' && !pkg.isExpired && pkg.remainingSessions > 0,
      ),
    [clientPackages],
  );
  const activeCatalogPackages = useMemo(
    () => servicePackages.filter((p) => p.isActive),
    [servicePackages],
  );

  return {
    data,
    canManageClients,
    query,
    setQuery,
    activeCatalogPackages,
    activeClientPackages,
    noShowStatsByClient,
    loyaltyByClientId,
    returningClients,
    packagesByClientId,
    packagesSupported: packagesQuery.data?.supported ?? true,
    packagesError: packagesQuery.error ? packagesQuery.error.message : null,
    reloadPackages: () => setPackagesSeq((prev) => prev + 1),
  };
}
