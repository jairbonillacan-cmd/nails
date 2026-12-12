'use client';

import { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Tooltip } from '@astryxdesign/core/Tooltip';
import { Check } from 'lucide-react';
import { PageHeader } from '@/components/ui';
import {
  useAdminData,
  type AdminOverviewPayload,
} from '@/components/admin/AdminProvider';
import {
  buildDashboardMetrics,
  type DashboardPeriod,
} from '@/components/admin/dashboard/dashboardMetrics';
import { DashboardAttentionCard } from '@/components/admin/dashboard/DashboardAttentionCard';
import { DashboardKpiRow } from '@/components/admin/dashboard/DashboardKpiRow';
import { DashboardAgendaCard } from '@/components/admin/dashboard/DashboardAgendaCard';
import { DashboardRightColumn } from '@/components/admin/dashboard/DashboardRightColumn';
import { SpecialistDayCard } from '@/components/admin/dashboard/SpecialistDayCard';
import { AdminPushPromptBanner } from '@/components/admin/AdminPushPromptBanner';
import { agendaHref, onboardingHref, parseResumenParams, resumenHref } from '@/lib/admin-links';
import { buildRetouchPrefill, normalizeTouchUpDays } from '@/lib/booking/recurrence';
import { humanizeError } from '@/lib/errors/humanize';
import {
  countPendingAdminAlerts,
  DASHBOARD_PERIOD_OPTIONS,
  isMetricPeriod,
} from '@/lib/metrics';
import {
  ADMIN_CACHE_KEYS,
  applyOptimisticBookingStatus,
  applyOptimisticBookingStatusToList,
  fetchAdminJson,
  getAdminCacheSnapshot,
  getAdminOverviewCacheSnapshot,
  invalidateAdminDomain,
  mutateAdminCache,
  mutateAdminOverviewCache,
  useAdminCachedQuery,
} from '@/lib/hooks/useAdminCache';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { roleCanAccess } from '@/lib/rbac';
import type { BookingWithRelations } from '@/lib/types';

const CheckoutDrawerDialog = dynamic(
  () =>
    import('@/components/admin/citas/CheckoutDrawerDialog').then(
      (mod) => mod.CheckoutDrawerDialog,
    ),
  { ssr: false },
);

