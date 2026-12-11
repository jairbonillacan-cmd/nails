'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Check, MessageCircle } from 'lucide-react';
import { useAdminData } from '@/components/admin/AdminProvider';
import { AdminAccessGuard } from '@/components/admin/AdminAccessGuard';
import { roleCanAccess } from '@/lib/rbac';
import {
  ConfirmActionDialog,
  MetricGrid,
  PageHeader,
  PageSkeleton,
  SkeletonBlock,
  type MetricTileItem,
} from '@/components/ui';
import { FidelizacionStampsTab } from '@/components/admin/fidelizacion/FidelizacionStampsTab';
import { FidelizacionDirtyBar } from '@/components/admin/fidelizacion/FidelizacionDirtyBar';
import {
  areLoyaltyProgramsEqual,
  buildBrandPatchPayload,
  DEFAULT_LOYALTY_PROGRAM,
} from '@/components/admin/marca/brandFormUtils';
import {
  deleteCajaCoupon,
  saveCajaCoupon,
  saveCajaPackage,
  toggleCajaCouponActive,
  toggleCajaPackage,
  type SaveCajaPackageInput,
} from '@/components/admin/caja/cajaActions';
import {
  classifyCouponStatus,
  type CouponPayloadData,
} from '@/components/admin/caja/cajaMetrics';
import type { ServicePackageCatalogRow } from '@/components/admin/caja/cajaTypes';
import {
  assignClientPackageRequest,
  buildReturningClients,
  buildVisitCountByClient,
  cancelClientPackageRequest,
  dispatchRetentionCampaignRequest,
  redeemClientPackageSessionRequest,
} from '@/components/admin/clientas/clientasActions';
import {
  type BannerNotice,
  type CampaignsPayload,
  type ClientPackageRow,
  type InactiveClientRow,
} from '@/components/admin/clientas/clientasTypes';
import {
  clientasHref,
  fidelizacionHref,
  parseFidelizacionParams,
  type FidelizacionTabParam,
} from '@/lib/admin-links';
import { normalizeTouchUpDays } from '@/lib/booking/recurrence';
import { findUpcomingBirthdayClients } from '@/lib/campaigns/retention';
import { formatCurrency, normalizeSearchText } from '@/lib/format';
import { humanizeError } from '@/lib/errors/humanize';
import type { FormSubmitResult } from '@/lib/forms/form-submit';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  invalidateAdminDomain,
  useAdminCachedQuery,
} from '@/lib/hooks/useAdminCache';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { Coupon, LoyaltyProgram, LoyaltyStamp, ServicePackage } from '@/lib/types';

function FidelizacionTabFallback() {
  return (
    <VStack gap={3} role="status" aria-live="polite" aria-label="Cargando sección de fidelización">
      <SkeletonBlock width="100%" height="5.5rem" radius={3} index={0} />
      <SkeletonBlock width="100%" height="12rem" radius={3} index={1} />
    </VStack>
  );
}

const PackagesSubSection = dynamic(() => import('@/components/admin/caja/PackagesSubSection').then((m) => m.PackagesSubSection), { ssr: false, loading: FidelizacionTabFallback });
const CouponsSubSection = dynamic(() => import('@/components/admin/caja/CouponsSubSection').then((m) => m.CouponsSubSection), { ssr: false, loading: FidelizacionTabFallback });
const ClientLoyaltyTab = dynamic(() => import('@/components/admin/clientas/ClientLoyaltyTab').then((m) => m.ClientLoyaltyTab), { ssr: false, loading: FidelizacionTabFallback });
const ClientRetentionTab = dynamic(() => import('@/components/admin/clientas/ClientRetentionTab').then((m) => m.ClientRetentionTab), { ssr: false, loading: FidelizacionTabFallback });

interface PackagesQueryPayload {
  supported?: boolean;
  servicePackages?: ServicePackage[];
  clientPackages?: ClientPackageRow[];
}

interface InactiveClientsQueryPayload {
  inactiveDays?: number;
  clients?: InactiveClientRow[];
}

const normalizeSearchToken = normalizeSearchText;

