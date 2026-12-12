'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Link } from '@astryxdesign/core/Link';
import { Table, proportional } from '@astryxdesign/core/Table';
import { Token } from '@astryxdesign/core/Token';
import { Banknote, Pencil } from 'lucide-react';
import { agendaHref, equipoHref } from '@/lib/admin-links';
import { formatCurrency } from '@/lib/format';
import { ADMIN_MOBILE_MEDIA_QUERY, useIsNarrowScreen } from '@/lib/hooks/useIsNarrowScreen';
import {
  EmptyStateCard,
  FilterPillBar,
  NarrowCards,
  RowCard,
  RowCardCell,
  RowCardFooter,
  RowCardGrid,
  StatusTag,
  SurfaceCard,
  WideRows,
} from '@/components/ui';
import { CAJA_PERIOD_OPTIONS, type CajaPeriod } from './cajaMetrics';
import {
  splitMethodTokenColor,
  type CommissionStaffRow,
  type MethodSummaryRow,
} from './cajaTypes';

interface CajaCommissionsTabProps {
  commissionsByStaff: readonly CommissionStaffRow[];
  splitSummaryByMethod: readonly MethodSummaryRow[];
  currency: 'MXN' | 'USD';
  commissionPeriod: CajaPeriod;
  periodLabel: string;
  canManageCommissions: boolean;
  canViewTeam?: boolean;
  isSpecialistView?: boolean;
  focusedStaffId?: string | null;
  onClearStaffFocus?: () => void;
  onChangeCommissionPeriod: (period: CajaPeriod) => void;
  onEditCommissionRate: (row: CommissionStaffRow) => void;
  onRegisterPayout: (row: CommissionStaffRow) => void;
}