export default function AdminOverviewPage() {
  const router = useRouter();
  const { data: providerData, refresh } = useAdminData();
  const searchParams = useSearchParams();
  const urlPeriod = parseResumenParams(searchParams).period ?? '7d';
  const [lastUrlPeriod, setLastUrlPeriod] = useState<DashboardPeriod>(urlPeriod);
  const [period, setPeriod] = useState<DashboardPeriod>(urlPeriod);
  const [confirmingBookingId, setConfirmingBookingId] = useState<string | null>(null);
  const [completingBookingId, setCompletingBookingId] = useState<string | null>(null);
  const [rejectingBookingId, setRejectingBookingId] = useState<string | null>(null);
  const [remindingBookingId, setRemindingBookingId] = useState<string | null>(null);
  const [notifyingWaitlistId, setNotifyingWaitlistId] = useState<string | null>(null);
  const [checkoutBookingId, setCheckoutBookingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const savedNotice = useEphemeralMessage(3200);

  if (urlPeriod !== lastUrlPeriod) {
    setLastUrlPeriod(urlPeriod);
    setPeriod(urlPeriod);
  }

  const overviewQuery = useAdminCachedQuery<AdminOverviewPayload>(
    providerData ? ADMIN_CACHE_KEYS.overviewLite : null,
    (signal) => fetchAdminJson<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite, signal),
    {
      enabled: Boolean(providerData),
      initialData: providerData ?? undefined,
      staleTimeMs: 30_000,
    },
  );

  const data = overviewQuery.data ?? providerData;

  const metrics = useMemo(
    () => (data ? buildDashboardMetrics(data, period) : null),
    [data, period],
  );

  const checkoutBooking = useMemo(
    () =>
      checkoutBookingId && data
        ? (data.bookings.find((b) => b.id === checkoutBookingId) ?? null)
        : null,
    [checkoutBookingId, data],
  );
  const checkoutSplits = useMemo(
    () =>
      checkoutBooking && data
        ? data.paymentSplits.filter((s) => s.bookingId === checkoutBooking.id)
        : [],
    [checkoutBooking, data],
  );
  const checkoutCashEntries = useMemo(
    () =>
      checkoutBooking && data
        ? data.cashEntries.filter((e) => e.bookingId === checkoutBooking.id)
        : [],
    [checkoutBooking, data],
  );

  if (!data || !metrics) return null;

  const todayCount = data.kpis.todayBookingsCount;
  const role = data.session.user.role;
  const pendingCount = countPendingAdminAlerts({
    pendingDepositsCount: data.pendingDeposits.length,
    uncollectedCount: data.uncollectedBookings.length,
    waitingCount: metrics.waitingList.length,
    lowStockCount: metrics.lowStock.length,
    whatsappInboxSummary: data.whatsappInboxSummary,
    whatsappUsage: data.whatsappUsage,
    canAccessInventory: roleCanAccess(role, 'inventory'),
    canAccessWhatsApp: roleCanAccess(role, 'whatsapp'),
    canAccessIntegrations: roleCanAccess(role, 'integrations'),
  });

  const headline =
    todayCount > 0 && pendingCount > 0
      ? `${todayCount} cita${todayCount === 1 ? '' : 's'} hoy · ${pendingCount} ${pendingCount === 1 ? 'pendiente' : 'pendientes'}`
      : todayCount > 0
        ? `${todayCount} cita${todayCount === 1 ? '' : 's'} hoy · Todo al día`
        : pendingCount > 0
          ? `Sin citas hoy · ${pendingCount} ${pendingCount === 1 ? 'pendiente' : 'pendientes'}`
          : 'Sin citas hoy · Todo al día';

  const handleConfirmDeposit = async (bookingId: string, clientName: string): Promise<boolean> => {
    if (confirmingBookingId === bookingId) return false;
    setConfirmingBookingId(bookingId);
    setErrorMessage(null);

    const prevOverview = getAdminOverviewCacheSnapshot() ?? data;
    const prevBookings = getAdminCacheSnapshot<{ bookings: BookingWithRelations[] }>(
      ADMIN_CACHE_KEYS.bookings,
    );

    mutateAdminOverviewCache((current) =>
      applyOptimisticBookingStatus(current ?? prevOverview, bookingId, 'confirmed'),
    );
    if (prevBookings) {
      mutateAdminCache<{ bookings: BookingWithRelations[] }>(
        ADMIN_CACHE_KEYS.bookings,
        (current) =>
          current
            ? applyOptimisticBookingStatusToList(current, bookingId, 'confirmed')
            : current,
      );
    }

    try {
      const res = await fetchJsonWithTimeout<{ error?: string; code?: string }>(
        '/api/admin/bookings',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ bookingId, status: 'confirmed' }),
        },
      );
      if (!res.ok) {
        mutateAdminOverviewCache(prevOverview);
        if (prevBookings) {
          mutateAdminCache<{ bookings: BookingWithRelations[] }>(
            ADMIN_CACHE_KEYS.bookings,
            prevBookings,
          );
        }
        setErrorMessage(
          res.status === 403 && res.data?.code === 'PAST_BOOKING_LOCKED'
            ? humanizeError(
                res.data.error,
                'Las citas pasadas están bloqueadas; solo la Dueña puede modificarlas.',
              )
            : res.error || 'No se pudo confirmar la cita. Intenta de nuevo.',
        );
        return false;
      }
      invalidateAdminDomain('bookings', 'cash');
      savedNotice.show(`Cita de ${clientName} confirmada`);
      void refresh();
      return true;
    } finally {
      setConfirmingBookingId(null);
    }
  };

  const handleRejectDeposit = async (
    bookingId: string,
    clientName: string,
    reason?: string,
  ): Promise<boolean> => {
    if (rejectingBookingId === bookingId) return false;
    setRejectingBookingId(bookingId);
    setErrorMessage(null);

    try {
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reject_deposit',
          bookingId,
          ...(reason ? { reason } : {}),
        }),
      });
      if (!res.ok) {
        setErrorMessage(res.error || 'No se pudo rechazar el comprobante.');
        return false;
      }
      invalidateAdminDomain('bookings', 'cash');
      savedNotice.show(`Comprobante rechazado · Avisamos a ${clientName}`);
      void refresh();
      return true;
    } finally {
      setRejectingBookingId(null);
    }
  };

  const handleSendReminder = async (bookingId: string, clientName: string): Promise<boolean> => {
    if (remindingBookingId === bookingId) return false;
    setRemindingBookingId(bookingId);
    setErrorMessage(null);
    try {
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send_reminder', bookingId, channel: 'whatsapp' }),
      });
      if (!res.ok) {
        setErrorMessage(res.error || 'No se pudo enviar el recordatorio.');
        return false;
      }
      invalidateAdminDomain('whatsapp', 'bookings');
      savedNotice.show(`Recordatorio enviado a ${clientName}`);
      void refresh();
      return true;
    } finally {
      setRemindingBookingId(null);
    }
  };

  const handleNotifyWaitlist = async (
    waitlistId: string,
    clientName: string,
  ): Promise<boolean> => {
    if (notifyingWaitlistId === waitlistId) return false;
    setNotifyingWaitlistId(waitlistId);
    setErrorMessage(null);

    try {
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/operations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'waitlist', id: waitlistId, status: 'notified' }),
      });
      if (!res.ok) {
        setErrorMessage(
          res.error || 'No se pudo marcar a la clienta como avisada en la lista de espera.',
        );
        return false;
      }
      invalidateAdminDomain('bookings');
      savedNotice.show(`${clientName} marcada como avisada`);
      void refresh();
      return true;
    } finally {
      setNotifyingWaitlistId(null);
    }
  };

  const statusMeta = (
    <>
      {data.integration.mode === 'demo' ? (
        <Tooltip
          content="Modo de prueba: lo que hagas aquí no afecta a clientas reales."
          placement="below"
          touchTrigger="tap"
          hasHoverIndication={false}
        >
          <button type="button" className="ad-demo-chip fx-press">
            Modo de prueba
          </button>
        </Tooltip>
      ) : null}
      {confirmingBookingId || rejectingBookingId ? (
        <Text
          role="status"
          aria-live="polite"
          className="fx-save-pill"
          data-state="saving"
        >
          {rejectingBookingId ? 'Rechazando comprobante…' : 'Confirmando cita…'}
        </Text>
      ) : savedNotice.message ? (
        <Text
          role="status"
          aria-live="polite"
          className="fx-save-pill"
          data-state="saved"
        >
          <Check size={12} aria-hidden="true" />
          {savedNotice.message}
        </Text>
      ) : null}
    </>
  );

  const touchUpDays = normalizeTouchUpDays(data.settings.landingContent?.touchUpDays);

  const handleCompleteBooking = async (
    bookingId: string,
    clientName: string,
  ): Promise<boolean> => {
    if (completingBookingId === bookingId) return false;
    setCompletingBookingId(bookingId);
    setErrorMessage(null);

    try {
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId, status: 'completed' }),
      });
      if (!res.ok) {
        setErrorMessage(res.error || 'No se pudo marcar la cita como terminada.');
        return false;
      }
      invalidateAdminDomain('bookings', 'cash');
      savedNotice.show(`Cita de ${clientName} marcada como terminada`);
      await refresh();
      return true;
    } finally {
      setCompletingBookingId(null);
    }
  };

  const handleCheckoutCompleted = async () => {
    invalidateAdminDomain('bookings', 'cash', 'inventory');
    savedNotice.show('Cobro registrado correctamente');
    await refresh();
  };

  const handleScheduleRetouchFromCheckout = (
    booking: BookingWithRelations,
    options?: { recurring?: boolean },
  ) => {
    const prefill = buildRetouchPrefill(booking, data.settings, undefined, options);
    setCheckoutBookingId(null);
    router.push(
      agendaHref({
        new: true,
        date: prefill.startDate,
        staffId: prefill.staffId,
        serviceId: prefill.serviceId,
        clientName: prefill.clientName,
        clientPhone: prefill.clientPhone,
        clientInstagram: prefill.clientInstagram || undefined,
        recurring: prefill.isRecurring,
        recurrenceWeeks: prefill.recurrenceIntervalWeeks,
        recurrenceCount: prefill.recurrenceCount,
      }),
    );
  };

  return (
    <VStack gap={5} className="ad-dashboard">
      <PageHeader
        eyebrow={metrics.headerDateLabel}
        title="Resumen"
        subtitle={headline}
        meta={statusMeta}
        actions={
          <Selector
            label="Periodo del resumen"
            isLabelHidden
            size="sm"
            variant="secondary"
            value={period}
            options={[...DASHBOARD_PERIOD_OPTIONS]}
            onChange={(next) => {
              if (isMetricPeriod(next)) {
                setPeriod(next);
                setLastUrlPeriod(next);
                shallowReplaceUrl(
                  resumenHref({ period: next === '7d' ? undefined : next }),
                );
              }
            }}
          />
        }
      />

      {errorMessage ? (
        <Banner
          status="error"
          role="alert"
          title={errorMessage}
          isDismissable
          onDismiss={() => setErrorMessage(null)}
        />
      ) : null}

      <AdminPushPromptBanner />

      {role === 'owner' &&
      (!data.settings.onboardingCompleted ||
        (data.onboardingChecklist.totalCount > 0 &&
          data.onboardingChecklist.completedCount < data.onboardingChecklist.totalCount)) ? (
        <Banner
          collapsible={false}
          status="info"
          role="status"
          title={`Guía inicial pendiente (${data.onboardingChecklist.completedCount}/${data.onboardingChecklist.totalCount})`}
          description="Termina los pasos básicos de cobro, catálogo y horarios para recibir citas sin fricción."
          endContent={
            <Button
              label="Continuar guía"
              variant="secondary"
              size="sm"
              href={onboardingHref()}
            />
          }
        />
      ) : null}

      <DashboardKpiRow data={data} metrics={metrics} />

      <VStack className="ad-main ad-main-top" gap={4}>
        {role === 'specialist' ? (
          <SpecialistDayCard
            data={data}
            period={period}
            busyBookingId={completingBookingId}
            onCompleteBooking={handleCompleteBooking}
            onRefresh={async () => {
              invalidateAdminDomain('bookings', 'availability', 'cash');
              await refresh();
            }}
            onNotify={(message) => savedNotice.show(message)}
          />
        ) : (
          <DashboardAgendaCard
            data={data}
            metrics={metrics}
            confirmingBookingId={confirmingBookingId}
            remindingBookingId={remindingBookingId}
            onConfirmDeposit={handleConfirmDeposit}
            onSendReminder={handleSendReminder}
            onOpenCheckout={(bookingId) => setCheckoutBookingId(bookingId)}
          />
        )}
        <DashboardAttentionCard
          data={data}
          metrics={metrics}
          totalPendingCount={pendingCount}
          confirmingBookingId={confirmingBookingId}
          rejectingBookingId={rejectingBookingId}
          notifyingWaitlistId={notifyingWaitlistId}
          onConfirmDeposit={handleConfirmDeposit}
          onRejectDeposit={handleRejectDeposit}
          onNotifyWaitlist={handleNotifyWaitlist}
          onOpenCheckout={(bookingId) => setCheckoutBookingId(bookingId)}
        />
      </VStack>

      <DashboardRightColumn data={data} metrics={metrics} />

      {checkoutBooking ? (
        <CheckoutDrawerDialog
          key={checkoutBooking.id}
          booking={checkoutBooking}
          existingSplits={checkoutSplits}
          existingCashEntries={checkoutCashEntries}
          inventory={data.inventory}
          staff={data.staff}
          loyaltyProgram={data.loyaltyProgram}
          loyaltyStamps={data.loyaltyStamps}
          currency={data.settings.currency}
          touchUpDays={touchUpDays}
          onClose={() => setCheckoutBookingId(null)}
          onCompleted={handleCheckoutCompleted}
          onScheduleRetouch={handleScheduleRetouchFromCheckout}
        />
      ) : null}
    </VStack>
  );
}
