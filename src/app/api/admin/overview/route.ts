import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import { buildAdminOverviewPayload } from '@/lib/admin/overview-loader';
import { ADMIN_ERROR_MESSAGES } from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';

export const dynamic = 'force-dynamic';

const OverviewQuerySchema = z.object({
  scope: z.enum(['full', 'lite']).optional(),
});

export async function GET(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsed = OverviewQuerySchema.safeParse({
    scope: request.nextUrl.searchParams.get('scope') ?? undefined,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Vista solicitada no válida.' },
      { status: 400, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const payload = await buildAdminOverviewPayload(session, {
    scope: parsed.data.scope ?? 'full',
  });
  return NextResponse.json(payload, { headers: ADMIN_PRIVATE_HEADERS });
}
