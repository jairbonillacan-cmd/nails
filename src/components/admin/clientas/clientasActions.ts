import type { AdminOverviewPayload } from '@/components/admin/AdminProvider';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { computeClientLoyaltySummary } from '@/lib/loyalty/stamps';
import type { ClientProfile } from '@/lib/types';
import {
  getInitialLetter,
  type BannerNotice,
  type ClientPackageRow,
} from './clientasTypes';

export interface ClientNoShowStats {
  noShowCount: number;
  completedCount: number;
  evaluatedCount: number;
  ratePercent: number;
}

const CLIENTAS_REQUEST_TIMEOUT_MS = 15_000;

export function buildVisitCountByClient(
  data: AdminOverviewPayload | null,
): Map<string, number> {
  const map = new Map<string, number>();
  if (!data) return map;
  for (const b of data.bookings) {
    if (b.status !== 'completed') continue;
    map.set(b.clientId, (map.get(b.clientId) ?? 0) + 1);
  }
  return map;
}

export function buildPendingCollectionByClient(
  uncollected: readonly Pick<
    AdminOverviewPayload['uncollectedBookings'][number],
    'clientId' | 'remainingCents'
  >[],
): Map<string, number> {
  const totals = new Map<string, number>();
  for (const row of uncollected) {
    const remaining = Math.max(0, Math.round(row.remainingCents || 0));
    if (remaining === 0) continue;
    totals.set(row.clientId, (totals.get(row.clientId) ?? 0) + remaining);
  }
  return totals;
}

export function buildNoShowStatsByClient(
  data: AdminOverviewPayload | null,
): Map<string, ClientNoShowStats> {
  const map = new Map<string, ClientNoShowStats>();
  if (!data) return map;
  const counts = new Map<string, { completed: number; noShow: number }>();
  for (const b of data.bookings) {
    if (b.status !== 'completed' && b.status !== 'no_show') continue;
    const entry = counts.get(b.clientId) ?? { completed: 0, noShow: 0 };
    if (b.status === 'completed') entry.completed += 1;
    else entry.noShow += 1;
    counts.set(b.clientId, entry);
  }
  for (const client of data.clients) {
    const entry = counts.get(client.id) ?? { completed: 0, noShow: 0 };
    const noShowCount = Math.max(client.noShowCount, entry.noShow);
    const completedCount = entry.completed;
    const evaluatedCount = completedCount + noShowCount;
    const ratePercent =
      evaluatedCount > 0 ? Math.round((noShowCount / evaluatedCount) * 100) : 0;
    map.set(client.id, {
      noShowCount,
      completedCount,
      evaluatedCount,
      ratePercent,
    });
  }
  return map;
}

export function buildLoyaltyByClientId(
  data: AdminOverviewPayload | null,
): Map<string, ReturnType<typeof computeClientLoyaltySummary>> {
  const map = new Map<string, ReturnType<typeof computeClientLoyaltySummary>>();
  if (!data || !data.loyaltyProgram) return map;
  const rewardServiceName = data.loyaltyProgram.rewardServiceId
    ? (data.services.find((s) => s.id === data.loyaltyProgram?.rewardServiceId)?.name ??
      null)
    : null;
  for (const client of data.clients) {
    map.set(
      client.id,
      computeClientLoyaltySummary(
        data.loyaltyProgram,
        data.loyaltyStamps,
        client.id,
        rewardServiceName,
      ),
    );
  }
  return map;
}

export function filterClientRows(
  data: AdminOverviewPayload | null,
  query: string,
  onlyBirthdays: boolean,
  currentMonth: string,
): ClientProfile[] {
  if (!data) return [];
  const trimmed = query.trim();
  const q = trimmed.toLowerCase();
  const qDigits = trimmed.replace(/\D/g, '');
  const filtered = data.clients.filter((c) => {
    if (onlyBirthdays && (!c.birthday || c.birthday.slice(5, 7) !== currentMonth)) {
      return false;
    }
    if (!trimmed) return true;
    const phoneDigits = c.phoneE164.replace(/\D/g, '');
    return (
      c.fullName.toLowerCase().includes(q) ||
      c.phoneE164.toLowerCase().includes(q) ||
      (qDigits.length >= 4 && phoneDigits.includes(qDigits)) ||
      (c.email || '').toLowerCase().includes(q) ||
      (c.instagramHandle || '').toLowerCase().includes(q) ||
      c.notes.toLowerCase().includes(q)
    );
  });
  return filtered.toSorted((a, b) => a.fullName.localeCompare(b.fullName, 'es'));
}

