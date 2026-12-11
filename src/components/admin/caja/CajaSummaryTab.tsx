'use client';

import { useMemo } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { DateInput } from '@astryxdesign/core/DateInput';
import { Link } from '@astryxdesign/core/Link';
import { Grid } from '@astryxdesign/core/Grid';
import { SelectableCard } from '@astryxdesign/core/SelectableCard';
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  CheckCircle2,
  CreditCard,
  RotateCcw,
  Search,
} from 'lucide-react';
import { agendaHref, clientasHref, whatsappHref } from '@/lib/admin-links';
import {
  formatCurrency,
  formatDateShortInTimezone,
  formatPhoneDisplay,
  formatTimeInTimezone,
  getDateKeyInTimezone,
} from '@/lib/format';
import type { CashRegisterEntry } from '@/lib/types';
import { ActionRow, FilterPillBar, StatusTag, SurfaceCard, TaskIcon } from '@/components/ui';
import {
  CAJA_PERIOD_OPTIONS,
  filterUncollectedBookings,
  toIsoDateValue,
  type CajaBookingSearchMeta,
  type CajaCustomRange,
  type CajaMethodFilter,
  type CajaPeriod,
  type CajaPeriodSummary,
} from './cajaMetrics';
import {
  formatInstagramDisplay,
  formatInstagramUrl,
  type SplitDetailRow,
  type UncollectedBookingRow,
} from './cajaTypes';
import { CajaMovementsSection } from './CajaMovementsSection';

interface CajaSummaryTabProps {
  filteredCashEntries: readonly CashRegisterEntry[];
  periodSummary: CajaPeriodSummary;
  periodLabel: string;
  uncollectedBookings: readonly UncollectedBookingRow[];
  splitDetails: readonly SplitDetailRow[];
  bookingLookup?: ReadonlyMap<string, CajaBookingSearchMeta>;
  cajaPeriod: CajaPeriod;
  customRange: CajaCustomRange;
  methodFilter: CajaMethodFilter;
  searchQuery: string;
  hasActiveFilters: boolean;
  tz: string;
  currency: 'MXN' | 'USD';
  canRecordCash: boolean;
  canViewClients?: boolean;
  canOpenWhatsApp?: boolean;
  deletingEntryId: string | null;
  highlightUncollected: boolean;
  onChangePeriod: (next: CajaPeriod) => void;
  onChangeCustomRange: (next: CajaCustomRange) => void;
  onToggleMethodFilter: (next: CajaMethodFilter) => void;
  onChangeSearchQuery: (next: string) => void;
  onResetFilters: () => void;
  onEditCashEntry: (entry: CashRegisterEntry) => void;
  onRequestDeleteCashEntry: (entry: CashRegisterEntry) => void;
}

const METHOD_TILES = [
  { id: 'cash', label: 'Efectivo', icon: <Banknote size={15} aria-hidden="true" /> },
  { id: 'card', label: 'Tarjeta', icon: <CreditCard size={15} aria-hidden="true" /> },
  {
    id: 'transfer',
    label: 'Transferencia',
    icon: <ArrowLeftRight size={15} aria-hidden="true" />,
  },
] as const;

function methodTotals(
  summary: CajaPeriodSummary,
  id: (typeof METHOD_TILES)[number]['id'],
): { cents: number; count: number } {
  if (id === 'cash') return { cents: summary.cashCents, count: summary.cashCount };
  if (id === 'card') return { cents: summary.cardCents, count: summary.cardCount };
  return { cents: summary.transferCents, count: summary.transferCount };
}

