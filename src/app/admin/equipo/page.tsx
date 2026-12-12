'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { Banner } from '@astryxdesign/core/Banner';
import { Badge } from '@astryxdesign/core/Badge';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Check } from 'lucide-react';
import { useAdminData } from '@/components/admin/AdminProvider';
import { AdminAccessGuard } from '@/components/admin/AdminAccessGuard';
import {
  ConfirmActionDialog,
  PageHeader,
  PageSkeleton,
  SkeletonBlock,
} from '@/components/ui';
import { StaffEditorSection } from '@/components/admin/equipo/StaffEditorSection';
import { AdminAccessSection } from '@/components/admin/equipo/AdminAccessSection';
import { cleanDisplayName } from '@/components/admin/shell/adminNavConfig';
import {
  equipoHref,
  parseEquipoParams,
  type EquipoTabParam,
} from '@/lib/admin-links';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { roleCanAccess } from '@/lib/rbac';
import type { AdminUser, StaffMember } from '@/lib/types';

const TeamSchedulesTab = dynamic(
  () =>
    import('@/components/admin/disponibilidad/TeamSchedulesTab').then(
      (mod) => mod.TeamSchedulesTab,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="20rem" radius={3} />,
  },
);

type PendingDeactivateTarget =
  | { kind: 'staff'; item: StaffMember }
  | { kind: 'access'; item: AdminUser }
  | null;

