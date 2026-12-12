'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Table, proportional } from '@astryxdesign/core/Table';
import {
  EmptyStateCard,
  NarrowCards,
  RowCard,
  RowCardCell,
  RowCardFooter,
  RowCardGrid,
  StatusTag,
  SurfaceCard,
  WideRows,
} from '@/components/ui';
import {
  agendaHref,
  equipoHref,
  horariosHref,
} from '@/lib/admin-links';
import { formatCurrency } from '@/lib/format';
import type { SpecialistOccupancyRow } from '@/lib/analytics/reports';

function formatOccupancyHours(minutes: number): string {
  if (minutes <= 0) return '0 h';
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  const formatted = Number.isInteger(hours) ? String(hours) : hours.toFixed(1).replace(/\.0$/, '');
  return `${formatted} h`;
}

interface SpecialistOccupancyCardProps {
  rows: SpecialistOccupancyRow[];
  currency: 'MXN' | 'USD';
  isSpecialistScope: boolean;
  focusedStaffId?: string | null;
  onClearStaffFocus?: () => void;
  canViewTeam?: boolean;
}

export function SpecialistOccupancyCard({
  rows,
  currency,
  isSpecialistScope,
  focusedStaffId = null,
  onClearStaffFocus,
  canViewTeam = false,
}: SpecialistOccupancyCardProps) {
  const focusedRow = focusedStaffId
    ? (rows.find((row) => row.staffId === focusedStaffId) ?? null)
    : null;
  const visibleRows = focusedRow ? [focusedRow] : rows;

  return (
    <SurfaceCard
      id="reports-occupancy-heading"
      title={
        isSpecialistScope
          ? 'Tu ocupación y clientas que regresan'
          : 'Ocupación del equipo'
      }
      subtitle={
        isSpecialistScope
          ? 'Qué tan llena estuvo tu agenda, cuánto cobraste y cuántas clientas regresan'
          : 'Qué tan llena estuvo la agenda, cuánto se cobró y cuántas clientas regresan'
      }
      badge={
        focusedRow ? (
          <StatusTag tone="accent" label={`Filtrado: ${focusedRow.staffName}`} />
        ) : undefined
      }
      actions={
        focusedRow && onClearStaffFocus ? (
          <Button
            type="button"
            label="Ver todo el equipo"
            variant="secondary"
            size="sm"
            onClick={onClearStaffFocus}
          />
        ) : undefined
      }
    >
      {visibleRows.length === 0 ? (
        <VStack className="ad-empty" gap={2}>
          <EmptyStateCard
            framed={false}
            isCompact
            title={isSpecialistScope ? 'Sin actividad en este periodo' : 'Sin profesionales con actividad'}
            description={
              isSpecialistScope
                ? 'Configura tus turnos en Horarios para ver tu ocupación'
                : 'Configura turnos en Horarios para ver la ocupación de tu equipo'
            }
            actions={
              <Button label="Configurar horarios" variant="secondary" size="sm" href={horariosHref()} />
            }
          />
        </VStack>
      ) : (
        <>
          <WideRows>
            <VStack className="ad-table-scroll" gap={0}>
              <Table
                idKey="staffId"
                hasHover
                data={visibleRows}
                columns={[
                  {
                    key: 'staffName',
                    header: 'Profesional',
                    width: proportional(0.95, { minWidth: 80 }),
                  renderCell: (row) => (
                    <VStack gap={0.5}>
                      <Text weight="semibold" size="sm">
                        {row.staffName}
                      </Text>
                      <Text type="supporting" color="secondary" size="sm">
                        {row.roleTitle.trim() || 'Especialista'}
                      </Text>
                    </VStack>
                  ),
                },
                {
                  key: 'occupancyPercent',
                  header: 'Ocupación',
                  width: proportional(1.2, { minWidth: 108 }),
                  renderCell: (row) => {
                    const tone =
                      row.occupancyPercent >= 70
                        ? 'success'
                        : row.availableMinutes > 0 && row.occupancyPercent < 20
                          ? 'warning'
                          : undefined;
                    const visualWidth =
                      row.bookedMinutes > 0
                        ? Math.max(4, Math.min(100, row.occupancyPercent))
                        : 0;

                    return (
                      <VStack gap={1}>
                        <HStack justify="between" align="center" gap={2} wrap="wrap">
                          <Text weight="bold" size="sm" hasTabularNumbers>
                            {row.occupancyPercent}%
                          </Text>
                          <Text
                            type="supporting"
                            color="secondary"
                            size="sm"
                            hasTabularNumbers
                          >
                            {formatOccupancyHours(row.bookedMinutes)} /{' '}
                            {formatOccupancyHours(row.availableMinutes)}
                          </Text>
                        </HStack>
                        <VStack className="ad-bar-track" aria-hidden="true">
                          <VStack
                            className="ad-bar-fill"
                            data-tone={tone}
                            style={{ width: `${visualWidth}%` }}
                          />
                        </VStack>
                      </VStack>
                    );
                  },
                },
                {
                  key: 'completedCount',
                  header: 'Citas',
                  align: 'end',
                  width: proportional(0.95, { minWidth: 86 }),
                  renderCell: (row) => (
                    <VStack gap={0.5} align="end">
                      <Text weight="semibold" size="sm" hasTabularNumbers>
                        {row.completedCount} completada
                        {row.completedCount === 1 ? '' : 's'}
                      </Text>
                      {row.noShowCount > 0 ? (
                        <StatusTag
                          tone="warning"
                          label={
                            row.noShowCount === 1
                              ? '1 no llegó'
                              : `${row.noShowCount} no llegaron`
                          }
                          hasTabularNumbers
                        />
                      ) : (
                        <Text type="supporting" color="secondary" size="sm">
                          0 inasistencias
                        </Text>
                      )}
                    </VStack>
                  ),
                },
                {
                  key: 'retentionPercent',
                  header: 'Clientas que regresan',
                  align: 'end',
                  width: proportional(1.1, { minWidth: 106 }),
                  renderCell: (row) => (
                    <VStack gap={0.5} align="end">
                      <Text weight="bold" size="sm" hasTabularNumbers>
                        {row.retentionPercent}% regresan
                      </Text>
                      <Text
                        type="supporting"
                        color="secondary"
                        size="sm"
                        hasTabularNumbers
                      >
                        {row.newClientsCount} nueva{row.newClientsCount === 1 ? '' : 's'} ·{' '}
                        {row.returningClientsCount} repite{row.returningClientsCount === 1 ? '' : 'n'}
                      </Text>
                    </VStack>
                  ),
                },
                {
                  key: 'revenueCents',
                  header: 'Cobrado',
                  align: 'end',
                  width: proportional(0.75, { minWidth: 66 }),
                  renderCell: (row) => (
                    <Text weight="bold" size="sm" className="fx-tabular" hasTabularNumbers>
                      {formatCurrency(row.revenueCents, currency)}
                    </Text>
                  ),
                },
                {
                  key: 'staffId',
                  header: 'Ir a',
                  align: 'end',
                  width: proportional(1.5, { minWidth: 184 }),
                  renderCell: (row) => (
                    <HStack
                      gap={1}
                      align="center"
                      justify="end"
                      className="ad-caja-row-actions"
                    >
                      <Button
                        label="Agenda"
                        variant="secondary"
                        size="sm"
                        className="ad-caja-row-btn"
                        href={agendaHref({ staff: row.staffId })}
                      />
                      <Button
                        label="Horarios"
                        variant="ghost"
                        size="sm"
                        className="ad-caja-row-btn"
                        href={horariosHref({ staff: row.staffId })}
                      />
                      {canViewTeam && !isSpecialistScope ? (
                        <Button
                          label="Equipo"
                          variant="secondary"
                          size="sm"
                          className="ad-caja-row-btn"
                          href={equipoHref({ staffId: row.staffId })}
                        />
                      ) : null}
                    </HStack>
                  ),
                },
              ]}
              />
            </VStack>
          </WideRows>

          <NarrowCards>
            {visibleRows.map((row) => {
              const tone =
                row.occupancyPercent >= 70
                  ? 'success'
                  : row.availableMinutes > 0 && row.occupancyPercent < 20
                    ? 'warning'
                    : undefined;
              const visualWidth =
                row.bookedMinutes > 0
                  ? Math.max(4, Math.min(100, row.occupancyPercent))
                  : 0;
              return (
                <RowCard key={row.staffId} gap={3}>
                  <HStack justify="between" align="center" gap={2} wrap="wrap">
                    <VStack gap={0.5}>
                      <Text weight="semibold" size="sm">
                        {row.staffName}
                      </Text>
                      <Text type="supporting" color="secondary" size="sm">
                        {row.roleTitle.trim() || 'Especialista'}
                      </Text>
                    </VStack>
                    <Text weight="bold" size="base" className="fx-tabular" hasTabularNumbers>
                      {formatCurrency(row.revenueCents, currency)}
                    </Text>
                  </HStack>

                  <VStack gap={1}>
                    <HStack justify="between" align="center" gap={2} wrap="wrap">
                      <Text weight="bold" size="sm" hasTabularNumbers>
                        Ocupación: {row.occupancyPercent}%
                      </Text>
                      <Text type="supporting" color="secondary" size="sm" hasTabularNumbers>
                        {formatOccupancyHours(row.bookedMinutes)} /{' '}
                        {formatOccupancyHours(row.availableMinutes)}
                      </Text>
                    </HStack>
                    <VStack className="ad-bar-track" aria-hidden="true">
                      <VStack
                        className="ad-bar-fill"
                        data-tone={tone}
                        style={{ width: `${visualWidth}%` }}
                      />
                    </VStack>
                  </VStack>

                  <RowCardGrid>
                    <RowCardCell>
                      <Text type="supporting" color="secondary">
                        Citas
                      </Text>
                      <Text weight="semibold" size="sm" hasTabularNumbers>
                        {row.completedCount} completada
                        {row.completedCount === 1 ? '' : 's'}
                      </Text>
                      {row.noShowCount > 0 ? (
                        <StatusTag
                          tone="warning"
                          label={
                            row.noShowCount === 1
                              ? '1 no llegó'
                              : `${row.noShowCount} no llegaron`
                          }
                          hasTabularNumbers
                        />
                      ) : (
                        <Text type="supporting" color="secondary" size="sm">
                          0 inasistencias
                        </Text>
                      )}
                    </RowCardCell>

                    <RowCardCell>
                      <Text type="supporting" color="secondary">
                        Retorno
                      </Text>
                      <Text weight="semibold" size="sm" hasTabularNumbers>
                        {row.retentionPercent}% regresan
                      </Text>
                      <Text type="supporting" color="secondary" size="sm" hasTabularNumbers>
                        {row.newClientsCount} nueva{row.newClientsCount === 1 ? '' : 's'} ·{' '}
                        {row.returningClientsCount} repite{row.returningClientsCount === 1 ? '' : 'n'}
                      </Text>
                    </RowCardCell>
                  </RowCardGrid>

                  <RowCardFooter>
                  <HStack gap={2} wrap="wrap">
                    <Button
                      label="Agenda"
                      variant="secondary"
                      size="sm"
                      className="ad-caja-touch-btn rb-grow"
                      href={agendaHref({ staff: row.staffId })}
                    />
                    <Button
                      label="Horarios"
                      variant="secondary"
                      size="sm"
                      className="ad-caja-touch-btn rb-grow"
                      href={horariosHref({ staff: row.staffId })}
                    />
                    {canViewTeam && !isSpecialistScope ? (
                      <Button
                        label="Equipo"
                        variant="secondary"
                        size="sm"
                        className="ad-caja-touch-btn rb-grow"
                        href={equipoHref({ staffId: row.staffId })}
                      />
                    ) : null}
                  </HStack>
                  </RowCardFooter>
                </RowCard>
              );
            })}
          </NarrowCards>
        </>
      )}
    </SurfaceCard>
  );
}
