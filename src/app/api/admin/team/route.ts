import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { invalidateAdminUserSessionCache, requireAdmin } from '@/lib/auth/admin-session';
import { invalidatePublicEdgeCache } from '@/lib/public/public-cache';
import { AdminTeamPostSchema } from '@/lib/contracts';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  parseAdminJsonBody,
} from '@/lib/http/admin-errors';
import {
  ADMIN_PRIVATE_HEADERS,
  withAdminPrivateHeaders,
} from '@/lib/http/admin-headers';
import { logError } from '@/lib/logger';
import {
  persistBrandMediaField,
  PolicyError,
  recordAuditEvent,
  upsertAdminUser,
  upsertStaffMember,
} from '@/lib/repositories/db';
import { checkRateLimit, getRequestIp } from '@/lib/security/rate-limit';

export async function POST(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const rawBody = parsedBody.data;

  try {
    const parsed = AdminTeamPostSchema.parse(rawBody);

    if (parsed.kind === 'admin_user') {
      if (session.user.role !== 'owner') {
        return NextResponse.json(
          {
            error:
              'Solo la dueña del salón puede invitar o cambiar permisos de acceso.',
          },
          { status: 403, headers: ADMIN_PRIVATE_HEADERS },
        );
      }
      const rate = checkRateLimit({
        bucket: 'admin:team-admin-user',
        key: `${session.user.id}:${getRequestIp(request)}`,
        limit: 15,
        windowMs: 5 * 60_000,
      });
      if (!rate.allowed) {
        return NextResponse.json(
          {
            code: 'RATE_LIMITED',
            error: 'Demasiados cambios de accesos. Espera unos minutos e intenta de nuevo.',
          },
          {
            status: 429,
            headers: withAdminPrivateHeaders({
              'Retry-After': String(rate.retryAfterSeconds),
              'X-RateLimit-Remaining': '0',
            }),
          },
        );
      }
      if (
        (parsed.data.id === session.user.id ||
          parsed.data.email.toLowerCase() === session.user.email.toLowerCase()) &&
        (!parsed.data.isActive || parsed.data.role !== 'owner')
      ) {
        return NextResponse.json(
          {
            code: 'SELF_ACCESS_LOCKED',
            error: 'No puedes desactivar ni quitar tu propio rol de dueña.',
          },
          { status: 400, headers: ADMIN_PRIVATE_HEADERS },
        );
      }
      const adminUser = await upsertAdminUser(parsed.data);
      invalidateAdminUserSessionCache();
      await recordAuditEvent({
        actor: {
          id: session.user.id,
          email: session.user.email,
          role: session.user.role,
          fullName: session.user.fullName,
        },
        action: 'admin_user_updated',
        entityType: 'admin_user',
        entityId: adminUser.id,
        metadata: {
          targetRole: adminUser.role,
          isActive: adminUser.isActive,
        },
      }).catch(() => {});
      return NextResponse.json({ adminUser }, { headers: ADMIN_PRIVATE_HEADERS });
    }

    if (session.user.role !== 'owner' && session.user.role !== 'admin') {
      return NextResponse.json(
        { error: ADMIN_ERROR_MESSAGES.forbidden },
        { status: 403, headers: ADMIN_PRIVATE_HEADERS },
      );
    }

    const staffInput =
      parsed.data.avatarUrl === undefined
        ? parsed.data
        : { ...parsed.data, avatarUrl: await persistBrandMediaField(parsed.data.avatarUrl) };
    const staff = await upsertStaffMember(staffInput);
    invalidatePublicEdgeCache('all');
    return NextResponse.json({ staff }, { headers: ADMIN_PRIVATE_HEADERS });
  } catch (err) {
    if (err instanceof PolicyError) {
      const status = err.code === 'STAFF_NOT_FOUND' ? 404 : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos del equipo e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_team_post_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No se pudo guardar el registro del equipo.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