export default function AdminTeamPage() {
  const { data, loading, refresh } = useAdminData();
  const searchParams = useSearchParams();
  const parsedParams = parseEquipoParams(searchParams);
  const urlTabKey = `${parsedParams.tab ?? ''}|${parsedParams.staffId ?? ''}|${parsedParams.sub ?? ''}`;
  const [appliedUrlKey, setAppliedUrlKey] = useState(urlTabKey);
  const [activeTab, setActiveTab] = useState<EquipoTabParam>(
    () => parsedParams.tab ?? 'equipo',
  );
  const [msg, setMsg] = useState<{ status: 'success' | 'error'; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingSchedules, setSavingSchedules] = useState(false);
  const [optimisticStaffActive, setOptimisticStaffActive] = useState<Record<string, boolean>>({});
  const [optimisticAccessActive, setOptimisticAccessActive] = useState<Record<string, boolean>>({});
  const [pendingDeactivate, setPendingDeactivate] = useState<PendingDeactivateTarget>(null);
  const saveNotice = useEphemeralMessage(3200);

  if (urlTabKey !== appliedUrlKey) {
    setAppliedUrlKey(urlTabKey);
    if (parsedParams.tab) {
      setActiveTab(parsedParams.tab);
    }
  }

  const displayStaff = useMemo(
    () =>
      data
        ? data.staff.map((st) => {
            const override = optimisticStaffActive[st.id];
            return override !== undefined ? { ...st, isActive: override } : st;
          })
        : [],
    [data, optimisticStaffActive],
  );

  const displayAdminUsers = useMemo(
    () =>
      data
        ? data.adminUsers.map((u) => {
            const override = optimisticAccessActive[u.id];
            return override !== undefined ? { ...u, isActive: override } : u;
          })
        : [],
    [data, optimisticAccessActive],
  );

  if (loading || !data) {
    return <PageSkeleton kpiCount={0} withSplit={false} ariaLabel="Cargando equipo y horarios" />;
  }

  const role = data.session.user.role;
  const isOwner = role === 'owner';
  const isSpecialist = role === 'specialist';
  const canManageTeam = roleCanAccess(role, 'team');
  const canManageCommissions = role === 'owner' || role === 'admin';
  const retailCommissionPercent =
    data.settings.landingContent?.cajaConfig?.retailCommissionPercent ?? 10;

  const resolvedTab: EquipoTabParam = isSpecialist ? 'horarios' : activeTab;

  const refreshStaffDomain = async () => {
    invalidateAdminDomain('staff');
    await refresh();
  };

  const applyToggleStaffActive = async (st: StaffMember, checked: boolean) => {
    if (busyId) return;
    setBusyId(st.id);
    setOptimisticStaffActive((prev) => ({ ...prev, [st.id]: checked }));
    setMsg(null);
    try {
      const result = await fetchJsonWithTimeout('/api/admin/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'staff', data: { ...st, isActive: checked } }),
      });
      if (result.ok) {
        await refreshStaffDomain();
        saveNotice.show(checked ? `${st.name} activada` : `${st.name} pausada`);
      } else {
        setMsg({ status: 'error', text: result.error || 'No se pudo actualizar el estado.' });
      }
    } finally {
      setBusyId(null);
      setOptimisticStaffActive((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => key !== st.id)),
      );
    }
  };

  const applyToggleAccessActive = async (user: AdminUser, checked: boolean) => {
    if (!isOwner || user.id === data.session.user.id || busyId) return;
    setBusyId(user.id);
    setOptimisticAccessActive((prev) => ({ ...prev, [user.id]: checked }));
    setMsg(null);
    try {
      const result = await fetchJsonWithTimeout('/api/admin/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'admin_user',
          data: {
            id: user.id,
            fullName: user.fullName,
            email: user.email,
            role: user.role,
            staffMemberId: user.staffMemberId,
            isActive: checked,
          },
        }),
      });
      if (result.ok) {
        await refreshStaffDomain();
        const displayName = cleanDisplayName(user.fullName);
        saveNotice.show(
          checked ? `Acceso reactivado · ${displayName}` : `Acceso pausado · ${displayName}`,
        );
      } else {
        setMsg({ status: 'error', text: result.error || 'No se pudo actualizar el acceso.' });
      }
    } finally {
      setBusyId(null);
      setOptimisticAccessActive((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => key !== user.id)),
      );
    }
  };

  const handleChangeTab = (nextRaw: string) => {
    const nextTab: EquipoTabParam =
      nextRaw === 'horarios' ? 'horarios' : nextRaw === 'accesos' ? 'accesos' : 'equipo';
    setActiveTab(nextTab);
    shallowReplaceUrl(
      equipoHref({
        ...(nextTab === 'equipo' ? {} : { tab: nextTab }),
        ...(nextTab === 'horarios' && parsedParams.staffId
          ? { staffId: parsedParams.staffId }
          : {}),
      }),
    );
  };

  const dialogTitle =
    pendingDeactivate?.kind === 'staff'
      ? `¿Pausar a ${pendingDeactivate.item.name}?`
      : pendingDeactivate?.kind === 'access'
        ? `¿Pausar el acceso de ${cleanDisplayName(pendingDeactivate.item.fullName)}?`
        : '';
  const dialogDesc =
    pendingDeactivate?.kind === 'staff'
      ? 'Dejará de aparecer como opción en la agenda pública hasta que vuelvas a activarla.'
      : 'Esta persona ya no podrá entrar al panel del salón hasta que reactives su acceso.';

  const isSaving = Boolean(busyId) || savingSchedules;

  return (
    <AdminAccessGuard
      role={role}
      section={isSpecialist ? 'availability' : 'team'}
      sectionLabel={isSpecialist ? 'Mi horario' : 'Equipo y horarios'}
    >
      <VStack className="ad-page" gap={5}>
        <PageHeader
          title={isSpecialist ? 'Mi horario' : 'Equipo y horarios'}
          subtitle={
            isSpecialist
              ? 'Tus días, turnos y descansos reflejados en reservas'
              : 'Profesionales, turnos semanales, descansos y accesos al panel'
          }
          meta={
            isSaving ? (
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

        {msg ? (
          <Banner
            status={msg.status}
            role={msg.status === 'error' ? 'alert' : 'status'}
            title={msg.text}
            isDismissable
            onDismiss={() => setMsg(null)}
          />
        ) : null}

        {canManageTeam ? (
          <TabList value={resolvedTab} onChange={handleChangeTab} hasDivider>
            <Tab
              value="equipo"
              label="Profesionales"
              endContent={<Badge variant="neutral" label={String(displayStaff.length)} />}
            />
            <Tab value="horarios" label="Horarios y ausencias" />
            <Tab
              value="accesos"
              label="Accesos al panel"
              endContent={
                displayAdminUsers.length > 0 ? (
                  <Badge variant="neutral" label={String(displayAdminUsers.length)} />
                ) : undefined
              }
            />
          </TabList>
        ) : null}

        {resolvedTab === 'horarios' ? (
          <TeamSchedulesTab
            data={data}
            initialStaffId={parsedParams.staffId}
            initialSub={parsedParams.sub}
            saveNoticeMessage={saveNotice.message}
            onRefresh={refresh}
            onSavedNotice={saveNotice.show}
            onSavingChange={setSavingSchedules}
          />
        ) : resolvedTab === 'accesos' ? (
          <AdminAccessSection
            adminUsers={displayAdminUsers}
            staff={displayStaff}
            currentUserId={data.session.user.id}
            isOwner={isOwner}
            busyId={busyId}
            onRequestToggleAccessActive={(user, checked) => {
              if (!checked) {
                setPendingDeactivate({ kind: 'access', item: user });
              } else {
                void applyToggleAccessActive(user, true);
              }
            }}
            onRefresh={refreshStaffDomain}
            onNotice={saveNotice.show}
          />
        ) : (
          <StaffEditorSection
            staff={displayStaff}
            adminUsers={displayAdminUsers}
            emailDelivery={{
              isLive: data.integration.mode === 'supabase',
              isConfigured: data.integration.resendConfigured,
              senderDomain: data.integration.resendSenderDomain ?? null,
            }}
            services={data.services}
            appUrl={data.integration.appUrl}
            currency={data.settings.currency}
            defaultCommissionPercent={data.settings.defaultCommissionPercent || 35}
            retailCommissionPercent={retailCommissionPercent}
            canManageCommissions={canManageCommissions}
            busyId={busyId}
            focusStaffId={parsedParams.staffId ?? null}
            onClearFocusStaffId={() => {
              if (parsedParams.staffId) {
                shallowReplaceUrl(equipoHref());
              }
            }}
            onRequestToggleStaffActive={(st, checked) => {
              if (!checked) {
                setPendingDeactivate({ kind: 'staff', item: st });
              } else {
                void applyToggleStaffActive(st, true);
              }
            }}
            onRefresh={refreshStaffDomain}
            onNotice={saveNotice.show}
          />
        )}

        <ConfirmActionDialog
          isOpen={Boolean(pendingDeactivate)}
          onOpenChange={(open) => {
            if (!open) setPendingDeactivate(null);
          }}
          title={dialogTitle}
          description={dialogDesc}
          confirmLabel="Pausar"
          variant="destructive"
          isLoading={Boolean(busyId)}
          onConfirm={async () => {
            if (!pendingDeactivate) return;
            const target = pendingDeactivate;
            setPendingDeactivate(null);
            if (target.kind === 'staff') {
              await applyToggleStaffActive(target.item, false);
            } else {
              await applyToggleAccessActive(target.item, false);
            }
          }}
        />
      </VStack>
    </AdminAccessGuard>
  );
}
