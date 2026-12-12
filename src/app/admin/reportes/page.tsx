'use client';

import { useCallback, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Selector } from '@astryxdesign/core/Selector';
import { Activity, RefreshCw } from 'lucide-react';
import { useAdminData } from '@/components/admin/AdminProvider';
import {
  DisclosureCard,
  EmptyStateCard,
  FilterPillBar,
  MetricGrid,
  PageHeader,
  PageSkeleton,
  SkeletonBlock,
  StatusTag,
  SurfaceCard,
  type MetricTileItem,
} from '@/components/ui';
import { AcquisitionChannelsCard } from '@/components/admin/reportes/AcquisitionChannelsCard';
import {
  buildConversionRescueSummary,
  ConversionRescuesCard,
} from '@/components/admin/reportes/ConversionRescuesCard';
import { DemandHeatmapCard } from '@/components/admin/reportes/DemandHeatmapCard';
import { ServiceProfitabilityCard } from '@/components/admin/reportes/ServiceProfitabilityCard';
import { SpecialistOccupancyCard } from '@/components/admin/reportes/SpecialistOccupancyCard';
import type { SiteSpeedResponse } from '@/components/admin/reportes/SiteSpeedCard';

const SiteSpeedCard = dynamic(
  () =>
    import('@/components/admin/reportes/SiteSpeedCard').then(
      (mod) => mod.SiteSpeedCard,
    ),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="10rem" radius={3} />,
  },
);
import {
  ajustesHref,
  cajaHref,
  fidelizacionHref,
  parseReportesParams,
  reportesHref,
} from '@/lib/admin-links';
import { formatCurrency, formatDateRangeDisplay } from '@/lib/format';
import { humanizeError } from '@/lib/errors/humanize';
import {
  REPORT_PERIOD_OPTIONS,
  formatMetricPeriodLabel,
  isMetricPeriod,
  type MetricPeriod,
} from '@/lib/metrics';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  useAdminCachedQuery,
} from '@/lib/hooks/useAdminCache';
import { roleCanAccess } from '@/lib/rbac';
import {
  formatFunnelFrictionLine,
  type ExecutiveReport,
  type ReportPeriod,
} from '@/lib/analytics/reports';

interface AdminReportsResponse extends ExecutiveReport {
  scope: 'studio' | 'specialist';
  scopeStaffId: string | null;
  scopeStaffName: string | null;
  currency: 'MXN' | 'USD';
  timezone: string;
  generatedAt: string;
}

