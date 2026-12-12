import type { ISODateString } from '@astryxdesign/core/Calendar';
import type { FilterPillOption } from '@/components/ui/FilterPillBar';
import type { StatusTagTone } from '@/components/ui/StatusTag';
import { zonedDateTimeToUtc } from '@/lib/availability/engine';
import {
  formatCurrency,
  formatDateKeyDisplay,
  getDateKeyInTimezone,
  normalizeSearchText,
} from '@/lib/format';
import type { Coupon } from '@/lib/types';

export interface ServicePackageCatalogRow {
  id: string;
  name: string;
  description: string;
  serviceId: string;
  totalSessions: number;
  priceCents: number;
  validDays: number | null;
  isActive: boolean;
  createdAt: string;
}

export interface PackageAssignPaymentOptions {
  recordPayment: boolean;
  paymentMethod?: 'cash' | 'card' | 'transfer';
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDateString(value: string): value is ISODateString {
  return DATE_KEY_RE.test(value);
}

export function toIsoDateValue(value: string | null | undefined): ISODateString | undefined {
  const clean = value?.trim() ?? '';
  return isIsoDateString(clean) ? clean : undefined;
}

export interface CouponStatusMeta {
  status: 'active' | 'paused' | 'exhausted' | 'expired';
  label: string;
  tone: StatusTagTone;
}

export function classifyCouponStatus(coupon: Coupon, nowMs: number): CouponStatusMeta {
  if (!coupon.isActive) {
    return { status: 'paused', label: 'Pausado', tone: 'neutral' };
  }
  if (coupon.expiresAt) {
    const expiresMs = Date.parse(coupon.expiresAt);
    if (!Number.isNaN(expiresMs) && expiresMs < nowMs) {
      return { status: 'expired', label: 'Vencido', tone: 'danger' };
    }
  }
  const isGiftCardEmpty =
    coupon.kind === 'gift_card' && (coupon.remainingBalanceCents ?? 0) <= 0;
  const isMaxUsesReached = coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses;
  if (isGiftCardEmpty || isMaxUsesReached) {
    return { status: 'exhausted', label: 'Agotado', tone: 'warning' };
  }
  return { status: 'active', label: 'Activo', tone: 'success' };
}

export type CouponListFilter = 'all' | 'coupon' | 'gift_card' | 'active' | 'inactive';

export const COUPON_LIST_FILTER_OPTIONS: readonly FilterPillOption<CouponListFilter>[] = [
  { value: 'all', label: 'Todos' },
  { value: 'coupon', label: 'Cupones' },
  { value: 'gift_card', label: 'Tarjetas' },
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Pausados o vencidos' },
];

export function filterCoupons(
  coupons: readonly Coupon[],
  options: { filter: CouponListFilter; query: string; nowMs: number },
): Coupon[] {
  const cleanQuery = normalizeSearchText(options.query);
  return coupons.filter((coupon) => {
    const status = classifyCouponStatus(coupon, options.nowMs).status;
    if (options.filter === 'coupon' && coupon.kind !== 'coupon') return false;
    if (options.filter === 'gift_card' && coupon.kind !== 'gift_card') return false;
    if (options.filter === 'active' && status !== 'active') return false;
    if (options.filter === 'inactive' && status === 'active') return false;
    if (!cleanQuery) return true;
    return normalizeSearchText(`${coupon.code} ${coupon.recipientName ?? ''}`).includes(
      cleanQuery,
    );
  });
}

const COUPON_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateCouponCode(
  kind: 'coupon' | 'gift_card',
  random: () => number,
  existingCodes: readonly string[] = [],
): string {
  const prefix = kind === 'gift_card' ? 'REGALO' : 'PROMO';
  const taken = new Set(existingCodes.map((code) => code.trim().toUpperCase()));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let suffix = '';
    for (let i = 0; i < 5; i += 1) {
      const idx = Math.min(
        COUPON_CODE_ALPHABET.length - 1,
        Math.floor(Math.max(0, random()) * COUPON_CODE_ALPHABET.length),
      );
      suffix += COUPON_CODE_ALPHABET[idx];
    }
    const candidate = `${prefix}-${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${prefix}-${String(taken.size + 1).padStart(5, '0')}`;
}

export interface CouponEditorInput {
  id?: string;
  code: string;
  kind: 'coupon' | 'gift_card';
  discountType: 'percent' | 'fixed_cents';
  value: number;
  remainingBalanceMxn: number;
  minSubtotalMxn: number;
  maxUses: number;
  expiresDate: string;
  recipientName: string;
  isActive: boolean;
  recordPayment?: boolean;
  paymentMethod?: 'cash' | 'card' | 'transfer';
}

export interface CouponPayloadData {
  id?: string;
  code: string;
  kind: 'coupon' | 'gift_card';
  discountType: 'percent' | 'fixed_cents';
  discountValue: number;
  remainingBalanceCents: number | null;
  maxUses: number | null;
  minSubtotalCents: number;
  expiresAt: string | null;
  recipientName: string | null;
  isActive: boolean;
  recordPayment?: boolean;
  paymentMethod?: 'cash' | 'card' | 'transfer';
}

export function formatExpiryDateInput(
  expiresAt: string | null,
  tz = 'America/Mexico_City',
): string {
  if (!expiresAt) return '';
  const trimmed = expiresAt.trim();
  const parsedMs = Date.parse(trimmed);
  if (Number.isFinite(parsedMs)) {
    return getDateKeyInTimezone(new Date(parsedMs), tz);
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  return match?.[1] ?? '';
}

export function describeCouponPreview(
  input: CouponEditorInput,
  currency: 'MXN' | 'USD',
): { headline: string; details: string[] } {
  const money = (mxn: number) =>
    formatCurrency(Math.round((Number.isFinite(mxn) ? Math.max(0, mxn) : 0) * 100), currency);
  const code = input.code.trim().toUpperCase() || 'TU-CÓDIGO';
  const isGiftCard = input.kind === 'gift_card';
  const isFixed = isGiftCard || input.discountType === 'fixed_cents';
  const headline = isGiftCard
    ? `${code}: tarjeta de regalo con ${money(input.value)} de saldo`
    : isFixed
      ? `${code}: ${money(input.value)} de descuento`
      : `${code}: ${Math.round(Number.isFinite(input.value) ? input.value : 0)}% de descuento`;

  const details: string[] = [];
  if (isGiftCard && input.id) {
    details.push(`Saldo disponible: ${money(input.remainingBalanceMxn)}`);
  }
  details.push(
    input.minSubtotalMxn > 0
      ? `Aplica en compras desde ${money(input.minSubtotalMxn)}`
      : 'Aplica sin compra mínima',
  );
  const trimmedDate = input.expiresDate.trim();
  details.push(
    DATE_KEY_RE.test(trimmedDate)
      ? `Vence el ${formatDateKeyDisplay(trimmedDate, 'long')}`
      : 'No vence',
  );
  if (isGiftCard) details.push('Se descuenta del saldo hasta agotarlo');
  details.push(
    Number.isFinite(input.maxUses) && input.maxUses > 0
      ? `Hasta ${Math.round(input.maxUses)} ${Math.round(input.maxUses) === 1 ? 'canje' : 'canjes'} en total`
      : 'Canjes ilimitados',
  );
  if (input.recipientName.trim()) details.push(`Para ${input.recipientName.trim()}`);
  if (!input.isActive) details.push('Pausado: no se acepta en nuevas reservas');
  return { headline, details };
}

export function validateCouponEditorInput(
  input: CouponEditorInput,
  tz = 'America/Mexico_City',
): { ok: true; data: CouponPayloadData } | { ok: false; error: string } {
  const cleanCode = input.code.trim().toUpperCase();
  if (cleanCode.length < 2) {
    return { ok: false, error: 'Escribe un código de al menos 2 caracteres.' };
  }
  if (cleanCode.length > 40) {
    return { ok: false, error: 'El código no puede tener más de 40 caracteres.' };
  }

  const isFixed = input.kind === 'gift_card' || input.discountType === 'fixed_cents';
  if (!Number.isFinite(input.value) || input.value <= 0) {
    return { ok: false, error: 'Ingresa un valor mayor a 0.' };
  }
  if (!isFixed && (input.value < 1 || input.value > 100)) {
    return { ok: false, error: 'El descuento en porcentaje debe estar entre 1% y 100%.' };
  }

  const discountValue = isFixed ? Math.round(input.value * 100) : Math.round(input.value);

  const remainingBalanceCents =
    input.kind === 'gift_card'
      ? input.id
        ? Math.max(
            0,
            Math.round(
              (Number.isFinite(input.remainingBalanceMxn) ? input.remainingBalanceMxn : 0) * 100,
            ),
          )
        : discountValue
      : null;

  if (remainingBalanceCents !== null && remainingBalanceCents > discountValue) {
    return {
      ok: false,
      error: 'El saldo disponible no puede superar el valor inicial de la tarjeta.',
    };
  }

  const minSubtotalCents = Math.max(
    0,
    Math.round((Number.isFinite(input.minSubtotalMxn) ? input.minSubtotalMxn : 0) * 100),
  );

  const maxUses =
    Number.isFinite(input.maxUses) && input.maxUses > 0
      ? Math.min(100_000, Math.round(input.maxUses))
      : null;

  const trimmedDate = input.expiresDate.trim();
  let expiresAt: string | null = null;
  if (trimmedDate.length > 0) {
    if (!DATE_KEY_RE.test(trimmedDate)) {
      return { ok: false, error: 'Elige una fecha de vencimiento válida.' };
    }
    const utcMinute = zonedDateTimeToUtc(trimmedDate, '23:59', tz);
    const parsed = utcMinute.getTime();
    if (Number.isNaN(parsed)) {
      return { ok: false, error: 'Ingresa una fecha de vencimiento válida.' };
    }
    expiresAt = new Date(parsed + 59_000).toISOString();
  }

  const data: CouponPayloadData = {
    code: cleanCode,
    kind: input.kind,
    discountType: isFixed ? 'fixed_cents' : 'percent',
    discountValue,
    remainingBalanceCents,
    maxUses,
    minSubtotalCents,
    expiresAt,
    recipientName: input.recipientName.trim() || null,
    isActive: input.isActive,
  };

  if (input.id) {
    data.id = input.id;
  } else if (input.kind === 'gift_card' && input.recordPayment) {
    data.recordPayment = true;
    data.paymentMethod = input.paymentMethod ?? 'cash';
  }

  return { ok: true, data };
}

export interface PackageEconomics {
  perSessionCents: number;
  regularTotalCents: number;
  savingsCents: number;
  savingsPercent: number;
  isMoreExpensive: boolean;
}

export function computePackageEconomics(params: {
  priceCents: number;
  totalSessions: number;
  servicePriceCents: number | null;
}): PackageEconomics {
  const sessions = Math.max(1, Math.round(params.totalSessions || 1));
  const price = Math.max(0, Math.round(params.priceCents));
  const unit = Math.max(0, Math.round(params.servicePriceCents ?? 0));
  const regularTotalCents = unit * sessions;
  const savingsCents = regularTotalCents - price;
  return {
    perSessionCents: Math.round(price / sessions),
    regularTotalCents,
    savingsCents,
    savingsPercent:
      regularTotalCents > 0 ? Math.round((savingsCents / regularTotalCents) * 100) : 0,
    isMoreExpensive: regularTotalCents > 0 && price > regularTotalCents,
  };
}
