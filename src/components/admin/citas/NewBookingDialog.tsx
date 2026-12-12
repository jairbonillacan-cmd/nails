'use client';

import type React from 'react';
import { useMemo, useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Banner } from '@astryxdesign/core/Banner';
import { InlineConfirm, OwnerPinField } from '@/components/ui';
import { isOwnerPinReady } from '@/lib/forms/owner-pin';
import { parseNailTechNotes } from '@/components/admin/clientas/nailTechProfile';
import { phonesMatchE164 } from '@/lib/format';
import type { ClientProfile, Service, ServiceAddon, StaffMember } from '@/lib/types';
import {
  NewBookingAdvancedSection,
  createInitialAdvancedState,
  type NewBookingAdvancedState,
} from './NewBookingAdvancedSection';
import { NewBookingClientStep } from './NewBookingClientStep';
import {
  NewBookingServiceStep,
  computeCatalogSelectionTotals,
} from './NewBookingServiceStep';
import { NewBookingSlotStep } from './NewBookingSlotStep';
import { submitAdminBookingRequest, validateNewBookingInput } from './newBookingApi';
import { useNewBookingSlots } from './useNewBookingSlots';

export interface NewBookingPrefill {
  serviceId?: string;
  extraServiceIds?: string[];
  staffId?: string;
  startDate?: string;
  preferredStartAt?: string;
  clientName?: string;
  clientPhone?: string;
  clientInstagram?: string;
  internalNotes?: string;
  isRecurring?: boolean;
  recurrenceIntervalWeeks?: 2 | 3 | 4;
  recurrenceCount?: number;
}

interface NewBookingDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  services: Service[];
  addons?: ServiceAddon[];
  staff: StaffMember[];
  clients?: ClientProfile[];
  todayKey: string;
  currency: 'MXN' | 'USD';
  timezone: string;
  initialStaffId: string;
  lockedStaffId: string | null;
  prefill?: NewBookingPrefill | null;
  requireOwnerPinForPriceOverride?: boolean;
  onCreated: (message: string, description?: string) => Promise<void>;
}

