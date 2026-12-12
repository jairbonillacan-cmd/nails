import type { ISODateString } from '@astryxdesign/core/Calendar';
import type { FilterPillOption } from '@/components/ui/FilterPillBar';
import {
  formatCurrency,
  formatDateKeyDisplay,
  normalizeSearchText,
} from '@/lib/format';
import {
  UNIFIED_PERIOD_OPTIONS,
  computeCashDrawer,
  computeCashPeriodSummary,
  computeCashReconciliation,
  computeCommissionsByStaff,
  computeEntryCommissionCents,
  computeTodayExpectedCashCents,
  formatMetricPeriodLabel,
  isIsoInMetricPeriod,
  isIsoInMetricRange,
  previewStaffCommission,
  resolveMetricPeriodRange,
  type CashDrawerBreakdown,
  type CashPeriodSummary,
  type CashReconciliation,
  type MetricCustomRange,
  type MetricPeriod,
} from '@/lib/metrics';
import type {
  CajaCloseSummaryPrefs,
  CashRegisterEntry,
  PaymentMethod,
} from '@/lib/types';
import {
  paymentMethodLabel,
  type CommissionStaffRow,
  type SplitDetailRow,
} from './cajaTypes';

export type CajaPeriod = MetricPeriod;
export type CajaMethodFilter = 'all' | 'cash' | 'card' | 'transfer';
export type MovementTypeFilter = 'all' | 'income' | 'deposits' | 'expenses';
export type CajaCustomRange = MetricCustomRange;
export type CajaPeriodSummary = CashPeriodSummary;

export {
  computeCashDrawer,
  computeCashPeriodSummary as computeCajaPeriodSummary,
  computeCashReconciliation,
  computeCommissionsByStaff,
  computeEntryCommissionCents,
  computeTodayExpectedCashCents,
  formatMetricPeriodLabel as cajaPeriodLabel,
  isIsoInMetricPeriod as isIsoInCajaPeriod,
  previewStaffCommission,
  resolveMetricPeriodRange as getCajaPeriodRange,
};

export const CAJA_PERIOD_OPTIONS: readonly FilterPillOption<CajaPeriod>[] = UNIFIED_PERIOD_OPTIONS;

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDateString(value: string): value is ISODateString {
  return DATE_KEY_RE.test(value);
}

export function toIsoDateValue(value: string | null | undefined): ISODateString | undefined {
  const clean = value?.trim() ?? '';
  return isIsoDateString(clean) ? clean : undefined;
}

const normalizeSearchToken = normalizeSearchText;

export interface CajaBookingSearchMeta {
  bookingCode: string;
  clientId?: string;
  clientName: string;
  clientPhone?: string;
  staffName: string;
  startAt?: string;
}

export function isCashEntryEditable(entry: CashRegisterEntry): boolean {
  return entry.bookingId === null;
}

export interface CajaFilterScope {
  period: CajaPeriod;
  custom?: CajaCustomRange | null;
  todayKey: string;
  tz: string;
}

