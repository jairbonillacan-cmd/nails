'use client';

import type React from 'react';
import { useMemo, useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { DateInput } from '@astryxdesign/core/DateInput';
import type { ISODateString } from '@astryxdesign/core/Calendar';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { CalendarPlus, Package } from 'lucide-react';
import { extractMxPhoneDigits } from '@/components/booking/bookingHelpers';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { formatPhoneDisplay } from '@/lib/format';
import type { computeClientLoyaltySummary } from '@/lib/loyalty/stamps';
import type { BookingWithRelations, ClientProfile, ServicePackage } from '@/lib/types';
import { ConfirmActionDialog, SurfaceCard } from '@/components/ui';
import type { ClientNoShowStats } from './clientasActions';
import {
  buildClientNewBookingUrl,
  computeSingleClientMetrics,
  type EnrichedClientMetrics,
} from './clientasMetrics';
import type { ClientPackageRow } from './clientasTypes';
import {
  formatNailTechBadges,
  parseNailTechNotes,
  serializeNailTechNotes,
  type NailTechProfile,
} from './nailTechProfile';
import { ClientProfilePackagesSection } from './ClientProfilePackagesSection';
import type { PackageAssignPaymentOptions } from './ClientLoyaltyTab';
import { ClientNailTechEditor } from './ClientNailTechEditor';
import { ClientVisitHistorySection } from './ClientVisitHistorySection';
import { ClientProfileHeaderSummary } from './ClientProfileHeaderSummary';
import { ClientProfilePrivacyCard } from './ClientProfilePrivacyCard';

type LoyaltySummary = ReturnType<typeof computeClientLoyaltySummary>;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function toIsoDateString(value: string): ISODateString | undefined {
  return ISO_DATE_RE.test(value) ? (value as ISODateString) : undefined;
}

interface ClientProfileDialogProps {
  client: ClientProfile | null;
  onClose: () => void;
  salonName: string;
  tz: string;
  currency?: 'MXN' | 'USD';
  noShowThreshold: number;
  noShowStats: ClientNoShowStats | null;
  canManageClients: boolean;
  packagesSupported?: boolean;
  loyalty: LoyaltySummary | null;
  metrics?: EnrichedClientMetrics | null;
  pendingCollectionCents?: number;
  clientPackages: readonly ClientPackageRow[];
  activeCatalogPackages: readonly ServicePackage[];
  bookings: readonly BookingWithRelations[];
  assigningPkg: boolean;
  redeemingPkgId: string | null;
  cancelingPkgId: string | null;
  packageNotice?: { status: 'success' | 'error'; title: string } | null;
  onDismissPackageNotice?: () => void;
  onSaveClient: (input: {
    clientId: string;
    fullName?: string;
    phone?: string;
    notes: string;
    birthday: string | null;
    email: string | null;
    instagramHandle: string | null;
  }) => Promise<string | null>;
  onDeleteClient?: (
    clientId: string,
  ) => Promise<{ ok: boolean; error?: string; code?: string }>;
  onAssignPackage: (
    targetClientId: string,
    targetPackageId: string,
    notesText: string,
    payment?: PackageAssignPaymentOptions,
  ) => Promise<boolean>;
  onRedeemPackageSession: (pkg: ClientPackageRow) => Promise<void>;
  onCancelPackage: (pkg: ClientPackageRow) => Promise<void>;
}

export function ClientProfileDialog({
  client,
  onClose,
  salonName,
  tz,
  currency = 'MXN',
  noShowThreshold,
  noShowStats,
  canManageClients,
  packagesSupported = true,
  loyalty,
  metrics = null,
  pendingCollectionCents = 0,
  clientPackages,
  activeCatalogPackages,
  bookings,
  assigningPkg,
  redeemingPkgId,
  cancelingPkgId,
  packageNotice = null,
  onDismissPackageNotice,
  onSaveClient,
  onDeleteClient,
  onAssignPackage,
  onRedeemPackageSession,
  onCancelPackage,
}: ClientProfileDialogProps) {
  const initialParsed = parseNailTechNotes(client?.notes ?? '');
  const clientSignature = client
    ? `${client.id}|${client.updatedAt}|${client.fullName}|${client.phoneE164}|${client.notes}|${client.birthday ?? ''}|${client.email ?? ''}|${client.instagramHandle ?? ''}`
    : '';
  const currentClientId = client?.id ?? '';

  const [lastSignature, setLastSignature] = useState(clientSignature);
  const [lastClientId, setLastClientId] = useState(currentClientId);
  const [fullNameDraft, setFullNameDraft] = useState(client?.fullName ?? '');
  const [phoneDraft, setPhoneDraft] = useState(client?.phoneE164 ?? '');
  const [birthdayDraft, setBirthdayDraft] = useState(client?.birthday ?? '');
  const [emailDraft, setEmailDraft] = useState(client?.email ?? '');
  const [instagramDraft, setInstagramDraft] = useState(client?.instagramHandle ?? '');
  const [techProfileDraft, setTechProfileDraft] = useState<NailTechProfile>(
    initialParsed.profile,
  );
  const [freeNotesDraft, setFreeNotesDraft] = useState(initialParsed.freeNotes);
  const [editError, setEditError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [nameBlurred, setNameBlurred] = useState(false);
  const [phoneBlurred, setPhoneBlurred] = useState(false);
  const [hasTriedSave, setHasTriedSave] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [deletingClient, setDeletingClient] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const fullNameInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);

  if (lastClientId !== currentClientId) {
    setLastClientId(currentClientId);
    setSaveSuccess(false);
    setNameBlurred(false);
    setPhoneBlurred(false);
    setHasTriedSave(false);
    setConfirmDeleteOpen(false);
    setDeleteError(null);
  }

  if (lastSignature !== clientSignature) {
    setLastSignature(clientSignature);
    const parsed = parseNailTechNotes(client?.notes ?? '');
    setFullNameDraft(client?.fullName ?? '');
    setPhoneDraft(client?.phoneE164 ?? '');
    setBirthdayDraft(client?.birthday ?? '');
    setEmailDraft(client?.email ?? '');
    setInstagramDraft(client?.instagramHandle ?? '');
    setTechProfileDraft(parsed.profile);
    setFreeNotesDraft(parsed.freeNotes);
    setNameBlurred(false);
    setPhoneBlurred(false);
    setHasTriedSave(false);
    setEditError(null);
  }

  const clientVisits = useMemo(() => {
    if (!client) return [];
    return bookings
      .filter((b) => b.clientId === client.id)
      .toSorted((a, b) => new Date(b.startAt).getTime() - new Date(a.startAt).getTime());
  }, [bookings, client]);

  const resolvedMetrics = useMemo(() => {
    if (!client) return null;
    if (metrics && metrics.clientId === client.id) return metrics;
    return computeSingleClientMetrics({
      client,
      bookings: clientVisits,
      clientPackages,
      loyalty,
      noShowStats,
      noShowThreshold,
      currentMonth: '',
    });
  }, [client, metrics, clientVisits, clientPackages, loyalty, noShowStats, noShowThreshold]);

  const hasHistory = clientVisits.length > 0 || clientPackages.length > 0;
  const isProfileDirty = Boolean(
    client &&
      canManageClients &&
      (fullNameDraft !== client.fullName ||
        phoneDraft !== client.phoneE164 ||
        birthdayDraft !== (client.birthday ?? '') ||
        emailDraft !== (client.email ?? '') ||
        instagramDraft !== (client.instagramHandle ?? '') ||
        serializeNailTechNotes(techProfileDraft, freeNotesDraft) !== client.notes),
  );
  useUnsavedChangesGuard(isProfileDirty);
  const trimmedNameDraft = fullNameDraft.trim();
  const phoneDigitsDraft = extractMxPhoneDigits(phoneDraft.trim());
  const isNameDraftValid = trimmedNameDraft.length >= 2;
  const isPhoneDraftValid = phoneDigitsDraft.length === 10;
  const profileSaveHint = !isNameDraftValid
    ? 'Escribe el nombre completo (mínimo 2 letras) para poder guardar.'
    : !isPhoneDraftValid
      ? 'Escribe un número de WhatsApp válido de 10 dígitos para poder guardar.'
      : null;
  const headerTechBadges = resolvedMetrics
    ? formatNailTechBadges(resolvedMetrics.techProfile)
    : [];

  const newBookingUrl = client
    ? buildClientNewBookingUrl({
        fullName: client.fullName,
        phoneE164: client.phoneE164,
        usualStaffId: resolvedMetrics?.usualStaffId ?? null,
        serviceId: resolvedMetrics?.lastServiceId ?? null,
        instagramHandle: client.instagramHandle ?? null,
      })
    : '/admin/citas';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client || savingEdit || !canManageClients) return;
    setHasTriedSave(true);
    const trimmedName = fullNameDraft.trim();
    const trimmedPhone = phoneDraft.trim();
    if (trimmedName.length < 2) {
      setEditError('Escribe el nombre completo de la clienta.');
      fullNameInputRef.current?.focus();
      return;
    }
    if (extractMxPhoneDigits(trimmedPhone).length !== 10) {
      setEditError('Escribe un número de WhatsApp válido de 10 dígitos.');
      phoneInputRef.current?.focus();
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    setSaveSuccess(false);
    try {
      const serializedNotes = serializeNailTechNotes(techProfileDraft, freeNotesDraft);
      const errorText = await onSaveClient({
        clientId: client.id,
        fullName: trimmedName,
        phone: trimmedPhone,
        notes: serializedNotes,
        birthday: birthdayDraft.trim() || null,
        email: emailDraft.trim() || null,
        instagramHandle: instagramDraft.trim() || null,
      });
      if (errorText) {
        setEditError(errorText);
      } else {
        setSaveSuccess(true);
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!client || !onDeleteClient || deletingClient) return;
    setDeletingClient(true);
    setDeleteError(null);
    setEditError(null);
    try {
      const result = await onDeleteClient(client.id);
      setConfirmDeleteOpen(false);
      if (!result.ok) {
        const message =
          result.error ||
          'No se puede eliminar esta clienta porque ya tiene citas o paquetes registrados.';
        setDeleteError(message);
        setEditError(message);
        return;
      }
      onClose();
    } finally {
      setDeletingClient(false);
    }
  };

  const handleRequestClose = () => {
    if (savingEdit || deletingClient) return;
    if (isProfileDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      handleRequestClose();
    }
  };

  return (
    <>
      <Dialog
        isOpen={Boolean(client)}
        onOpenChange={handleOpenChange}
        width="min(68rem, 94vw)"
        maxHeight="min(92dvh, calc(100dvh - 2rem))"
        padding={5}
      >
        <Layout
          header={
            <DialogHeader
              title="Ficha de clienta"
              subtitle={
                client
                  ? `${client.fullName} · ${formatPhoneDisplay(client.phoneE164)}`
                  : undefined
              }
              hasDivider
              onOpenChange={handleOpenChange}
            />
          }
          content={
            <LayoutContent>
              {client && resolvedMetrics ? (
                <VStack gap={4}>
                  {editError ? (
                    <Banner
                      status="error"
                      role="alert"
                      title={editError}
                      isDismissable
                      onDismiss={() => setEditError(null)}
                    />
                  ) : null}

                  {saveSuccess ? (
                    <Banner
                      status="success"
                      role="status"
                      title="Ficha actualizada correctamente."
                      isDismissable
                      onDismiss={() => setSaveSuccess(false)}
                    />
                  ) : null}

                  {packageNotice ? (
                    <Banner
                      status={packageNotice.status}
                      role={packageNotice.status === 'error' ? 'alert' : 'status'}
                      title={packageNotice.title}
                      isDismissable={Boolean(onDismissPackageNotice)}
                      onDismiss={onDismissPackageNotice}
                    />
                  ) : null}

                  <VStack className="ad-client-profile-split">
                    <VStack gap={4} className="ad-dialog-col">
                      <ClientProfileHeaderSummary
                        client={client}
                        salonName={salonName}
                        tz={tz}
                        currency={currency}
                        canManageClients={canManageClients}
                        resolvedMetrics={resolvedMetrics}
                        pendingCollectionCents={pendingCollectionCents}
                        noShowStats={noShowStats}
                        loyalty={loyalty}
                        headerTechBadges={headerTechBadges}
                      />

                      {packagesSupported ? (
                        <ClientProfilePackagesSection
                          clientId={client.id}
                          currency={currency}
                          canManageClients={canManageClients}
                          clientPackages={clientPackages}
                          activeCatalogPackages={activeCatalogPackages}
                          assigningPkg={assigningPkg}
                          redeemingPkgId={redeemingPkgId}
                          cancelingPkgId={cancelingPkgId}
                          onAssignPackage={onAssignPackage}
                          onRedeemPackageSession={onRedeemPackageSession}
                          onCancelPackage={onCancelPackage}
                        />
                      ) : (
                        <SurfaceCard
                          title="Paquetes de sesiones"
                          headingLevel={3}
                          icon={<Package size={15} aria-hidden="true" />}
                          padded
                        >
                          <Banner
                            status="info"
                            collapsible={false}
                            title="Paquetes de sesiones aún no activados"
                            description="Pide a soporte activar los paquetes de sesiones en tu salón."
                          />
                        </SurfaceCard>
                      )}

                      <ClientVisitHistorySection
                        clientId={client.id}
                        visits={clientVisits}
                        tz={tz}
                        currency={currency}
                      />
                    </VStack>

                    <VStack gap={4} className="ad-dialog-col">
                      <form id="client-profile-form" noValidate onSubmit={(e) => void handleSave(e)}>
                        <VStack gap={3}>
                          <Grid columns={{ minWidth: 160, max: 2 }} gap={3}>
                            <TextInput
                              ref={fullNameInputRef}
                              label="Nombre completo"
                              value={fullNameDraft}
                              status={
                                canManageClients && (hasTriedSave || nameBlurred) && !isNameDraftValid
                                  ? {
                                      type: 'error',
                                      message: 'Escribe el nombre completo (mínimo 2 letras).',
                                    }
                                  : undefined
                              }
                              onBlur={() => setNameBlurred(true)}
                              onChange={(value) => {
                                setSaveSuccess(false);
                                setEditError(null);
                                setFullNameDraft(value);
                              }}
                              isDisabled={!canManageClients}
                              isRequired
                            />
                            <TextInput
                              ref={phoneInputRef}
                              label="WhatsApp"
                              type="tel"
                              inputMode="tel"
                              autoCapitalize="none"
                              hasAutoCorrect={false}
                              hasSpellCheck={false}
                              value={phoneDraft}
                              status={
                                canManageClients &&
                                (hasTriedSave || phoneBlurred) &&
                                !isPhoneDraftValid
                                  ? {
                                      type: 'error',
                                      message: 'Escribe un número de WhatsApp válido de 10 dígitos.',
                                    }
                                  : undefined
                              }
                              onBlur={() => setPhoneBlurred(true)}
                              onChange={(value) => {
                                setSaveSuccess(false);
                                setEditError(null);
                                setPhoneDraft(value);
                              }}
                              isDisabled={!canManageClients}
                              isRequired
                            />
                          </Grid>

                          <Grid columns={{ minWidth: 160, max: 2 }} gap={3}>
                            <TextInput
                              label="Instagram (@usuario)"
                              placeholder="@usuario"
                              autoCapitalize="none"
                              hasAutoCorrect={false}
                              hasSpellCheck={false}
                              value={instagramDraft}
                              onChange={(value) => {
                                setSaveSuccess(false);
                                setInstagramDraft(value);
                              }}
                              isDisabled={!canManageClients}
                              isOptional
                            />
                            <TextInput
                              label="Correo electrónico"
                              type="email"
                              autoCapitalize="none"
                              hasAutoCorrect={false}
                              hasSpellCheck={false}
                              value={emailDraft}
                              onChange={(value) => {
                                setSaveSuccess(false);
                                setEmailDraft(value);
                              }}
                              isDisabled={!canManageClients}
                              isOptional
                            />
                          </Grid>

                          <DateInput
                            label="Cumpleaños"
                            value={toIsoDateString(birthdayDraft)}
                            format="date_long"
                            placeholder="Selecciona una fecha"
                            hasClear
                            isOptional
                            isDisabled={!canManageClients}
                            onChange={(val) => {
                              setSaveSuccess(false);
                              setBirthdayDraft(val ?? '');
                            }}
                          />

                          <ClientNailTechEditor
                            value={techProfileDraft}
                            canEdit={canManageClients}
                            onChange={(next) => {
                              setSaveSuccess(false);
                              setTechProfileDraft(next);
                            }}
                          />

                          <TextArea
                            label="Notas adicionales (tonos, diseños o preferencias)"
                            placeholder="Ejemplo: Prefiere tonos milky nude, french delgado o cita por la tarde…"
                            value={freeNotesDraft}
                            onChange={(value) => {
                              setSaveSuccess(false);
                              setFreeNotesDraft(value);
                            }}
                            isDisabled={!canManageClients}
                            rows={2}
                          />

                          {canManageClients && profileSaveHint ? (
                            <Text type="supporting" color="secondary" role="status">
                              {profileSaveHint}
                            </Text>
                          ) : null}
                        </VStack>
                      </form>

                      {canManageClients ? (
                        <ClientProfilePrivacyCard
                          client={client}
                          hasHistory={hasHistory}
                          canDelete={Boolean(onDeleteClient)}
                          confirmDeleteOpen={confirmDeleteOpen}
                          deletingClient={deletingClient}
                          savingEdit={savingEdit}
                          deleteError={deleteError}
                          onDismissDeleteError={() => setDeleteError(null)}
                          onRequestDelete={() => {
                            if (hasHistory) return;
                            setDeleteError(null);
                            setConfirmDeleteOpen(true);
                          }}
                          onCancelDelete={() => setConfirmDeleteOpen(false)}
                          onConfirmDelete={() => void handleConfirmDelete()}
                        />
                      ) : null}
                    </VStack>
                  </VStack>
                </VStack>
              ) : null}
            </LayoutContent>
          }
          footer={
            client ? (
              <LayoutFooter hasDivider>
                <HStack justify="between" align="center" gap={2} wrap="wrap">
                  <Button
                    label="Agendar cita"
                    variant="secondary"
                    size="md"
                    icon={<CalendarPlus size={14} aria-hidden="true" />}
                    href={newBookingUrl}
                  />
                  <HStack gap={2} align="center" wrap="wrap">
                    <Button
                      type="button"
                      label="Cerrar"
                      variant="secondary"
                      size="md"
                      isDisabled={savingEdit || deletingClient}
                      onClick={handleRequestClose}
                    />
                    {canManageClients ? (
                      <Button
                        type="submit"
                        form="client-profile-form"
                        label="Guardar ficha"
                        variant="primary"
                        size="md"
                        isLoading={savingEdit}
                        isDisabled={savingEdit || deletingClient}
                      />
                    ) : null}
                  </HStack>
                </HStack>
              </LayoutFooter>
            ) : undefined
          }
        />
      </Dialog>

      <ConfirmActionDialog
        isOpen={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        title="¿Descartar cambios sin guardar?"
        description="Hiciste cambios en la ficha de esta clienta. Si cierras ahora, se perderán."
        confirmLabel="Descartar y cerrar"
        cancelLabel="Seguir editando"
        variant="destructive"
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
      />
    </>
  );
}