export function NewBookingDialog({
  isOpen,
  onOpenChange,
  services,
  addons = [],
  staff,
  clients = [],
  todayKey,
  currency,
  timezone,
  initialStaffId,
  lockedStaffId,
  prefill,
  requireOwnerPinForPriceOverride = false,
  onCreated,
}: NewBookingDialogProps) {
  const activeServices = useMemo(
    () => services.filter((s) => s.isActive).toSorted((a, b) => a.displayOrder - b.displayOrder),
    [services],
  );
  const activeStaff = useMemo(
    () => staff.filter((s) => s.isActive).toSorted((a, b) => a.displayOrder - b.displayOrder),
    [staff],
  );

  const defaultServiceId = prefill?.serviceId || activeServices[0]?.id || '';
  const validPrefillStaffId =
    prefill?.staffId && activeStaff.some((s) => s.id === prefill.staffId)
      ? prefill.staffId
      : '';
  const validInitialStaffId =
    initialStaffId && activeStaff.some((s) => s.id === initialStaffId)
      ? initialStaffId
      : '';
  const defaultStaffSelection =
    lockedStaffId ?? (validPrefillStaffId || validInitialStaffId || 'any');

  const [serviceId, setServiceId] = useState(defaultServiceId);
  const [extraServiceIds, setExtraServiceIds] = useState<string[]>(prefill?.extraServiceIds ?? []);
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const [staffId, setStaffId] = useState(defaultStaffSelection);
  const [startDate, setStartDate] = useState(prefill?.startDate || todayKey);
  const [clientName, setClientName] = useState(prefill?.clientName ?? '');
  const [clientPhone, setClientPhone] = useState(prefill?.clientPhone ?? '');
  const [clientInstagram, setClientInstagram] = useState(prefill?.clientInstagram ?? '');
  const [clientEmail, setClientEmail] = useState('');
  const [advanced, setAdvanced] = useState<NewBookingAdvancedState>(() =>
    createInitialAdvancedState({
      internalNotes: prefill?.internalNotes ?? '',
      isRecurring: prefill?.isRecurring,
      recurrenceIntervalWeeks: prefill?.recurrenceIntervalWeeks,
      recurrenceCount: prefill?.recurrenceCount,
    }),
  );
  const [pinDialogOpen, setPinDialogOpen] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [ownerPinDraft, setOwnerPinDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const submitLockRef = useRef(false);
  const [formError, setFormError] = useState<string | null>(null);

  const effectiveServiceId = serviceId || defaultServiceId;
  const effectiveStaffId = lockedStaffId ?? staffId;
  const matchedClient = useMemo(() => {
    const cleanPhone = clientPhone.trim();
    if (!cleanPhone || clients.length === 0) return null;
    return clients.find((c) => phonesMatchE164(c.phoneE164, cleanPhone)) ?? null;
  }, [clients, clientPhone]);
  const clientSafetyAlerts = useMemo(() => {
    if (!matchedClient) return { techAlerts: [] as string[], noShowCount: 0 };
    const { profile } = parseNailTechNotes(matchedClient.notes);
    return {
      techAlerts: profile.alerts,
      noShowCount: matchedClient.noShowCount,
    };
  }, [matchedClient]);
  const hasSafetyWarning =
    Boolean(matchedClient) &&
    (clientSafetyAlerts.techAlerts.length > 0 || clientSafetyAlerts.noShowCount >= 2);
  const applicableAddons = useMemo(
    () =>
      addons
        .filter((a) => a.isActive && (a.appliesToAll || a.serviceIds.includes(effectiveServiceId)))
        .toSorted((a, b) => a.displayOrder - b.displayOrder),
    [addons, effectiveServiceId],
  );
  const selectedExtras = activeServices.filter(
    (s) => extraServiceIds.includes(s.id) && s.id !== effectiveServiceId,
  );
  const selectedAddons = applicableAddons.filter((a) => addonIds.includes(a.id));
  const catalogTotals = computeCatalogSelectionTotals(
    activeServices,
    addons,
    effectiveServiceId,
    extraServiceIds,
    addonIds,
  );
  const activeDurationMinutes = advanced.useCustomOverride
    ? advanced.customDuration
    : catalogTotals.durationMinutes;
  const activePriceCents = advanced.useCustomOverride
    ? Math.max(0, Math.round(advanced.customPriceMxn * 100))
    : catalogTotals.priceCents;

  const { slots, loadingSlots, selectedSlot, setSelectedSlot } = useNewBookingSlots({
    isOpen,
    serviceId: effectiveServiceId,
    extraServiceIds,
    addonIds: selectedAddons.map((a) => a.id),
    staffId: effectiveStaffId,
    startDate,
    preferredStartAt: prefill?.preferredStartAt,
    preferredStaffId: lockedStaffId ?? (validPrefillStaffId || undefined),
    onSyncStart: () => setFormError(null),
  });

  const patchAdvanced = (patch: Partial<NewBookingAdvancedState>) => {
    setAdvanced((prev) => ({ ...prev, ...patch }));
  };

  const syncCustomWithCatalog = (
    nextExtraIds: string[],
    nextAddonIds: string[],
    nextServiceId: string,
  ) => {
    if (!advanced.useCustomOverride) return;
    const totals = computeCatalogSelectionTotals(
      activeServices,
      addons,
      nextServiceId,
      nextExtraIds,
      nextAddonIds,
    );
    patchAdvanced({
      customDuration: totals.durationMinutes,
      customPriceMxn: Math.round(totals.priceCents / 100),
    });
  };

  const handleToggleExtra = (extraId: string, checked: boolean) => {
    const next = checked
      ? Array.from(new Set([...extraServiceIds, extraId]))
      : extraServiceIds.filter((id) => id !== extraId);
    setExtraServiceIds(next);
    syncCustomWithCatalog(next, addonIds, effectiveServiceId);
  };

  const handleToggleAddon = (addonId: string, checked: boolean) => {
    const next = checked
      ? Array.from(new Set([...addonIds, addonId]))
      : addonIds.filter((id) => id !== addonId);
    setAddonIds(next);
    syncCustomWithCatalog(extraServiceIds, next, effectiveServiceId);
  };

  const handleToggleCustomOverride = (checked: boolean) => {
    patchAdvanced(
      checked
        ? { useCustomOverride: true, customDuration: catalogTotals.durationMinutes, customPriceMxn: Math.round(catalogTotals.priceCents / 100) }
        : { useCustomOverride: false },
    );
  };

  const submitBookingRequest = async (ownerPin?: string) => {
    if (submitLockRef.current || saving) return;
    const validationError = validateNewBookingInput({
      serviceId: effectiveServiceId,
      selectedSlot,
      clientName,
      clientPhone,
      clientEmail,
    });
    if (validationError || !selectedSlot) {
      setFormError(validationError ?? 'Elige un horario disponible para guardar la cita.');
      return;
    }
    const customPriceCents = Math.max(0, Math.round(advanced.customPriceMxn * 100));
    const hasPriceOverride = advanced.useCustomOverride && customPriceCents !== catalogTotals.priceCents;
    if (hasPriceOverride && requireOwnerPinForPriceOverride && !ownerPin) {
      setPinError(null);
      setPinDialogOpen(true);
      return;
    }
    submitLockRef.current = true;
    setSaving(true);
    setFormError(null);
    setPinError(null);
    try {
      const result = await submitAdminBookingRequest({
        ...advanced,
        serviceId: effectiveServiceId,
        extraServiceIds: selectedExtras.map((s) => s.id),
        addonIds: selectedAddons.map((a) => a.id),
        staffId: selectedSlot.staffId,
        startAt: selectedSlot.startAt,
        clientName: clientName.trim(),
        clientPhone: clientPhone.trim(),
        clientInstagram: clientInstagram.trim() || null,
        clientEmail: clientEmail.trim() || null,
        internalNotes: advanced.internalNotes.trim() || undefined,
        customPriceCents,
        ownerPin,
        timezone,
      });
      if (!result.ok) {
        if (result.pinRequired) {
          setPinError(result.pinError);
          setPinDialogOpen(true);
        } else {
          setFormError(result.error);
        }
        return;
      }
      setClientName('');
      setClientPhone('');
      setClientInstagram('');
      setClientEmail('');
      setExtraServiceIds([]);
      setAddonIds([]);
      setAdvanced(createInitialAdvancedState());
      setPinDialogOpen(false);
      setOwnerPinDraft('');
      onOpenChange(false);
      try {
        await onCreated(result.message, result.description);
      } catch {
        setFormError(null);
      }
    } catch {
      setFormError('No se pudo guardar la cita. Intenta de nuevo.');
    } finally {
      submitLockRef.current = false;
      setSaving(false);
    }
  };

  const handleOpenChange = (open: boolean) => {
    if (!saving) onOpenChange(open);
  };

  return (
    <>
      <Dialog
        isOpen={isOpen}
        onOpenChange={handleOpenChange}
        width="min(58rem, 94vw)"
        maxHeight="min(90dvh, calc(100dvh - 2rem))"
        padding={5}
      >
        <Layout
          header={
            <DialogHeader
              title="Nueva cita"
              subtitle="Clienta, servicio y horario."
              hasDivider
              onOpenChange={handleOpenChange}
            />
          }
          content={
            <LayoutContent>
              <form
                id="new-booking-form"
                noValidate
                onSubmit={(e: React.FormEvent) => {
                  e.preventDefault();
                  void submitBookingRequest();
                }}
              >
                <VStack
                  gap={4}
                  className={saving ? 'fx-busy' : undefined}
                  aria-busy={saving || undefined}
                >
                  {formError ? (
                    <Banner status="error" role="alert" title={formError} isDismissable onDismiss={() => setFormError(null)} />
                  ) : null}

                  <VStack className="ad-new-booking-split">
                    <VStack gap={4} className="ad-dialog-col">
                      <NewBookingClientStep
                        clients={clients}
                        clientName={clientName}
                        clientPhone={clientPhone}
                        clientInstagram={clientInstagram}
                        clientEmail={clientEmail}
                        onChangeName={(val) => {
                          setClientName(val);
                          if (formError) setFormError(null);
                        }}
                        onChangePhone={(val) => {
                          setClientPhone(val);
                          if (formError) setFormError(null);
                        }}
                        onChangeInstagram={setClientInstagram}
                        onChangeEmail={(val) => {
                          setClientEmail(val);
                          if (formError) setFormError(null);
                        }}
                        onPickExistingClient={(client) => {
                          setClientName(client.fullName);
                          setClientPhone(client.phoneE164);
                          setClientInstagram(client.instagramHandle ?? '');
                          setClientEmail(client.email ?? '');
                          if (formError) setFormError(null);
                        }}
                      />

                      {hasSafetyWarning && matchedClient ? (
                        <Banner
                          status="warning"
                          role="status"
                          collapsible={false}
                          title={`Aviso en ficha de ${matchedClient.fullName}`}
                          description={[
                            clientSafetyAlerts.techAlerts.length > 0
                              ? `Alertas técnicas: ${clientSafetyAlerts.techAlerts.join(', ')}.`
                              : '',
                            clientSafetyAlerts.noShowCount >= 2
                              ? `${clientSafetyAlerts.noShowCount} inasistencias previas registradas.`
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        />
                      ) : null}

                      <NewBookingServiceStep
                        activeServices={activeServices}
                        applicableAddons={applicableAddons}
                        effectiveServiceId={effectiveServiceId}
                        extraServiceIds={extraServiceIds}
                        addonIds={addonIds}
                        activeDurationMinutes={activeDurationMinutes}
                        activePriceCents={activePriceCents}
                        currency={currency}
                        onChangeService={(val) => {
                          const nextExtras = extraServiceIds.filter((id) => id !== val);
                          setServiceId(val);
                          setExtraServiceIds(nextExtras);
                          syncCustomWithCatalog(nextExtras, addonIds, val);
                        }}
                        onToggleExtra={handleToggleExtra}
                        onToggleAddon={handleToggleAddon}
                      />
                    </VStack>

                    <VStack gap={4} className="ad-dialog-col">
                      <NewBookingSlotStep
                        activeStaff={activeStaff}
                        effectiveStaffId={effectiveStaffId}
                        lockedStaffId={lockedStaffId}
                        startDate={startDate}
                        todayKey={todayKey}
                        timezone={timezone}
                        loadingSlots={loadingSlots}
                        slots={slots}
                        selectedSlot={selectedSlot}
                        onChangeStaff={setStaffId}
                        onChangeDate={setStartDate}
                        onSelectSlot={setSelectedSlot}
                      />

                      <NewBookingAdvancedSection
                        currency={currency}
                        timezone={timezone}
                        selectedSlot={selectedSlot}
                        catalogDurationMinutes={catalogTotals.durationMinutes}
                        catalogPriceCents={catalogTotals.priceCents}
                        activeDurationMinutes={activeDurationMinutes}
                        defaultIsOpen={Boolean(prefill?.isRecurring)}
                        state={advanced}
                        onPatch={patchAdvanced}
                        onToggleCustomOverride={handleToggleCustomOverride}
                      />
                    </VStack>
                  </VStack>
                </VStack>
              </form>
            </LayoutContent>
          }
          footer={
            <LayoutFooter hasDivider>
              {pinDialogOpen ? (
                <InlineConfirm
                  title="Cambiaste el precio del catálogo"
                  description="La dueña debe autorizarlo con su PIN."
                  confirmLabel="Autorizar y guardar"
                  variant="primary"
                  isLoading={saving}
                  isConfirmDisabled={!isOwnerPinReady(ownerPinDraft)}
                  error={pinError}
                  onCancel={() => {
                    setPinDialogOpen(false);
                    setPinError(null);
                    setOwnerPinDraft('');
                  }}
                  onConfirm={() => void submitBookingRequest(ownerPinDraft)}
                >
                  <OwnerPinField
                    value={ownerPinDraft}
                    onChange={setOwnerPinDraft}
                    isDisabled={saving}
                    onEnter={() => {
                      if (isOwnerPinReady(ownerPinDraft)) void submitBookingRequest(ownerPinDraft);
                    }}
                  />
                </InlineConfirm>
              ) : (
                <Button
                  type="submit"
                  form="new-booking-form"
                  label={
                    saving
                      ? advanced.isRecurring
                        ? 'Agendando retoques…'
                        : 'Guardando cita…'
                      : advanced.isRecurring
                        ? `Guardar serie (${advanced.recurrenceCount} citas)`
                        : 'Guardar cita'
                  }
                  variant="primary"
                  size="md"
                  width="100%"
                  isLoading={saving}
                  isDisabled={!selectedSlot || saving}
                />
              )}
            </LayoutFooter>
          }
        />
      </Dialog>
    </>
  );
}
