'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Token } from '@astryxdesign/core/Token';
import { Link } from '@astryxdesign/core/Link';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { Banner } from '@astryxdesign/core/Banner';
import { AtSign, CalendarClock, FileCheck2 } from 'lucide-react';
import {
  BookingStatusTag,
  CopyableField,
  InlineConfirm,
  OwnerPinField,
  StatusTag,
  SurfaceCard,
  type DepositProofReviewItem,
  type StatusTagTone,
} from '@/components/ui';
import { isOwnerPinReady } from '@/lib/forms/owner-pin';
import { clientasHref, horariosHref, integracionesHref, whatsappHref } from '@/lib/admin-links';
import {
  ADMIN_CACHE_KEYS,
  invalidateAdminCache,
  invalidateAdminDomain,
} from '@/lib/hooks/useAdminCache';
import { computeBookingBalance } from '@/lib/booking/balance';
import { normalizeTouchUpDays } from '@/lib/booking/recurrence';
import { BOOKING_TRANSITIONS } from '@/lib/booking/state-machine';
import { useClientBookingContext } from '@/lib/hooks/useClientBookingContext';
import { useCurrentClockTick } from '@/lib/hooks/useCurrentClockTick';
import { roleCanAccess } from '@/lib/rbac';
import type {
  BookingStatus,
  BookingWithRelations,
  CashRegisterEntry,
  ClientProfile,
  LoyaltyProgram,
  LoyaltyStamp,
  PaymentSplit,
  Service,
} from '@/lib/types';
import {
  buildWhatsAppLink,
  formatCurrency,
  formatDateShortInTimezone,
  formatDuration,
  formatTimeInTimezone,
  getDateKeyInTimezone,
} from '@/lib/format';
import { buildGoogleReviewWhatsAppLink } from '@/lib/notifications/review-request';
import { useAdminData } from '../AdminProvider';
import {
  buildInstagramProfileUrl,
  getProofBadgeMeta,
  isDisplayableProofImage,
} from './BookingCard';
import { BookingActivitySection } from './BookingActivitySection';
import { BookingPopoverActions } from './BookingPopoverActions';
import { hasRemovalInBooking } from '../dashboard/attendanceSummary';
import { BookingPopoverClientContext } from './BookingPopoverClientContext';
import { BookingResultPhotoSection } from './BookingResultPhotoSection';

const DepositProofReviewDialog = dynamic(
  () =>
    import('@/components/ui/DepositProofReviewDialog').then(
      (mod) => mod.DepositProofReviewDialog,
    ),
  { ssr: false },
);

interface BookingQuickPopoverProps {
  booking: BookingWithRelations | null;
  allBookings?: readonly BookingWithRelations[];
  allServices: Service[];
  clients?: readonly ClientProfile[];
  loyaltyProgram?: LoyaltyProgram | null;
  loyaltyStamps?: readonly LoyaltyStamp[];
  paymentSplits: PaymentSplit[];
  cashEntries?: CashRegisterEntry[];
  serverNowIso?: string;
  noShowThreshold?: number;
  touchUpDays?: number;
  salonName: string;
  googleReviewUrl?: string | null;
  currency: 'MXN' | 'USD';
  timezone: string;
  canViewClients?: boolean;
  canManageIntegrations?: boolean;
  busyStatus?: BookingStatus | null;
  isCheckingIn?: boolean;
  isRejectingDeposit?: boolean;
  isReminding: boolean;
  isRequestingReschedule: boolean;
  isOwnerPinRequiredToCancel?: boolean;
  ownerPinError?: string | null;
  onClose: () => void;
  onUpdateStatus: (
    bookingId: string,
    status: BookingStatus,
    ownerPin?: string,
  ) => Promise<boolean>;
  onCheckIn?: (bookingId: string) => Promise<boolean>;
  onRejectDeposit?: (bookingId: string, bookingCode: string, reason?: string) => Promise<boolean>;
  onOpenCheckout: (booking: BookingWithRelations) => void;
  onScheduleRetouch?: (booking: BookingWithRelations) => void;
  onAdminReschedule?: (booking: BookingWithRelations) => void;
  onSendReminder: (bookingId: string) => Promise<boolean> | void;
  onRequestReschedule: (bookingId: string) => void;
}

const PROOF_COLOR_TO_TONE: Record<'green' | 'orange' | 'purple' | 'gray', StatusTagTone> = {
  green: 'success',
  orange: 'warning',
  purple: 'accent',
  gray: 'neutral',
};

