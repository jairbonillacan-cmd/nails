'use client';

import type React from 'react';
import { useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { VStack } from '@astryxdesign/core/VStack';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { useAdminData } from '@/components/admin/AdminProvider';
import { PageHeader, PageSkeleton } from '@/components/ui';
import { OnboardingProgressCard } from '@/components/admin/onboarding/OnboardingProgressCard';
import {
  buildStaffShiftSummaries,
  INITIAL_ONBOARDING_DEPOSIT,
  INITIAL_ONBOARDING_PROFILE,
  INITIAL_ONBOARDING_SERVICE,
  OnboardingStepFormCard,
  type OnboardingDepositState,
  type OnboardingProfileState,
  type OnboardingServiceState,
} from '@/components/admin/onboarding/OnboardingStepFormCard';
import {
  postOnboardingJson,
  submitOnboardingStep,
} from '@/components/admin/onboarding/onboardingActions';
import { validateDepositClabe } from '@/components/admin/marca/brandFormUtils';
import { OnboardingStepAlerts } from '@/components/admin/onboarding/OnboardingStepAlerts';
import { resolvePublicOrigin } from '@/components/admin/shell/adminNavConfig';
import { onboardingHref, parseOnboardingParams, resumenHref } from '@/lib/admin-links';
import { describeWorkerNotificationEmail } from '@/lib/notifications/worker-email';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import { useBookingAlertSound } from '@/lib/hooks/useBookingAlertSound';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';

function resolveOnboardingStepIndex(step: string | undefined): number {
  const normalized = (step ?? '').trim().toLowerCase();
  if (normalized === '1' || normalized === 'spei' || normalized === 'anticipo') return 1;
  if (normalized === '2' || normalized === 'shifts' || normalized === 'turnos' || normalized === 'servicios') {
    return 2;
  }
  if (normalized === '3' || normalized === 'ready' || normalized === 'alertas') return 3;
  return 0;
}

function onboardingStepToParam(idx: number): string | undefined {
  if (idx === 1) return 'anticipo';
  if (idx === 2) return 'servicios';
  if (idx === 3) return 'alertas';
  return undefined;
}

export default function AdminOnboardingPage() {
  const { data, loading, refresh } = useAdminData();
  const searchParams = useSearchParams();
  const urlStepParam = parseOnboardingParams(searchParams).step ?? '';
  const initialStep = resolveOnboardingStepIndex(urlStepParam || undefined);
  const { playBookingChime, requestBrowserNotifications, notificationPermission } =
    useBookingAlertSound();
  const feedback = useEphemeralMessage(4000);

  const [prevUrlStepParam, setPrevUrlStepParam] = useState(urlStepParam);
  const [stepIndex, setStepIndex] = useState(initialStep);
  const [maxReachedStep, setMaxReachedStep] = useState(initialStep);
  if (prevUrlStepParam !== urlStepParam) {
    setPrevUrlStepParam(urlStepParam);
    const nextStep = resolveOnboardingStepIndex(urlStepParam || undefined);
    setStepIndex(nextStep);
    setMaxReachedStep((prev) => Math.max(prev, nextStep));
  }
  const [saving, setSaving] = useState(false);
  const saveLockRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notifDialogOpen, setNotifDialogOpen] = useState(false);

  const [profileDraft, setProfileDraft] = useState<Partial<OnboardingProfileState>>({});
  const [depositDraft, setDepositDraft] = useState<OnboardingDepositState>(INITIAL_ONBOARDING_DEPOSIT);
  const [serviceDraftOverrides, setServiceDraftOverrides] = useState<
    Partial<OnboardingServiceState>
  >({});

  const isOwner = data?.session.user.role === 'owner';
  const hasDepositDraftChanges = Object.values(depositDraft).some((value) => value !== null);
  const hasUnsavedOnboardingDraft = Boolean(
    data &&
      isOwner &&
      (Object.keys(profileDraft).length > 0 ||
        hasDepositDraftChanges ||
        Object.keys(serviceDraftOverrides).length > 0),
  );
  useUnsavedChangesGuard(hasUnsavedOnboardingDraft);

  if (loading || !data) {
    return (
      <PageSkeleton
        kpiCount={0}
        withSplit={false}
        ariaLabel="Cargando guía inicial"
        className="ad-wizard-shell"
      />
    );
  }

  if (!isOwner) {
    return (
      <VStack className="ad-page ad-wizard-shell" gap={4}>
        <PageHeader title="Guía inicial" />
        <Banner
          status="warning"
          role="status"
          title="Solo disponible para la Dueña"
          description="La guía inicial del salón solo puede ser editada desde la cuenta de Dueña."
          endContent={<Button label="Volver al inicio" variant="secondary" size="sm" href={resumenHref()} />}
        />
      </VStack>
    );
  }

  const starterServices = data.services.filter((s) => s.isActive).slice(0, 5);
  const firstStarter = starterServices[0];
  const profile: OnboardingProfileState = {
    businessType: data.settings.businessType || INITIAL_ONBOARDING_PROFILE.businessType,
    teamSizeTier: data.settings.teamSizeTier || INITIAL_ONBOARDING_PROFILE.teamSizeTier,
    salonName: data.settings.name || INITIAL_ONBOARDING_PROFILE.salonName,
    serviceMode: data.settings.serviceMode ?? INITIAL_ONBOARDING_PROFILE.serviceMode,
    address: data.settings.address || INITIAL_ONBOARDING_PROFILE.address,
    soundAlertsEnabled:
      data.settings.soundAlertsEnabled ?? INITIAL_ONBOARDING_PROFILE.soundAlertsEnabled,
    ...profileDraft,
  };
  const serviceDraft: OnboardingServiceState = {
    ...(firstStarter
      ? {
          id: firstStarter.id,
          name: firstStarter.name,
          priceMxn: Math.round(firstStarter.priceCents / 100),
          durationMinutes: firstStarter.durationMinutes,
          isStartingPrice: firstStarter.isStartingPrice ?? true,
        }
      : INITIAL_ONBOARDING_SERVICE),
    ...serviceDraftOverrides,
  };

  const depositEnabled = depositDraft.enabled ?? data.settings.paymentMode !== 'none';
  const depositAmountMxn =
    depositDraft.amountMxn ?? Math.round((data.settings.depositAmountCents ?? 20000) / 100);
  const depositBank = depositDraft.bank ?? data.settings.depositBankName;
  const depositHolder =
    depositDraft.holder ?? (data.settings.depositBeneficiary ?? data.settings.depositAccountHolder);
  const depositClabe = depositDraft.clabe ?? data.settings.depositClabe;
  const instagramHandle = depositDraft.instagram ?? data.settings.instagramHandle;

  const goToStep = (nextStep: number) => {
    const clamped = Math.max(0, Math.min(3, nextStep));
    setStepIndex(clamped);
    shallowReplaceUrl(onboardingHref({ step: onboardingStepToParam(clamped) }));
  };

  const handleStepSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveLockRef.current || saving) return;
    if (stepIndex === 1 && depositEnabled) {
      const clabeError = validateDepositClabe(depositClabe);
      if (clabeError) {
        setErrorMessage(clabeError);
        return;
      }
    }
    saveLockRef.current = true;
    setErrorMessage(null);
    setSaving(true);
    try {
      const result = await submitOnboardingStep({
        stepIndex,
        profile,
        fallbackSalonName: data.settings.name,
        currentPaymentMode: data.settings.paymentMode,
        depositEnabled,
        depositAmountMxn,
        depositBank,
        depositHolder,
        depositClabe,
        instagramHandle,
        serviceDraft,
      });
      if (!result.ok) {
        setErrorMessage(result.error);
        return;
      }
      invalidateAdminDomain('settings', 'services');
      await refresh();
      if (stepIndex === 0) setProfileDraft({});
      if (stepIndex === 1) setDepositDraft(INITIAL_ONBOARDING_DEPOSIT);
      if (stepIndex === 2) setServiceDraftOverrides({});
      goToStep(result.nextStep);
      setMaxReachedStep((prev) => Math.max(prev, result.nextStep));
      if (result.openNotifDialog) {
        setNotifDialogOpen(true);
      }
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  };

  const handleActivateNotifications = async () => {
    if (saveLockRef.current || saving) return;
    saveLockRef.current = true;
    setErrorMessage(null);
    setSaving(true);
    let permission: NotificationPermission | 'unsupported' = 'unsupported';
    try {
      permission = await requestBrowserNotifications();
      await playBookingChime();
      const res = await postOnboardingJson(
        '/api/admin/onboarding',
        'POST',
        { soundAlertsEnabled: true, onboardingCompleted: true },
        'No se pudieron guardar las alertas.',
      );
      if (!res.ok) {
        setErrorMessage(res.error);
        return;
      }
      setProfileDraft((prev) => {
        const { soundAlertsEnabled: _saved, ...rest } = prev;
        return rest;
      });
      invalidateAdminDomain('settings');
      await refresh();
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
    setNotifDialogOpen(false);
    feedback.show(
      permission === 'granted'
        ? 'Avisos y sonido de nuevas citas activados.'
        : permission === 'denied'
          ? 'Sonido activado. Si quieres avisos en pantalla, actívalos en los permisos de tu celular o computadora.'
          : 'Sonido de nuevas citas activado.',
    );
  };

  const effectiveMaxReachedStep = data.settings.onboardingCompleted ? 3 : maxReachedStep;

  const baseOrigin = resolvePublicOrigin(data.integration.appUrl);

  return (
    <VStack className="ad-page ad-wizard-shell">
      <PageHeader
        title="Guía inicial"
        subtitle="Cuatro pasos para dejar listo tu salón"
      />

      <OnboardingProgressCard
        stepIndex={stepIndex}
        maxReachedStep={effectiveMaxReachedStep}
        onSelectStep={(idx) => {
          setErrorMessage(null);
          goToStep(idx);
        }}
      />

      {errorMessage ? (
        <Banner status="error" role="alert" title={errorMessage} isDismissable onDismiss={() => setErrorMessage(null)} />
      ) : null}

      {feedback.message ? <Banner status="success" role="status" title={feedback.message} /> : null}

      {stepIndex < 3 ? (
        <OnboardingStepFormCard
          stepIndex={stepIndex}
          saving={saving}
          profile={profile}
          depositEnabled={depositEnabled}
          depositAmountMxn={depositAmountMxn}
          depositBank={depositBank}
          depositHolder={depositHolder}
          depositClabe={depositClabe}
          instagramHandle={instagramHandle}
          staffShiftSummaries={buildStaffShiftSummaries(data.staff, data.schedules)}
          starterServices={starterServices}
          serviceDraft={serviceDraft}
          currency={data.settings.currency}
          onPatchProfile={(patch) => setProfileDraft((p) => ({ ...p, ...patch }))}
          onPatchDeposit={(patch) => setDepositDraft((d) => ({ ...d, ...patch }))}
          onPatchService={(patch) => setServiceDraftOverrides((s) => ({ ...s, ...patch }))}
          onSelectStarterService={(srv) =>
            setServiceDraftOverrides({
              id: srv.id,
              name: srv.name,
              priceMxn: Math.round(srv.priceCents / 100),
              durationMinutes: srv.durationMinutes,
              isStartingPrice: srv.isStartingPrice ?? false,
            })
          }
          onBack={() => {
            setErrorMessage(null);
            goToStep(stepIndex - 1);
          }}
          onSubmit={handleStepSubmit}
        />
      ) : (
        <OnboardingStepAlerts
          displaySalonName={profile.salonName.trim() || data.settings.name}
          address={profile.address}
          bookingUrl={`${baseOrigin}/reservar`}
          depositEnabled={depositEnabled}
          depositAmountMxn={depositAmountMxn}
          depositBank={depositBank}
          currency={data.settings.currency}
          serviceName={serviceDraft.name}
          serviceDurationMinutes={serviceDraft.durationMinutes}
          soundAlertsEnabled={profile.soundAlertsEnabled}
          notificationPermission={notificationPermission}
          activeStaffCount={data.staff.filter((member) => member.isActive).length}
          staffWithNotificationEmailCount={
            data.staff.filter(
              (member) =>
                member.isActive &&
                Boolean(describeWorkerNotificationEmail(member, data.adminUsers).email),
            ).length
          }
          isDemoMode={data.integration.mode === 'demo'}
          notifDialogOpen={notifDialogOpen}
          saving={saving}
          onSetNotifDialogOpen={setNotifDialogOpen}
          onTestChime={() =>
            void playBookingChime().then((played) =>
              feedback.show(
                played
                  ? 'Sonido de nueva cita reproducido.'
                  : 'Tu dispositivo silenció el audio por ahora. Sube el volumen o intenta de nuevo.',
              ),
            )
          }
          onActivateNotifications={() => void handleActivateNotifications()}
          onBackToSteps={() => goToStep(2)}
        />
      )}
    </VStack>
  );
}
