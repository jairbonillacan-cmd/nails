'use client';

import type React from 'react';
import { useState } from 'react';
import dynamic from 'next/dynamic';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { MessageCircle, SquarePen } from 'lucide-react';
import type {
  WhatsAppThreadBookingContextDTO,
  WhatsAppThreadDetailResponseDTO,
  WhatsAppThreadSummaryDTO,
} from '@/lib/contracts';
import type { BookingWithRelations } from '@/lib/types';
import { hasBookingProofSubmitted, isPendingDepositStatus } from '@/lib/booking/balance';
import { humanizeError } from '@/lib/errors/humanize';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { EmptyStateCard, type DepositProofReviewItem } from '@/components/ui';
import {
  buildWaMeDirectUrl,
  formatWhatsAppWindowBadge,
  type WhatsAppInboxActionResult,
  type WhatsAppSendMessageInput,
} from './whatsappUiHelpers';
import { WhatsAppChatHeader } from './WhatsAppChatHeader';
import { WhatsAppMessageTimeline } from './WhatsAppMessageTimeline';
import { WhatsAppComposer } from './WhatsAppComposer';

const WhatsAppContactDrawer = dynamic(
  () =>
    import('./WhatsAppContactDrawer').then((mod) => mod.WhatsAppContactDrawer),
  { ssr: false },
);

const WhatsAppTemplateComposerDialog = dynamic(
  () =>
    import('./WhatsAppTemplateComposerDialog').then(
      (mod) => mod.WhatsAppTemplateComposerDialog,
    ),
  { ssr: false },
);

const DepositProofReviewDialog = dynamic(
  () =>
    import('@/components/ui/DepositProofReviewDialog').then(
      (mod) => mod.DepositProofReviewDialog,
    ),
  { ssr: false },
);

interface WhatsAppChatPaneProps {
  selectedThread: WhatsAppThreadSummaryDTO | null;
  threadDetail: WhatsAppThreadDetailResponseDTO | null;
  contextBookingId?: string | null;
  overviewBookings?: readonly BookingWithRelations[];
  isLoadingDetail: boolean;
  detailError?: string | null;
  isSending: boolean;
  retryingMessageId: string | null;
  quotaPercent: number;
  quotaReached: boolean;
  studioName: string;
  studioAddress?: string;
  timezone: string;
  currency: 'MXN' | 'USD';
  appUrl?: string;
  nowMs: number;
  showBackButton: boolean;
  timelineContainerRef?: React.RefObject<HTMLElement | null>;
  onBack: () => void;
  onOpenNewChat: () => void;
  onRetryDetail?: () => void;
  onRefreshOverview?: () => Promise<void> | void;
  onSendMessage: (input: WhatsAppSendMessageInput) => Promise<WhatsAppInboxActionResult>;
  onRetryMessage: (messageId: string) => Promise<WhatsAppInboxActionResult>;
}