export function BookingQuickPopover({
  booking,
  allBookings = [],
  allServices,
  clients = [],
  loyaltyProgram = null,
  loyaltyStamps = [],
  paymentSplits,
  cashEntries = [],
  serverNowIso,
  noShowThreshold = 2,
  touchUpDays: touchUpDaysProp,
  salonName,
  googleReviewUrl = null,
  currency,
  timezone,
  canViewClients = true,
  canManageIntegrations = false,
  busyStatus = null,
  isCheckingIn = false,
  isRejectingDeposit = false,
  isReminding,
  isRequestingReschedule,
  isOwnerPinRequiredToCancel = false,
  ownerPinError = null,
  onClose,
  onUpdateStatus,
  onCheckIn,
  onRejectDeposit,
  onOpenCheckout,
  onScheduleRetouch,
  onAdminReschedule,
  onSendReminder,
  onRequestReschedule,
}: BookingQuickPopoverProps) {
  const { data: adminData, refresh: refreshAdminData } = useAdminData();
  const nowMs = useCurrentClockTick(serverNowIso ?? adminData?.serverNowIso ?? '');
  const canOpenWhatsAppInbox = Boolean(
    adminData && roleCanAccess(adminData.session.user.role, 'whatsapp'),
  );
  const canPublishResultPhoto = Boolean(
    adminData &&
      (adminData.session.user.role === 'owner' || adminData.session.user.role === 'admin'),
  );
  const [proofZoomOpen, setProofZoomOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<'canceled' | 'no_show' | null>(null);
  const [cancelPin, setCancelPin] = useState('');
  const [brokenProofUrl, setBrokenProofUrl] = useState<string | null>(null);
  const [actionError, setActionError] = useState<{
    bookingId: string;
    message: string;
  } | null>(null);

  const resolvedClients = clients.length > 0 ? clients : (adminData?.clients ?? []);
  const resolvedBookingsPool =
    allBookings.length > 0 ? allBookings : (adminData?.bookings ?? []);
  const activeLoyaltyProgram = loyaltyProgram ?? adminData?.loyaltyProgram ?? null;
  const activeLoyaltyStamps =
    loyaltyStamps.length > 0 ? loyaltyStamps : (adminData?.loyaltyStamps ?? []);

  const {
    fullClientProfile,
    loyaltySummary,
    clientPackages,
    lastCompletedBooking,
  } = useClientBookingContext({
    booking,
    clients: resolvedClients,
    allBookings: resolvedBookingsPool,
    loyaltyProgram: activeLoyaltyProgram,
    loyaltyStamps: activeLoyaltyStamps,
    syncScope: 'popover',
  });

  if (!booking || !fullClientProfile) {
    return null;
  }

  const touchUpDays = normalizeTouchUpDays(
    touchUpDaysProp ?? adminData?.settings.landingContent?.touchUpDays,
  );

  const visibleActionError =
    actionError && actionError.bookingId === booking.id ? actionError.message : null;
  const isBusy = Boolean(busyStatus) || isRejectingDeposit || isCheckingIn;
  const allowedNext: readonly BookingStatus[] = BOOKING_TRANSITIONS[booking.status];
  const extraServiceNames = (booking.extraServiceIds ?? [])
    .map((id) => allServices.find((s) => s.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  const igHandle = booking.clientInstagram ?? fullClientProfile.instagramHandle ?? null;
  const igUrl = buildInstagramProfileUrl(igHandle);
  const proofMeta = getProofBadgeMeta(booking);
  const hasDisplayableProof = isDisplayableProofImage(
    booking.paymentProofUrl,
    booking.proofDeliveryMethod,
  );
  const hasExternalProofLink = Boolean(
    booking.paymentProofUrl &&
      !hasDisplayableProof &&
      booking.paymentProofUrl.startsWith('https://'),
  );
  const hasUploadedProof =
    booking.proofDeliveryMethod !== 'none' || Boolean(booking.paymentProofUrl);
  const balance = computeBookingBalance(booking, paymentSplits, cashEntries, nowMs);
  const isPastUnclosed = balance.isPastUnclosed;
  const isPending = allowedNext.includes('confirmed');
  const canRejectProof = Boolean(isPending && hasUploadedProof && onRejectDeposit);
  const canRemind =
    booking.status === 'confirmed' ||
    booking.status === 'pending_confirmation' ||
    booking.status === 'pending_payment';
  const canCollect =
    booking.status !== 'canceled' &&
    booking.status !== 'no_show' &&
    (allowedNext.includes('completed') || balance.isUncollected || isPastUnclosed);
  const isCheckedIn =
    booking.attendanceStatus === 'confirmed' || Boolean(booking.attendanceConfirmedAt);
  const canCheckIn =
    booking.status === 'confirmed' && !isCheckedIn && Boolean(onCheckIn);

  const isCompleted = booking.status === 'completed';
  const isCanceledOrNoShow = booking.status === 'canceled' || booking.status === 'no_show';
  const whatsappChatHref = canOpenWhatsAppInbox
    ? whatsappHref({
        phone: booking.client.phoneE164,
        bookingId: booking.id,
      })
    : null;
  const waHref = buildWhatsAppLink(
    booking.client.phoneE164,
    `Hola ${booking.client.fullName}, te escribimos de ${salonName} sobre tu cita (${booking.bookingCode}) de ${booking.service.name} el ${formatDateShortInTimezone(booking.startAt, timezone)} a las ${formatTimeInTimezone(booking.startAt, timezone)}.`,
  );
  const reviewWaHref = isCompleted
    ? buildGoogleReviewWhatsAppLink({
        phoneE164: booking.client.phoneE164,
        clientFullName: booking.client.fullName,
        salonName,
        googleReviewUrl,
      })
    : null;
  const clientProfileHref = clientasHref({
    clientId: booking.clientId,
    q: booking.client.phoneE164,
  });
  const headerSubtitle = `${formatDateShortInTimezone(booking.startAt, timezone)} · ${formatTimeInTimezone(booking.startAt, timezone)} – ${formatTimeInTimezone(booking.endAt, timezone)} (${formatDuration(booking.totalDurationMinutes)})`;

  const handleClose = () => {
    setProofZoomOpen(false);
    setPendingConfirm(null);
    setCancelPin('');
    setActionError(null);
    onClose();
  };

  const handleStatusAction = async (
    nextStatus: BookingStatus,
    ownerPin?: string,
  ): Promise<boolean> => {
    if (isBusy) return false;
    setActionError(null);
    try {
      const ok = await onUpdateStatus(booking.id, nextStatus, ownerPin);
      if (ok) {
        handleClose();
        return true;
      }
      setProofZoomOpen(false);
      if (nextStatus === 'canceled' && isOwnerPinRequiredToCancel) {
        setCancelPin('');
        return false;
      }
      setPendingConfirm(null);
      if (nextStatus !== 'canceled') {
        setActionError({
          bookingId: booking.id,
          message:
            'No se pudo actualizar el estado de la cita. Intenta de nuevo en unos segundos.',
        });
      }
      return false;
    } catch {
      setPendingConfirm(null);
      setProofZoomOpen(false);
      setActionError({
        bookingId: booking.id,
        message: 'Error de conexión al actualizar la cita. Intenta de nuevo.',
      });
      return false;
    }
  };

  const handleCheckInAction = async () => {
    if (isBusy || !onCheckIn) return;
    setActionError(null);
    const ok = await onCheckIn(booking.id);
    if (!ok) {
      setActionError({
        bookingId: booking.id,
        message: 'No se pudo registrar la llegada. Intenta de nuevo.',
      });
    }
  };

  const handleRemindAction = async () => {
    if (isBusy || isReminding) return;
    setActionError(null);
    try {
      const ok = await onSendReminder(booking.id);
      if (ok !== false) {
        handleClose();
        return;
      }
      setActionError({
        bookingId: booking.id,
        message: 'No se pudo preparar el recordatorio. Intenta de nuevo.',
      });
    } catch {
      setActionError({
        bookingId: booking.id,
        message: 'Error de conexión al preparar el recordatorio.',
      });
    }
  };

  const handleRejectDepositAction = async (reason?: string): Promise<boolean> => {
    if (isBusy || !onRejectDeposit) return false;
    setActionError(null);
    try {
      const ok = await onRejectDeposit(booking.id, booking.bookingCode, reason);
      if (ok) {
        handleClose();
        return true;
      }
      setActionError({
        bookingId: booking.id,
        message: 'No se pudo rechazar el comprobante. Intenta de nuevo.',
      });
      return false;
    } catch {
      setActionError({
        bookingId: booking.id,
        message: 'Error de conexión al rechazar el comprobante.',
      });
      return false;
    }
  };

  const proofReviewItem: DepositProofReviewItem | null = proofZoomOpen
    ? {
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
        clientName: booking.client.fullName,
        clientPhone: booking.client.phoneE164,
        clientInstagram: igHandle,
        serviceName: booking.service.name,
        staffName: booking.staff.name,
        startAt: booking.startAt,
        depositAmountCents: booking.depositAmountCents,
        proofDeliveryMethod: booking.proofDeliveryMethod,
        paymentProofUrl: booking.paymentProofUrl,
        speiTrackingKey: booking.speiTrackingKey ?? null,
      }
    : null;

  const handleDialogOpenChange = (open: boolean) => {
    if (!open && !isBusy) handleClose();
  };

  const sharedActionProps = {
    allowedNext,
    isPending,
    isCompleted,
    isCanceledOrNoShow,
    isPastUnclosed,
    isFullyPaid: balance.isFullyPaid,
    canCollect,
    canRemind,
    canCheckIn,
    isCheckingIn,
    touchUpDays,
    isBusy,
    busyStatus,
    isReminding,
    isRequestingReschedule,
    canViewClients,
    canManageIntegrations,
    whatsappChatHref,
    waHref,
    reviewWaHref,
    reviewSettingsHref: integracionesHref({
      section: 'resenas',
      hash: 'analytics-heading',
    }),
    clientProfileHref,
    onConfirm: () => void handleStatusAction('confirmed'),
    onComplete: () => void handleStatusAction('completed'),
    onCheckIn: canCheckIn ? () => void handleCheckInAction() : undefined,
    onScheduleRetouch: onScheduleRetouch
      ? () => {
          handleClose();
          onScheduleRetouch(booking);
        }
      : undefined,
    onAdminReschedule: onAdminReschedule
      ? () => {
          handleClose();
          onAdminReschedule(booking);
        }
      : undefined,
    onNoShowDirect: () => void handleStatusAction('no_show'),
    onCheckout: () => {
      handleClose();
      onOpenCheckout(booking);
    },
    onReschedule: () => {
      onRequestReschedule(booking.id);
      handleClose();
    },
    onRemind: () => void handleRemindAction(),
    onRequestNoShow: () => setPendingConfirm('no_show'),
    onRequestCancel: () => setPendingConfirm('canceled'),
  };

  const firstName = booking.client.fullName.split(' ')[0] || booking.client.fullName;
  const needsCancelPin = pendingConfirm === 'canceled' && isOwnerPinRequiredToCancel;
  const confirmCopy =
    pendingConfirm === 'no_show'
      ? {
          title: `¿${firstName} no llegó a su cita?`,
          description: 'Quedará como falta y cuenta para la regla de anticipo obligatorio.',
          confirmLabel: 'Sí, no llegó',
        }
      : pendingConfirm === 'canceled'
        ? {
            title: `¿Cancelar la cita de ${firstName}?`,
            description: 'El horario quedará libre en la agenda.',
            confirmLabel: 'Sí, cancelar cita',
          }
        : null;
  const isConfirmBlocked = needsCancelPin && !isOwnerPinReady(cancelPin);
  const runPendingConfirm = () => {
    if (!pendingConfirm || isConfirmBlocked) return;
    void handleStatusAction(pendingConfirm, needsCancelPin ? cancelPin : undefined);
  };
  const hasProofToReview =
    (Boolean(booking.paymentProofUrl) && (hasDisplayableProof || hasExternalProofLink)) ||
    (isPending && booking.depositAmountCents > 0);
  const showProofThumb =
    hasDisplayableProof &&
    Boolean(booking.paymentProofUrl) &&
    booking.paymentProofUrl !== brokenProofUrl;

  return (
    <>
      <Dialog
        isOpen={Boolean(booking) && !proofReviewItem}
        onOpenChange={handleDialogOpenChange}
        purpose="info"
        width="min(58rem, 94vw)"
        maxHeight="min(90dvh, calc(100dvh - 2rem))"
        padding={4}
      >
        <Layout
          header={
            <DialogHeader
              title={booking.client.fullName}
              subtitle={headerSubtitle}
              hasDivider
              onOpenChange={handleDialogOpenChange}
            />
          }
          content={
            <LayoutContent>
              <VStack
                gap={2}
                className={isBusy ? 'fx-busy' : undefined}
                aria-busy={isBusy || undefined}
              >
                {visibleActionError ? (
                  <Banner
                    status="error"
                    role="alert"
                    title={visibleActionError}
                    isDismissable
                    onDismiss={() => setActionError(null)}
                  />
                ) : null}

                <HStack gap={2} align="center" wrap="wrap">
                  {isPastUnclosed ? (
                    <StatusTag tone="warning" showDot label="Pasada sin cerrar" />
                  ) : (
                    <BookingStatusTag
                      status={booking.status}
                      hasPaymentProof={Boolean(booking.paymentProofUrl)}
                    />
                  )}
                  {isCheckedIn ? <StatusTag tone="success" label="En salón" /> : null}
                  {isBusy ? (
                    <Text className="fx-save-pill" data-state="saving" role="status" aria-live="polite">
                      Actualizando…
                    </Text>
                  ) : null}
                  {roleCanAccess(adminData?.session.user.role ?? 'specialist', 'availability') ? (
                    <Button
                      label={`Con ${booking.staff.name}`}
                      variant="ghost"
                      size="sm"
                      icon={<CalendarClock size={13} aria-hidden="true" />}
                      href={horariosHref({
                        staff: booking.staffId,
                        date: getDateKeyInTimezone(new Date(booking.startAt), timezone),
                      })}
                    />
                  ) : (
                    <Token size="sm" label={`Con ${booking.staff.name}`} />
                  )}
                  <Token size="sm" label={booking.bookingCode} />
                  {proofMeta ? (
                    <StatusTag label={proofMeta.label} tone={PROOF_COLOR_TO_TONE[proofMeta.color]} />
                  ) : null}
                  {igHandle && igUrl ? (
                    <HStack gap={1} align="center">
                      <AtSign size={13} aria-hidden="true" />
                      <Link href={igUrl} isExternalLink size="sm" weight="medium">
                        {igHandle}
                      </Link>
                    </HStack>
                  ) : null}
                </HStack>

                <VStack className="ad-popover-split">
                  <VStack gap={2} className="ad-dialog-col">
                    <SurfaceCard tone="subtle" padded>
                      <VStack gap={2}>
                        <Text weight="semibold" size="base">
                          {booking.service.name}
                          {extraServiceNames.length > 0 ? ` + ${extraServiceNames.join(' + ')}` : ''}
                        </Text>
                        {booking.addons.length > 0 ? (
                          <Text type="supporting" color="secondary">
                            Extras: {booking.addons.map((a) => a.name).join(', ')}
                          </Text>
                        ) : null}
                        <CopyableField
                          label="WhatsApp"
                          value={booking.client.phoneE164}
                          monospace
                          iconOnly
                          copyLabel="Copiar WhatsApp"
                          feedbackMessage="Número de WhatsApp copiado"
                        />
                        {hasProofToReview ? (
                          <HStack gap={3} align="center" wrap="wrap" paddingBlockStart={1}>
                            {showProofThumb && booking.paymentProofUrl ? (
                              <button
                                type="button"
                                className="ad-proof-thumb"
                                aria-label={`Ampliar comprobante de ${booking.client.fullName}`}
                                onClick={() => setProofZoomOpen(true)}
                              >
                                <img
                                  src={booking.paymentProofUrl}
                                  alt={`Comprobante de anticipo de ${booking.client.fullName}`}
                                  width={72}
                                  height={72}
                                  decoding="async"
                                  onError={() => setBrokenProofUrl(booking.paymentProofUrl)}
                                />
                              </button>
                            ) : null}
                            <Button
                              type="button"
                              label={isPending ? 'Revisar anticipo' : 'Ver comprobante'}
                              variant="secondary"
                              size="sm"
                              icon={<FileCheck2 size={14} aria-hidden="true" />}
                              onClick={() => setProofZoomOpen(true)}
                            />
                          </HStack>
                        ) : null}
                      </VStack>
                    </SurfaceCard>

                    <SurfaceCard tone={balance.isFullyPaid ? 'subtle' : 'warning'} padded>
                      <HStack justify="between" align="center" wrap="wrap" gap={2}>
                        <VStack gap={0.5}>
                          <Text type="supporting" color="secondary">
                            Precio y anticipo
                          </Text>
                          <Text weight="semibold" hasTabularNumbers>
                            Total {formatCurrency(balance.totalPriceCents, currency)}
                            {balance.depositPaidCents > 0 &&
                            balance.paidCents === balance.depositPaidCents
                              ? ` · Anticipo pagado ${formatCurrency(balance.depositPaidCents, currency)}`
                              : balance.depositPaidCents > 0
                                ? ` · Pagado ${formatCurrency(balance.paidCents, currency)} (anticipo ${formatCurrency(balance.depositPaidCents, currency)})`
                                : balance.paidCents > 0
                                  ? ` · Pagado ${formatCurrency(balance.paidCents, currency)}`
                                  : ''}
                          </Text>
                        </VStack>
                        <StatusTag
                          label={
                            balance.isFullyPaid
                              ? 'Pagado completo'
                              : `Falta cobrar ${formatCurrency(balance.remainingCents, currency)}`
                          }
                          tone={balance.isFullyPaid ? 'success' : 'warning'}
                          hasTabularNumbers
                        />
                      </HStack>
                    </SurfaceCard>

                    {booking.clientNotes ? (
                      <Text type="supporting" color="secondary" className="ad-pop-note">
                        Nota de la clienta: {booking.clientNotes}
                      </Text>
                    ) : null}
                    {booking.internalNotes ? (
                      <Text type="supporting" color="secondary" className="ad-pop-note">
                        Nota interna: {booking.internalNotes}
                      </Text>
                    ) : null}

                    {confirmCopy ? null : (
                      <BookingPopoverActions section="secondary" {...sharedActionProps} />
                    )}
                  </VStack>

                  <VStack gap={2} className="ad-dialog-col">
                    <BookingPopoverClientContext
                      clientProfile={fullClientProfile}
                      noShowThreshold={noShowThreshold}
                      loyaltySummary={loyaltySummary}
                      clientPackages={clientPackages}
                      lastCompletedBooking={lastCompletedBooking}
                      timezone={timezone}
                      hasRemoval={hasRemovalInBooking(booking, extraServiceNames)}
                      extrasCount={extraServiceNames.length + booking.addons.length}
                      referencePhotoUrl={
                        booking.inspoPhotoUrl ??
                        lastCompletedBooking?.resultPhotoUrl ??
                        null
                      }
                    />

                    {booking.status === 'completed' || booking.status === 'confirmed' ? (
                      <BookingResultPhotoSection
                        key={booking.id}
                        bookingId={booking.id}
                        bookingCode={booking.bookingCode}
                        currentResultPhotoUrl={booking.resultPhotoUrl}
                        canPublishToGallery={canPublishResultPhoto}
                        onSaved={async () => {
                          invalidateAdminDomain('bookings');
                          invalidateAdminCache(ADMIN_CACHE_KEYS.domain('brand'));
                          await refreshAdminData();
                        }}
                      />
                    ) : null}

                    <BookingActivitySection
                      key={`activity-${booking.id}`}
                      booking={booking}
                      paymentSplits={paymentSplits}
                      cashEntries={cashEntries}
                      currency={currency}
                      timezone={timezone}
                    />
                  </VStack>
                </VStack>
              </VStack>
            </LayoutContent>
          }
          footer={
            <LayoutFooter hasDivider>
              {confirmCopy ? (
                <InlineConfirm
                  title={confirmCopy.title}
                  description={confirmCopy.description}
                  confirmLabel={confirmCopy.confirmLabel}
                  isLoading={isBusy}
                  isConfirmDisabled={isConfirmBlocked}
                  error={needsCancelPin ? ownerPinError : null}
                  onCancel={() => {
                    setPendingConfirm(null);
                    setCancelPin('');
                  }}
                  onConfirm={runPendingConfirm}
                >
                  {needsCancelPin ? (
                    <OwnerPinField
                      value={cancelPin}
                      onChange={setCancelPin}
                      isDisabled={isBusy}
                      onEnter={runPendingConfirm}
                    />
                  ) : null}
                </InlineConfirm>
              ) : (
                <BookingPopoverActions section="primary" {...sharedActionProps} />
              )}
            </LayoutFooter>
          }
        />
      </Dialog>

      {proofReviewItem ? (
        <DepositProofReviewDialog
          deposit={proofReviewItem}
          onClose={() => setProofZoomOpen(false)}
          currency={currency}
          timezone={timezone}
          canApprove={isPending}
          isApproving={busyStatus === 'confirmed'}
          isRejecting={isRejectingDeposit}
          onApprove={isPending ? () => handleStatusAction('confirmed') : undefined}
          onReject={
            canRejectProof ? (_item, reason) => handleRejectDepositAction(reason) : undefined
          }
        />
      ) : null}
    </>
  );
}
