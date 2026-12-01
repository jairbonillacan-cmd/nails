'use client';

import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Switch } from '@astryxdesign/core/Switch';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Check, SlidersHorizontal } from 'lucide-react';
import { StatusTag, SurfaceCard } from '@/components/ui';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { AvailabilityRule } from '@/lib/types';
import {
  DAYS,
  addRuleFixedTime,
  copyDayRulesToWeekdays,
  removeRuleFixedTime,
  switchDayRuleMode,
  toggleDayRule,
  updateRuleTimeBoundary,
  type DayOfWeek,
} from './scheduleConstants';
import { WeeklyDayRow } from './WeeklyDayRow';

interface WeeklyScheduleEditorProps {
  staffId: string;
  staffName: string;
  currentScheduleRules: AvailabilityRule[];
  rulesDraft: AvailabilityRule[] | null;
  savingWeekly: boolean;
  isOwner: boolean;
  optimizeContinuousSlots: boolean;
  saveNoticeMessage: string | null;
  onChangeRulesDraft: (next: AvailabilityRule[] | null) => void;
  onRefresh: () => Promise<void>;
  onSavedNotice: (text: string) => void;
  onMessage: (msg: { status: 'success' | 'error'; text: string } | null) => void;
  onSavingStateChange: (isSaving: boolean) => void;
}

export function WeeklyScheduleEditor({
  staffId,
  staffName,
  currentScheduleRules,
  rulesDraft,
  savingWeekly,
  isOwner,
  optimizeContinuousSlots,
  saveNoticeMessage,
  onChangeRulesDraft,
  onRefresh,
  onSavedNotice,
  onMessage,
  onSavingStateChange,
}: WeeklyScheduleEditorProps) {
  const [newFixedByRule, setNewFixedByRule] = useState<Record<string, string>>({});
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [savingOptimize, setSavingOptimize] = useState(false);
  const [optimisticOptimize, setOptimisticOptimize] = useState<boolean | null>(null);

  const effectiveOptimizeContinuous = optimisticOptimize ?? optimizeContinuousSlots;
  const rules = rulesDraft ?? currentScheduleRules;

  const updateRules = (updater: (prev: AvailabilityRule[]) => AvailabilityRule[]) => {
    onChangeRulesDraft(updater(rulesDraft ?? currentScheduleRules));
  };

  const handleCopyDayToWeekdays = (sourceDow: DayOfWeek) => {
    updateRules((prev) => copyDayRulesToWeekdays(prev, sourceDow));
    onMessage({
      status: 'success',
      text: 'Horario copiado de lunes a viernes. Pulsa Guardar horario para aplicar.',
    });
  };

  const handleToggleOptimizeContinuous = async (nextVal: boolean) => {
    if (!isOwner || savingOptimize) return;
    setSavingOptimize(true);
    setOptimisticOptimize(nextVal);
    onSavingStateChange(true);
    onMessage(null);
    try {
      const result = await fetchJsonWithTimeout('/api/admin/brand', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ optimizeContinuousSlots: nextVal }),
      });
      if (result.ok) {
        invalidateAdminDomain('settings', 'availability');
        await onRefresh();
        onSavedNotice(nextVal ? 'Ajuste automático activado' : 'Ajuste automático desactivado');
      } else {
        onMessage({ status: 'error', text: result.error || 'No se pudo actualizar esta opción.' });
      }
    } finally {
      setSavingOptimize(false);
      setOptimisticOptimize(null);
      onSavingStateChange(false);
    }
  };

  return (
    <VStack gap={4}>
      <SurfaceCard
        id="weekly-schedule-heading"
        title={`Turnos de ${staffName}`}
        subtitle="Toca Editar en cualquier día para ajustar sus turnos o marcarlo como descanso."
        actions={
          savingWeekly ? (
            <Text className="fx-save-pill" data-state="saving" role="status" aria-live="polite">
              Guardando...
            </Text>
          ) : saveNoticeMessage ? (
            <Text className="fx-save-pill" data-state="saved" role="status" aria-live="polite">
              <Check size={12} aria-hidden="true" />
              {saveNoticeMessage}
            </Text>
          ) : undefined
        }
      >
        <VStack
          as="ul"
          className={savingWeekly ? 'ad-row-list fx-busy' : 'ad-row-list'}
          aria-busy={savingWeekly || undefined}
          gap={0}
        >
          {DAYS.map(({ dow, label, short }) => {
            const rowKey = `${staffId}:${dow}`;
            const isExpanded = expandedKey === rowKey;
            return (
              <WeeklyDayRow
                key={dow}
                dow={dow}
                label={label}
                short={short}
                isExpanded={isExpanded}
                onToggleExpand={() =>
                  setExpandedKey((prev) => (prev === rowKey ? null : rowKey))
                }
                dayRules={rules.filter((r) => r.dayOfWeek === dow)}
                newFixedByRule={newFixedByRule}
                onSelectPendingFixed={(ruleId, val) =>
                  setNewFixedByRule((prev) => ({ ...prev, [ruleId]: val }))
                }
                onToggleDay={(d, checked) => updateRules((prev) => toggleDayRule(prev, d, checked))}
                onChangeMode={(d, mode) => updateRules((prev) => switchDayRuleMode(prev, d, mode))}
                onCopyToWeekdays={handleCopyDayToWeekdays}
                onAddFixedTime={(ruleId, time) =>
                  updateRules((prev) => addRuleFixedTime(prev, ruleId, time))
                }
                onRemoveFixedTime={(ruleId, time) =>
                  updateRules((prev) => removeRuleFixedTime(prev, ruleId, time))
                }
                onUpdateBoundary={(ruleId, field, val) =>
                  updateRules((prev) => updateRuleTimeBoundary(prev, ruleId, field, val))
                }
                onRemoveRule={(ruleId) =>
                  updateRules((prev) => prev.filter((r) => r.id !== ruleId))
                }
                onAddSplitShift={(d) =>
                  updateRules((prev) => [
                    ...prev,
                    { id: `r-${d}-${Date.now()}`, dayOfWeek: d, startTime: '15:00', endTime: '19:30' },
                  ])
                }
              />
            );
          })}
        </VStack>
      </SurfaceCard>

      <Collapsible
        className="ad-disclosure"
        defaultIsOpen={false}
        trigger={
          <HStack gap={2} align="center">
            <SlidersHorizontal size={14} aria-hidden="true" />
            <Text weight="semibold" size="sm">
              Más opciones de horario
            </Text>
          </HStack>
        }
      >
        <HStack justify="between" align="center" wrap="wrap" gap={3} paddingBlockStart={3}>
          <VStack gap={0.5} className="rb-grow">
            <Text weight="semibold" size="sm">
              Juntar citas en días de citas seguidas
            </Text>
            <Text type="supporting" color="secondary">
              En los días con citas seguidas, la siguiente cita empieza justo cuando termina la
              anterior. Los días con horas fijas no cambian.
            </Text>
          </VStack>
          {isOwner ? (
            <Switch
              label="Juntar citas en días de citas seguidas"
              isLabelHidden
              value={effectiveOptimizeContinuous}
              isLoading={savingOptimize}
              onChange={(checked) => void handleToggleOptimizeContinuous(checked)}
            />
          ) : (
            <StatusTag
              tone={effectiveOptimizeContinuous ? 'success' : 'neutral'}
              label={effectiveOptimizeContinuous ? 'Activado' : 'Desactivado'}
            />
          )}
        </HStack>
      </Collapsible>
    </VStack>
  );
}