export function WhatsAppChatPane({
  selectedThread,
  threadDetail,
  contextBookingId = null,
  overviewBookings = [],
  isLoadingDetail,
  detailError = null,
  isSending,
  retryingMessageId,
  quotaPercent,
  quotaReached,
  studioName,
  studioAddress,
  timezone,
  currency,
  appUrl,
  nowMs,
  showBackButton,
  timelineContainerRef,
  onBack,
  onOpenNewChat,
  onRetryDetail,
  onRefreshOverview,
  onSendMessage,
  onRetryMessage,
}: WhatsAppChatPaneProps) {
  const activeThread =
    threadDetail && selectedThread && threadDetail.thread.id === selectedThread.id
      ? threadDetail.thread
      : selectedThread ?? threadDetail?.thread ?? null;

  const activeThreadId = activeThread?.id ?? null;
  const [trackedThreadId, setTrackedThreadId] = useState<string | null>(activeThreadId);
  const [detailsDrawerOpen, setDetailsDrawerOpen] = useState(false);
  const [templateDialogOpen, setTemplateDialogOpen] = useState(false);
  const [reviewingDeposit, setReviewingDeposit] = useState<DepositProofReviewItem | null>(null);
  const [isApprovingDeposit, setIsApprovingDeposit] = useState(false);
  const [isRejectingDeposit, setIsRejectingDeposit] = useState(false);

  if (trackedThreadId !== activeThreadId) {
    setTrackedThreadId(activeThreadId);
    setDetailsDrawerOpen(false);
    setTemplateDialogOpen(false);
    setReviewingDeposit(null);
    setIsApprovingDeposit(false);
    setIsRejectingDeposit(false);
  }

  if (!activeThread) {
    return (
      <VStack
        as="section"
        className="ad-wa-chat ad-card-empty-center"
        aria-label="Sin conversación seleccionada"
        padding={5}
      >
        <EmptyStateCard
          framed={false}
          icon={<MessageCircle size={24} aria-hidden="true" />}
          title="Selecciona una conversación"
          description="Elige una clienta de la lista para ver sus mensajes y su próxima cita."
          actions={
            <Button
              type="button"
              label="Iniciar nueva conversación"
              variant="secondary"
              size="sm"
              icon={<SquarePen size={14} aria-hidden="true" />}
              onClick={onOpenNewChat}
            />
          }
        />
      </VStack>
    );
  }

  const detailMatches = threadDetail?.thread.id === activeThread.id;
  const messages = detailMatches ? threadDetail.messages : [];
  const client = detailMatches ? threadDetail.client : null;
  const threadBookings = detailMatches ? threadDetail.bookings : [];

  const resolvedContextBooking: WhatsAppThreadBookingContextDTO | null = (() => {
    if (!contextBookingId) return null;
    if (detailMatches) {
      const fromDetail = threadDetail.bookings.find(
        (bk) => bk.bookingId === contextBookingId,
      );
      if (fromDetail) return fromDetail;
    }
    const fromOverview = overviewBookings.find((bk) => bk.id === contextBookingId);
    if (!fromOverview) return null;
    return {
      bookingId: fromOverview.id,
      bookingCode: fromOverview.bookingCode,
      serviceName: fromOverview.service.name,
      staffId: fromOverview.staffId,
      staffName: fromOverview.staff.name,
      startAt: fromOverview.startAt,
      endAt: fromOverview.endAt,
      status: fromOverview.status,
      attendanceStatus: fromOverview.attendanceStatus ?? 'pending',
      totalPriceCents: fromOverview.totalPriceCents,
      depositAmountCents: fromOverview.depositAmountCents,
      manageToken: fromOverview.manageToken,
    };
  })();

  const nextBooking =
    resolvedContextBooking ??
    activeThread.nextBooking ??
    (detailMatches ? (threadDetail.bookings[0] ?? null) : null);
  const pendingDepositBooking: DepositProofReviewItem | null = (() => {
    const candidateIds = Array.from(
      new Set([
        ...(nextBooking ? [nextBooking.bookingId] : []),
        ...threadBookings.map((bk) => bk.bookingId),
      ]),
    );
    for (const candidateId of candidateIds) {
      const full = overviewBookings.find((bk) => bk.id === candidateId);
      if (
        full &&
        isPendingDepositStatus(full.status) &&
        full.depositAmountCents > 0 &&
        hasBookingProofSubmitted(full)
      ) {
        return {
          bookingId: full.id,
          bookingCode: full.bookingCode,
          clientName: full.client.fullName,
          clientPhone: full.client.phoneE164,
          clientInstagram: full.clientInstagram ?? full.client.instagramHandle ?? null,
          serviceName: full.service.name,
          staffName: full.staff.name,
          startAt: full.startAt,
          depositAmountCents: full.depositAmountCents,
          proofDeliveryMethod: full.proofDeliveryMethod ?? null,
          paymentProofUrl: full.paymentProofUrl,
          speiTrackingKey: full.speiTrackingKey ?? null,
        };
      }
    }
    return null;
  })();

  const handleApproveDeposit = async (deposit: DepositProofReviewItem): Promise<boolean> => {
    if (isApprovingDeposit || isRejectingDeposit) return false;
    setIsApprovingDeposit(true);
    try {
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: deposit.bookingId, status: 'confirmed' }),
      });
      if (!res.ok) {
        throw new Error(
          humanizeError(
            res.error ?? res.data?.error,
            'No se pudo confirmar el anticipo. Intenta de nuevo.',
          ),
        );
      }
      invalidateAdminDomain('bookings');
      invalidateAdminDomain('cash');
      invalidateAdminDomain('whatsapp');
      void onRefreshOverview?.();
      onRetryDetail?.();
      return true;
    } finally {
      setIsApprovingDeposit(false);
    }
  };

  const handleRejectDeposit = async (
    deposit: DepositProofReviewItem,
    reason?: string,
  ): Promise<boolean> => {
    if (isApprovingDeposit || isRejectingDeposit) return false;
    setIsRejectingDeposit(true);
    try {
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: deposit.bookingId,
          action: 'reject_deposit',
          ...(reason ? { reason } : {}),
        }),
      });
      if (!res.ok) {
        throw new Error(
          humanizeError(
            res.error ?? res.data?.error,
            'No se pudo rechazar el comprobante. Intenta de nuevo.',
          ),
        );
      }
      invalidateAdminDomain('bookings');
      invalidateAdminDomain('cash');
      invalidateAdminDomain('whatsapp');
      void onRefreshOverview?.();
      onRetryDetail?.();
      return true;
    } finally {
      setIsRejectingDeposit(false);
    }
  };
  const waMeUrl =
    (detailMatches ? threadDetail.waMeUrl : null) ||
    buildWaMeDirectUrl(activeThread.phoneE164);
  const liveWindow = formatWhatsAppWindowBadge(activeThread.serviceWindow, nowMs);

  return (
    <>
      <VStack
        as="section"
        className="ad-wa-chat"
        gap={0}
        aria-label={`Conversación con ${activeThread.contactName}`}
      >
        <WhatsAppChatHeader
          thread={activeThread}
          client={client}
          nextBooking={nextBooking}
          bookingsCount={threadBookings.length}
          nowMs={nowMs}
          timezone={timezone}
          showBackButton={showBackButton}
          onBack={onBack}
          onOpenDetails={() => setDetailsDrawerOpen(true)}
        />

        {detailError && !detailMatches ? (
          <VStack padding={4} style={{ flex: '1 1 0%' }}>
            <Banner
              collapsible={false}
              status="error"
              role="alert"
              title="No pudimos cargar los mensajes"
              description={humanizeError(
                detailError,
                'No pudimos cargar los mensajes de esta conversación.',
              )}
            >
              {onRetryDetail ? (
                <HStack justify="start" paddingBlockStart={2}>
                  <Button
                    type="button"
                    label="Reintentar"
                    variant="primary"
                    size="md"
                    onClick={onRetryDetail}
                  />
                </HStack>
              ) : null}
            </Banner>
          </VStack>
        ) : (
          <>
            {detailError ? (
              <VStack paddingInline={4} paddingBlockStart={3}>
                <Banner
                  collapsible={false}
                  status="error"
                  role="alert"
                  title="No pudimos actualizar los mensajes"
                  description={humanizeError(
                    detailError,
                    'No pudimos actualizar los mensajes de esta conversación.',
                  )}
                >
                  {onRetryDetail ? (
                    <HStack justify="start" paddingBlockStart={2}>
                      <Button
                        type="button"
                        label="Reintentar"
                        variant="primary"
                        size="md"
                        onClick={onRetryDetail}
                      />
                    </HStack>
                  ) : null}
                </Banner>
              </VStack>
            ) : null}
            <WhatsAppMessageTimeline
              messages={messages}
              isLoading={isLoadingDetail && !detailMatches}
              retryingMessageId={retryingMessageId}
              nowMs={nowMs}
              timezone={timezone}
              containerRef={timelineContainerRef}
              onRetryMessage={onRetryMessage}
            />
          </>
        )}

        <WhatsAppComposer
          key={activeThread.id}
          thread={activeThread}
          nextBooking={nextBooking}
          quickReplies={detailMatches ? threadDetail.quickReplies : []}
          waMeUrl={waMeUrl}
          isWindowOpen={liveWindow.isOpen}
          isSending={isSending}
          quotaPercent={quotaPercent}
          quotaReached={quotaReached}
          studioName={studioName}
          studioAddress={studioAddress}
          timezone={timezone}
          appUrl={appUrl}
          onOpenTemplateDialog={() => setTemplateDialogOpen(true)}
          onSendMessage={onSendMessage}
        />
      </VStack>

      {detailsDrawerOpen ? (
        <WhatsAppContactDrawer
          isOpen={detailsDrawerOpen}
          onOpenChange={setDetailsDrawerOpen}
          thread={activeThread}
          client={client}
          nextBooking={nextBooking}
          bookings={threadBookings}
          waMeUrl={waMeUrl}
          nowMs={nowMs}
          timezone={timezone}
          currency={currency}
          pendingDepositBooking={pendingDepositBooking}
          onReviewDeposit={(deposit) => {
            setDetailsDrawerOpen(false);
            setReviewingDeposit(deposit);
          }}
        />
      ) : null}

      {reviewingDeposit ? (
        <DepositProofReviewDialog
          deposit={reviewingDeposit}
          onClose={() => setReviewingDeposit(null)}
          currency={currency}
          timezone={timezone}
          isApproving={isApprovingDeposit}
          isRejecting={isRejectingDeposit}
          onApprove={handleApproveDeposit}
          onReject={handleRejectDeposit}
        />
      ) : null}

      {templateDialogOpen ? (
        <WhatsAppTemplateComposerDialog
          isOpen={templateDialogOpen}
          onOpenChange={setTemplateDialogOpen}
          thread={activeThread}
          nextBooking={nextBooking}
          templates={detailMatches ? threadDetail.templates : []}
          templateCatalog={detailMatches ? threadDetail.templateCatalog : []}
          quotaPercent={quotaPercent}
          quotaReached={quotaReached}
          studioAddress={studioAddress}
          timezone={timezone}
          appUrl={appUrl}
          onSendMessage={onSendMessage}
        />
      ) : null}
    </>
  );
}