export default function AdminReportsPage() {
  const { data, bookingEventSeq } = useAdminData();
  const searchParams = useSearchParams();
  const parsedParams = parseReportesParams(searchParams);
  const urlSignature = `${parsedParams.period ?? ''}|${parsedParams.staff ?? ''}`;
  const [appliedUrlSignature, setAppliedUrlSignature] = useState(urlSignature);
  const [period, setPeriod] = useState<ReportPeriod>(() => parsedParams.period ?? 'month');
  const [focusedStaffId, setFocusedStaffId] = useState<string | null>(
    () => parsedParams.staff ?? null,
  );
  const [reloadTick, setReloadTick] = useState(0);
  const [techHealthOpen, setTechHealthOpen] = useState(false);

  if (urlSignature !== appliedUrlSignature) {
    setAppliedUrlSignature(urlSignature);
    setPeriod(parsedParams.period ?? 'month');
    setFocusedStaffId(parsedParams.staff ?? null);
  }

  const handleChangePeriod = (nextPeriod: ReportPeriod) => {
    setPeriod(nextPeriod);
    shallowReplaceUrl(
      reportesHref({
        period: nextPeriod,
        ...(focusedStaffId ? { staff: focusedStaffId } : {}),
      }),
    );
  };

  const handleClearStaffFocus = () => {
    setFocusedStaffId(null);
    shallowReplaceUrl(reportesHref({ period }));
  };

  const reportUrl = ADMIN_CACHE_KEYS.reports(period);
  const fetchReport = useCallback(
    (signal: AbortSignal) => fetchAdminJson<AdminReportsResponse>(reportUrl, signal),
    [reportUrl],
  );

  const reportQuery = useAdminCachedQuery<AdminReportsResponse>(
    data ? reportUrl : null,
    fetchReport,
    {
      enabled: Boolean(data),
      staleTimeMs: 10_000,
      revalidateKey: `${bookingEventSeq}:${reloadTick}`,
    },
  );

  const canViewSiteSpeed =
    techHealthOpen && Boolean(data) && data?.session.user.role !== 'specialist';
  const fetchSiteSpeed = useCallback(
    (signal: AbortSignal) =>
      fetchAdminJson<SiteSpeedResponse>(ADMIN_CACHE_KEYS.reportsVitals, signal),
    [],
  );
  const siteSpeedQuery = useAdminCachedQuery<SiteSpeedResponse>(
    canViewSiteSpeed ? ADMIN_CACHE_KEYS.reportsVitals : null,
    fetchSiteSpeed,
    { enabled: canViewSiteSpeed, staleTimeMs: 60_000, revalidateKey: String(reloadTick) },
  );

  const report = reportQuery.data ?? null;
  const loading = reportQuery.isLoading || reportQuery.isValidating;
  const errorMsg = reportQuery.error
    ? humanizeError(reportQuery.error, 'No pudimos cargar los reportes.')
    : null;

  if (!data) {
    return <PageSkeleton kpiCount={6} withSplit ariaLabel="Cargando reportes" />;
  }

  const role = data.session.user.role;
  const isSpecialistScope =
    report?.scope === 'specialist' || role === 'specialist';
  const canViewCash = roleCanAccess(role, 'cash');
  const canViewLoyalty = roleCanAccess(role, 'loyalty');
  const canViewTeam = roleCanAccess(role, 'team');
  const canManageServices = roleCanAccess(role, 'services');
  const canManageSettings = roleCanAccess(role, 'settings');
  const cajaPeriod: MetricPeriod = isMetricPeriod(period)
    ? period
    : period === '30d'
      ? 'month'
      : 'all';
  const currency = report?.currency ?? data.settings.currency;
  const scopeSubtitle = isSpecialistScope
    ? `Tus citas y resultados${report?.scopeStaffName ? `, ${report.scopeStaffName}` : ''}.`
    : 'Cómo le va al salón.';

  const occupancyTotals = (report?.specialistOccupancy ?? []).reduce(
    (acc, row) => ({
      booked: acc.booked + row.bookedMinutes,
      available: acc.available + row.availableMinutes,
    }),
    { booked: 0, available: 0 },
  );
  const occupancyPercent =
    occupancyTotals.available > 0
      ? Math.min(100, Math.round((occupancyTotals.booked / occupancyTotals.available) * 100))
      : 0;

  const kpiCards: MetricTileItem[] = report
    ? [
        {
          id: 'revenue',
          label: 'Ingresos cobrados',
          value: formatCurrency(report.cashSummary.collectedCents, currency),
          sub: `${report.cashSummary.ticketCount} cobro${report.cashSummary.ticketCount === 1 ? '' : 's'} · ${report.summary.completedCount} completada${report.summary.completedCount === 1 ? '' : 's'}`,
          tone: 'default',
        },
        {
          id: 'avg-ticket',
          label: 'Gasto promedio por visita',
          value:
            report.cashSummary.averageTicketCents > 0
              ? formatCurrency(report.cashSummary.averageTicketCents, currency)
              : '—',
          sub: 'Por cobro registrado',
          tone: 'default',
        },
        {
          id: 'occupancy',
          label: isSpecialistScope ? 'Tu ocupación' : 'Ocupación del equipo',
          value: `${occupancyPercent}%`,
          sub: `${Math.round(occupancyTotals.booked / 60)} h de ${Math.round(occupancyTotals.available / 60)} h disponibles`,
          tone: 'default',
        },
        {
          id: 'noshow-rate',
          label: 'No llegaron',
          value: `${report.summary.noShowRatePercent}%`,
          sub: `${report.summary.noShowCount} de ${report.summary.completedCount + report.summary.noShowCount + report.summary.canceledCount} cerradas`,
          tone: report.summary.noShowRatePercent >= 15 ? 'warning' : 'default',
        },
        {
          id: 'cancel-rate',
          label: 'Cancelaciones',
          value: `${report.summary.cancellationRatePercent}%`,
          sub: `${report.summary.canceledCount} cancelada${report.summary.canceledCount === 1 ? '' : 's'}`,
          tone: report.summary.cancellationRatePercent >= 20 ? 'warning' : 'default',
        },
        {
          id: 'rating-tips',
          label: 'Calificación y propinas',
          value:
            report.summary.averageRating !== null
              ? `${report.summary.averageRating.toFixed(1)} ★`
              : '—',
          sub: `${report.summary.reviewsCount} reseña${report.summary.reviewsCount === 1 ? '' : 's'} · ${formatCurrency(report.cashSummary.tipsCents, currency)} en propinas`,
          tone: 'default',
        },
      ]
    : [];

  return (
    <VStack gap={6} className="ad-page">
      <PageHeader
        eyebrow={
          report
            ? formatDateRangeDisplay(report.rangeStartDate, report.rangeEndDate)
            : formatMetricPeriodLabel(period)
        }
        meta={
          isSpecialistScope ? <StatusTag tone="accent" label="Vista individual" /> : undefined
        }
        title="Reportes"
        subtitle={scopeSubtitle}
        actions={
          <>
            <VStack className="ad-agenda-default-mobile" width="100%" gap={0}>
              <Selector
                label="Período del reporte"
                isLabelHidden
                size="md"
                width="100%"
                value={period}
                options={REPORT_PERIOD_OPTIONS.map((opt) => ({
                  value: opt.value,
                  label: opt.label,
                }))}
                onChange={(next) => {
                  const matched = REPORT_PERIOD_OPTIONS.find((opt) => opt.value === next);
                  if (matched) {
                    handleChangePeriod(matched.value);
                  }
                }}
              />
            </VStack>
            <VStack className="ad-agenda-default-desktop" gap={0}>
              <FilterPillBar
                ariaLabel="Período del reporte"
                mode="segmented"
                size="md"
                value={period}
                options={REPORT_PERIOD_OPTIONS}
                onChange={handleChangePeriod}
              />
            </VStack>
          </>
        }
      />

      {errorMsg ? (
        <Banner
          status="error"
          role="alert"
          collapsible={false}
          title={errorMsg}
          endContent={
            <Button
              label="Reintentar"
              variant="secondary"
              size="md"
              icon={<RefreshCw size={14} aria-hidden="true" />}
              onClick={() => setReloadTick((prev) => prev + 1)}
            />
          }
        />
      ) : null}

      {loading && !report ? (
        <PageSkeleton kpiCount={6} withSplit withHeader={false} ariaLabel="Cargando reportes" />
      ) : report ? (
        <VStack gap={5} aria-busy={loading}>
          <MetricGrid
            ariaLabel="Indicadores clave del período"
            items={kpiCards}
            cols={3}
            footerLink={
              canViewCash || (canViewLoyalty && !isSpecialistScope) ? (
                <HStack gap={2} wrap="wrap" align="center">
                  {canViewCash ? (
                    <Button
                      label="Ver ingresos en Caja"
                      variant="secondary"
                      size="sm"
                      href={cajaHref({ tab: 'resumen', period: cajaPeriod })}
                    />
                  ) : null}
                  {canViewLoyalty && !isSpecialistScope ? (
                    <Button
                      label="Ver campañas en Fidelización"
                      variant="ghost"
                      size="sm"
                      href={fidelizacionHref({ tab: 'campanas' })}
                    />
                  ) : null}
                </HStack>
              ) : undefined
            }
          />

          <SpecialistOccupancyCard
            rows={report.specialistOccupancy}
            currency={currency}
            isSpecialistScope={isSpecialistScope}
            focusedStaffId={isSpecialistScope ? null : focusedStaffId}
            onClearStaffFocus={handleClearStaffFocus}
            canViewTeam={canViewTeam}
          />

          <section
            aria-label="Días con más citas y servicios más rentables"
            className="ad-split ad-split-table"
          >
            <DemandHeatmapCard
              heatmap={report.heatmap}
              canManageLoyalty={canViewLoyalty && !isSpecialistScope}
            />
            <ServiceProfitabilityCard
              rows={report.serviceProfitability}
              currency={currency}
              canManageServices={canManageServices}
            />
          </section>

          {!isSpecialistScope ? (
            <SurfaceCard
              id="reports-funnel-heading"
              title="Cómo reservan tus clientas"
              subtitle="De quienes abren tu página, cuántas llegan a apartar su cita."
              badge={
                <StatusTag
                  tone={report.funnel.overallConversionPercent >= 25 ? 'success' : 'accent'}
                  label={`${report.funnel.overallConversionPercent}% terminan su cita`}
                  hasTabularNumbers
                />
              }
            >
              {report.funnel.totalSessions === 0 ? (
                <VStack className="ad-empty" gap={2}>
                  <EmptyStateCard
                    framed={false}
                    isCompact
                    title="Aún nadie ha abierto tu página en estas fechas"
                    description="Cuando tus clientas entren a reservar, aquí verás en qué paso se quedan y cuántas apartan."
                  />
                </VStack>
              ) : (
                <VStack as="ul" className="ad-row-list" gap={0}>
                  {report.funnel.stages.map((stage, idx) => (
                    <VStack
                      as="li"
                      key={stage.eventType}
                      className="ad-rank-row"
                      gap={1.5}
                    >
                      <HStack justify="between" align="center" gap={2} wrap="wrap">
                        <HStack gap={2} align="center" wrap="wrap">
                          <Text weight="semibold" size="sm">
                            {stage.label}
                          </Text>
                          {stage.eventType === report.funnel.biggestDropEventType ? (
                            <StatusTag tone="warning" label="Aquí se van más" />
                          ) : null}
                        </HStack>
                        <Text
                          type="supporting"
                          color="secondary"
                          weight="semibold"
                          hasTabularNumbers
                        >
                          {stage.sessionsCount}{' '}
                          {stage.sessionsCount === 1 ? 'persona' : 'personas'}
                          {idx > 0 ? ` · ${stage.stepConversionPercent}% siguió` : ''}
                        </Text>
                      </HStack>
                      <VStack className="ad-bar-track" aria-hidden="true">
                        <VStack
                          className="ad-bar-fill"
                          data-tone={stage.eventType === 'booking_confirmed' ? 'success' : 'accent'}
                          style={{ width: `${Math.max(stage.sessionsCount > 0 ? 6 : 0, stage.shareOfTopPercent)}%` }}
                        />
                      </VStack>
                    </VStack>
                  ))}
                  <VStack as="li" className="ad-rank-row" gap={1.5}>
                    <HStack justify="between" align="center" gap={2} wrap="wrap">
                      <Text type="supporting" color="secondary" hasTabularNumbers>
                        {formatFunnelFrictionLine(report.funnel)}
                      </Text>
                      {report.funnel.biggestDropEventType && canManageSettings ? (
                        <Button
                          label="Ajustar reglas de reserva"
                          variant="ghost"
                          size="sm"
                          href={ajustesHref({ tab: 'politicas' })}
                        />
                      ) : null}
                    </HStack>
                  </VStack>
                </VStack>
              )}
            </SurfaceCard>
          ) : null}

          {!isSpecialistScope ? (
            <ConversionRescuesCard
              summary={buildConversionRescueSummary({
                waitlist: data.waitlist,
                bookings: data.bookings,
                notifications: data.notifications,
                speiRescueSentCountOverride:
                  data.notificationDeliverySummary?.speiRescueSentCount ?? null,
                occupancy: report.specialistOccupancy,
                acquisitionChannels: report.acquisitionChannels,
              })}
              currency={currency}
              canViewCash={canViewCash}
              canViewLoyalty={canViewLoyalty}
            />
          ) : null}

          {!isSpecialistScope ? (
            <AcquisitionChannelsCard
              rows={report.acquisitionChannels}
              currency={currency}
            />
          ) : null}

          {!isSpecialistScope ? (
            (() => {
              const sentCount =
                data.notificationDeliverySummary?.sentCount ??
                data.notifications.filter((n) => n.status === 'sent').length;
              const failedCount =
                (data.notificationDeliverySummary?.failedCount ??
                  data.notifications.filter((n) => n.status === 'failed').length) +
                (data.whatsappInboxSummary?.failedCount ?? 0);
              const pendingCount =
                data.notificationDeliverySummary?.pendingCount ??
                data.notifications.filter((n) => n.status === 'pending').length;
              return (
                <DisclosureCard
                  isOpen={techHealthOpen}
                  onOpenChange={setTechHealthOpen}
                  trigger={
                    <HStack justify="between" align="center" gap={3} wrap="wrap" width="100%">
                      <HStack gap={2} align="center">
                        <Activity size={15} aria-hidden="true" />
                        <Text weight="semibold" size="sm">
                          Salud técnica del sitio y envíos
                        </Text>
                      </HStack>
                      <StatusTag
                        size="sm"
                        tone={failedCount > 0 ? 'warning' : 'success'}
                        label={
                          failedCount > 0
                            ? `${failedCount} aviso${failedCount === 1 ? '' : 's'} por revisar`
                            : `${sentCount} envíos sin fallos`
                        }
                        hasTabularNumbers
                      />
                    </HStack>
                  }
                >
                  {techHealthOpen ? (
                    <VStack paddingBlockStart={3}>
                      <SiteSpeedCard
                        summary={siteSpeedQuery.data ?? null}
                        deliveryHealth={{
                          sentCount,
                          failedCount,
                          pendingCount,
                          whatsappQuotaUsed: data.whatsappUsage?.sentCount ?? 0,
                          whatsappQuotaLimit:
                            data.whatsappUsage?.quotaLimit ??
                            data.settings.whatsappMonthlyQuota ??
                            500,
                        }}
                        isLoading={siteSpeedQuery.isLoading}
                        errorMessage={
                          siteSpeedQuery.error
                            ? humanizeError(
                                siteSpeedQuery.error,
                                'No pudimos cargar la velocidad de tu página.',
                              )
                            : null
                        }
                        onRetry={() => setReloadTick((prev) => prev + 1)}
                      />
                    </VStack>
                  ) : null}
                </DisclosureCard>
              );
            })()
          ) : null}

          <SurfaceCard
            id="reports-cancellations-heading"
            title="Motivos de cancelación"
            subtitle="Razones más frecuentes por las que se cancelan citas"
            badge={
              <StatusTag
                tone={report.summary.canceledCount > 0 ? 'warning' : 'success'}
                label={`${report.summary.canceledCount} cancelada${report.summary.canceledCount === 1 ? '' : 's'}`}
                hasTabularNumbers
              />
            }
          >
            {report.cancellationReasons.length === 0 ? (
              <VStack className="ad-empty" gap={2}>
                <EmptyStateCard
                  framed={false}
                  isCompact
                  title="Sin cancelaciones en este período"
                  description="No hubo citas canceladas en estas fechas."
                />
              </VStack>
            ) : (
              <VStack as="ul" className="ad-row-list" gap={0}>
                {report.cancellationReasons.map((item) => (
                  <VStack
                    as="li"
                    key={item.reason}
                    className="ad-rank-row"
                    gap={1.5}
                  >
                    <HStack justify="between" align="center" gap={2} wrap="wrap">
                      <Text weight="semibold" size="sm">
                        {item.reason}
                      </Text>
                      <Text
                        type="supporting"
                        color="secondary"
                        weight="semibold"
                        hasTabularNumbers
                      >
                        {item.count} ({item.sharePercent}%)
                      </Text>
                    </HStack>
                    <VStack className="ad-bar-track" aria-hidden="true">
                      <VStack
                        className="ad-bar-fill"
                        data-tone="warning"
                        style={{ width: `${Math.max(6, item.sharePercent)}%` }}
                      />
                    </VStack>
                  </VStack>
                ))}
              </VStack>
            )}
          </SurfaceCard>
        </VStack>
      ) : null}
    </VStack>
  );
}
