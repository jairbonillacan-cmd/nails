import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import { CajaConfigSchema } from '@/lib/contracts/brand';
import { normalizeExpenseCategories, resolveCajaConfig } from '@/lib/caja/caja-config';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  parseAdminJsonBody,
} from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { logError } from '@/lib/logger';
import { PolicyError, recordAuditEvent, updateSalonSettings } from '@/lib/repositories/db';

export async function PUT(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
  if (session.user.role !== 'owner' && session.user.role !== 'admin') {
    return NextResponse.json(
      { code: 'FORBIDDEN', error: 'Solo dueña o recepción pueden personalizar la caja.' },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  try {
    const raw = z.object({ cajaConfig: z.unknown() }).strict().parse(parsedBody.data);
    const candidate = CajaConfigSchema.parse(raw.cajaConfig);
    const cajaConfig = {
      ...candidate,
      expenseCategories: normalizeExpenseCategories(candidate.expenseCategories),
    };
    const settings = await updateSalonSettings({ landingContent: { cajaConfig } });
    await recordAuditEvent({
      actor: {
        id: session.user.id,
        email: session.user.email,
        role: session.user.role,
        fullName: session.user.fullName,
      },
      action: 'settings_updated',
      entityType: 'caja_config',
      entityId: 'default',
      metadata: {},
    }).catch(() => {});
    return NextResponse.json(
      { cajaConfig: resolveCajaConfig(settings.landingContent) },
      { headers: ADMIN_PRIVATE_HEADERS },
    );
  } catch (err) {
    if (err instanceof PolicyError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        {
          code: 'INVALID_CAJA_CONFIG',
          error: formatAdminValidationError(err, 'Revisa la configuración de caja e intenta de nuevo.'),
        },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_caja_config_put_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos guardar la configuración de caja. Intenta de nuevo en unos segundos.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