export function filterCashEntries(
  entries: readonly CashRegisterEntry[],
  options: CajaFilterScope & {
    method: CajaMethodFilter;
    entryType?: MovementTypeFilter;
    query: string;
    bookingLookup?: ReadonlyMap<string, CajaBookingSearchMeta>;
  },
): CashRegisterEntry[] {
  const { method, entryType = 'all', query, tz, bookingLookup } = options;
  const range = resolveMetricPeriodRange(options.todayKey, options.period, options.custom);
  const cleanQuery = normalizeSearchToken(query);

  return entries
    .filter((entry) => {
      if (!isIsoInMetricRange(entry.occurredAt, range, tz)) return false;
      if (method !== 'all' && entry.paymentMethod !== method) return false;
      if (entryType === 'deposits' && entry.entryType !== 'deposit') return false;
      if (entryType === 'expenses' && entry.entryType !== 'expense') return false;
      if (
        entryType === 'income' &&
        (entry.entryType === 'expense' || entry.entryType === 'deposit')
      ) {
        return false;
      }
      if (!cleanQuery) return true;
      const linked = entry.bookingId ? bookingLookup?.get(entry.bookingId) : undefined;
      const haystack = normalizeSearchToken(
        [
          entry.description,
          entry.recordedBy,
          paymentMethodLabel(entry.paymentMethod),
          linked?.bookingCode ?? '',
          linked?.clientName ?? '',
          linked?.staffName ?? '',
        ].join(' '),
      );
      return haystack.includes(cleanQuery);
    })
    .toSorted(
      (a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime(),
    );
}

export function filterSplitDetails(
  splits: readonly SplitDetailRow[],
  options: CajaFilterScope & { method: CajaMethodFilter; query: string },
): SplitDetailRow[] {
  const { method, query, tz } = options;
  const range = resolveMetricPeriodRange(options.todayKey, options.period, options.custom);
  const cleanQuery = normalizeSearchToken(query);

  return splits.filter((row) => {
    if (!isIsoInMetricRange(row.createdAt, range, tz)) return false;
    if (
      method !== 'all' &&
      !(method === 'card'
        ? row.method === 'card' || row.method === 'online'
        : row.method === method)
    ) {
      return false;
    }
    if (!cleanQuery) return true;
    const haystack = normalizeSearchToken(
      [row.clientName, row.bookingCode, row.reference ?? '', row.tipStaffName ?? ''].join(' '),
    );
    return haystack.includes(cleanQuery);
  });
}

export function filterUncollectedBookings<
  T extends {
    clientName: string;
    clientPhone: string;
    bookingCode: string;
    serviceName: string;
    staffName: string;
  },
>(rows: readonly T[], query: string): T[] {
  const cleanQuery = normalizeSearchToken(query);
  if (!cleanQuery) return [...rows];
  const digits = query.replace(/\D/g, '');
  return rows.filter((row) => {
    const haystack = normalizeSearchToken(
      [row.clientName, row.bookingCode, row.serviceName, row.staffName].join(' '),
    );
    if (haystack.includes(cleanQuery)) return true;
    return digits.length >= 4 && row.clientPhone.replace(/\D/g, '').includes(digits);
  });
}

export interface CashMovementDraft {
  entryType: 'expense' | 'product_sale' | 'service_income';
  description: string;
  amountMxn: number;
  method: PaymentMethod;
  staffId: string | null;
}

export interface CommissionPayoutDraft extends CashMovementDraft {
  entryType: 'expense';
  staffName: string;
  periodLabel: string;
  serviceCommissionCents: number;
  retailCommissionCents: number;
  otherCommissionCents: number;
  tipsCents: number;
  totalCents: number;
}

export function buildCommissionPayoutDraft(
  row: CommissionStaffRow,
  period: CajaPeriod,
  custom?: CajaCustomRange | null,
  todayKey?: string,
): CommissionPayoutDraft {
  const periodLabel = formatMetricPeriodLabel(period, custom, todayKey);
  const totalCents = Math.max(0, row.totalPayout);
  return {
    entryType: 'expense',
    description: `Pago de comisiones y propinas · ${row.name} (${periodLabel})`,
    amountMxn: Number((totalCents / 100).toFixed(2)),
    method: 'cash',
    staffId: row.id,
    staffName: row.name,
    periodLabel,
    serviceCommissionCents: row.serviceCommission,
    retailCommissionCents: row.retailCommission,
    otherCommissionCents: row.otherCommission,
    tipsCents: row.tips,
    totalCents,
  };
}

export function buildCashAdjustmentDraft(
  reconciliation: CashReconciliation,
  note: string,
  todayKey: string,
): CashMovementDraft | null {
  if (reconciliation.status === 'balanced') return null;
  const cleanNote = note.replace(/\s+/g, ' ').trim().slice(0, 120);
  const label = reconciliation.status === 'short' ? 'Faltante' : 'Sobrante';
  const base = `Ajuste de corte · ${label} (${todayKey})`;
  return {
    entryType: reconciliation.status === 'short' ? 'expense' : 'service_income',
    description: cleanNote ? `${base} · ${cleanNote}` : base,
    amountMxn: Number((Math.abs(reconciliation.diffCents) / 100).toFixed(2)),
    method: 'cash',
    staffId: null,
  };
}

export function suggestQuickAmounts(
  entries: readonly CashRegisterEntry[],
  entryType: 'expense' | 'product_sale' | 'service_income',
  fallbackMxn: readonly number[] = [100, 150, 200, 300],
  limit = 4,
): number[] {
  const counts = new Map<number, number>();
  for (const entry of entries) {
    if (entry.bookingId !== null || entry.entryType !== entryType) continue;
    const mxn = Math.round(Math.abs(entry.amountCents) / 100);
    if (mxn <= 0) continue;
    counts.set(mxn, (counts.get(mxn) ?? 0) + 1);
  }
  const frequent = [...counts.entries()]
    .toSorted((a, b) => b[1] - a[1] || a[0] - b[0])
    .map(([amount]) => amount);
  const merged: number[] = [];
  for (const amount of [...frequent, ...fallbackMxn]) {
    if (merged.length >= limit) break;
    if (!merged.includes(amount)) merged.push(amount);
  }
  return merged.toSorted((a, b) => a - b);
}

export function formatCashCloseWhatsAppSummary(params: {
  salonName: string;
  todayKey: string;
  currency: 'MXN' | 'USD';
  todaySummary: CajaPeriodSummary;
  drawer?: CashDrawerBreakdown;
  expectedCashCents: number;
  countedMxn: number;
  closeNote?: string;
  prefs?: CajaCloseSummaryPrefs;
  staffRows?: readonly CommissionStaffRow[];
  uncollectedCount: number;
  uncollectedTotalCents: number;
  pendingDepositsCount: number;
  pendingDepositsTotalCents: number;
}): string {
  const {
    salonName,
    todayKey,
    currency,
    todaySummary,
    drawer,
    expectedCashCents,
    countedMxn,
    closeNote,
    prefs = { includeStaffBreakdown: true, includeTips: true, includePending: true },
    staffRows = [],
    uncollectedCount,
    uncollectedTotalCents,
    pendingDepositsCount,
    pendingDepositsTotalCents,
  } = params;
  const reconciliation = computeCashReconciliation(expectedCashCents, countedMxn);
  const money = (cents: number) => formatCurrency(cents, currency);
  const diffDisplay =
    reconciliation.status === 'balanced'
      ? `${money(0)} (Caja cuadrada)`
      : reconciliation.status === 'over'
        ? `+${money(reconciliation.diffCents)} (Sobrante)`
        : `-${money(Math.abs(reconciliation.diffCents))} (Faltante)`;

  const lines: string[] = [
    `*Corte de caja — ${salonName}*`,
    `Fecha: ${formatDateKeyDisplay(todayKey, 'long')}`,
    '',
    '*Resumen del día*',
    `• Total cobrado: ${money(todaySummary.collectedCents)} (${todaySummary.ticketCount} ${todaySummary.ticketCount === 1 ? 'movimiento' : 'movimientos'})`,
    `• Efectivo: ${money(todaySummary.cashCents)} (${todaySummary.cashCount})`,
    `• Tarjeta: ${money(todaySummary.cardCents)} (${todaySummary.cardCount})`,
    `• Transferencia: ${money(todaySummary.transferCents)} (${todaySummary.transferCount})`,
  ];

  if (todaySummary.giftCardCents > 0) {
    lines.push(
      `• Tarjeta de regalo: ${money(todaySummary.giftCardCents)} (${todaySummary.giftCardCount})`,
    );
  }
  if (prefs.includeTips) {
    lines.push(`• Propinas: ${money(todaySummary.tipsCents)}`);
  }
  lines.push(
    `• Gastos: ${money(todaySummary.expensesCents)}`,
    `• Neto del día: ${money(todaySummary.netCents)}`,
    '',
    '*Conteo de efectivo*',
  );
  if (drawer && drawer.openingFloatCents > 0) {
    lines.push(`• Fondo inicial: ${money(drawer.openingFloatCents)}`);
  }
  if (drawer) {
    lines.push(
      `• Cobros en efectivo: ${money(drawer.cashSalesCents + drawer.cashTipsCents)}`,
      `• Gastos en efectivo: -${money(drawer.cashExpensesCents)}`,
    );
  }
  lines.push(
    `• Efectivo esperado: ${money(reconciliation.expectedCents)}`,
    `• Efectivo contado: ${money(reconciliation.countedCents)}`,
    `• Diferencia: ${diffDisplay}`,
  );
  const cleanNote = closeNote?.replace(/\s+/g, ' ').trim();
  if (cleanNote) lines.push(`• Nota: ${cleanNote}`);

  const payingRows = staffRows.filter((row) => row.totalPayout > 0);
  if (prefs.includeStaffBreakdown && payingRows.length > 0) {
    lines.push('', '*Por profesional*');
    for (const row of payingRows) {
      lines.push(
        prefs.includeTips
          ? `• ${row.name}: ${money(row.commission)} comisión + ${money(row.tips)} propinas = ${money(row.totalPayout)}`
          : `• ${row.name}: ${money(row.commission)} comisión`,
      );
    }
  }

  if (prefs.includePending) {
    if (uncollectedCount > 0 || pendingDepositsCount > 0) {
      lines.push('', '*Pendientes*');
      if (uncollectedCount > 0) {
        lines.push(`• Citas sin cobrar: ${uncollectedCount} (${money(uncollectedTotalCents)})`);
      }
      if (pendingDepositsCount > 0) {
        lines.push(
          `• Anticipos por confirmar: ${pendingDepositsCount} (${money(pendingDepositsTotalCents)})`,
        );
      }
    } else {
      lines.push('', '*Pendientes*', '• Sin saldos pendientes por cobrar');
    }
  }

  return lines.join('\n');
}