export default function AdminLoyaltyPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const parsedParams = parseFidelizacionParams(searchParams);
  const { data, loading, bookingEventSeq, refresh } = useAdminData();

  const urlTab = parsedParams.tab ?? '';
  const urlQuery = parsedParams.q ?? '';
  const [prevUrlTab, setPrevUrlTab] = useState(urlTab);
  const [activeTab, setActiveTab] = useState<FidelizacionTabParam>(
    () => parsedParams.tab ?? 'sellos',
  );
  if (prevUrlTab !== urlTab) {
    setPrevUrlTab(urlTab);
    setActiveTab(parsedParams.tab ?? 'sellos');
  }

  const [loyaltyOverride, setLoyaltyOverride] = useState<LoyaltyProgram | null>(null);
  const [savingLoyalty, setSavingLoyalty] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<BannerNotice | null>(null);
  const [inactiveDays, setInactiveDays] = useState(21);
  const [packagesSeq, setPackagesSeq] = useState(0);
  const [campaignsSeq, setCampaignsSeq] = useState(0);
  const [togglingPkgId, setTogglingPkgId] = useState<string | null>(null);
  const [assigningPkg, setAssigningPkg] = useState(false);
  const [redeemingPkgId, setRedeemingPkgId] = useState<string | null>(null);
  const [cancelingPkgId, setCancelingPkgId] = useState<string | null>(null);
  const [togglingCouponId, setTogglingCouponId] = useState<string | null>(null);
  const [deletingCouponId, setDeletingCouponId] = useState<string | null>(null);
  const [confirmDeleteCoupon, setConfirmDeleteCoupon] = useState<Coupon | null>(null);
  const [dispatchingKey, setDispatchingKey] = useState<string | null>(null);
  const saveNotice = useEphemeralMessage(3200);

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
  const canLoadLoyaltyDomain = Boolean(
    data && roleCanAccess(data.session.user.role, 'loyalty'),
  );
  const loyaltyDomainQuery = useAdminCachedQuery<{
    loyaltyProgram: LoyaltyProgram | null;
    loyaltyStamps: LoyaltyStamp[];
    coupons: Coupon[];
  }>(canLoadLoyaltyDomain ? loyaltyDomainKey : null, fetchLoyaltyDomain, {
    enabled: canLoadLoyaltyDomain,
    staleTimeMs: 15_000,
  });

  const baseLoyalty =
    loyaltyDomainQuery.data?.loyaltyProgram ??
    data?.loyaltyProgram ??
    DEFAULT_LOYALTY_PROGRAM;
  const sourceCoupons = useMemo(
    () => loyaltyDomainQuery.data?.coupons ?? data?.coupons ?? [],
    [loyaltyDomainQuery.data?.coupons, data?.coupons],
  );
  const loyaltyDraft = loyaltyOverride ?? baseLoyalty;
  const isLoyaltyDirty = Boolean(data && !areLoyaltyProgramsEqual(loyaltyDraft, baseLoyalty));
  useUnsavedChangesGuard(isLoyaltyDirty);

  const canManage = Boolean(
    data &&
      (data.session.user.role === 'owner' || data.session.user.role === 'admin'),
  );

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

  const canLoadPackages = canLoadLoyaltyDomain;
  const packagesQuery = useAdminCachedQuery<PackagesQueryPayload>(
    canLoadPackages ? ADMIN_CACHE_KEYS.packages : null,
    fetchPackages,
    {
      enabled: canLoadPackages,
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

  const normalizedUrlQuery = useMemo(() => normalizeSearchToken(urlQuery), [urlQuery]);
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
      normalizeSearchToken(
        `${entry.fullName} ${entry.phoneE164} ${entry.instagramHandle ?? ''}`,
      ).includes(normalizedUrlQuery),
    );
  }, [data?.nearRewardClients, normalizedUrlQuery]);
  const filteredCoupons = useMemo(() => {
    if (!normalizedUrlQuery) return sourceCoupons;
    return sourceCoupons.filter((coupon) =>
      normalizeSearchToken(
        `${coupon.code} ${coupon.recipientName ?? ''}`,
      ).includes(normalizedUrlQuery),
    );
  }, [sourceCoupons, normalizedUrlQuery]);
  const filteredServicePackages = useMemo(() => {
    if (!normalizedUrlQuery) return servicePackages;
    return servicePackages.filter((pkg) => {
      const serviceName = serviceNameById.get(pkg.serviceId) ?? '';
      return normalizeSearchToken(
        `${pkg.name} ${pkg.description} ${serviceName}`,
      ).includes(normalizedUrlQuery);
    });
  }, [servicePackages, serviceNameById, normalizedUrlQuery]);
  const filteredClientPackages = useMemo(() => {
    if (!normalizedUrlQuery) return clientPackages;
    return clientPackages.filter((pkg) =>
      normalizeSearchToken(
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
      normalizeSearchToken(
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

  if (loading || !data) {
    return (
      <PageSkeleton
        kpiCount={4}
        withSplit={false}
        ariaLabel="Cargando programa de fidelización"
      />
    );
  }

  const isOwner = data.session.user.role === 'owner';
  const tz = data.settings.timezone || 'America/Mexico_City';
  const currency = data.settings.currency;
  const nowMs = Date.parse(data.serverNowIso) || 0;
  const touchUpDays = normalizeTouchUpDays(data.settings.landingContent?.touchUpDays);
  const activeCouponsCount = sourceCoupons.filter(
    (coupon) => classifyCouponStatus(coupon, nowMs).status === 'active',
  ).length;
  const upcomingBirthdaysCount = campaignsQuery.data
    ? campaignsQuery.data.birthdays.length
    : eagerUpcomingBirthdaysCount;
  const comebackCount =
    (data.retention?.inactiveClients.length ?? 0) + upcomingBirthdaysCount;

  const handleChangeTab = (nextTab: FidelizacionTabParam) => {
    setActiveTab(nextTab);
    shallowReplaceUrl(
      fidelizacionHref({
        tab: nextTab,
        ...(urlQuery ? { q: urlQuery } : {}),
      }),
      router.replace,
    );
  };

  const handleClearQuery = () => {
    shallowReplaceUrl(fidelizacionHref({ tab: activeTab }), router.replace);
  };

  const kpiItems: MetricTileItem[] = [
    {
      id: 'near-reward',
      label: 'Cerca de premio',
      value: String(data.nearRewardClients.length),
      sub: baseLoyalty.isActive
        ? `Tarjeta de ${baseLoyalty.stampsRequired} sellos`
        : 'Tarjeta pausada',
      tone: data.nearRewardClients.length > 0 ? 'accent' : 'default',
    },
    {
      id: 'active-packages',
      label: 'Paquetes activos',
      value: String(activeClientPackages.length),
      sub: `${activeCatalogPackages.length} en catálogo`,
    },
    {
      id: 'active-coupons',
      label: 'Cupones activos',
      value: String(activeCouponsCount),
      sub: `${sourceCoupons.length} códigos registrados`,
    },
    {
      id: 'campaigns-pending',
      label: 'Por contactar',
      value: String(comebackCount),
      sub: `Sin visita +${touchUpDays} d y cumpleaños`,
      tone: comebackCount > 0 ? 'warning' : 'success',
    },
  ];

  const openClientById = (clientId: string) => {
    const found = data.clients.find((c) => c.id === clientId);
    router.push(
      clientasHref(found ? { clientId: found.id, q: found.phoneE164 } : { clientId }),
    );
  };

  const handleSaveLoyalty = async () => {
    if (!isOwner || !isLoyaltyDirty || savingLoyalty) return;
    setSavingLoyalty(true);
    setBannerMsg(null);
    try {
      const result = await fetchJsonWithTimeout('/api/admin/brand', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          buildBrandPatchPayload({
            draft: data.settings,
            loyaltyDraft,
            activeServices,
            hasOwnerPin: Boolean(data.settings.hasOwnerPin),
          }),
        ),
      });
      if (!result.ok) {
        setBannerMsg({
          status: 'error',
          title: result.error || 'No se pudo guardar la tarjeta de sellos.',
        });
        return;
      }
      invalidateAdminDomain('settings');
      await refresh();
      setLoyaltyOverride(null);
      saveNotice.show('Tarjeta de sellos guardada');
    } finally {
      setSavingLoyalty(false);
    }
  };

  const handleSavePackage = async (input: SaveCajaPackageInput): Promise<FormSubmitResult> => {
    const result = await saveCajaPackage(input);
    if (!result.ok) {
      return { ok: false, error: result.error || 'No se pudo guardar el paquete.' };
    }
    invalidateAdminDomain('packages');
    setPackagesSeq((prev) => prev + 1);
    await refresh();
    saveNotice.show(result.message || 'Paquete guardado');
    return { ok: true };
  };

  const handleTogglePackage = async (
    pkg: ServicePackageCatalogRow,
    nextActive: boolean,
  ) => {
    if (togglingPkgId) return;
    setTogglingPkgId(pkg.id);
    setBannerMsg(null);
    try {
      const result = await toggleCajaPackage(pkg, nextActive);
      if (result.ok) {
        invalidateAdminDomain('packages');
        setPackagesSeq((prev) => prev + 1);
        await refresh();
        saveNotice.show(result.message || 'Paquete actualizado');
      } else {
        setBannerMsg({
          status: 'error',
          title: result.error || 'No se pudo actualizar el paquete.',
        });
      }
    } finally {
      setTogglingPkgId(null);
    }
  };

  const handleAssignPackage = async (
    targetClientId: string,
    targetPackageId: string,
    notesText: string,
    payment?: { recordPayment: boolean; paymentMethod?: 'cash' | 'card' | 'transfer' },
  ): Promise<boolean> => {
    if (assigningPkg || !targetClientId || !targetPackageId) return false;
    setAssigningPkg(true);
    try {
      const result = await assignClientPackageRequest(
        targetClientId,
        targetPackageId,
        notesText,
        payment,
      );
      if (result.ok) {
        if (result.recordedCash) {
          invalidateAdminDomain('packages', 'cash');
        } else {
          invalidateAdminDomain('packages');
        }
        setPackagesSeq((prev) => prev + 1);
        await refresh();
      }
      setBannerMsg(result.notice);
      return result.ok;
    } finally {
      setAssigningPkg(false);
    }
  };

  const handleRedeemPackageSession = async (pkg: ClientPackageRow) => {
    if (redeemingPkgId || cancelingPkgId) return;
    setRedeemingPkgId(pkg.id);
    try {
      const result = await redeemClientPackageSessionRequest(pkg);
      if (result.ok) {
        invalidateAdminDomain('packages');
        setPackagesSeq((prev) => prev + 1);
        await refresh();
      }
      setBannerMsg(result.notice);
    } finally {
      setRedeemingPkgId(null);
    }
  };

  const handleCancelPackage = async (pkg: ClientPackageRow) => {
    if (cancelingPkgId || redeemingPkgId) return;
    setCancelingPkgId(pkg.id);
    try {
      const result = await cancelClientPackageRequest(pkg);
      if (result.ok) {
        invalidateAdminDomain('packages');
        setPackagesSeq((prev) => prev + 1);
        await refresh();
      }
      setBannerMsg(result.notice);
    } finally {
      setCancelingPkgId(null);
    }
  };

  const handleSaveCoupon = async (
    payload: CouponPayloadData,
  ): Promise<FormSubmitResult> => {
    const result = await saveCajaCoupon(payload);
    if (!result.ok) {
      return { ok: false, error: result.error || 'No se pudo guardar el código.' };
    }
    invalidateAdminDomain('loyalty', 'cash');
    await refresh();
    saveNotice.show(result.message || 'Código guardado');
    return { ok: true };
  };

  const handleToggleCouponActive = async (coupon: Coupon, nextActive: boolean) => {
    if (togglingCouponId || deletingCouponId) return;
    setTogglingCouponId(coupon.id);
    setBannerMsg(null);
    try {
      const result = await toggleCajaCouponActive(coupon, nextActive);
      if (result.ok) {
        invalidateAdminDomain('loyalty', 'cash');
        await refresh();
        saveNotice.show(result.message || 'Código actualizado');
      } else {
        setBannerMsg({
          status: 'error',
          title: result.error || 'No se pudo actualizar el código.',
        });
      }
    } finally {
      setTogglingCouponId(null);
    }
  };

  const handleConfirmDeleteCoupon = async () => {
    if (!confirmDeleteCoupon || deletingCouponId || togglingCouponId) return;
    const target = confirmDeleteCoupon;
    setDeletingCouponId(target.id);
    setBannerMsg(null);
    try {
      const result = await deleteCajaCoupon(target.id, target.code);
      if (result.ok) {
        invalidateAdminDomain('loyalty', 'cash');
        await refresh();
        saveNotice.show(result.message || 'Código eliminado');
      } else {
        setBannerMsg({
          status: 'error',
          title: result.error || 'No se pudo eliminar el código.',
        });
      }
    } finally {
      setDeletingCouponId(null);
      setConfirmDeleteCoupon(null);
    }
  };

  const handleDispatchCampaign = async (params: {
    kind: 'birthday' | 'reactivation';
    clientId: string;
    clientName: string;
    messagePreview: string;
    fallbackUrl: string;
  }) => {
    if (dispatchingKey) return;
    setDispatchingKey(`${params.kind}:${params.clientId}`);
    try {
      const result = await dispatchRetentionCampaignRequest(params);
      if (result.ok && result.targetUrl) {
        window.open(result.targetUrl, '_blank', 'noopener,noreferrer');
        invalidateAdminDomain('campaigns');
        setCampaignsSeq((prev) => prev + 1);
      }
      setBannerMsg(result.notice);
    } finally {
      setDispatchingKey(null);
    }
  };

  const rewardSummaryText =
    baseLoyalty.rewardType === 'free_service'
      ? `Servicio gratis: ${data.services.find((s) => s.id === baseLoyalty.rewardServiceId)?.name ?? 'servicio seleccionado'}`
      : `${baseLoyalty.discountPercent ?? 50}% de descuento${
          baseLoyalty.maxDiscountCents !== null
            ? ` (tope ${formatCurrency(baseLoyalty.maxDiscountCents, currency)})`
            : ''
        }`;

  return (
    <AdminAccessGuard
      role={data.session.user.role}
      section="loyalty"
      sectionLabel="Fidelización"
    >
      <VStack className="ad-page" gap={5}>
        <PageHeader
          title="Fidelización"
          meta={
            savingLoyalty ? (
              <Text className="fx-save-pill" data-state="saving" role="status" aria-live="polite">
                Guardando…
              </Text>
            ) : saveNotice.message ? (
              <Text className="fx-save-pill" data-state="saved" role="status" aria-live="polite">
                <Check size={12} aria-hidden="true" />
                {saveNotice.message}
              </Text>
            ) : undefined
          }
        />

        {loyaltyDomainQuery.error ? (
          <Banner
            collapsible={false}
            status="error"
            role="alert"
            title="No pudimos cargar los datos de fidelización"
            description={loyaltyDomainQuery.error.message}
            endContent={
              <Button
                type="button"
                label="Reintentar"
                variant="secondary"
                size="sm"
                onClick={() => void loyaltyDomainQuery.revalidate()}
              />
            }
          />
        ) : null}

        {urlQuery ? (
          <Banner
            status="info"
            role="status"
            title={`Filtro activo: "${urlQuery}"`}
            endContent={
              <Button
                type="button"
                label="Quitar filtro"
                variant="secondary"
                size="sm"
                onClick={handleClearQuery}
              />
            }
          />
        ) : null}

        {bannerMsg ? (
          <Banner
            status={bannerMsg.status}
            role={bannerMsg.status === 'error' ? 'alert' : 'status'}
            title={bannerMsg.title}
            endContent={
              bannerMsg.whatsappUrl ? (
                <Button
                  label="Abrir WhatsApp"
                  variant="primary"
                  size="sm"
                  icon={<MessageCircle size={14} aria-hidden="true" />}
                  href={bannerMsg.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              ) : undefined
            }
            isDismissable
            onDismiss={() => setBannerMsg(null)}
          />
        ) : null}

        <MetricGrid
          ariaLabel="Resumen de fidelización"
          className="ad-dash-kpis"
          cols={4}
          items={kpiItems}
        />

        <TabList
          value={activeTab}
          onChange={(v) => handleChangeTab(v as FidelizacionTabParam)}
          hasDivider
        >
          <Tab
            value="sellos"
            label={
              data.nearRewardClients.length > 0
                ? `Sellos (${data.nearRewardClients.length})`
                : 'Sellos'
            }
          />
          <Tab
            value="paquetes"
            label={
              activeClientPackages.length > 0
                ? `Paquetes (${activeClientPackages.length})`
                : 'Paquetes'
            }
          />
          <Tab
            value="cupones"
            label={
              sourceCoupons.length > 0
                ? `Cupones y tarjetas (${sourceCoupons.length})`
                : 'Cupones y tarjetas'
            }
          />
          <Tab
            value="campanas"
            label={comebackCount > 0 ? `Campañas (${comebackCount})` : 'Campañas'}
          />
        </TabList>

        {activeTab === 'sellos' ? (
          <FidelizacionStampsTab
            isOwner={isOwner}
            baseLoyalty={baseLoyalty}
            loyaltyDraft={loyaltyDraft}
            rewardSummaryText={rewardSummaryText}
            activeServices={activeServices}
            currency={currency}
            urlQuery={urlQuery}
            filteredNearRewardClients={filteredNearRewardClients}
            onUpdateLoyaltyDraft={(patch) =>
              setLoyaltyOverride({ ...loyaltyDraft, ...patch })
            }
          />
        ) : null}

        {activeTab === 'paquetes' ? (
          <VStack gap={5}>
            <PackagesSubSection
              packagesCatalog={filteredServicePackages}
              packagesLoading={packagesQuery.isLoading}
              packagesError={
                packagesQuery.error
                  ? humanizeError(packagesQuery.error, 'No pudimos cargar los paquetes.')
                  : null
              }
              onRetryPackages={() => setPackagesSeq((prev) => prev + 1)}
              packagesSupported={packagesSupported}
              services={data.services}
              currency={currency}
              canManagePackages={canManage}
              togglingPkgId={togglingPkgId}
              onSavePackage={handleSavePackage}
              onTogglePackage={handleTogglePackage}
            />
            <ClientLoyaltyTab
              clients={data.clients}
              clientPackages={filteredClientPackages}
              activeClientPackagesCount={activeClientPackages.length}
              activeCatalogPackages={activeCatalogPackages}
              packagesLoading={packagesQuery.isLoading}
              packagesSupported={packagesSupported}
              initialClientSearch={urlQuery}
              canManageClients={canManage}
              tz={tz}
              currency={currency}
              assigningPkg={assigningPkg}
              redeemingPkgId={redeemingPkgId}
              cancelingPkgId={cancelingPkgId}
              onAssignPackage={handleAssignPackage}
              onRedeemPackageSession={handleRedeemPackageSession}
              onCancelPackage={handleCancelPackage}
            />
          </VStack>
        ) : null}

        {activeTab === 'cupones' ? (
          <CouponsSubSection
            coupons={filteredCoupons}
            currency={currency}
            tz={tz}
            todayKey={data.serverTodayKey}
            nowMs={nowMs}
            canManageCoupons={canManage}
            togglingCouponId={togglingCouponId}
            deletingCouponId={deletingCouponId}
            onSaveCoupon={handleSaveCoupon}
            onToggleCouponActive={handleToggleCouponActive}
            onRequestDeleteCoupon={setConfirmDeleteCoupon}
          />
        ) : null}

        {activeTab === 'campanas' ? (
          <ClientRetentionTab
            canManageClients={canManage}
            salonName={data.settings.name}
            tz={tz}
            touchUpDays={touchUpDays}
            inactiveDays={inactiveDays}
            onInactiveDaysChange={setInactiveDays}
            displayedInactiveClients={displayedInactiveClients}
            lastServiceByClientId={lastServiceByClientId}
            inactiveLoading={inactiveQuery.isLoading}
            inactiveError={
              inactiveQuery.error
                ? humanizeError(
                    inactiveQuery.error,
                    'No pudimos cargar la lista de clientas por contactar.',
                  )
                : null
            }
            onRetryInactive={() => void inactiveQuery.revalidate()}
            campaigns={campaignsQuery.data ?? null}
            campaignsLoading={campaignsQuery.isLoading}
            campaignsError={
              campaignsQuery.error
                ? humanizeError(campaignsQuery.error, 'No pudimos cargar las campañas.')
                : null
            }
            onRetryCampaigns={() => setCampaignsSeq((prev) => prev + 1)}
            dispatchedTodayKeys={dispatchedTodayKeys}
            dispatchingKey={dispatchingKey}
            nearRewardCount={data.nearRewardClients.length}
            returningClients={returningClients}
            onOpenClientById={openClientById}
            onOpenLoyalty={() => handleChangeTab('sellos')}
            onDispatchCampaign={handleDispatchCampaign}
          />
        ) : null}

        {isOwner && isLoyaltyDirty ? (
          <FidelizacionDirtyBar
            activeTab={activeTab}
            savingLoyalty={savingLoyalty}
            onGoToStamps={() => handleChangeTab('sellos')}
            onDiscard={() => {
              setLoyaltyOverride(null);
              setBannerMsg(null);
            }}
            onSave={() => void handleSaveLoyalty()}
          />
        ) : null}

        <ConfirmActionDialog
          isOpen={Boolean(confirmDeleteCoupon)}
          onOpenChange={(open) => {
            if (!open && !deletingCouponId) setConfirmDeleteCoupon(null);
          }}
          title={
            confirmDeleteCoupon
              ? `¿Eliminar código ${confirmDeleteCoupon.code}?`
              : '¿Eliminar código?'
          }
          description="El código dejará de funcionar en tu página de reservas. Esta acción no se puede deshacer."
          confirmLabel="Eliminar código"
          variant="destructive"
          isLoading={Boolean(deletingCouponId)}
          onConfirm={handleConfirmDeleteCoupon}
        />
      </VStack>
    </AdminAccessGuard>
  );
}
