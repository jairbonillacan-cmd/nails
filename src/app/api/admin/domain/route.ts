import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import { ADMIN_ERROR_MESSAGES } from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { toAdminCalendarConnectionDTO } from '@/lib/public-dto';
import { roleCanAccess } from '@/lib/rbac';
import { getRepository } from '@/lib/repositories/db';

export const dynamic = 'force-dynamic';

const DomainQuerySchema = z.object({
  scope: z.enum(['loyalty', 'brand', 'settings', 'integrations']),
});

export async function GET(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsed = DomainQuerySchema.safeParse({
    scope: request.nextUrl.searchParams.get('scope') ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Sección solicitada no válida.' },
      { status: 400, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const role = session.user.role;
  const repo = getRepository();
  const { scope } = parsed.data;

  if (scope === 'loyalty') {
    if (!roleCanAccess(role, 'loyalty')) {
      return NextResponse.json(
        { error: ADMIN_ERROR_MESSAGES.forbidden },
        { status: 403, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    const payload = await repo.getAdminLoyaltyDomainData();
    return NextResponse.json(payload, { headers: ADMIN_PRIVATE_HEADERS });
  }

  if (scope === 'brand') {
    if (!roleCanAccess(role, 'brand')) {
      return NextResponse.json(
        { error: ADMIN_ERROR_MESSAGES.forbidden },
        { status: 403, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    const payload = await repo.getAdminBrandDomainData();
    return NextResponse.json(payload, { headers: ADMIN_PRIVATE_HEADERS });
  }

  if (scope === 'settings') {
    if (!roleCanAccess(role, 'settings')) {
      return NextResponse.json(
        { error: ADMIN_ERROR_MESSAGES.forbidden },
        { status: 403, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    const payload = await repo.getAdminSettingsDomainData({ role });
    return NextResponse.json(payload, { headers: ADMIN_PRIVATE_HEADERS });
  }

  if (!roleCanAccess(role, 'integrations') && !roleCanAccess(role, 'whatsapp')) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.forbidden },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
  const rawIntegrations = await repo.getAdminIntegrationsDomainData({
    role,
    staffMemberId: session.user.staffMemberId,
  });
  return NextResponse.json(
    {
      workflows: rawIntegrations.workflows,
      notifications: rawIntegrations.notifications,
      calendarConnections: rawIntegrations.calendarConnections.map(
        toAdminCalendarConnectionDTO,
      ),
    },
    { headers: ADMIN_PRIVATE_HEADERS },
  );
}