export function groupClientsByLetter(
  rows: readonly ClientProfile[],
): Array<[string, ClientProfile[]]> {
  const groups = new Map<string, ClientProfile[]>();
  for (const client of rows) {
    const letter = getInitialLetter(client.fullName);
    const list = groups.get(letter) ?? [];
    list.push(client);
    groups.set(letter, list);
  }
  return Array.from(groups.entries()).toSorted(([a], [b]) => {
    if (a === '#') return 1;
    if (b === '#') return -1;
    return a.localeCompare(b, 'es');
  });
}

export function buildReturningClients(
  data: AdminOverviewPayload | null,
  visitCountByClient: ReadonlyMap<string, number>,
): Array<{ client: ClientProfile; visits: number }> {
  if (!data) return [];
  return data.clients
    .map((client) => ({
      client,
      visits: visitCountByClient.get(client.id) ?? 0,
    }))
    .filter((entry) => entry.visits >= 2)
    .toSorted((a, b) => b.visits - a.visits);
}

export function groupPackagesByClientId(
  clientPackages: readonly ClientPackageRow[],
): Map<string, ClientPackageRow[]> {
  const map = new Map<string, ClientPackageRow[]>();
  for (const pkg of clientPackages) {
    const list = map.get(pkg.clientId) ?? [];
    list.push(pkg);
    map.set(pkg.clientId, list);
  }
  return map;
}

export async function saveClientProfileRequest(input: {
  clientId: string;
  fullName?: string;
  phone?: string;
  notes: string;
  birthday: string | null;
  email: string | null;
  instagramHandle: string | null;
}): Promise<string | null> {
  const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/clients', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    timeoutMs: CLIENTAS_REQUEST_TIMEOUT_MS,
  });
  if (!res.ok) {
    if (res.reason === 'timeout') {
      return 'La solicitud tardó demasiado al guardar la ficha. Intenta de nuevo.';
    }
    if (res.reason === 'network') {
      return 'No se pudo conectar para guardar la ficha.';
    }
    if (res.status === 409) {
      return res.data?.error || 'Ya existe otra clienta registrada con ese WhatsApp.';
    }
    return res.error || 'No se pudo actualizar la ficha.';
  }
  return null;
}

export async function createClientProfileRequest(input: {
  fullName: string;
  phone: string;
  email: string | null;
  instagramHandle: string | null;
  birthday: string | null;
  technicalNotes: string;
}): Promise<{ ok: boolean; error?: string; conflict?: boolean }> {
  const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/clients', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    timeoutMs: CLIENTAS_REQUEST_TIMEOUT_MS,
  });
  if (!res.ok) {
    if (res.reason === 'timeout') {
      return {
        ok: false,
        error: 'La solicitud tardó demasiado al guardar la clienta. Intenta de nuevo.',
      };
    }
    if (res.reason === 'network') {
      return {
        ok: false,
        error: 'No se pudo conectar para guardar la clienta.',
      };
    }
    if (res.status === 409) {
      return {
        ok: false,
        conflict: true,
        error: res.data?.error || 'Ya existe una clienta registrada con ese WhatsApp.',
      };
    }
    return { ok: false, error: res.error || 'Revisa los datos ingresados.' };
  }
  return { ok: true };
}

export async function deleteClientProfileRequest(
  clientId: string,
): Promise<{ ok: boolean; error?: string; code?: string }> {
  const res = await fetchJsonWithTimeout<{
    error?: string;
    code?: string;
  }>(`/api/admin/clients?id=${encodeURIComponent(clientId)}`, {
    method: 'DELETE',
    timeoutMs: CLIENTAS_REQUEST_TIMEOUT_MS,
  });
  if (!res.ok) {
    if (res.reason === 'timeout') {
      return {
        ok: false,
        error: 'La solicitud tardó demasiado al eliminar la clienta. Intenta de nuevo.',
      };
    }
    if (res.reason === 'network') {
      return {
        ok: false,
        error: 'No se pudo conectar para eliminar la clienta.',
      };
    }
    if (res.status === 409) {
      return {
        ok: false,
        code: res.data?.code || 'CLIENT_HAS_HISTORY',
        error:
          res.data?.error ||
          'No se puede eliminar esta clienta porque ya tiene citas o paquetes registrados.',
      };
    }
    return {
      ok: false,
      code: res.data?.code,
      error: res.error || 'No se pudo eliminar la clienta.',
    };
  }
  return { ok: true };
}

