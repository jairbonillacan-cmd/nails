import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import { CreateClientSchema, PatchClientSchema } from '@/lib/contracts';
import { DeleteClientQuerySchema } from '@/lib/contracts/clients';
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
  createClientProfile,
  deleteClientProfile,
  getClientArcoExportAsync,
  getInactiveClientsAsync,
  getNearRewardClientsAsync,
  listClientsAsync,
  PolicyError,
  recordAuditEvent,
  updateClientNotes,
} from '@/lib/repositories/db';
import { checkRateLimit, getRequestIp } from '@/lib/security/rate-limit';

export async function GET(request: NextRequest) {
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

  const { searchParams } = new URL(request.url);
  const exportClientId = searchParams.get('exportClientId')?.trim();
  if (exportClientId) {
    const rate = checkRateLimit({
      bucket: 'admin:clients-arco-export',
      key: `${session.user.id}:${getRequestIp(request)}`,
      limit: 15,
      windowMs: 5 * 60_000,
    });
    if (!rate.allowed) {
      return NextResponse.json(
        {
          code: 'RATE_LIMITED',
          error:
            'Demasiadas descargas de datos seguidas. Espera unos minutos antes de volver a descargar.',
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

    const exported = await getClientArcoExportAsync(exportClientId);
    if (!exported) {
      return NextResponse.json(
        { error: 'Clienta no encontrada' },
        { status: 404, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    const safeFileId = exportClientId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'client';
    await recordAuditEvent({
      actor: {
        id: session.user.id,
        email: session.user.email,
        role: session.user.role,
        fullName: session.user.fullName,
      },
      action: 'client_arco_exported',
      entityType: 'client',
      entityId: exportClientId,
      metadata: {},
    }).catch(() => {});
    return new NextResponse(JSON.stringify(exported, null, 2), {
      status: 200,
      headers: withAdminPrivateHeaders({
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="arco-${safeFileId}.json"`,
      }),
    });
  }

  const inactiveDaysParam = searchParams.get('inactiveDays')?.trim();
  if (inactiveDaysParam) {
    const parsedDays = Number(inactiveDaysParam);
    if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > 3650) {
      return NextResponse.json(
        { error: 'Los días sin visita deben ser un número entre 1 y 3650.' },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    const [inactiveClients, nearRewardClients] = await Promise.all([
      getInactiveClientsAsync(parsedDays),
      getNearRewardClientsAsync(),
    ]);
    return NextResponse.json(
      {
        inactiveDays: parsedDays,
        clients: inactiveClients,
        nearRewardClients,
      },
      { headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const [clients, nearRewardClients] = await Promise.all([
    listClientsAsync(),
    getNearRewardClientsAsync(),
  ]);
  return NextResponse.json(
    {
      clients,
      nearRewardClients,
    },
    { headers: ADMIN_PRIVATE_HEADERS },
  );
}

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
  const rawBody = parsedBody.data;

  try {
    const parsed = CreateClientSchema.parse(rawBody);
    const client = await createClientProfile({
      fullName: parsed.fullName,
      phone: parsed.phone,
      email: parsed.email || null,
      instagramHandle: parsed.instagramHandle,
      birthday: parsed.birthday || null,
      notes: parsed.technicalNotes ?? parsed.notes ?? '',
    });
    return NextResponse.json(
      { client },
      { status: 201, headers: ADMIN_PRIVATE_HEADERS },
    );
  } catch (err) {
    if (err instanceof PolicyError) {
      const status = err.code === 'CLIENT_EXISTS' ? 409 : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos de la clienta e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_clients_post_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No se pudo registrar la clienta.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}

export async function PATCH(request: NextRequest) {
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
  const rawBody = parsedBody.data;

  try {
    const parsed = PatchClientSchema.parse(rawBody);
    const client = await updateClientNotes({
      clientId: parsed.clientId,
      fullName: parsed.fullName,
      phone: parsed.phone,
      notes: parsed.technicalNotes ?? parsed.notes,
      birthday: parsed.birthday,
      email: parsed.email === '' ? null : parsed.email,
      instagramHandle: parsed.instagramHandle,
    });
    return NextResponse.json({ client }, { headers: ADMIN_PRIVATE_HEADERS });
  } catch (err) {
    if (err instanceof PolicyError) {
      const status =
        err.code === 'CLIENT_NOT_FOUND'
          ? 404
          : err.code === 'CLIENT_EXISTS'
            ? 409
            : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos de la clienta e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_clients_patch_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos guardar los cambios de la clienta. Intenta de nuevo en unos segundos.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}

export async function DELETE(request: NextRequest) {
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

  const rate = checkRateLimit({
    bucket: 'admin:clients-delete',
    key: `${session.user.id}:${getRequestIp(request)}`,
    limit: 20,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        code: 'RATE_LIMITED',
        error: 'Demasiadas eliminaciones seguidas. Espera unos segundos e intenta de nuevo.',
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

  try {
    const { searchParams } = new URL(request.url);
    const parsed = DeleteClientQuerySchema.parse({
      id: searchParams.get('id')?.trim() ?? '',
    });
    const deleted = await deleteClientProfile(parsed.id);
    await recordAuditEvent({
      actor: {
        id: session.user.id,
        email: session.user.email,
        role: session.user.role,
        fullName: session.user.fullName,
      },
      action: 'client_deleted',
      entityType: 'client',
      entityId: deleted.id,
      metadata: {},
    }).catch(() => {});
    return NextResponse.json(
      {
        ok: true,
        deletedId: deleted.id,
        fullName: deleted.fullName,
      },
      { headers: ADMIN_PRIVATE_HEADERS },
    );
  } catch (err) {
    if (err instanceof PolicyError) {
      const status =
        err.code === 'CLIENT_NOT_FOUND'
          ? 404
          : err.code === 'CLIENT_HAS_HISTORY'
            ? 409
            : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'No pudimos identificar a esta clienta. Actualiza la lista e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_clients_delete_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos eliminar la clienta. Intenta de nuevo en unos segundos.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
