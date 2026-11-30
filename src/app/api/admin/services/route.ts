import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import { CatalogMutationSchema } from '@/lib/contracts';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  parseAdminJsonBody,
} from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { logError } from '@/lib/logger';
import { invalidatePublicEdgeCache } from '@/lib/public/public-cache';
import {
  persistBrandMediaField,
  PolicyError,
  upsertAddon,
  upsertService,
  upsertServiceCategory,
} from '@/lib/repositories/db';

export async function POST(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
  if (session.user.role !== 'owner' && session.user.role !== 'admin') {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.forbidden },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const raw = parsedBody.data as { kind?: unknown; data?: unknown };

  try {
    const normalized =
      raw && typeof raw === 'object' && raw.kind === undefined
        ? { kind: 'service' as const, data: raw.data }
        : raw;
    const parsed = CatalogMutationSchema.parse(normalized);

    if (parsed.kind === 'category') {
      const category = await upsertServiceCategory(parsed.data);
      invalidatePublicEdgeCache('all');
      return NextResponse.json({ category }, { headers: ADMIN_PRIVATE_HEADERS });
    }
    if (parsed.kind === 'addon') {
      const addon = await upsertAddon(parsed.data);
      invalidatePublicEdgeCache('all');
      return NextResponse.json({ addon }, { headers: ADMIN_PRIVATE_HEADERS });
    }
    const serviceInput =
      parsed.data.imageUrl === undefined
        ? parsed.data
        : { ...parsed.data, imageUrl: await persistBrandMediaField(parsed.data.imageUrl) };
    const service = await upsertService(serviceInput);
    invalidatePublicEdgeCache('all');
    return NextResponse.json({ service }, { headers: ADMIN_PRIVATE_HEADERS });
  } catch (err) {
    if (err instanceof PolicyError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos del servicio e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_services_post_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos guardar el servicio. Intenta de nuevo en unos segundos.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
