import { humanizeError } from '@/lib/errors/humanize';
import {
  invalidateAdminDomain,
  mutateAdminOverviewCache,
} from '@/lib/hooks/useAdminCache';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { CashRegisterEntry, Coupon } from '@/lib/types';
import type { CouponPayloadData, ServicePackageCatalogRow } from './fidelizacionMetrics';

const FIDELIZACION_TIMEOUT_MS = 15_000;

function resolveActionError(
  res: { reason?: string; error?: string },
  timeoutMsg: string,
  networkMsg: string,
  fallbackMsg: string,
): string {
  if (res.reason === 'timeout') return timeoutMsg;
  if (res.reason === 'network') return networkMsg;
  return res.error || fallbackMsg;
}

export async function saveLoyaltyCoupon(
  data: CouponPayloadData,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const isEditing = Boolean(data.id);
  const res = await fetchJsonWithTimeout<{
    coupon?: Coupon;
    cashEntry?: CashRegisterEntry | null;
    error?: string;
  }>('/api/admin/operations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    timeoutMs: FIDELIZACION_TIMEOUT_MS,
    body: JSON.stringify({
      kind: 'coupon',
      data,
    }),
  });
  if (!res.ok) {
    return {
      ok: false,
      error: resolveActionError(
        res,
        'Guardar el código tardó demasiado. Intenta de nuevo.',
        'No se pudo conectar para guardar el código.',
        isEditing
          ? 'No se pudieron guardar los cambios del código.'
          : 'No se pudo crear el código.',
      ),
    };
  }
  const savedCoupon = res.data.coupon;
  const savedEntry = res.data.cashEntry ?? null;
  if (savedCoupon || savedEntry) {
    mutateAdminOverviewCache((current) => {
      if (!current) return current;
      const nextCoupons = savedCoupon
        ? current.coupons.some((item) => item.id === savedCoupon.id)
          ? current.coupons.map((item) => (item.id === savedCoupon.id ? savedCoupon : item))
          : [savedCoupon, ...current.coupons]
        : current.coupons;
      const nextCashEntries = savedEntry
        ? [savedEntry, ...current.cashEntries]
        : current.cashEntries;
      return {
        ...current,
        coupons: nextCoupons,
        cashEntries: nextCashEntries,
      };
    });
  }
  invalidateAdminDomain('loyalty', 'cash');
  return {
    ok: true,
    message: isEditing
      ? `Código ${data.code} actualizado.`
      : data.kind === 'gift_card'
        ? savedEntry
          ? 'Tarjeta de regalo activada y venta registrada en Caja.'
          : 'Tarjeta de regalo activada para tus clientas.'
        : 'Cupón activado en tu página de citas.',
  };
}

export async function toggleLoyaltyCouponActive(
  coupon: Coupon,
  nextActive: boolean,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const result = await saveLoyaltyCoupon({
    id: coupon.id,
    code: coupon.code,
    kind: coupon.kind,
    discountType: coupon.discountType,
    discountValue: coupon.discountValue,
    remainingBalanceCents: coupon.remainingBalanceCents,
    maxUses: coupon.maxUses,
    minSubtotalCents: coupon.minSubtotalCents,
    expiresAt: coupon.expiresAt,
    recipientName: coupon.recipientName,
    isActive: nextActive,
  });
  if (!result.ok) return result;
  return {
    ok: true,
    message: nextActive
      ? `Código ${coupon.code} activado.`
      : `Código ${coupon.code} pausado.`,
  };
}

export async function deleteLoyaltyCoupon(
  couponId: string,
  code: string,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const res = await fetchJsonWithTimeout<{
    ok?: boolean;
    code?: string;
    error?: string;
  }>(`/api/admin/operations?kind=coupon&id=${encodeURIComponent(couponId)}`, {
    method: 'DELETE',
    timeoutMs: FIDELIZACION_TIMEOUT_MS,
  });
  if (!res.ok) {
    return {
      ok: false,
      error:
        res.status === 404
          ? humanizeError(
              res.data?.error,
              'Este código ya no existe o fue eliminado anteriormente.',
            )
          : resolveActionError(
              res,
              'La eliminación del código tardó demasiado. Intenta de nuevo.',
              'No se pudo conectar para eliminar el código.',
              'No se pudo eliminar el código.',
            ),
    };
  }
  mutateAdminOverviewCache((current) =>
    current
      ? {
          ...current,
          coupons: current.coupons.filter((item) => item.id !== couponId),
        }
      : current,
  );
  invalidateAdminDomain('loyalty', 'cash');
  return {
    ok: true,
    message: `Código ${res.data.code || code} eliminado.`,
  };
}

export interface SaveServicePackageInput {
  id?: string;
  name: string;
  description: string;
  serviceId: string;
  totalSessions: number;
  priceMxn: number;
  validDays: number;
  isActive: boolean;
}

export async function saveServicePackage(
  input: SaveServicePackageInput,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const isEditing = Boolean(input.id);
  const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/packages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    timeoutMs: FIDELIZACION_TIMEOUT_MS,
    body: JSON.stringify({
      kind: 'catalog',
      ...(input.id ? { id: input.id } : {}),
      name: input.name,
      description: input.description,
      serviceId: input.serviceId,
      totalSessions: Math.max(2, Math.min(24, Math.round(input.totalSessions || 2))),
      priceCents: Math.max(0, Math.round((input.priceMxn || 0) * 100)),
      validDays:
        input.validDays > 0
          ? Math.max(7, Math.min(730, Math.round(input.validDays)))
          : null,
      isActive: input.isActive,
    }),
  });
  if (!res.ok) {
    return {
      ok: false,
      error: resolveActionError(
        res,
        'Guardar el paquete tardó demasiado. Intenta de nuevo.',
        'No se pudo conectar para guardar el paquete.',
        isEditing
          ? 'No se pudieron guardar los cambios del paquete.'
          : 'No se pudo crear el paquete de sesiones.',
      ),
    };
  }
  invalidateAdminDomain('packages');
  return {
    ok: true,
    message: isEditing
      ? `Paquete "${input.name}" actualizado.`
      : 'Paquete de sesiones guardado.',
  };
}

export async function toggleServicePackage(
  pkg: ServicePackageCatalogRow,
  nextActive: boolean,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/packages', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    timeoutMs: FIDELIZACION_TIMEOUT_MS,
    body: JSON.stringify({
      action: 'toggle_catalog',
      packageId: pkg.id,
      isActive: nextActive,
    }),
  });
  if (!res.ok) {
    return {
      ok: false,
      error: resolveActionError(
        res,
        'Actualizar el paquete tardó demasiado. Intenta de nuevo.',
        'No se pudo conectar para actualizar el paquete.',
        'No se pudo actualizar el paquete.',
      ),
    };
  }
  invalidateAdminDomain('packages');
  return {
    ok: true,
    message: nextActive
      ? `Paquete "${pkg.name}" activado.`
      : `Paquete "${pkg.name}" pausado.`,
  };
}
