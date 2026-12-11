'use client';

import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Banner } from '@astryxdesign/core/Banner';
import { Badge } from '@astryxdesign/core/Badge';
import { Divider } from '@astryxdesign/core/Divider';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { BarChart3, CalendarDays, Check, RotateCcw, Save, Users } from 'lucide-react';
import {
  FilterPillBar,
  PageHeader,
  PageSkeleton,
  SkeletonBlock,
  StatusTag,
} from '@/components/ui';
import { useAdminData } from '@/components/admin/AdminProvider';
import { WeeklyScheduleEditor } from '@/components/admin/disponibilidad/WeeklyScheduleEditor';
import { serializeRulesCanonical } from '@/components/admin/disponibilidad/scheduleConstants';
import {
  agendaHref,
  equipoHref,
  horariosHref,
  parseHorariosParams,
  reportesHref,
  type HorariosTabParam,
} from '@/lib/admin-links';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { useExternalSync } from '@/lib/hooks/useExternalSync';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { roleCanAccess } from '@/lib/rbac';
import type { AvailabilityRule } from '@/lib/types';

type AvailabilityViewTab = 'weekly' | 'breaks' | 'help';

function horariosParamToViewTab(param?: HorariosTabParam): AvailabilityViewTab {
  if (param === 'excepciones' || param === 'bloqueos') return 'breaks';
  if (param === 'diagnostico') return 'help';
  return 'weekly';
}

function viewTabToHorariosParam(tab: AvailabilityViewTab): HorariosTabParam {
  if (tab === 'breaks') return 'bloqueos';
  if (tab === 'help') return 'diagnostico';
  return 'horarios';
}

const DateOverridesSection = dynamic(
  () =>
    import('@/components/admin/disponibilidad/DateOverridesSection').then(
      (mod) => mod.DateOverridesSection,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="16rem" radius={3} />,
  },
);

const RecurringBlocksSection = dynamic(
  () =>
    import('@/components/admin/disponibilidad/RecurringBlocksSection').then(
      (mod) => mod.RecurringBlocksSection,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="14rem" radius={3} />,
  },
);

const VisualTroubleshooter = dynamic(
  () =>
    import('@/components/admin/disponibilidad/VisualTroubleshooter').then(
      (mod) => mod.VisualTroubleshooter,
    ),
  {
    ssr: false,
    loading: () => (
      <PageSkeleton
        kpiCount={0}
        withSplit={false}
        withHeader={false}
        ariaLabel="Cargando revisión de horarios"
      />
    ),
  },
);

