import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/admin-session';
import {
  WhatsAppThreadsQuerySchema,
  type WhatsAppThreadsListResponseDTO,
} from '@/lib/contracts';
import {
  getRuntimeIntegrationStatus,
  isWhatsAppCoexistenceEnabled,
} from '@/lib/env';
import { getWhatsAppMonthKey } from '@/lib/integrations/whatsapp-templates';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
} from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { getRepository } from '@/lib/repositories/db';
import { isSupabaseEnabled } from '@/lib/repositories/supabase-client';

export const dynamic = 'force-dynamic';

const PRIVATE_NO_STORE = ADMIN_PRIVATE_HEADERS;

export async function GET(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: PRIVATE_NO_STORE },
    );
  }
  if (session.user.role !== 'owner' && session.user.role !== 'admin') {
    return NextResponse.json(
      { error: 'No tienes permisos para acceder a la bandeja de WhatsApp.' },
      { status: 403, headers: PRIVATE_NO_STORE },
    );
  }

  const { searchParams } = new URL(request.url);
  const parsedQuery = WhatsAppThreadsQuerySchema.safeParse({
    filter: searchParams.get('filter') ?? undefined,
    q: searchParams.get('q') ?? undefined,
    phone: searchParams.get('phone') ?? undefined,
    clientId: searchParams.get('clientId') ?? undefined,
    limit: searchParams.get('limit') ?? undefined,
  });

  if (!parsedQuery.success) {
    return NextResponse.json(
      {
        error: formatAdminValidationError(
          parsedQuery.error,
          'Revisa los filtros de búsqueda e intenta de nuevo.',
        ),
      },
      { status: 400, headers: PRIVATE_NO_STORE },
    );
  }

  const now = new Date();
  const nowMs = now.getTime();
  const repo = getRepository();
  const env = getRuntimeIntegrationStatus();
  const salonSettings = await repo.getSalonSettings();
  const tz = salonSettings.timezone || 'America/Mexico_City';
  const monthKey = getWhatsAppMonthKey(now, tz);

  const [{ threads, summary }, quota] = await Promise.all([
    repo.listWhatsAppThreads({
      filter: parsedQuery.data.filter,
      q: parsedQuery.data.q,
      phone: parsedQuery.data.phone,
      clientId: parsedQuery.data.clientId,
      limit: parsedQuery.data.limit,
      role: session.user.role,
      staffMemberId: session.user.staffMemberId,
      nowMs,
    }),
    repo.getWhatsAppMonthlyUsage(monthKey),
  ]);

  const payload: WhatsAppThreadsListResponseDTO = {
    threads,
    summary,
    mode: isSupabaseEnabled() ? 'supabase' : 'demo',
    cloudConfigured: env.whatsappCloudConfigured,
    coexistenceEnabled: isWhatsAppCoexistenceEnabled(),
    quota,
    serverNowIso: now.toISOString(),
  };

  return NextResponse.json(payload, { headers: PRIVATE_NO_STORE });
}
