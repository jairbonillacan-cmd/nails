'use client';

import { useState } from 'react';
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
import {
  ConfirmActionDialog,
  PageHeader,
  PageSkeleton,
  SkeletonBlock,
} from '@/components/ui';
import { FidelizacionStampsTab } from '@/components/admin/fidelizacion/FidelizacionStampsTab';
import { FidelizacionDirtyBar } from '@/components/admin/fidelizacion/FidelizacionDirtyBar';
import {
  areLoyaltyProgramsEqual,
  buildBrandPatchPayload,
} from '@/components/admin/marca/brandFormUtils';
import {
  deleteLoyaltyCoupon,
  saveLoyaltyCoupon,
  saveServicePackage,
  toggleLoyaltyCouponActive,
  toggleServicePackage,
  type SaveServicePackageInput,
} from '@/components/admin/fidelizacion/fidelizacionActions';
import type {
  CouponPayloadData,
  ServicePackageCatalogRow,
} from '@/components/admin/fidelizacion/fidelizacionMetrics';
import { useClientPackageActions } from '@/components/admin/fidelizacion/useClientPackageActions';
import { useFidelizacionData } from '@/components/admin/fidelizacion/useFidelizacionData';
import { dispatchRetentionCampaignRequest } from '@/components/admin/clientas/clientasActions';
import type { BannerNotice } from '@/components/admin/clientas/clientasTypes';
import {
  clientasHref,
  fidelizacionHref,
  parseFidelizacionParams,
  type FidelizacionTabParam,
} from '@/lib/admin-links';
import { normalizeTouchUpDays } from '@/lib/booking/recurrence';
import { formatCurrency } from '@/lib/format';
import { humanizeError } from '@/lib/errors/humanize';
import type { FormSubmitResult } from '@/lib/forms/form-submit';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { Coupon, LoyaltyProgram } from '@/lib/types';

function FidelizacionTabFallback() {
  return (
    <VStack gap={3} role="status" aria-live="polite" aria-label="Cargando sección de fidelización">
      <SkeletonBlock width="100%" height="5.5rem" radius={3} index={0} />
      <SkeletonBlock width="100%" height="12rem" radius={3} index={1} />
    </VStack>
  );
}

const PackagesSubSection = dynamic(() => import('@/components/admin/fidelizacion/PackagesSubSection').then((m) => m.PackagesSubSection), { ssr: false, loading: FidelizacionTabFallback });
const CouponsSubSection = dynamic(() => import('@/components/admin/fidelizacion/CouponsSubSection').then((m) => m.CouponsSubSection), { ssr: false, loading: FidelizacionTabFallback });
const ClientLoyaltyTab = dynamic(() => import('@/components/admin/fidelizacion/ClientLoyaltyTab').then((m) => m.ClientLoyaltyTab), { ssr: false, loading: FidelizacionTabFallback });
const ClientRetentionTab = dynamic(() => import('@/components/admin/fidelizacion/ClientRetentionTab').then((m) => m.ClientRetentionTab), { ssr: false, loading: FidelizacionTabFallback });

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
  const [inactiveDaysOverride, setInactiveDaysOverride] = useState<number | null>(null);
  const inactiveDays =
    inactiveDaysOverride ?? normalizeTouchUpDays(data?.settings.landingContent?.touchUpDays);
  const [packagesSeq, setPackagesSeq] = useState(0);
  const [campaignsSeq, setCampaignsSeq] = useState(0);
  const [togglingPkgId, setTogglingPkgId] = useState<string | null>(null);
  const {
    assigningPkg,
    redeemingPkgId,
    cancelingPkgId,
    handleAssignPackage,
    handleRedeemPackageSession,
    handleCancelPackage,
  } = useClientPackageActions({
    onMutated: async () => {
      setPackagesSeq((prev) => prev + 1);
      await refresh();
    },
    onNotice: (notice) => setBannerMsg(notice),
  });
  const [togglingCouponId, setTogglingCouponId] = useState<string | null>(null);
  const [deletingCouponId, setDeletingCouponId] = useState<string | null>(null);
  const [confirmDeleteCoupon, setConfirmDeleteCoupon] = useState<Coupon | null>(null);
  const [dispatchingKey, setDispatchingKey] = useState<string | null>(null);
  const saveNotice = useEphemeralMessage(3200);

  const {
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
  } = useFidelizacionData({
    data,
    activeTab,
    inactiveDays,
    urlQuery,
    packagesSeq,
    campaignsSeq,
    bookingEventSeq,
  });

  const loyaltyDraft = loyaltyOverride ?? baseLoyalty;
  const isLoyaltyDirty = Boolean(data && !areLoyaltyProgramsEqual(loyaltyDraft, baseLoyalty));
  useUnsavedChangesGuard(isLoyaltyDirty);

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
  const upcomingBirthdaysCount = campaignsQuery.data
    ? campaignsQuery.data.birthdays.length
    : eagerUpcomingBirthdaysCount;
  const inactiveCountForBadge = inactiveQuery.data?.clients
    ? inactiveQuery.data.clients.length
    : (data.retention?.inactiveClients.length ?? 0);
  const comebackCount = inactiveCountForBadge + upcomingBirthdaysCount;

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
      invalidateAdminDomain('loyalty', 'settings');
      await refresh();
      setLoyaltyOverride(null);
      saveNotice.show('Tarjeta de sellos guardada');
    } finally {
      setSavingLoyalty(false);
    }
  };

  const handleSavePackage = async (input: SaveServicePackageInput): Promise<FormSubmitResult> => {
    const result = await saveServicePackage(input);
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
      const result = await toggleServicePackage(pkg, nextActive);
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

  const handleSaveCoupon = async (
    payload: CouponPayloadData,
  ): Promise<FormSubmitResult> => {
    const result = await saveLoyaltyCoupon(payload);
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
      const result = await toggleLoyaltyCouponActive(coupon, nextActive);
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
      const result = await deleteLoyaltyCoupon(target.id, target.code);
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
      if (result.ok) {
        if (result.targetUrl) {
          window.open(result.targetUrl, '_blank', 'noopener,noreferrer');
        }
        invalidateAdminDomain('campaigns');
        setCampaignsSeq((prev) => prev + 1);
        void refresh();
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
            onInactiveDaysChange={setInactiveDaysOverride}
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
            returningClients={returningClients}
            onOpenClientById={openClientById}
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