export function CajaSummaryTab({
  filteredCashEntries,
  periodSummary,
  periodLabel,
  uncollectedBookings,
  splitDetails,
  bookingLookup,
  cajaPeriod,
  customRange,
  methodFilter,
  searchQuery,
  hasActiveFilters,
  tz,
  currency,
  canRecordCash,
  canViewClients = false,
  canOpenWhatsApp = false,
  deletingEntryId,
  highlightUncollected,
  onChangePeriod,
  onChangeCustomRange,
  onToggleMethodFilter,
  onChangeSearchQuery,
  onResetFilters,
  onEditCashEntry,
  onRequestDeleteCashEntry,
}: CajaSummaryTabProps) {
  const visibleUncollected = useMemo(
    () => filterUncollectedBookings(uncollectedBookings, searchQuery),
    [uncollectedBookings, searchQuery],
  );
  const isUncollectedFiltered = visibleUncollected.length !== uncollectedBookings.length;
  return (
    <VStack gap={4}>
      {uncollectedBookings.length > 0 ? (
        <SurfaceCard
          id="citas-sin-cobrar"
          title="Citas sin cobrar"
          count={visibleUncollected.length}
          subtitle={
            isUncollectedFiltered
              ? `${visibleUncollected.length} de ${uncollectedBookings.length} coinciden con tu búsqueda`
              : undefined
          }
          tone={highlightUncollected ? 'accent' : 'warning'}
          icon={
            <TaskIcon tone={highlightUncollected ? 'accent' : 'warning'}>
              <AlertTriangle size={17} />
            </TaskIcon>
          }
        >
          <VStack className="ad-row-list" gap={0}>
            {visibleUncollected.length === 0 ? (
              <Text type="supporting" color="secondary" className="ad-card-body">
                Ninguna cita sin cobrar coincide con tu búsqueda.
              </Text>
            ) : null}
            {visibleUncollected.map((row) => (
              <ActionRow
                key={row.bookingId}
                title={
                  <HStack gap={2} align="center" wrap="wrap">
                    {canViewClients ? (
                      <Link
                        href={clientasHref({ clientId: row.clientId, q: row.clientPhone })}
                        weight="semibold"
                      >
                        {row.clientName}
                      </Link>
                    ) : (
                      <Text weight="semibold">{row.clientName}</Text>
                    )}
                    <StatusTag
                      tone="warning"
                      label={row.status === 'completed' ? 'Terminada sin cobro' : 'Pasada sin cerrar'}
                    />
                  </HStack>
                }
                subtitle={`${row.serviceName} · ${formatDateShortInTimezone(row.startAt, tz)} ${formatTimeInTimezone(row.startAt, tz)} con ${row.staffName}`}
                meta={
                  <HStack gap={2} wrap="wrap" align="center">
                    <Text type="supporting" color="secondary" hasTabularNumbers>
                      {formatPhoneDisplay(row.clientPhone)}
                    </Text>
                    {canOpenWhatsApp ? (
                      <Link
                        href={whatsappHref({
                          phone: row.clientPhone,
                          bookingId: row.bookingId,
                        })}
                        type="supporting"
                      >
                        Abrir WhatsApp
                      </Link>
                    ) : null}
                    <Link
                      href={agendaHref({
                        bookingId: row.bookingId,
                        date: getDateKeyInTimezone(new Date(row.startAt), tz),
                      })}
                      type="supporting"
                    >
                      Ver cita
                    </Link>
                    {row.clientInstagram ? (
                      <Link
                        href={formatInstagramUrl(row.clientInstagram)}
                        isExternalLink
                        type="supporting"
                      >
                        {formatInstagramDisplay(row.clientInstagram)}
                      </Link>
                    ) : null}
                  </HStack>
                }
                actions={
                  <HStack gap={3} align="center" wrap="wrap">
                    <VStack gap={0} className="ad-caja-row-amount">
                      <Text weight="bold" hasTabularNumbers>
                        Faltan {formatCurrency(row.remainingCents, currency)}
                      </Text>
                      <Text type="supporting" color="secondary" hasTabularNumbers>
                        Total {formatCurrency(row.totalPriceCents, currency)} · Pagado{' '}
                        {formatCurrency(row.paidCents, currency)}
                      </Text>
                    </VStack>
                    <Button
                      label="Cobrar"
                      variant="secondary"
                      size="sm"
                      className="ad-caja-touch-btn"
                      icon={<CreditCard size={14} aria-hidden="true" />}
                      href={agendaHref({
                        collect: row.bookingId,
                        date: getDateKeyInTimezone(new Date(row.startAt), tz),
                      })}
                    />
                  </HStack>
                }
              />
            ))}
          </VStack>
        </SurfaceCard>
      ) : highlightUncollected ? (
        <SurfaceCard id="citas-sin-cobrar" tone="subtle" padded>
          <HStack align="center" gap={3}>
            <VStack className="ad-done-circle" align="center" justify="center" aria-hidden="true">
              <CheckCircle2 size={18} />
            </VStack>
            <VStack gap={0.5} className="rb-grow">
              <Text weight="semibold">Todas las citas están cobradas</Text>
              <Text type="supporting" color="secondary">
                No tienes ninguna cita terminada con saldo pendiente por cobrar.
              </Text>
            </VStack>
          </HStack>
        </SurfaceCard>
      ) : null}

      <SurfaceCard tone="subtle" padded className="ad-card ad-caja-filter-card">
        <VStack gap={3}>
          <FilterPillBar
            ariaLabel="Periodo"
            mode="pills"
            size="sm"
            value={cajaPeriod}
            options={CAJA_PERIOD_OPTIONS}
            onChange={onChangePeriod}
          />
          {cajaPeriod === 'custom' ? (
            <HStack gap={2} wrap="wrap" align="end" className="ad-caja-range">
              <DateInput
                label="Desde"
                size="sm"
                value={toIsoDateValue(customRange.fromKey)}
                max={toIsoDateValue(customRange.toKey)}
                hasClear
                onChange={(next) => onChangeCustomRange({ ...customRange, fromKey: next ?? '' })}
                containerClassName="ad-caja-range-field"
              />
              <DateInput
                label="Hasta"
                size="sm"
                value={toIsoDateValue(customRange.toKey)}
                min={toIsoDateValue(customRange.fromKey)}
                hasClear
                onChange={(next) => onChangeCustomRange({ ...customRange, toKey: next ?? '' })}
                containerClassName="ad-caja-range-field"
              />
            </HStack>
          ) : null}
          <HStack justify="between" align="center" wrap="wrap" gap={2}>
            <TextInput
              type="search"
              size="sm"
              label="Buscar en caja"
              isLabelHidden
              placeholder="Buscar concepto, clienta o folio..."
              value={searchQuery}
              onChange={onChangeSearchQuery}
              startIcon={<Search size={14} aria-hidden="true" />}
              hasClear
              containerClassName="ad-caja-search"
            />
            <HStack gap={2} align="center" wrap="wrap">
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {filteredCashEntries.length}{' '}
                {filteredCashEntries.length === 1 ? 'movimiento' : 'movimientos'}
              </Text>
              {hasActiveFilters ? (
                <Button
                  type="button"
                  label="Restablecer"
                  variant="ghost"
                  size="sm"
                  icon={<RotateCcw size={13} aria-hidden="true" />}
                  onClick={onResetFilters}
                />
              ) : null}
            </HStack>
          </HStack>
        </VStack>
      </SurfaceCard>

      <SurfaceCard
        title={`Cobrado por forma de pago · ${periodLabel}`}
        subtitle={
          methodFilter === 'all'
            ? 'Toca una forma de pago para ver solo sus movimientos.'
            : 'Filtrando movimientos. Toca de nuevo para ver todos.'
        }
        headingLevel={3}
        padded
        className="ad-card"
        actions={
          <HStack gap={2} align="center" wrap="wrap">
            {periodSummary.giftCardCents > 0 ? (
              <StatusTag
                tone="accent"
                hasTabularNumbers
                label={`Tarjeta de regalo: ${formatCurrency(periodSummary.giftCardCents, currency)}`}
              />
            ) : null}
            <StatusTag
              tone={periodSummary.expensesCents > 0 ? 'warning' : 'neutral'}
              hasTabularNumbers
              label={`Gastos: ${formatCurrency(periodSummary.expensesCents, currency)}`}
            />
          </HStack>
        }
      >
        <VStack role="group" aria-label="Filtrar por forma de pago" gap={0}>
          <Grid columns={{ minWidth: 220, max: 3 }} gap={3}>
            {METHOD_TILES.map((method) => {
              const totals = methodTotals(periodSummary, method.id);
              const sharePct =
                periodSummary.collectedCents > 0
                  ? Math.round((totals.cents / periodSummary.collectedCents) * 100)
                  : 0;
              const isSelected = methodFilter === method.id;
              const isDimmed = methodFilter !== 'all' && !isSelected;
              return (
                <SelectableCard
                  key={method.id}
                  label={`Filtrar por ${method.label}`}
                  isSelected={isSelected}
                  onChange={() => onToggleMethodFilter(method.id)}
                  padding={4}
                  variant="muted"
                  height="100%"
                >
                  <VStack gap={2}>
                    <HStack justify="between" align="center" gap={2}>
                      <HStack gap={1.5} align="center">
                        {method.icon}
                        <Text type="supporting" color="secondary" weight="medium">
                          {method.label}
                        </Text>
                      </HStack>
                      {periodSummary.collectedCents > 0 ? (
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {sharePct}%
                        </Text>
                      ) : null}
                    </HStack>
                    <Text
                      size="xl"
                      weight="bold"
                      color={isDimmed ? 'secondary' : 'primary'}
                      hasTabularNumbers
                    >
                      {formatCurrency(totals.cents, currency)}
                    </Text>
                    <Text type="supporting" color="secondary" hasTabularNumbers>
                      {totals.count === 0
                        ? 'Sin cobros'
                        : `${totals.count} ${totals.count === 1 ? 'cobro' : 'cobros'}`}
                    </Text>
                  </VStack>
                </SelectableCard>
              );
            })}
          </Grid>
        </VStack>
      </SurfaceCard>

      <CajaMovementsSection
        cashEntries={filteredCashEntries}
        splitDetails={splitDetails}
        bookingLookup={bookingLookup}
        tz={tz}
        currency={currency}
        periodLabel={periodLabel}
        canManageCash={canRecordCash}
        canViewClients={canViewClients}
        deletingEntryId={deletingEntryId}
        hasExternalFilters={hasActiveFilters}
        onResetExternalFilters={onResetFilters}
        onEditEntry={onEditCashEntry}
        onRequestDeleteEntry={onRequestDeleteCashEntry}
      />
    </VStack>
  );
}
