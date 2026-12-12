import {
  invalidateAdminDomain,
  mutateAdminOverviewCache,
} from '@/lib/hooks/useAdminCache';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { StaffMember } from '@/lib/types';

const COMMISSION_TIMEOUT_MS = 15_000;

export async function updateStaffCommissionRate(
  staffMember: StaffMember,
  commissionPercent: number,
): Promise<{ ok: boolean; message?: string; error?: string }> {
  const safePercent = Math.max(0, Math.min(100, Math.round(commissionPercent)));
  const res = await fetchJsonWithTimeout<{
    staff?: StaffMember;
    error?: string;
  }>('/api/admin/team', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    timeoutMs: COMMISSION_TIMEOUT_MS,
    body: JSON.stringify({
      kind: 'staff',
      data: {
        id: staffMember.id,
        name: staffMember.name,
        commissionPercent: safePercent,
      },
    }),
  });
  if (!res.ok) {
    return {
      ok: false,
      error:
        res.reason === 'timeout'
          ? 'La actualización tardó demasiado. Intenta de nuevo.'
          : res.reason === 'network'
            ? 'No se pudo conectar para actualizar la comisión.'
            : res.error || 'No se pudo actualizar el porcentaje de comisión.',
    };
  }
  mutateAdminOverviewCache((current) =>
    current
      ? {
          ...current,
          staff: current.staff.map((member) =>
            member.id === staffMember.id
              ? {
                  ...member,
                  commissionPercent: res.data.staff?.commissionPercent ?? safePercent,
                }
              : member,
          ),
        }
      : current,
  );
  invalidateAdminDomain('staff', 'cash');
  return {
    ok: true,
    message: `Comisión de ${staffMember.name} actualizada a ${safePercent}%.`,
  };
}