export function CajaCommissionsTab({
  commissionsByStaff,
  splitSummaryByMethod,
  currency,
  commissionPeriod,
  periodLabel,
  canManageCommissions,
  canViewTeam = false,
  isSpecialistView = false,
  focusedStaffId = null,
  onClearStaffFocus,
  onChangeCommissionPeriod,
  onEditCommissionRate,
  onRegisterPayout,
}: CajaCommissionsTabProps) {
  const isNarrow = useIsNarrowScreen(ADMIN_MOBILE_MEDIA_QUERY);
  const focusedRow =
    !isSpecialistView && focusedStaffId
      ? (commissionsByStaff.find((row) => row.id === focusedStaffId) ?? null)
      : null;
  const displayedCommissions = focusedRow ? [focusedRow] : commissionsByStaff;
  const totalPayoutCents = displayedCommissions.reduce(
    (sum, row) => sum + row.totalPayout,
    0,
  );
  const showAdminActions = canManageCommissions && !isSpecialistView;
  const periodOptions = CAJA_PERIOD_OPTIONS.filter(
    (option) => option.value !== 'custom' || commissionPeriod === 'custom',
  );

  return (
    <VStack gap={4}>
      <SurfaceCard
        title={
          isSpecialistView
            ? `Tus comisiones y propinas · ${periodLabel}`
            : focusedRow
              ? `Comisiones de ${focusedRow.name} · ${periodLabel}`
              : `Comisiones y propinas · ${periodLabel}`
        }
        subtitle={
          isSpecialistView
            ? 'Desglose de tus servicios cobrados, comisión estimada y propinas del periodo.'
            : 'Ajusta porcentajes al instante y registra el pago de comisiones en un clic.'
        }
        count={displayedCommissions.length}
        badge={
          displayedCommissions.length > 0 ? (
            <StatusTag
              tone="accent"
              hasTabularNumbers
              label={`Total: ${formatCurrency(totalPayoutCents, currency)}`}
            />
          ) : undefined
        }
        actions={
          <HStack gap={2} align="center" wrap="wrap">
            {focusedRow && onClearStaffFocus ? (
              <Button
                type="button"
                label="Ver todo el equipo"
                variant="secondary"
                size="sm"
                onClick={onClearStaffFocus}
              />
            ) : null}
            <FilterPillBar
              ariaLabel="Periodo de comisiones"
              mode={isNarrow ? 'pills' : 'segmented'}
              size="sm"
              value={commissionPeriod}
              options={periodOptions}
              onChange={onChangeCommissionPeriod}
            />
          </HStack>
        }
      >
        {displayedCommissions.length === 0 ? (
          <VStack padding={4}>
            <EmptyStateCard
              framed={false}
              isCompact
              title="Sin movimientos para calcular"
              description={
                isSpecialistView
                  ? 'Cuando se cobren tus citas verás aquí tus comisiones y propinas'
                  : 'Cuando cobres citas verás aquí el desglose de comisión y propinas de cada profesional'
              }
              actions={
                <Button label="Ir a agenda" variant="secondary" size="sm" href="/admin/citas" />
              }
            />
          </VStack>
        ) : (
          <>
            <WideRows>
              <Table
                idKey="id"
                hasHover
                data={[...displayedCommissions]}
                columns={[
                  {
                    key: 'name',
                    header: 'Profesional',
                    width: proportional(1.2, { minWidth: 88 }),
                    renderCell: (row) => (
                      <HStack gap={1.5} align="center" wrap="wrap">
                        <Link href={agendaHref({ staff: row.id })} weight="semibold">
                          {row.name}
                        </Link>
                        {canViewTeam && !isSpecialistView ? (
                          <Link href={equipoHref({ staffId: row.id })} type="supporting">
                            Equipo
                          </Link>
                        ) : null}
                      </HStack>
                    ),
                  },
                  {
                    key: 'percent',
                    header: '%',
                    width: proportional(0.9, { minWidth: 74 }),
                    renderCell: (row) => (
                      <StatusTag tone="neutral" hasTabularNumbers label={`${row.percent}%`} />
                    ),
                  },
                  {
                    key: 'servicesCount',
                    header: 'Cobros',
                    width: proportional(0.9, { minWidth: 76 }),
                    renderCell: (row) => <Text hasTabularNumbers>{row.servicesCount}</Text>,
                  },
                  {
                    key: 'sales',
                    header: 'Ventas',
                    align: 'end',
                    width: proportional(1.0, { minWidth: 72 }),
                    renderCell: (row) => (
                      <Text hasTabularNumbers>{formatCurrency(row.sales, currency)}</Text>
                    ),
                  },
                  {
                    key: 'commission',
                    header: 'Comisión',
                    align: 'end',
                    width: proportional(1.05, { minWidth: 75 }),
                    renderCell: (row) => (
                      <Text hasTabularNumbers>{formatCurrency(row.commission, currency)}</Text>
                    ),
                  },
                  {
                    key: 'tips',
                    header: 'Propinas',
                    align: 'end',
                    width: proportional(1.55, { minWidth: 118 }),
                    renderCell: (row) => (
                      <VStack gap={0} align="end">
                        <Text hasTabularNumbers>{formatCurrency(row.tips, currency)}</Text>
                        {row.splitTipsCount > 0 ? (
                          <Text type="supporting" color="secondary" hasTabularNumbers>
                            {row.splitTipsCount}{' '}
                            {row.splitTipsCount === 1 ? 'combinado' : 'combinados'} ·{' '}
                            {formatCurrency(row.splitTipsCents, currency)}
                          </Text>
                        ) : null}
                      </VStack>
                    ),
                  },
                  {
                    key: 'totalPayout',
                    header: 'Total',
                    align: 'end',
                    width: proportional(1.05, { minWidth: 75 }),
                    renderCell: (row) => (
                      <Text weight="bold" hasTabularNumbers>
                        {formatCurrency(row.totalPayout, currency)}
                      </Text>
                    ),
                  },
                  ...(showAdminActions
                    ? [
                        {
                          key: 'id' as const,
                          header: 'Acciones',
                          align: 'end' as const,
                          width: proportional(2.6, { minWidth: 196 }),
                          renderCell: (row: CommissionStaffRow) => (
                            <HStack
                              gap={1.5}
                              align="center"
                              justify="end"
                              className="ad-caja-row-actions"
                            >
                              <Button
                                type="button"
                                label="Editar %"
                                variant="ghost"
                                size="sm"
                                className="ad-caja-row-btn"
                                icon={<Pencil size={13} aria-hidden="true" />}
                                onClick={() => onEditCommissionRate(row)}
                              />
                              {row.totalPayout > 0 ? (
                                <Button
                                  type="button"
                                  label="Registrar pago"
                                  variant="secondary"
                                  size="sm"
                                  className="ad-caja-row-btn"
                                  icon={<Banknote size={13} aria-hidden="true" />}
                                  onClick={() => onRegisterPayout(row)}
                                />
                              ) : null}
                            </HStack>
                          ),
                        },
                      ]
                    : []),
                ]}
              />
            </WideRows>

            <NarrowCards>
              {displayedCommissions.map((row) => (
                <RowCard key={row.id} gap={3}>
                  <HStack justify="between" align="center" gap={2} wrap="wrap">
                    <VStack gap={0}>
                      <Text weight="semibold">{row.name}</Text>
                      <Text type="supporting" color="secondary" hasTabularNumbers>
                        {row.servicesCount} {row.servicesCount === 1 ? 'cobro' : 'cobros'}
                      </Text>
                    </VStack>
                    <StatusTag tone="neutral" hasTabularNumbers label={`${row.percent}%`} />
                  </HStack>

                  <RowCardGrid>
                    <RowCardCell>
                      <Text type="supporting" color="secondary">
                        Ventas
                      </Text>
                      <Text weight="semibold" hasTabularNumbers>
                        {formatCurrency(row.sales, currency)}
                      </Text>
                    </RowCardCell>
                    <RowCardCell>
                      <Text type="supporting" color="secondary">
                        Comisión
                      </Text>
                      <Text weight="semibold" hasTabularNumbers>
                        {formatCurrency(row.commission, currency)}
                      </Text>
                    </RowCardCell>
                    <RowCardCell>
                      <Text type="supporting" color="secondary">
                        Propinas
                      </Text>
                      <Text weight="semibold" hasTabularNumbers>
                        {formatCurrency(row.tips, currency)}
                      </Text>
                      {row.splitTipsCount > 0 ? (
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {row.splitTipsCount}{' '}
                          {row.splitTipsCount === 1 ? 'combinado' : 'combinados'} ·{' '}
                          {formatCurrency(row.splitTipsCents, currency)}
                        </Text>
                      ) : null}
                    </RowCardCell>
                    <RowCardCell>
                      <Text type="supporting" color="secondary">
                        Total a entregar
                      </Text>
                      <Text weight="bold" hasTabularNumbers>
                        {formatCurrency(row.totalPayout, currency)}
                      </Text>
                    </RowCardCell>
                  </RowCardGrid>

                  {showAdminActions ? (
                    <RowCardFooter>
                    <HStack gap={2} wrap="wrap">
                      <Button
                        type="button"
                        label="Editar %"
                        variant="secondary"
                        size="sm"
                        className="ad-caja-touch-btn rb-grow"
                        icon={<Pencil size={14} aria-hidden="true" />}
                        onClick={() => onEditCommissionRate(row)}
                      />
                      {row.totalPayout > 0 ? (
                        <Button
                          type="button"
                          label="Registrar pago"
                          variant="secondary"
                          size="sm"
                          className="ad-caja-touch-btn rb-grow"
                          icon={<Banknote size={14} aria-hidden="true" />}
                          onClick={() => onRegisterPayout(row)}
                        />
                      ) : null}
                    </HStack>
                    </RowCardFooter>
                  ) : null}
                </RowCard>
              ))}
            </NarrowCards>
          </>
        )}
      </SurfaceCard>

      {splitSummaryByMethod.length > 0 ? (
        <SurfaceCard
          title="Propinas y cobros por forma de pago"
          subtitle="Totales recibidos en pagos combinados y propinas registradas"
          headingLevel={3}
          padded
        >
          <Grid columns={{ minWidth: 160, max: 5 }} gap={3}>
            {splitSummaryByMethod.map((item) => (
              <VStack key={item.method} className="ad-subpanel" gap={1}>
                <Token
                  size="sm"
                  color={splitMethodTokenColor(item.method)}
                  label={item.label}
                />
                <Text className="lk-serif ad-h3 fx-tabular" hasTabularNumbers>
                  {formatCurrency(item.amountCents, currency)}
                </Text>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  Propinas: {formatCurrency(item.tipCents, currency)}
                </Text>
              </VStack>
            ))}
          </Grid>
        </SurfaceCard>
      ) : null}
    </VStack>
  );
}
