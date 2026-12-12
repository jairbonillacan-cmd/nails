'use client';

import NextLink from 'next/link';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { cajaHref, clientasHref, fidelizacionHref } from '@/lib/admin-links';
import { formatCurrency } from '@/lib/format';
import { roleCanAccess } from '@/lib/rbac';
import { SurfaceCard } from '@/components/ui';
import type { AdminOverviewPayload } from '../AdminProvider';
import type { DashboardMetrics } from './dashboardMetrics';
import { DashboardShareCard } from './DashboardShareCard';

interface DashboardRightColumnProps {
  data: AdminOverviewPayload;
  metrics: DashboardMetrics;
}

export function DashboardRightColumn({ data, metrics }: DashboardRightColumnProps) {
  const { settings, nearRewardClients } = data;
  const role = data.session.user.role;
  const currency = settings.currency;
  const canCash = roleCanAccess(role, 'cash');
  const canClients = roleCanAccess(role, 'clients');
  const canLoyalty = roleCanAccess(role, 'loyalty');
  const showLoyaltyCard = canClients || canLoyalty;

  const maxDailyRevenue = Math.max(
    1,
    ...metrics.dailySeries.map((point) => point.revenueCents),
  );

  const cashRows = [
    {
      label: 'Efectivo',
      value: formatCurrency(metrics.cash.cashIncomeCents, currency),
    },
    {
      label: 'Tarjeta y transferencia',
      value: formatCurrency(metrics.cash.digitalIncomeCents, currency),
    },
    {
      label: role === 'specialist' ? 'Tus comisiones' : 'Comisiones del equipo',
      value:
        metrics.cash.commissionsCents > 0
          ? `−${formatCurrency(metrics.cash.commissionsCents, currency)}`
          : formatCurrency(0, currency),
    },
    {
      label: role === 'specialist' ? 'Tus propinas' : 'Propinas para el equipo',
      value: formatCurrency(metrics.cash.tipsCents, currency),
    },
  ];

  const visibleCardsCount = (canCash ? 1 : 0) + (showLoyaltyCard ? 1 : 0) + 1;

  return (
    <VStack
      className={visibleCardsCount === 3 ? 'ad-dash-bottom' : 'ad-dash-bottom ad-dash-bottom-two'}
      gap={4}
    >
      {canCash ? (
        <SurfaceCard
          id="ad-caja"
          title="Caja y cobros"
          subtitle={
            metrics.periodMetrics.period === 'today'
              ? metrics.cash.hasTodayEntries
                ? 'Movimientos de hoy'
                : 'Sin movimientos registrados hoy'
              : metrics.cash.hasPeriodEntries
                ? `Movimientos · ${metrics.periodMetrics.periodLabel}`
                : `Sin movimientos · ${metrics.periodMetrics.periodLabel}`
          }
          headingLevel={3}
          padded
          className="ad-card"
          actions={
            <NextLink
              href={cajaHref({ period: metrics.periodMetrics.period })}
              className="ad-inline-link"
            >
              Ir a Caja ›
            </NextLink>
          }
        >
          <VStack gap={4} className="ad-card-grow">
            <VStack className="ad-dash-stat-pair" gap={0}>
              <VStack gap={0.5} className="ad-dash-stat-box">
                <Text type="supporting" color="secondary">
                  {metrics.periodMetrics.period === 'today'
                    ? 'Neto de hoy'
                    : `Neto · ${metrics.periodMetrics.periodLabel}`}
                </Text>
                <Text className="ad-sub-figure fx-tabular" hasTabularNumbers>
                  {formatCurrency(metrics.cash.periodNetCashCents, currency)}
                </Text>
              </VStack>
              <VStack gap={0.5} className="ad-dash-stat-box">
                <Text type="supporting" color="secondary">
                  {metrics.periodMetrics.period === 'today'
                    ? 'Gastos de hoy'
                    : `Gastos · ${metrics.periodMetrics.periodLabel}`}
                </Text>
                <Text className="ad-sub-figure fx-tabular" hasTabularNumbers>
                  {formatCurrency(metrics.cash.expensesCents, currency)}
                </Text>
              </VStack>
            </VStack>

            <VStack gap={1.5}>
              <Text type="supporting" color="secondary" className="ad-sub-kicker">
                {metrics.periodMetrics.period === '7d'
                  ? 'Ingresos por día (últimos 7 días)'
                  : 'Ritmo diario (últimos 7 días)'}
              </Text>
              <VStack gap={1.5}>
                {metrics.dailySeries.map((day) => {
                  const amount = formatCurrency(day.revenueCents, currency);
                  const tone = day.isToday ? 'primary' : 'secondary';
                  const weight = day.isToday ? 'semibold' : 'normal';
                  return (
                    <HStack key={day.dateKey} gap={2} align="center">
                      <Text type="supporting" color={tone} weight={weight} style={{ width: '2.75rem' }}>
                        {day.shortLabel}
                      </Text>
                      <VStack style={{ flex: '1 1 0%', minWidth: 0 }}>
                        <ProgressBar
                          label={`${day.shortLabel}: ${amount}`}
                          isLabelHidden
                          value={day.revenueCents}
                          max={maxDailyRevenue}
                          variant={day.isToday ? 'accent' : 'neutral'}
                        />
                      </VStack>
                      <Text
                        type="supporting"
                        color={tone}
                        weight={weight}
                        hasTabularNumbers
                        style={{ width: '4.5rem', textAlign: 'end' }}
                      >
                        {amount}
                      </Text>
                    </HStack>
                  );
                })}
              </VStack>
            </VStack>

            <VStack gap={0} className="ad-kv-list">
              {cashRows.map((row) => (
                <HStack key={row.label} justify="between" align="center" gap={2} className="ad-kv-row">
                  <Text color="secondary" size="sm">
                    {row.label}
                  </Text>
                  <Text weight="semibold" size="sm" hasTabularNumbers>
                    {row.value}
                  </Text>
                </HStack>
              ))}
            </VStack>
          </VStack>
        </SurfaceCard>
      ) : null}

      {showLoyaltyCard ? (
        <SurfaceCard
          id="ad-loy"
          title="Cerca de su premio"
          subtitle="Clientas a pocos sellos de canjear"
          headingLevel={3}
          padded
          className="ad-card ad-card-natural"
          footer={
            canLoyalty ? (
              <NextLink href={fidelizacionHref({ tab: 'sellos' })} className="ad-inline-link">
                Ver sellos ›
              </NextLink>
            ) : canClients ? (
              <NextLink href={clientasHref({ filter: 'near_reward' })} className="ad-inline-link">
                Ver clientas ›
              </NextLink>
            ) : undefined
          }
        >
          <VStack gap={0} className={nearRewardClients.length === 0 ? 'ad-card-empty-center' : 'ad-card-grow ad-loyalty-list'}>
            {nearRewardClients.length === 0 ? (
              <Text type="supporting" color="secondary">
                Aparecerán aquí cuando acumulen sellos cerca de su premio
              </Text>
            ) : (
              nearRewardClients.slice(0, 4).map((client) => {
                const required = Math.max(1, client.summary.stampsRequired);
                const pct = Math.min(100, Math.round((client.summary.currentStamps / required) * 100));
                const content = (
                  <VStack gap={1.5} className="ad-loyalty-item">
                    <HStack justify="between" align="center" gap={2}>
                      <Text weight="semibold" size="sm" maxLines={2}>
                        {client.fullName}
                      </Text>
                      <Text type="supporting" color="accent" weight="semibold" hasTabularNumbers>
                        {client.summary.currentStamps}/{required}
                      </Text>
                    </HStack>
                    <VStack className="ad-thin-track">
                      <Text
                        className="ad-thin-fill"
                        data-accent="true"
                        style={{ width: `${pct}%` }}
                        aria-hidden="true"
                      >
                        {'\u200B'}
                      </Text>
                    </VStack>
                    <Text type="supporting" color="secondary" maxLines={2}>
                      {client.summary.rewardLabel}
                    </Text>
                  </VStack>
                );

                if (canClients) {
                  return (
                    <NextLink
                      key={client.clientId}
                      href={clientasHref({ clientId: client.clientId, q: client.phoneE164 })}
                      className="ad-loyalty-link"
                    >
                      {content}
                    </NextLink>
                  );
                }

                return (
                  <VStack key={client.clientId} gap={0} className="ad-loyalty-row">
                    {content}
                  </VStack>
                );
              })
            )}
          </VStack>
        </SurfaceCard>
      ) : null}

      <DashboardShareCard
        salonName={settings.name}
        instagramHandle={settings.instagramHandle}
        appUrl={data.integration.appUrl}
        canCustomizeBrand={roleCanAccess(role, 'brand')}
      />
    </VStack>
  );
}
