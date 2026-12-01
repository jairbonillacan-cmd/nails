'use client';

import type React from 'react';
import { useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { DateInput } from '@astryxdesign/core/DateInput';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { TextInput } from '@astryxdesign/core/TextInput';
import { CalendarClock } from 'lucide-react';
import { FormDialog } from '@/components/ui/FormDialog';
import { SkeletonBlock, SurfaceCard } from '@/components/ui';
import {
  formatDateShortInTimezone,
  formatDuration,
  formatMinutes12h,
  getDateKeyInTimezone,
} from '@/lib/format';
import {
  FORM_SUBMIT_OK,
  formSubmitError,
} from '@/lib/forms/form-submit';
import type { BookingWithRelations, StaffMember } from '@/lib/types';
import type { QuickSlotOption } from './NewBookingSlotStep';
import {
  buildZonedIsoForDateAndMinutes,
  formatMinutesHHMM,
  getLocalMinutesInTimezone,
  parseTimeMinutes,
} from './scheduleGridGeometry';
import { useNewBookingSlots } from './useNewBookingSlots';

const ADMIN_RESCHEDULE_FORM_ID = 'agenda-admin-reschedule-form';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^\d{2}:\d{2}$/;

function toIsoDateString(value: string): ISODateString | undefined {
  return ISO_DATE_RE.test(value) ? (value as ISODateString) : undefined;
}

interface AdminRescheduleDialogProps {
  isOpen: boolean;
  booking: BookingWithRelations | null;
  staff: StaffMember[];
  lockedStaffId: string | null;
  todayKey: string;
  timezone: string;
  onOpenChange: (open: boolean) => void;
  onConfirmReschedule: (params: {
    bookingId: string;
    startAt: string;
    staffId: string;
    durationMinutes: number;
    summaryLabel: string;
  }) => Promise<boolean>;
}

function AdminRescheduleForm({
  booking,
  staff,
  lockedStaffId,
  todayKey,
  timezone,
  onOpenChange,
  onConfirmReschedule,
}: Omit<AdminRescheduleDialogProps, 'isOpen' | 'booking'> & {
  booking: BookingWithRelations;
}) {
  const initialDateKey = getDateKeyInTimezone(new Date(booking.startAt), timezone);
  const initialHHMM = formatMinutesHHMM(getLocalMinutesInTimezone(booking.startAt, timezone));
  const [dateKey, setDateKey] = useState(initialDateKey);
  const [staffId, setStaffId] = useState(lockedStaffId ?? booking.staffId);
  const [useManualTime, setUseManualTime] = useState(false);
  const [manualHHMM, setManualHHMM] = useState(initialHHMM);

  const activeStaff = useMemo(
    () =>
      staff
        .filter((member) => member.isActive)
        .toSorted((a, b) => a.displayOrder - b.displayOrder),
    [staff],
  );
  const effectiveStaffId = lockedStaffId ?? (staffId || booking.staffId);

  const addonIds = useMemo(() => booking.addons.map((a) => a.addonId), [booking.addons]);

  const { slots, loadingSlots, selectedSlot, setSelectedSlot } = useNewBookingSlots({
    isOpen: true,
    serviceId: booking.serviceId,
    extraServiceIds: booking.extraServiceIds ?? [],
    addonIds,
    staffId: effectiveStaffId,
    startDate: dateKey,
    days: 1,
    limit: 24,
    preferredStartAt: booking.startAt,
    preferredStaffId: effectiveStaffId,
    manageToken: booking.manageToken,
  });

  const daySlots = useMemo(
    () => slots.filter((slot) => slot.date === dateKey),
    [dateKey, slots],
  );
  const chosenSlot: QuickSlotOption | null =
    selectedSlot && daySlots.some((slot) => slot.startAt === selectedSlot.startAt)
      ? selectedSlot
      : (daySlots[0] ?? null);

  return (
    <FormDialog
      isOpen
      onOpenChange={onOpenChange}
      title={`Reagendar · ${booking.client.fullName}`}
      subtitle={`${booking.service.name} (${formatDuration(booking.totalDurationMinutes)})`}
      width="min(32rem, 94vw)"
      submitFooter={{
        formId: ADMIN_RESCHEDULE_FORM_ID,
        submitLabel: 'Guardar nuevo horario',
        submitIcon: <CalendarClock size={14} aria-hidden="true" />,
      }}
    >
      {(controls) => (
        <form
          id={ADMIN_RESCHEDULE_FORM_ID}
          onSubmit={(e: React.FormEvent) => {
            e.preventDefault();
            if (!ISO_DATE_RE.test(dateKey)) {
              controls.submit(async () => formSubmitError('Elige una fecha válida.'));
              return;
            }
            let targetStartAt = '';
            let timeSummary = '';
            if (useManualTime) {
              if (!HHMM_RE.test(manualHHMM)) {
                controls.submit(async () =>
                  formSubmitError('Escribe una hora válida en formato 24 h (HH:MM).'),
                );
                return;
              }
              const minutes = parseTimeMinutes(manualHHMM);
              targetStartAt = buildZonedIsoForDateAndMinutes(dateKey, minutes, timezone);
              timeSummary = formatMinutes12h(minutes);
            } else if (chosenSlot) {
              targetStartAt = chosenSlot.startAt;
              timeSummary = chosenSlot.localTime12;
            } else {
              controls.submit(async () =>
                formSubmitError(
                  'Elige un horario libre o activa la hora manual para continuar.',
                ),
              );
              return;
            }
            const staffName =
              activeStaff.find((member) => member.id === effectiveStaffId)?.name ??
              booking.staff.name;
            const dateLabel = formatDateShortInTimezone(`${dateKey}T18:00:00Z`, timezone);
            const summaryLabel = `Cita movida a ${dateLabel} ${timeSummary} con ${staffName}`;
            controls.submit(async () => {
              const ok = await onConfirmReschedule({
                bookingId: booking.id,
                startAt: targetStartAt,
                staffId: chosenSlot && !useManualTime ? chosenSlot.staffId : effectiveStaffId,
                durationMinutes: booking.totalDurationMinutes,
                summaryLabel,
              });
              return ok
                ? FORM_SUBMIT_OK
                : formSubmitError(
                    'Ese horario choca con otra cita o bloqueo. Elige otro horario.',
                  );
            });
          }}
        >
          <VStack gap={4}>
            <Grid columns={{ minWidth: 160, max: 2 }} gap={3}>
              <DateInput
                label="Nueva fecha"
                value={toIsoDateString(dateKey)}
                min={toIsoDateString(todayKey)}
                onChange={(next) => {
                  if (next) {
                    setDateKey(next);
                    setSelectedSlot(null);
                  }
                }}
              />
              <Selector
                label="Profesional"
                value={effectiveStaffId}
                isDisabled={Boolean(lockedStaffId)}
                onChange={(next) => {
                  if (next) {
                    setStaffId(next);
                    setSelectedSlot(null);
                  }
                }}
                options={activeStaff.map((member) => ({
                  value: member.id,
                  label: member.name,
                }))}
              />
            </Grid>

            <SurfaceCard tone="subtle" padded>
              <VStack gap={2}>
                <Text weight="semibold" size="sm">
                  Horarios libres del día
                </Text>
                {loadingSlots ? (
                  <HStack gap={2} wrap="wrap" aria-busy="true">
                    <SkeletonBlock width="4.75rem" height="2.25rem" radius={2} index={0} />
                    <SkeletonBlock width="4.75rem" height="2.25rem" radius={2} index={1} />
                    <SkeletonBlock width="4.75rem" height="2.25rem" radius={2} index={2} />
                  </HStack>
                ) : daySlots.length === 0 ? (
                  <Text type="supporting" color="secondary">
                    Sin huecos disponibles ese día para esta duración; cambia la fecha o usa hora manual.
                  </Text>
                ) : (
                  <HStack gap={1.5} wrap="wrap">
                    {daySlots.map((slot) => {
                      const isSelected = !useManualTime && chosenSlot?.startAt === slot.startAt;
                      return (
                        <Button
                          key={`${slot.staffId}-${slot.startAt}`}
                          type="button"
                          size="sm"
                          variant={isSelected ? 'primary' : 'secondary'}
                          aria-pressed={isSelected}
                          label={slot.localTime12}
                          onClick={() => {
                            setUseManualTime(false);
                            setSelectedSlot(slot);
                          }}
                        />
                      );
                    })}
                  </HStack>
                )}
              </VStack>
            </SurfaceCard>

            <Switch
              label="Elegir hora manual (incluso fuera de horario)"
              value={useManualTime}
              onChange={setUseManualTime}
            />

            {useManualTime ? (
              <TextInput
                label="Hora manual (24 h)"
                placeholder="14:30"
                description="Formato HH:MM, por ejemplo 14:30."
                inputMode="numeric"
                value={manualHHMM}
                onChange={setManualHHMM}
                isRequired
              />
            ) : null}
          </VStack>
        </form>
      )}
    </FormDialog>
  );
}

export function AdminRescheduleDialog({
  isOpen,
  booking,
  ...props
}: AdminRescheduleDialogProps) {
  if (!isOpen || !booking) return null;
  return <AdminRescheduleForm key={booking.id} booking={booking} {...props} />;
}
