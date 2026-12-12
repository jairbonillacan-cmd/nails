'use client';

import { useCallback, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import {
  Check,
  CheckCircle2,
  RotateCcw,
  Save,
} from 'lucide-react';
import { useAdminData } from '@/components/admin/AdminProvider';
import { roleCanAccess } from '@/lib/rbac';
import { AdminAccessGuard } from '@/components/admin/AdminAccessGuard';
import { PageHeader, PageSkeleton, SkeletonBlock, StatusTag } from '@/components/ui';
import { DepositSettingsSection } from '@/components/admin/ajustes/DepositSettingsSection';

const BookingPoliciesCard = dynamic(
  () =>
    import('@/components/admin/ajustes/AdvancedPoliciesSection').then(
      (mod) => mod.BookingPoliciesCard,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="12rem" radius={3} />,
  },
);

const BookingPageSettingsSection = dynamic(
  () =>
    import('@/components/admin/ajustes/BookingPageSettingsSection').then(
      (mod) => mod.BookingPageSettingsSection,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="10rem" radius={3} />,
  },
);

const NoShowPolicyCard = dynamic(
  () =>
    import('@/components/admin/ajustes/OwnerSecuritySection').then(
      (mod) => mod.NoShowPolicyCard,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="10rem" radius={3} />,
  },
);

const OwnerPinCard = dynamic(
  () =>
    import('@/components/admin/ajustes/OwnerSecuritySection').then((mod) => mod.OwnerPinCard),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="10rem" radius={3} />,
  },
);

const OwnerAuditHistoryCard = dynamic(
  () =>
    import('@/components/admin/ajustes/OwnerSecuritySection').then(
      (mod) => mod.OwnerAuditHistoryCard,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="12rem" radius={3} />,
  },
);

const AjustesConnectionsTab = dynamic(
  () =>
    import('@/components/admin/ajustes/AjustesConnectionsTab').then(
      (mod) => mod.AjustesConnectionsTab,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="16rem" radius={3} />,
  },
);
import {
  areSettingsEqual,
  buildBrandPatchPayload,
  DEFAULT_LOYALTY_PROGRAM,
  validateDepositClabe,
} from '@/components/admin/marca/brandFormUtils';
import {
  ajustesHref,
  onboardingHref,
  parseAjustesParams,
  type AjustesLinkParams,
  type AjustesTabParam,
} from '@/lib/admin-links';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  invalidateAdminDomain,
  useAdminCachedQuery,
} from '@/lib/hooks/useAdminCache';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { useFocusScroll } from '@/lib/hooks/useFocusScroll';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { AdminUser, AuditLogEntry, SalonSettings } from '@/lib/types';

function resolveInitialAjustesTab(params: AjustesLinkParams): AjustesTabParam {
  if (params.tab) return params.tab;
  if (params.google || params.section) return 'conexiones';
  const focus = params.focus?.toLowerCase();
  if (
    focus === 'google' ||
    focus === 'gcal' ||
    focus === 'calendar' ||
    focus === 'calendario' ||
    focus === 'whatsapp' ||
    focus === 'sms' ||
    focus === 'webhooks' ||
    focus === 'resenas' ||
    focus === 'analytics'
  ) {
    return 'conexiones';
  }
  if (focus === 'pin' || focus === 'auditoria' || focus === 'seguridad') {
    return 'seguridad';
  }
  if (focus === 'noshow' || focus === 'politicas' || focus === 'reservas') {
    return 'politicas';
  }
  return 'cobro';
}

function resolveAjustesFocusElementId(focus: string | null): string | null {
  if (!focus) return null;
  if (focus === 'clabe' || focus === 'cobro') return 'brand-spei-heading';
  if (focus === 'noshow') return 'brand-noshow-policy-heading';
  if (focus === 'politicas' || focus === 'reservas') return 'brand-rules-heading';
  if (focus === 'pin' || focus === 'seguridad') return 'brand-owner-pin-heading';
  if (focus === 'auditoria') return 'brand-history-heading';
  return null;
}

