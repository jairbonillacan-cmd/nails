'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { VStack } from '@astryxdesign/core/VStack';
import { Text } from '@astryxdesign/core/Text';
import { Banner } from '@astryxdesign/core/Banner';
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
import { parseResumenParams, resumenHref } from '@/lib/admin-links';
import { humanizeError } from '@/lib/errors/humanize';
import {
  DASHBOARD_PERIOD_OPTIONS,
  isMetricPeriod,
} from '@/lib/metrics';
import {
  ADMIN_CACHE_KEYS,
  applyOptimisticBookingStatus,
  applyOptimisticBookingStatusToList,
  fetchAdminJson,
  getAdminCacheSnapshot,
  invalidateAdminDomain,
  mutateAdminCache,
  useAdminCachedQuery,
} from '@/lib/hooks/useAdminCache';
import { invalidateAgendaRangeCache } from '@/lib/hooks/useAgendaRangeBookings';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { roleCanAccess } from '@/lib/rbac';
import type { BookingWithRelations } from '@/lib/types';

export default function AdminOverviewPage() {
  const { data: providerData, refresh } = useAdminData();
  const searchParams = useSearchParams();
  const urlPeriod = parseResumenParams(searchParams).period ?? '7d';
  const [lastUrlPeriod, setLastUrlPeriod] = useState<DashboardPeriod>(urlPeriod);
  const [period, setPeriod] = useState<DashboardPeriod>(urlPeriod);
  const [confirmingBookingId, setConfirmingBookingId] = useState<string | null>(null);
  const [rejectingBookingId, setRejectingBookingId] = useState<string | null>(null);
  const [notifyingWaitlistId, setNotifyingWaitlistId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const savedNotice = useEphemeralMessage(3200);

  if (urlPeriod !== lastUrlPeriod) {
    setLastUrlPeriod(urlPeriod);
    setPeriod(urlPeriod);
  }

  const overviewQuery = useAdminCachedQuery<AdminOverviewPayload>(
    providerData ? ADMIN_CACHE_KEYS.overview : null,
    (signal) => fetchAdminJson<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, signal),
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

  if (!data || !metrics) return null;

  const firstName = data.session.user.fullName.trim().split(/\s+/)[0] ?? 'Equipo';
  const todayCount = data.kpis.todayBookingsCount;
  const canSeeWhatsApp = roleCanAccess(data.session.user.role, 'whatsapp');
  const hasWhatsAppQuotaAlert =
    (canSeeWhatsApp || roleCanAccess(data.session.user.role, 'integrations')) &&
    (data.whatsappUsage?.alertLevel === 'warning_80' ||
      data.whatsappUsage?.alertLevel === 'limit_100');
  const hasUnreadWhatsApp =
    canSeeWhatsApp && (data.whatsappInboxSummary?.unreadCount ?? 0) > 0;
  const hasFailedReminders =
    canSeeWhatsApp && (data.whatsappInboxSummary?.failedRemindersCount ?? 0) > 0;
  const pendingCount =
    metrics.totalAttentionCount +
    (hasWhatsAppQuotaAlert ? 1 : 0) +
    (hasUnreadWhatsApp ? 1 : 0) +
    (hasFailedReminders ? 1 : 0);

  const headline =
    todayCount > 0 && pendingCount > 0
      ? `${metrics.headerDateLabel} · ${todayCount} cita${todayCount === 1 ? '' : 's'} hoy y ${pendingCount} ${pendingCount === 1 ? 'pendiente' : 'pendientes'}`
      : todayCount > 0
        ? `${metrics.headerDateLabel} · ${todayCount} cita${todayCount === 1 ? '' : 's'} hoy, todo al día`
        : pendingCount > 0
          ? `${metrics.headerDateLabel} · Sin citas hoy · ${pendingCount} ${pendingCount === 1 ? 'pendiente' : 'pendientes'}`
          : `${metrics.headerDateLabel} · Sin citas hoy, todo al día`;

  const handleConfirmDeposit = async (bookingId: string, clientName: string): Promise<boolean> => {
    if (confirmingBookingId === bookingId) return false;
    setConfirmingBookingId(bookingId);
    setErrorMessage(null);

    const prevOverview =
      getAdminCacheSnapshot<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview) ?? data;
    const prevBookings = getAdminCacheSnapshot<{ bookings: BookingWithRelations[] }>(
      ADMIN_CACHE_KEYS.bookings,
    );

    mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, (current) =>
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
        mutateAdminCache<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overview, prevOverview);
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
      invalidateAgendaRangeCache();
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
      invalidateAgendaRangeCache();
      savedNotice.show(`Comprobante rechazado · Avisamos a ${clientName}`);
      void refresh();
      return true;
    } finally {
      setRejectingBookingId(null);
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

  return (
    <VStack gap={5} className="ad-dashboard">
      <PageHeader
        eyebrow={`${metrics.greetingLabel}, ${firstName}`}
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

      <DashboardKpiRow data={data} metrics={metrics} />

      <VStack className="ad-main ad-main-top" gap={4}>
        <DashboardAgendaCard
          data={data}
          metrics={metrics}
          confirmingBookingId={confirmingBookingId}
          onConfirmDeposit={handleConfirmDeposit}
        />
        <DashboardAttentionCard
          data={data}
          metrics={metrics}
          confirmingBookingId={confirmingBookingId}
          rejectingBookingId={rejectingBookingId}
          notifyingWaitlistId={notifyingWaitlistId}
          onConfirmDeposit={handleConfirmDeposit}
          onRejectDeposit={handleRejectDeposit}
          onNotifyWaitlist={handleNotifyWaitlist}
        />
      </VStack>

      <DashboardRightColumn data={data} metrics={metrics} />
    </VStack>
  );
}