export async function dispatchRetentionCampaignRequest(params: {
  kind: 'birthday' | 'reactivation';
  clientId: string;
  clientName: string;
  messagePreview: string;
  fallbackUrl: string;
}): Promise<{ ok: boolean; notice: BannerNotice; targetUrl?: string }> {
  const res = await fetchJsonWithTimeout<{
    error?: string;
    whatsappUrl?: string;
  }>('/api/admin/campaigns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: params.kind,
      clientId: params.clientId,
      messagePreview: params.messagePreview,
    }),
    timeoutMs: CLIENTAS_REQUEST_TIMEOUT_MS,
  });
  if (!res.ok) {
    return {
      ok: false,
      notice: {
        status: 'error',
        title:
          res.reason === 'timeout'
            ? 'La solicitud tardó demasiado al registrar el mensaje. Intenta de nuevo.'
            : res.reason === 'network'
              ? 'No se pudo conectar para registrar el mensaje.'
              : res.error || 'No se pudo registrar el envío.',
      },
    };
  }
  const targetUrl = res.data.whatsappUrl || params.fallbackUrl;
  return {
    ok: true,
    targetUrl,
    notice: {
      status: 'success',
      title:
        params.kind === 'birthday'
          ? `Felicitación de cumpleaños lista para ${params.clientName}.`
          : `Mensaje de regreso listo para ${params.clientName}.`,
      whatsappUrl: targetUrl,
    },
  };
}

export async function assignClientPackageRequest(
  targetClientId: string,
  targetPackageId: string,
  notesText: string,
  payment?: { recordPayment: boolean; paymentMethod?: 'cash' | 'card' | 'transfer' },
): Promise<{ ok: boolean; notice: BannerNotice; recordedCash?: boolean }> {
  const res = await fetchJsonWithTimeout<{ error?: string; cashEntry?: unknown | null }>(
    '/api/admin/packages',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'assign',
        clientId: targetClientId,
        packageId: targetPackageId,
        notes: notesText.trim(),
        ...(payment?.recordPayment
          ? { recordPayment: true, paymentMethod: payment.paymentMethod ?? 'cash' }
          : {}),
      }),
      timeoutMs: CLIENTAS_REQUEST_TIMEOUT_MS,
    },
  );
  if (!res.ok) {
    return {
      ok: false,
      notice: {
        status: 'error',
        title:
          res.reason === 'timeout'
            ? 'La solicitud tardó demasiado al asignar el paquete. Intenta de nuevo.'
            : res.reason === 'network'
              ? 'No se pudo conectar para asignar el paquete.'
              : res.error || 'No se pudo asignar el paquete.',
      },
    };
  }
  const recordedCash = Boolean(res.data.cashEntry);
  return {
    ok: true,
    recordedCash,
    notice: {
      status: 'success',
      title: recordedCash
        ? 'Paquete asignado y cobro registrado en Caja.'
        : 'Paquete asignado a la clienta.',
    },
  };
}

export async function redeemClientPackageSessionRequest(
  pkg: ClientPackageRow,
): Promise<{ ok: boolean; notice: BannerNotice }> {
  const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/packages', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'redeem', clientPackageId: pkg.id }),
    timeoutMs: CLIENTAS_REQUEST_TIMEOUT_MS,
  });
  if (!res.ok) {
    return {
      ok: false,
      notice: {
        status: 'error',
        title:
          res.reason === 'timeout'
            ? 'La solicitud tardó demasiado al descontar la sesión. Intenta de nuevo.'
            : res.reason === 'network'
              ? 'No se pudo conectar para descontar la sesión.'
              : res.error || 'No se pudo descontar la sesión.',
      },
    };
  }
  return {
    ok: true,
    notice: {
      status: 'success',
      title: `Se descontó 1 sesión de "${pkg.packageName}" (${pkg.clientName}).`,
    },
  };
}

export async function cancelClientPackageRequest(
  pkg: ClientPackageRow,
): Promise<{ ok: boolean; notice: BannerNotice }> {
  const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/packages', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'cancel_client_package', clientPackageId: pkg.id }),
    timeoutMs: CLIENTAS_REQUEST_TIMEOUT_MS,
  });
  if (!res.ok) {
    return {
      ok: false,
      notice: {
        status: 'error',
        title:
          res.reason === 'timeout'
            ? 'La solicitud tardó demasiado al cancelar el paquete. Intenta de nuevo.'
            : res.reason === 'network'
              ? 'No se pudo conectar para cancelar el paquete.'
              : res.error || 'No se pudo cancelar el paquete.',
      },
    };
  }
  return {
    ok: true,
    notice: {
      status: 'success',
      title: `Paquete "${pkg.packageName}" de ${pkg.clientName} cancelado.`,
    },
  };
}