export default function AdminSettingsPage() {
  const { data, loading, refresh } = useAdminData();
  const searchParams = useSearchParams();
  const parsedParams = parseAjustesParams(searchParams);
  const urlSyncKey = `${parsedParams.tab ?? ''}|${parsedParams.focus ?? ''}|${parsedParams.section ?? ''}|${parsedParams.google ?? ''}`;
  const [prevUrlKey, setPrevUrlKey] = useState(urlSyncKey);
  const [activeTab, setActiveTab] = useState<AjustesTabParam>(() =>
    resolveInitialAjustesTab(parsedParams),
  );
  const [draftOverride, setDraftOverride] = useState<SalonSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const saveNotice = useEphemeralMessage(3500);

  const canAccessSettings = Boolean(data && roleCanAccess(data.session.user.role, 'settings'));
  const shouldLoadSettingsDomain = canAccessSettings && activeTab === 'seguridad';
  const settingsDomainKey = ADMIN_CACHE_KEYS.domain('settings');
  const fetchSettingsDomain = useCallback(
    (signal: AbortSignal) =>
      fetchAdminJson<{ recentAuditLogs: AuditLogEntry[]; adminUsers: AdminUser[] }>(
        settingsDomainKey,
        signal,
      ),
    [settingsDomainKey],
  );
  const settingsDomainQuery = useAdminCachedQuery<{
    recentAuditLogs: AuditLogEntry[];
    adminUsers: AdminUser[];
  }>(shouldLoadSettingsDomain ? settingsDomainKey : null, fetchSettingsDomain, {
    enabled: shouldLoadSettingsDomain,
    staleTimeMs: 15_000,
  });

  if (prevUrlKey !== urlSyncKey) {
    setPrevUrlKey(urlSyncKey);
    setActiveTab(resolveInitialAjustesTab(parsedParams));
  }

  const focusTarget = parsedParams.focus?.toLowerCase() ?? null;
  const focusElementId = resolveAjustesFocusElementId(focusTarget);
  useFocusScroll(focusElementId, Boolean(data));
  const isDirtyEarly = Boolean(
    data && !areSettingsEqual(draftOverride ?? data.settings, data.settings),
  );
  useUnsavedChangesGuard(isDirtyEarly);

  if (loading || !data) {
    return (
      <PageSkeleton
        kpiCount={0}
        withSplit={false}
        ariaLabel="Cargando ajustes del salón"
      />
    );
  }

  const baseSettings = data.settings;
  const baseLoyalty = data.loyaltyProgram ?? DEFAULT_LOYALTY_PROGRAM;
  const draft = draftOverride ?? baseSettings;
  const tz = draft.timezone || 'America/Mexico_City';
  const depositAmountCents = draft.depositAmountCents ?? 0;
  const depositBeneficiary = draft.depositBeneficiary ?? draft.depositAccountHolder;
  const isDepositEnabled = draft.paymentMode !== 'none';
  const noShowDepositThreshold = draft.noShowDepositThreshold ?? 2;
  const hasOwnerPin = Boolean(baseSettings.hasOwnerPin);
  const flaggedNoShowClientsCount = data.clients.filter(
    (c) => c.noShowCount >= noShowDepositThreshold,
  ).length;
  const activeServices = data.services.filter((s) => s.isActive);
  const clabeError = isDepositEnabled ? validateDepositClabe(draft.depositClabe) : null;
  const isDirty = !areSettingsEqual(draft, baseSettings);

  const handleChangeTab = (nextTab: AjustesTabParam) => {
    setActiveTab(nextTab);
    shallowReplaceUrl(ajustesHref({ tab: nextTab }));
  };

  const updateDraft = (patch: Partial<SalonSettings>) => {
    setDraftOverride({ ...draft, ...patch });
    if (errorMsg) setErrorMsg(null);
  };

  const discardChanges = () => {
    setDraftOverride(null);
    setErrorMsg(null);
  };

  const submitSave = async () => {
    if (!isDirty || saving) return;
    if (clabeError) {
      setErrorMsg(clabeError);
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const result = await fetchJsonWithTimeout('/api/admin/brand', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          buildBrandPatchPayload({
            draft,
            loyaltyDraft: baseLoyalty,
            activeServices,
            hasOwnerPin,
          }),
        ),
      });
      if (!result.ok) {
        setErrorMsg(result.error || 'No se pudieron guardar los ajustes.');
        return;
      }
      invalidateAdminDomain('settings');
      await refresh();
      setDraftOverride(null);
      saveNotice.show('Ajustes guardados');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminAccessGuard
      role={data.session.user.role}
      section="settings"
      sectionLabel="Ajustes del salón"
    >
      <VStack className="ad-page" gap={5}>
        <PageHeader
          title="Ajustes del salón"
          meta={
            saving ? (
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
          actions={
            <Button
              label="Guía inicial"
              variant="ghost"
              size="sm"
              icon={<CheckCircle2 size={15} aria-hidden="true" />}
              href={onboardingHref()}
            />
          }
        />

        {errorMsg ? (
          <Banner
            status="error"
            role="alert"
            title={errorMsg}
            isDismissable
            onDismiss={() => setErrorMsg(null)}
          />
        ) : null}

        <TabList
          value={activeTab}
          onChange={(value) => handleChangeTab(value as AjustesTabParam)}
          hasDivider
        >
          <Tab value="cobro" label="Cobro y anticipo" />
          <Tab value="politicas" label="Políticas" />
          <Tab value="conexiones" label="Conexiones" />
          <Tab value="seguridad" label="Seguridad y cambios" />
        </TabList>

        {activeTab === 'conexiones' ? (
          <AjustesConnectionsTab
            data={data}
            parsed={parsedParams}
            onRefresh={refresh}
            onNotify={saveNotice.show}
          />
        ) : activeTab === 'seguridad' ? (
          <VStack
            gap={4}
            className={saving ? 'fx-busy' : undefined}
            aria-busy={saving || undefined}
          >
            <OwnerPinCard
              hasOwnerPin={hasOwnerPin}
              ownerPinEnabled={Boolean(baseSettings.ownerPinEnabled)}
              highlighted={focusTarget === 'pin'}
              onRefresh={async () => {
                invalidateAdminDomain('settings');
                await refresh();
              }}
              onNotify={saveNotice.show}
            />
            {settingsDomainQuery.error ? (
              <Banner
                collapsible={false}
                status="error"
                role="alert"
                title="No pudimos cargar el historial de cambios"
                description={settingsDomainQuery.error.message}
                endContent={
                  <Button
                    type="button"
                    label="Reintentar"
                    variant="secondary"
                    size="sm"
                    onClick={() => void settingsDomainQuery.revalidate()}
                  />
                }
              />
            ) : null}
            <OwnerAuditHistoryCard
              recentAuditLogs={settingsDomainQuery.data?.recentAuditLogs ?? data.recentAuditLogs}
              adminUsers={settingsDomainQuery.data?.adminUsers ?? data.adminUsers}
              timezone={tz}
            />
          </VStack>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitSave();
            }}
          >
            <VStack
              gap={4}
              className={saving ? 'fx-busy' : undefined}
              aria-busy={saving || undefined}
            >
              {activeTab === 'cobro' ? (
                <DepositSettingsSection
                  draft={draft}
                  isDepositEnabled={isDepositEnabled}
                  depositAmountCents={depositAmountCents}
                  depositBeneficiary={depositBeneficiary}
                  mercadoPagoConfigured={data.integration.mercadoPagoConfigured}
                  appUrl={data.integration.appUrl}
                  highlighted={focusTarget === 'clabe' || focusTarget === 'cobro'}
                  onUpdateDraft={updateDraft}
                />
              ) : null}

              {activeTab === 'politicas' ? (
                <VStack gap={4}>
                  <BookingPoliciesCard
                    draft={draft}
                    highlighted={focusTarget === 'politicas' || focusTarget === 'reservas'}
                    onUpdateDraft={updateDraft}
                  />
                  <VStack className="ad-config-grid-equal" gap={4}>
                    <BookingPageSettingsSection
                      draft={draft}
                      onUpdateDraft={updateDraft}
                    />
                    <NoShowPolicyCard
                      noShowDepositThreshold={noShowDepositThreshold}
                      flaggedNoShowClientsCount={flaggedNoShowClientsCount}
                      highlighted={focusTarget === 'noshow'}
                      onChangeNoShowThreshold={(v) =>
                        updateDraft({ noShowDepositThreshold: v })
                      }
                    />
                  </VStack>
                </VStack>
              ) : null}
            </VStack>
          </form>
        )}

        {isDirty ? (
          <HStack
            className="ad-sticky-bar fx-sheet-in"
            justify="between"
            align="center"
            gap={3}
            wrap="wrap"
            role="region"
            aria-label="Cambios sin guardar"
          >
            <HStack gap={2} align="center" wrap="wrap">
              <StatusTag label={clabeError ? 'Revisa la CLABE' : 'Sin guardar'} tone="warning" />
              <Text size="sm" weight="medium">
                {clabeError ?? 'Tienes cambios pendientes en Ajustes del salón.'}
              </Text>
            </HStack>
            <HStack gap={2} align="center" wrap="wrap">
              <Button
                type="button"
                label="Descartar"
                variant="ghost"
                size="sm"
                icon={<RotateCcw size={14} aria-hidden="true" />}
                isDisabled={saving}
                onClick={discardChanges}
              />
              <Button
                type="button"
                label={saving ? 'Guardando…' : 'Guardar cambios'}
                variant="primary"
                size="sm"
                icon={<Save size={14} aria-hidden="true" />}
                isLoading={saving}
                isDisabled={saving || Boolean(clabeError)}
                onClick={() => void submitSave()}
              />
            </HStack>
          </HStack>
        ) : null}
      </VStack>
    </AdminAccessGuard>
  );
}
