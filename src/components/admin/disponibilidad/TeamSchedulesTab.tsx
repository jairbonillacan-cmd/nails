'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Banner } from '@astryxdesign/core/Banner';
import { Divider } from '@astryxdesign/core/Divider';
import { BarChart3, CalendarDays, HelpCircle, RotateCcw, Save } from 'lucide-react';
import type { AdminOverviewPayload } from '@/components/admin/AdminProvider';
import { WeeklyScheduleEditor } from '@/components/admin/disponibilidad/WeeklyScheduleEditor';
import { serializeRulesCanonical } from '@/components/admin/disponibilidad/scheduleConstants';
import {
  FilterPillBar,
  SkeletonBlock,
  StatusTag,
} from '@/components/ui';
import {
  agendaHref,
  equipoHref,
  reportesHref,
  type EquipoSubParam,
} from '@/lib/admin-links';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { roleCanAccess } from '@/lib/rbac';
import type { AvailabilityRule } from '@/lib/types';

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

interface TeamSchedulesTabProps {
  data: AdminOverviewPayload;
  initialStaffId?: string;
  initialSub?: EquipoSubParam;
  saveNoticeMessage: string | null;
  onRefresh: () => Promise<void>;
  onSavedNotice: (message: string) => void;
  onSavingChange?: (saving: boolean) => void;
}