export default function AdminAvailabilityPage() {
  const { data, loading, refresh } = useAdminData();
  const searchParams = useSearchParams();
  const parsedParams = parseHorariosParams(searchParams);

  const [tab, setTab] = useState<AvailabilityViewTab>(() =>
    horariosParamToViewTab(parsedParams.tab),
  );
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(
    () => parsedParams.staff ?? null,
  );
  const [rulesDraftByStaffId, setRulesDraftByStaffId] = useState<
    Record<string, AvailabilityRule[]>
  >({});
  const [savingWeekly, setSavingWeekly] = useState(false);
  const [msg, setMsg] = useState<{ status: 'success' | 'error'; text: string } | null>(null);
  const saveNotice = useEphemeralMessage(3200);
  const lastUrlSyncKeyRef = useRef('');

  const urlSyncKey = data
    ? `horarios-ready|${parsedParams.staff ?? ''}|${parsedParams.tab ?? ''}|${parsedParams.date ?? ''}|${parsedParams.serviceId ?? ''}`
    : 'horarios-loading';

  useExternalSync(urlSyncKey, async (signal, key) => {
    if (signal.aborted || !key.startsWith('horarios-ready') || !data) return;
    if (lastUrlSyncKeyRef.current === key) return;
    lastUrlSyncKeyRef.current = key;

    const isSpecialist = data.session.user.role === 'specialist';
    if (!isSpecialist && parsedParams.staff) {
      if (data.staff.some((s) => s.id === parsedParams.staff)) {
        setSelectedStaffId(parsedParams.staff);
      }
    }
    if (parsedParams.tab) {
      setTab(horariosParamToViewTab(parsedParams.tab));
    }
  });

  const dirtyStaffIds = data
    ? Object.keys(rulesDraftByStaffId).filter((sid) => {
        const draft = rulesDraftByStaffId[sid];
        if (!draft) return false;
        const saved = data.schedules.find((sch) => sch.staffId === sid)?.rules ?? [];
        return serializeRulesCanonical(draft) !== serializeRulesCanonical(saved);
      })
    : [];
  useUnsavedChangesGuard(dirtyStaffIds.length > 0);

  if (loading || !data) {
    return (
      <PageSkeleton
        kpiCount={0}
        withSplit={false}
        ariaLabel="Cargando disponibilidad y horarios"
      />
    );
  }

  const isOwner = data.session.user.role === 'owner';
  const isSpecialistOnly = data.session.user.role === 'specialist';
  const isUnlinkedSpecialist = isSpecialistOnly && !data.session.user.staffMemberId;
  const canViewTeam = roleCanAccess(data.session.user.role, 'team');
  const canViewReports = roleCanAccess(data.session.user.role, 'reports');

  const validSelectedStaffId =
    selectedStaffId && data.staff.some((s) => s.id === selectedStaffId)
      ? selectedStaffId
      : null;
  const staffId = isSpecialistOnly
    ? (data.session.user.staffMemberId ?? '')
    : (validSelectedStaffId ?? data.staff[0]?.id ?? '');

  const activeStaffMember = staffId
    ? (data.staff.find((s) => s.id === staffId) ?? null)
    : null;
  const staffName = activeStaffMember?.name ?? 'la profesional';

  const currentScheduleRules =
    data.schedules.find((s) => s.staffId === staffId)?.rules ?? [];
  const optimizeContinuousSlots = data.settings.optimizeContinuousSlots ?? false;

  const staffOverrides = data.dateOverrides
    .filter((o) => o.staffId === staffId)
    .toSorted((a, b) => a.overrideDate.localeCompare(b.overrideDate));
  const activeOverrides = staffOverrides.filter((o) => o.overrideDate >= data.serverTodayKey);
  const archivedOverrides = staffOverrides
    .filter((o) => o.overrideDate < data.serverTodayKey)
    .toSorted((a, b) => b.overrideDate.localeCompare(a.overrideDate));

  const staffRecurringBlocks = data.recurringBlocks.filter((b) => b.staffId === staffId);
  const activeRecurringCount = staffRecurringBlocks.filter((b) => b.isActive).length;
  const totalBreaksBadge = activeRecurringCount + activeOverrides.length;

  const syncUrl = (nextStaffId: string, nextTab: AvailabilityViewTab) => {
    const nextHref = horariosHref({
      ...(nextStaffId && !isSpecialistOnly ? { staff: nextStaffId } : {}),
      tab: viewTabToHorariosParam(nextTab),
      ...(nextTab === 'help' && parsedParams.date ? { date: parsedParams.date } : {}),
      ...(nextTab === 'help' && parsedParams.serviceId ? { serviceId: parsedParams.serviceId } : {}),
    });
    shallowReplaceUrl(nextHref);
  };

  const handleSelectStaff = (nextId: string) => {
    setSelectedStaffId(nextId);
    setMsg(null);
    syncUrl(nextId, tab);
  };

  const handleChangeTab = (nextRaw: string) => {
    const nextTab: AvailabilityViewTab =
      nextRaw === 'breaks' ? 'breaks' : nextRaw === 'help' ? 'help' : 'weekly';
    setTab(nextTab);
    syncUrl(staffId, nextTab);
  };

  const handleRulesDraftChange = (targetStaffId: string, nextRules: AvailabilityRule[] | null) => {
    setRulesDraftByStaffId((prev) => {
      const next = { ...prev };
      if (nextRules === null) {
        delete next[targetStaffId];
      } else {
        next[targetStaffId] = nextRules;
      }
      return next;
    });
  };

  const handleSaveWeeklyForStaff = async (targetStaffId: string) => {
    const rulesToSave = rulesDraftByStaffId[targetStaffId];
    if (!rulesToSave || savingWeekly) return;
    setSavingWeekly(true);
    setMsg(null);
    try {
      const result = await fetchJsonWithTimeout('/api/admin/availability', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: targetStaffId, rules: rulesToSave }),
      });
      if (result.ok) {
        invalidateAdminDomain('availability');
        await refresh();
        handleRulesDraftChange(targetStaffId, null);
        saveNotice.show('Horario guardado');
      } else {
        setMsg({
          status: 'error',
          text:
            result.error ||
            'Revisa que cada hora fija esté dentro del horario de apertura y cierre.',
        });
      }
    } finally {
      setSavingWeekly(false);
    }
  };

  const activeDirtyStaffId = dirtyStaffIds.includes(staffId)
    ? staffId
    : (dirtyStaffIds[0] ?? null);
  const activeDirtyStaffName =
    data.staff.find((s) => s.id === activeDirtyStaffId)?.name ?? 'la profesional';

  return (
    <VStack className="ad-page" gap={5}>
      <PageHeader
        title="Horarios"
        subtitle="Cuándo atiende cada profesional. Tu página pública muestra estos mismos días y turnos."
        meta={
          savingWeekly ? (
            <Text className="fx-save-pill" data-state="saving" role="status" aria-live="polite">
              Guardando...
            </Text>
          ) : saveNotice.message ? (
            <Text className="fx-save-pill" data-state="saved" role="status" aria-live="polite">
              <Check size={12} aria-hidden="true" />
              {saveNotice.message}
            </Text>
          ) : undefined
        }
        actions={
          !isSpecialistOnly ? (
            data.staff.length <= 5 ? (
              <FilterPillBar<string>
                ariaLabel="Elegir profesional"
                mode="pills"
                size="sm"
                isDisabled={savingWeekly}
                value={staffId}
                onChange={handleSelectStaff}
                options={data.staff.map((st, idx) => ({
                  value: st.id,
                  label: st.name,
                  icon: (
                    <Text className="ad-dot" data-idx={String(idx % 4)} aria-hidden="true">
                      {'\u200B'}
                    </Text>
                  ),
                }))}
              />
            ) : (
              <Selector
                label="Profesional"
                value={staffId}
                isDisabled={savingWeekly}
                onChange={(v) => v && handleSelectStaff(v)}
                options={data.staff.map((s) => ({ value: s.id, label: s.name }))}
              />
            )
          ) : undefined
        }
      />

      {isUnlinkedSpecialist ? (
        <Banner
          collapsible={false}
          status="info"
          role="status"
          title="Tu cuenta aún no tiene una profesional vinculada"
          description="Pídele a la Dueña que vincule tu cuenta en Equipo para consultar y editar tus horarios."
        />
      ) : null}

      {staffId ? (
        <HStack className="ad-toolbar" justify="between" align="center" gap={2} wrap="wrap">
          <Text type="supporting" color="secondary">
            Accesos de {staffName}
          </Text>
          <HStack gap={1.5} align="center" wrap="wrap">
            <Button
              label="Ver su agenda"
              variant="ghost"
              size="sm"
              icon={<CalendarDays size={14} aria-hidden="true" />}
              href={agendaHref({ staff: staffId })}
            />
            {canViewTeam ? (
              <Button
                label="Perfil y comisión"
                variant="ghost"
                size="sm"
                icon={<Users size={14} aria-hidden="true" />}
                href={equipoHref({ staffId })}
              />
            ) : null}
            {canViewReports ? (
              <Button
                label="Ocupación en Reportes"
                variant="ghost"
                size="sm"
                icon={<BarChart3 size={14} aria-hidden="true" />}
                href={reportesHref({ period: '30d', staff: staffId })}
              />
            ) : null}
          </HStack>
        </HStack>
      ) : null}

      {msg ? (
        <Banner
          status={msg.status}
          role={msg.status === 'error' ? 'alert' : 'status'}
          title={msg.text}
          isDismissable
          onDismiss={() => setMsg(null)}
        />
      ) : null}

      <TabList value={tab} onChange={handleChangeTab} hasDivider>
        <Tab value="weekly" label="Turnos de la semana" />
        <Tab
          value="breaks"
          label="Descansos y vacaciones"
          endContent={
            totalBreaksBadge > 0 ? (
              <Badge variant="neutral" label={String(totalBreaksBadge)} />
            ) : undefined
          }
        />
        <Tab value="help" label="¿Por qué no sale una hora?" />
      </TabList>

      {tab === 'weekly' ? (
        <WeeklyScheduleEditor
          key={`weekly-${staffId}`}
          staffId={staffId}
          staffName={staffName}
          currentScheduleRules={currentScheduleRules}
          rulesDraft={rulesDraftByStaffId[staffId] ?? null}
          savingWeekly={savingWeekly}
          isOwner={isOwner}
          optimizeContinuousSlots={optimizeContinuousSlots}
          saveNoticeMessage={saveNotice.message}
          onChangeRulesDraft={(next) => handleRulesDraftChange(staffId, next)}
          onRefresh={async () => {
            invalidateAdminDomain('availability');
            await refresh();
          }}
          onSavedNotice={saveNotice.show}
          onMessage={setMsg}
          onSavingStateChange={setSavingWeekly}
        />
      ) : tab === 'breaks' ? (
        <VStack key={`breaks-${staffId}`} gap={5}>
          <DateOverridesSection
            key={`overrides-${staffId}`}
            staffId={staffId}
            staffName={staffName}
            allStaff={data.staff}
            serverTodayKey={data.serverTodayKey}
            activeOverrides={activeOverrides}
            archivedOverrides={archivedOverrides}
            onRefresh={async () => {
              invalidateAdminDomain('availability');
              await refresh();
            }}
            onSavedNotice={saveNotice.show}
            onMessage={setMsg}
          />

          <Divider />

          <RecurringBlocksSection
            key={`recurring-${staffId}`}
            staffId={staffId}
            staffName={staffName}
            allStaff={data.staff}
            serverTodayKey={data.serverTodayKey}
            recurringBlocks={staffRecurringBlocks}
            onRefresh={async () => {
              invalidateAdminDomain('availability');
              await refresh();
            }}
            onSavedNotice={saveNotice.show}
            onMessage={setMsg}
          />
        </VStack>
      ) : (
        <VStack key="tab-help" gap={0}>
          <VisualTroubleshooter
            key={`help-${parsedParams.date ?? 'today'}-${parsedParams.serviceId ?? 'default'}`}
            staffId={staffId}
            staffMembers={data.staff}
            services={data.services}
            todayKey={data.serverTodayKey}
            initialDate={parsedParams.date ?? null}
            initialServiceId={parsedParams.serviceId ?? null}
            timezone={data.settings.timezone}
          />
        </VStack>
      )}

      {activeDirtyStaffId ? (
        <HStack
          className="ad-sticky-bar fx-sheet-in"
          justify="between"
          align="center"
          gap={3}
          wrap="wrap"
          role="region"
          aria-label="Cambios de horario sin guardar"
        >
          <HStack gap={2} align="center" wrap="wrap">
            <StatusTag label="Sin guardar" tone="warning" />
            <Text size="sm" weight="medium">
              Tienes cambios sin guardar en el horario de {activeDirtyStaffName}.
            </Text>
          </HStack>
          <HStack gap={2} align="center" wrap="wrap">
            {activeDirtyStaffId !== staffId || tab !== 'weekly' ? (
              <Button
                type="button"
                label={`Ver horario de ${activeDirtyStaffName}`}
                variant="ghost"
                size="sm"
                isDisabled={savingWeekly}
                onClick={() => {
                  setSelectedStaffId(activeDirtyStaffId);
                  setTab('weekly');
                  syncUrl(activeDirtyStaffId, 'weekly');
                }}
              />
            ) : null}
            <Button
              type="button"
              label="Descartar"
              variant="ghost"
              size="sm"
              icon={<RotateCcw size={14} aria-hidden="true" />}
              isDisabled={savingWeekly}
              onClick={() => handleRulesDraftChange(activeDirtyStaffId, null)}
            />
            <Button
              type="button"
              label={savingWeekly ? 'Guardando...' : 'Guardar horario'}
              variant="primary"
              size="sm"
              icon={<Save size={15} aria-hidden="true" />}
              isLoading={savingWeekly}
              isDisabled={savingWeekly}
              onClick={() => void handleSaveWeeklyForStaff(activeDirtyStaffId)}
            />
          </HStack>
        </HStack>
      ) : null}
    </VStack>
  );
}
