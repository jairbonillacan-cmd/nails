'use client';

import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Archive, CalendarOff, CalendarPlus, Trash2 } from 'lucide-react';
import {
  ConfirmActionDialog,
  EmptyStateCard,
  StatusTag,
  SurfaceCard,
  DisclosureCard,
} from '@/components/ui';
import { formatTimeHHMM12h } from '@/lib/format';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { DateOverride, StaffMember } from '@/lib/types';
import { BlockTimeForm } from './BlockTimeForm';

const overrideDateFormatter = new Intl.DateTimeFormat('es-MX', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

function buildHolidayYearOptions(serverTodayKey: string): { value: string; label: string }[] {
  const parsedYear = Number.parseInt(serverTodayKey.slice(0, 4), 10);
  const baseYear = Number.isFinite(parsedYear) && parsedYear >= 2024 ? parsedYear : 2026;
  return [baseYear, baseYear + 1, baseYear + 2].map((year) => ({
    value: String(year),
    label: String(year),
  }));
}

interface DateOverridesSectionProps {
  staffId: string;
  staffName: string;
  allStaff: StaffMember[];
  serverTodayKey: string;
  activeOverrides: DateOverride[];
  archivedOverrides: DateOverride[];
  onRefresh: () => Promise<void>;
  onSavedNotice: (text: string) => void;
  onMessage: (msg: { status: 'success' | 'error'; text: string } | null) => void;
}

export function DateOverridesSection({
  staffId,
  staffName,
  allStaff,
  serverTodayKey,
  activeOverrides,
  archivedOverrides,
  onRefresh,
  onSavedNotice,
  onMessage,
}: DateOverridesSectionProps) {
  const holidayYearOptions = buildHolidayYearOptions(serverTodayKey);
  const [holidayYear, setHolidayYear] = useState(
    () => holidayYearOptions[0]?.value ?? '2026',
  );
  const [preloadingHolidays, setPreloadingHolidays] = useState(false);
  const [busyOverrideId, setBusyOverrideId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DateOverride | null>(null);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addDialogKey, setAddDialogKey] = useState(0);

  const handleConfirmDeleteOverride = async () => {
    if (!pendingDelete || busyOverrideId) return;
    const target = pendingDelete;
    setBusyOverrideId(target.id);
    onMessage(null);
    try {
      const result = await fetchJsonWithTimeout(
        `/api/admin/availability?id=${encodeURIComponent(target.id)}`,
        {
          method: 'DELETE',
        },
      );
      if (result.ok) {
        invalidateAdminDomain('availability');
        await onRefresh();
        onSavedNotice(`Fecha ${target.overrideDate} eliminada`);
      } else {
        onMessage({ status: 'error', text: result.error || 'No se pudo eliminar esa fecha.' });
      }
    } finally {
      setPendingDelete(null);
      setBusyOverrideId(null);
    }
  };

  const handlePreloadMxHolidays = async () => {
    if (preloadingHolidays) return;
    setPreloadingHolidays(true);
    onMessage(null);
    try {
      const result = await fetchJsonWithTimeout<{
        created?: DateOverride[];
        skippedDates?: string[];
        year?: number;
      }>('/api/admin/availability', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'preload_mx_holidays',
          year: Number(holidayYear) || 2026,
          staffId,
          publicNote: 'Cerrado por día festivo en México',
        }),
      });
      if (result.ok) {
        const createdCount = result.data.created?.length ?? 0;
        const skippedCount = result.data.skippedDates?.length ?? 0;
        invalidateAdminDomain('availability');
        await onRefresh();
        onMessage({
          status: 'success',
          text: `Festivos de México ${result.data.year ?? holidayYear}: ${createdCount} día(s) marcados como cerrados${skippedCount > 0 ? ` (${skippedCount} ya estaban marcados)` : ''}.`,
        });
        onSavedNotice(`Festivos ${result.data.year ?? holidayYear} marcados`);
      } else {
        onMessage({
          status: 'error',
          text: result.error || 'No se pudieron marcar los días festivos.',
        });
      }
    } finally {
      setPreloadingHolidays(false);
    }
  };

  const renderClosedDateRow = (o: DateOverride) => {
    const redirectStaff = o.redirectStaffId
      ? allStaff.find((s) => s.id === o.redirectStaffId)
      : null;
    const isBusy = busyOverrideId === o.id;

    return (
      <li
        key={o.id}
        className={isBusy ? 'ad-row-item fx-busy' : 'ad-row-item'}
        aria-busy={isBusy || undefined}
      >
        <VStack gap={1} className="rb-grow">
          <HStack gap={2} align="center" wrap="wrap">
            <Text weight="semibold" className="fx-tabular rb-first-upper" hasTabularNumbers>
              {overrideDateFormatter.format(new Date(`${o.overrideDate}T12:00:00Z`))}
            </Text>
            <StatusTag
              tone={o.isUnavailable ? 'warning' : 'accent'}
              label={
                o.isUnavailable
                  ? 'Cerrado'
                  : `${formatTimeHHMM12h(o.startTime ?? '')} – ${formatTimeHHMM12h(o.endTime ?? '')}`
              }
              hasTabularNumbers
            />
          </HStack>
          <Text type="supporting" color="secondary">
            {o.reason || (o.isUnavailable ? 'Día cerrado' : 'Horario especial')}
          </Text>
          {o.publicNote ? (
            <Text type="supporting" color="secondary" style={{ overflowWrap: 'anywhere' }}>
              Aviso público: {o.publicNote}
            </Text>
          ) : null}
          {redirectStaff ? (
            <HStack gap={1.5} wrap="wrap">
              <StatusTag tone="success" label={`Sugiere a ${redirectStaff.name}`} />
            </HStack>
          ) : null}
        </VStack>
        <Button
          type="button"
          label={isBusy ? 'Quitando...' : 'Quitar'}
          variant="ghost"
          size="sm"
          icon={<Trash2 size={14} aria-hidden="true" />}
          isLoading={isBusy}
          isDisabled={isBusy || Boolean(busyOverrideId)}
          onClick={() => setPendingDelete(o)}
        />
      </li>
    );
  };

  return (
    <VStack gap={5}>
      <SurfaceCard tone="accent" padded className={preloadingHolidays ? 'fx-busy' : undefined}>
        <HStack justify="between" align="center" wrap="wrap" gap={3}>
          <VStack gap={0.5} className="rb-grow">
            <HStack gap={1.5} align="center">
              <CalendarPlus size={16} aria-hidden="true" />
              <Text weight="semibold">Días festivos de México</Text>
            </HStack>
            <Text type="supporting" color="secondary">
              Marca automáticamente como cerrados Año Nuevo, 1 de Mayo, 16 de Septiembre, Navidad y
              demás festivos oficiales para {staffName}.
            </Text>
          </VStack>
          <HStack gap={2} align="center" wrap="wrap">
            <Selector
              label="Año de festivos"
              isLabelHidden
              size="sm"
              value={holidayYear}
              isDisabled={preloadingHolidays}
              onChange={(v) => v && setHolidayYear(v)}
              options={holidayYearOptions}
            />
            <Button
              type="button"
              label={preloadingHolidays ? 'Marcando festivos...' : 'Marcar festivos de México'}
              variant="primary"
              size="sm"
              icon={<CalendarPlus size={14} aria-hidden="true" />}
              isLoading={preloadingHolidays}
              isDisabled={preloadingHolidays}
              onClick={() => void handlePreloadMxHolidays()}
            />
          </HStack>
        </HStack>
      </SurfaceCard>

      <VStack gap={5}>
        <VStack gap={4}>
          <SurfaceCard
            id="active-vacations-heading"
            icon={<CalendarOff size={16} aria-hidden="true" />}
            title="Vacaciones y días cerrados"
            subtitle={`Fechas especiales o vacaciones de ${staffName}.`}
            count={activeOverrides.length}
            actions={
              <Button
                type="button"
                label="Agregar fecha"
                variant="secondary"
                size="sm"
                icon={<CalendarPlus size={14} aria-hidden="true" />}
                onClick={() => {
                  setAddDialogKey((prev) => prev + 1);
                  setAddDialogOpen(true);
                }}
              />
            }
          >
            {activeOverrides.length === 0 ? (
              <EmptyStateCard
                framed={false}
                isCompact
                icon={<CalendarOff size={22} aria-hidden="true" />}
                title="Sin vacaciones ni cierres próximos"
                description="Cuando marques un día cerrado, vacaciones o festivos aparecerán aquí."
              />
            ) : (
              <VStack as="ul" className="ad-row-list" gap={0}>
                {activeOverrides.map(renderClosedDateRow)}
              </VStack>
            )}
          </SurfaceCard>

          {archivedOverrides.length > 0 ? (
            <DisclosureCard
              defaultIsOpen={false}
              trigger={
                <HStack gap={2} align="center">
                  <Archive size={15} aria-hidden="true" />
                  <Text weight="semibold" size="sm">
                    Fechas pasadas
                  </Text>
                  <StatusTag
                    label={String(archivedOverrides.length)}
                    tone="neutral"
                    hasTabularNumbers
                  />
                </HStack>
              }
            >
              <VStack as="ul" className="ad-row-list" gap={0} paddingBlockStart={3}>
                {archivedOverrides.map(renderClosedDateRow)}
              </VStack>
            </DisclosureCard>
          ) : null}
        </VStack>

      </VStack>

      <BlockTimeForm
        key={`override-add-${staffId}-${addDialogKey}`}
        isOpen={addDialogOpen}
        onOpenChange={setAddDialogOpen}
        visibleStaff={allStaff}
        allStaff={allStaff}
        lockedStaffId={staffId}
        todayKey={serverTodayKey}
        allowedModes={['closed', 'special_hours']}
        showStaffSelector={false}
        prefill={{
          mode: 'closed',
          staffId,
          dateKey: serverTodayKey,
        }}
        onSaved={async (notice) => {
          invalidateAdminDomain('availability');
          await onRefresh();
          onSavedNotice(notice);
        }}
      />

      <ConfirmActionDialog
        isOpen={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !busyOverrideId) setPendingDelete(null);
        }}
        title={
          pendingDelete
            ? `¿Quitar fecha especial (${pendingDelete.overrideDate})?`
            : '¿Quitar fecha especial?'
        }
        description="Ese día volverá a usar los turnos normales de la semana."
        confirmLabel="Sí, quitar fecha"
        variant="destructive"
        isLoading={Boolean(busyOverrideId)}
        onConfirm={handleConfirmDeleteOverride}
      />
    </VStack>
  );
}
