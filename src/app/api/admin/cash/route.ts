import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/admin-session';
import { ADMIN_ERROR_MESSAGES } from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { roleCanAccess } from '@/lib/rbac';
import { getRepository } from '@/lib/repositories/db';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const role = session.user.role;
  if (!roleCanAccess(role, 'cash') && role !== 'specialist') {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.forbidden },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const repo = getRepository();
  const data = await repo.getAdminCashDomainData({
    role,
    staffMemberId: session.user.staffMemberId,
  });
  return NextResponse.json(data, { headers: ADMIN_PRIVATE_HEADERS });
}