export function TeamSchedulesTab({
  data,
  initialStaffId,
  initialSub,
  saveNoticeMessage,
  onRefresh,
  onSavedNotice,
  onSavingChange,
}: TeamSchedulesTabProps) {
  const isOwner = data.session.user.role === 'owner';
  const isSpecialistOnly = data.session.user.role === 'specialist';
  const isUnlinkedSpecialist = isSpecialistOnly && !data.session.user.staffMemberId;
  const canViewReports = roleCanAccess(data.session.user.role, 'reports');

  const urlKey = `${initialStaffId ?? ''}|${initialSub ?? ''}`;
  const [appliedUrlKey, setAppliedUrlKey] = useState(urlKey);
  const [sub, setSub] = useState<EquipoSubParam>(() => initialSub ?? 'turnos');
  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(
    () => initialStaffId ?? null,
  );
  const [rulesDraftByStaffId, setRulesDraftByStaffId] = useState<
    Record<string, AvailabilityRule[]>
  >({});
  const [savingWeekly, setSavingWeekly] = useState(false);
  const [msg, setMsg] = useState<{ status: 'success' | 'error'; text: string } | null>(null);

  if (urlKey !== appliedUrlKey) {
    setAppliedUrlKey(urlKey);
    if (!isSpecialistOnly && initialStaffId && data.staff.some((s) => s.id === initialStaffId)) {
      setSelectedStaffId(initialStaffId);
    }
    if (initialSub) {
      setSub(initialSub);
    }
  }

  const dirtyStaffIds = Object.keys(rulesDraftByStaffId).filter((sid) => {
    const draft = rulesDraftByStaffId[sid];
    if (!draft) return false;
    const saved = data.schedules.find((sch) => sch.staffId === sid)?.rules ?? [];
    return serializeRulesCanonical(draft) !== serializeRulesCanonical(saved);
  });
  useUnsavedChangesGuard(dirtyStaffIds.length > 0);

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

  const syncUrl = (nextStaffId: string, nextSub: EquipoSubParam) => {
    shallowReplaceUrl(
      equipoHref({
        tab: 'horarios',
        ...(nextStaffId && !isSpecialistOnly ? { staffId: nextStaffId } : {}),
        ...(nextSub === 'descansos' ? { sub: 'descansos' } : {}),
      }),
    );
  };

  const handleSelectStaff = (nextId: string) => {
    setSelectedStaffId(nextId);
    setMsg(null);
    syncUrl(nextId, sub);
  };

  const handleSelectSub = (nextSub: EquipoSubParam) => {
    setSub(nextSub);
    syncUrl(staffId, nextSub);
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

  const updateSavingState = (next: boolean) => {
    setSavingWeekly(next);
    onSavingChange?.(next);
  };

  const handleSaveWeeklyForStaff = async (targetStaffId: string) => {
    const rulesToSave = rulesDraftByStaffId[targetStaffId];
    if (!rulesToSave || savingWeekly) return;
    updateSavingState(true);
    setMsg(null);
    try {
      const result = await fetchJsonWithTimeout('/api/admin/availability', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffId: targetStaffId, rules: rulesToSave }),
      });
      if (result.ok) {
        invalidateAdminDomain('availability');
        await onRefresh();
        handleRulesDraftChange(targetStaffId, null);
        onSavedNotice('Horario guardado');
      } else {
        setMsg({
          status: 'error',
          text:
            result.error ||
            'Revisa que cada hora fija esté dentro del horario de apertura y cierre.',
        });
      }
    } finally {
      updateSavingState(false);
    }
  };

  const activeDirtyStaffId = dirtyStaffIds.includes(staffId)
    ? staffId
    : (dirtyStaffIds[0] ?? null);
  const activeDirtyStaffName =
    data.staff.find((s) => s.id === activeDirtyStaffId)?.name ?? 'la profesional';

  if (isUnlinkedSpecialist) {
    return (
      <Banner
        collapsible={false}
        status="info"
        role="status"
        title="Tu cuenta aún no tiene una profesional vinculada"
        description="Pídele a la Dueña que vincule tu cuenta en Equipo para consultar y editar tus horarios."
      />
    );
  }

  return (
    <VStack gap={4}>
      {msg ? (
        <Banner
          status={msg.status}
          role={msg.status === 'error' ? 'alert' : 'status'}
          title={msg.text}
          isDismissable
          onDismiss={() => setMsg(null)}
        />
      ) : null}

      <HStack justify="between" align="center" gap={3} wrap="wrap">
        <HStack gap={2} align="center" wrap="wrap">
          {!isSpecialistOnly ? (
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
          ) : null}

          <FilterPillBar<EquipoSubParam>
            ariaLabel="Sección de horarios"
            mode="segmented"
            size="sm"
            value={sub}
            onChange={handleSelectSub}
            options={[
              { value: 'turnos', label: 'Turnos de la semana' },
              {
                value: 'descansos',
                label: 'Descansos y vacaciones',
                count: totalBreaksBadge > 0 ? totalBreaksBadge : undefined,
              },
            ]}
          />
        </HStack>

        {staffId ? (
          <HStack gap={1} align="center" wrap="wrap">
            <Button
              label={isSpecialistOnly ? 'Mi agenda' : 'Agenda'}
              variant="ghost"
              size="sm"
              icon={<CalendarDays size={14} aria-hidden="true" />}
              href={agendaHref({ staff: staffId })}
            />
            <Button
              label="¿Por qué no sale una hora?"
              variant="ghost"
              size="sm"
              icon={<HelpCircle size={14} aria-hidden="true" />}
              href={agendaHref({ diagnostico: true, staff: staffId })}
            />
            {canViewReports ? (
              <Button
                label="Ocupación"
                variant="ghost"
                size="sm"
                icon={<BarChart3 size={14} aria-hidden="true" />}
                href={reportesHref({ period: '30d', staff: staffId })}
              />
            ) : null}
          </HStack>
        ) : null}
      </HStack>

      {sub === 'turnos' ? (
        <WeeklyScheduleEditor
          key={`weekly-${staffId}`}
          staffId={staffId}
          staffName={staffName}
          currentScheduleRules={currentScheduleRules}
          rulesDraft={rulesDraftByStaffId[staffId] ?? null}
          savingWeekly={savingWeekly}
          isOwner={isOwner}
          optimizeContinuousSlots={optimizeContinuousSlots}
          saveNoticeMessage={saveNoticeMessage}
          onChangeRulesDraft={(next) => handleRulesDraftChange(staffId, next)}
          onRefresh={async () => {
            invalidateAdminDomain('availability');
            await onRefresh();
          }}
          onSavedNotice={onSavedNotice}
          onMessage={setMsg}
          onSavingStateChange={updateSavingState}
        />
      ) : (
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
              await onRefresh();
            }}
            onSavedNotice={onSavedNotice}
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
              await onRefresh();
            }}
            onSavedNotice={onSavedNotice}
            onMessage={setMsg}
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
              {isSpecialistOnly
                ? 'Cambios sin guardar en tus turnos'
                : `Cambios sin guardar en el horario de ${activeDirtyStaffName}`}
            </Text>
          </HStack>
          <HStack gap={2} align="center" wrap="wrap">
            {activeDirtyStaffId !== staffId || sub !== 'turnos' ? (
              <Button
                type="button"
                label={`Ver horario de ${activeDirtyStaffName}`}
                variant="ghost"
                size="sm"
                isDisabled={savingWeekly}
                onClick={() => {
                  setSelectedStaffId(activeDirtyStaffId);
                  setSub('turnos');
                  syncUrl(activeDirtyStaffId, 'turnos');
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
              label={savingWeekly ? 'Guardando…' : 'Guardar horario'}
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
