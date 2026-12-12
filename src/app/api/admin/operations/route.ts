import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSession, requireAdmin } from '@/lib/auth/admin-session';
import { AdminOperationsPostSchema } from '@/lib/contracts';
import { resolveCajaConfig } from '@/lib/caja/caja-config';
import {
  AdminOperationsDeleteQuerySchema,
  AdminOperationsPatchSchema,
} from '@/lib/contracts/operations';
import {
  formatCashEntryTypeLabel,
  formatPaymentMethodLabel,
} from '@/lib/format';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  parseAdminJsonBody,
} from '@/lib/http/admin-errors';
import {
  ADMIN_PRIVATE_HEADERS,
  withAdminPrivateHeaders,
} from '@/lib/http/admin-headers';
import { limitAdminExpensiveRequest } from '@/lib/http/admin-rate-limit';
import { logError, logInfo } from '@/lib/logger';
import { toAdminCalendarConnectionDTO } from '@/lib/public-dto';
import {
  addCashEntry,
  adjustInventoryItem,
  deleteCashEntry,
  deleteCoupon,
  getRepository,
  PolicyError,
  recordAuditEvent,
  resetClientOperationalData,
  updateCalendarConnection,
  updateCashEntry,
  updateWaitlistStatus,
  updateWorkflow,
  upsertCoupon,
  verifyStoredOwnerPinAsync,
} from '@/lib/repositories/db';
import { serializeCsv } from '@/lib/sanitize';
import { checkEdgeAwareRateLimit, checkRateLimit, getRequestIp } from '@/lib/security/rate-limit';

async function enforceOwnerPinGate(
  request: NextRequest,
  session: NonNullable<Awaited<ReturnType<typeof requireAdmin>>>,
  requiredMessage: string,
  source = 'operations_action',
): Promise<NextResponse | null> {
  const settings = await getRepository().getSalonSettings();
  const providedPin = request.headers.get('x-owner-pin') ?? undefined;
  const ownerPinGateActive = Boolean(
    (settings.ownerPinEnabled && settings.ownerPinHash) || providedPin?.trim(),
  );
  if (ownerPinGateActive) {
    const actorPinRate = await checkEdgeAwareRateLimit({
      bucket: 'admin:owner-pin',
      key: session.user.id,
      limit: 10,
      windowMs: 5 * 60_000,
      bindingName: 'OTP_WRITE_LIMITER',
    });
    const salonPinRate = actorPinRate.allowed
      ? await checkEdgeAwareRateLimit({
          bucket: 'admin:owner-pin-salon',
          key: 'salon',
          limit: 25,
          windowMs: 5 * 60_000,
          bindingName: 'OTP_WRITE_LIMITER',
        })
      : actorPinRate;
    const pinRate = actorPinRate.allowed ? salonPinRate : actorPinRate;
    if (!pinRate.allowed) {
      return NextResponse.json(
        {
          code: 'RATE_LIMITED',
          error:
            'Demasiados intentos de PIN de autorización. Espera unos minutos e intenta de nuevo.',
        },
        {
          status: 429,
          headers: withAdminPrivateHeaders({
            'Retry-After': String(pinRate.retryAfterSeconds),
            'X-RateLimit-Remaining': '0',
          }),
        },
      );
    }
  }

  const pinCheck = await verifyStoredOwnerPinAsync(providedPin, settings);
  if (pinCheck.required && !pinCheck.valid) {
    const hasAttempt = Boolean(providedPin?.trim());
    if (hasAttempt) {
      await recordAuditEvent({
        actor: {
          id: session.user.id,
          email: session.user.email,
          role: session.user.role,
          fullName: session.user.fullName,
        },
        action: 'owner_pin_failed',
        entityType: 'settings',
        entityId: 'owner_pin',
        metadata: { source },
      }).catch(() => {});
    }
    return NextResponse.json(
      {
        code: hasAttempt ? 'OWNER_PIN_INVALID' : 'OWNER_PIN_REQUIRED',
        error: hasAttempt
          ? 'El PIN de autorización de dueña es incorrecto.'
          : requiredMessage,
      },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
  return null;
}

export async function GET(request: NextRequest) {
  const session = await requireAdmin(['owner', 'admin'], request);
  if (!session) {
    const authenticated = await getAdminSession(request);
    return NextResponse.json(
      {
        error: authenticated
          ? ADMIN_ERROR_MESSAGES.forbidden
          : ADMIN_ERROR_MESSAGES.unauthenticated,
      },
      { status: authenticated ? 403 : 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const { searchParams } = new URL(request.url);
  if (searchParams.get('export') === 'csv') {
    const limited = limitAdminExpensiveRequest('csvExport', session.user.id);
    if (limited) return limited;

    const pinBlock = await enforceOwnerPinGate(
      request,
      session,
      'Descargar el archivo para Excel requiere el PIN de autorización de dueña.',
      'csv_export',
    );
    if (pinBlock) return pinBlock;

    const repo = getRepository();
    const [settings, cashEntries] = await Promise.all([
      repo.getSalonSettings(),
      repo.listCashEntries(),
    ]);
    const currency = settings.currency || 'MXN';
    const headers = [
      'Fecha',
      'Tipo',
      'Descripción',
      'Forma de pago',
      `Monto (${currency})`,
      `Propina (${currency})`,
      `Comisión (${currency})`,
      'Registrado por',
    ];
    const rows = cashEntries.map((e) => [
      e.occurredAt,
      formatCashEntryTypeLabel(e.entryType),
      e.description,
      formatPaymentMethodLabel(e.paymentMethod),
      (e.amountCents / 100).toFixed(2),
      (e.tipCents / 100).toFixed(2),
      (e.commissionCents / 100).toFixed(2),
      e.recordedBy,
    ]);
    const csv = serializeCsv(headers, rows);

    await recordAuditEvent({
      actor: {
        id: session.user.id,
        email: session.user.email,
        role: session.user.role,
        fullName: session.user.fullName,
      },
      action: 'csv_exported',
      entityType: 'cash_register',
      entityId: 'cash-entries',
      metadata: { rowCount: rows.length },
    });

    return new NextResponse(csv, {
      status: 200,
      headers: withAdminPrivateHeaders({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="nails-reporte-caja.csv"',
      }),
    });
  }

  return NextResponse.json({ ok: true }, { headers: ADMIN_PRIVATE_HEADERS });
}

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
    const parsed = AdminOperationsPostSchema.parse(rawBody);

    if (parsed.kind === 'calendar') {
      const canManageOwnCalendar =
        session.user.role === 'specialist' &&
        Boolean(session.user.staffMemberId) &&
        parsed.staffId === session.user.staffMemberId;
      if (session.user.role !== 'owner' && !canManageOwnCalendar) {
        return NextResponse.json(
          { error: ADMIN_ERROR_MESSAGES.forbidden },
          { status: 403, headers: ADMIN_PRIVATE_HEADERS },
        );
      }
      const connection = await updateCalendarConnection(parsed.staffId, parsed.patch);
      return NextResponse.json(
        {
          connection: toAdminCalendarConnectionDTO(connection),
        },
        { headers: ADMIN_PRIVATE_HEADERS },
      );
    }

    if (session.user.role !== 'owner' && session.user.role !== 'admin') {
      return NextResponse.json(
        { error: ADMIN_ERROR_MESSAGES.forbidden },
        { status: 403, headers: ADMIN_PRIVATE_HEADERS },
      );
    }

    if (parsed.kind === 'cash') {
      let resolvedCommissionCents = parsed.data.commissionCents ?? 0;
      if (
        parsed.data.commissionCents === undefined &&
        parsed.data.staffId &&
        parsed.data.amountCents > 0 &&
        (parsed.data.entryType === 'service_income' ||
          parsed.data.entryType === 'product_sale')
      ) {
        const repo = getRepository();
        const [settings, staffMember] = await Promise.all([
          repo.getSalonSettings(),
          parsed.data.entryType === 'service_income'
            ? repo.getStaffMemberById(parsed.data.staffId)
            : Promise.resolve(null),
        ]);
        if (parsed.data.entryType === 'service_income') {
          const pct = staffMember?.commissionPercent ?? settings.defaultCommissionPercent;
          resolvedCommissionCents = Math.round((parsed.data.amountCents * pct) / 100);
        } else {
          const retailPct = resolveCajaConfig(settings.landingContent).retailCommissionPercent;
          resolvedCommissionCents = Math.round((parsed.data.amountCents * retailPct) / 100);
        }
      }
      const entry = await addCashEntry({
        ...parsed.data,
        commissionCents: resolvedCommissionCents,
        recordedBy: session.user.fullName,
      });
      return NextResponse.json({ entry }, { headers: ADMIN_PRIVATE_HEADERS });
    }

    if (parsed.kind === 'cash_update') {
      const entry = await updateCashEntry(parsed.id, parsed.data);
      return NextResponse.json({ entry }, { headers: ADMIN_PRIVATE_HEADERS });
    }

    if (parsed.kind === 'cash_delete') {
      const deleted = await deleteCashEntry(parsed.id);
      return NextResponse.json(
        {
          ok: true,
          deletedId: deleted.id,
        },
        { headers: ADMIN_PRIVATE_HEADERS },
      );
    }

    if (parsed.kind === 'inventory') {
      const item = await adjustInventoryItem({
        ...parsed.data,
        createdBy: session.user.fullName,
      });
      return NextResponse.json({ item }, { headers: ADMIN_PRIVATE_HEADERS });
    }

    if (parsed.kind === 'coupon') {
      const { recordPayment, paymentMethod, staffId, ...couponFields } = parsed.data;
      if (staffId) {
        const exists = await getRepository().staffMemberExists(staffId);
        if (!exists) {
          throw new PolicyError('STAFF_NOT_FOUND', 'La profesional seleccionada no existe.');
        }
      }
      const coupon = await upsertCoupon(couponFields);
      let cashEntry = null;
      if (
        !couponFields.id &&
        coupon.kind === 'gift_card' &&
        recordPayment &&
        coupon.discountValue > 0
      ) {
        try {
          cashEntry = await addCashEntry({
            bookingId: null,
            staffId: staffId ?? null,
            entryType: 'gift_card_sale',
            description: `Tarjeta de regalo ${coupon.code}${coupon.recipientName ? ` · ${coupon.recipientName}` : ''}`,
            amountCents: coupon.discountValue,
            tipCents: 0,
            commissionCents: 0,
            paymentMethod: paymentMethod ?? 'cash',
            recordedBy: session.user.fullName,
          });
        } catch (err) {
          await deleteCoupon(coupon.id).catch(() => {});
          throw err;
        }
      }
      return NextResponse.json({ coupon, cashEntry }, { headers: ADMIN_PRIVATE_HEADERS });
    }

    if (parsed.kind === 'coupon_delete') {
      const deleted = await deleteCoupon(parsed.id);
      return NextResponse.json(
        {
          ok: true,
          deletedId: deleted.id,
          code: deleted.code,
        },
        { headers: ADMIN_PRIVATE_HEADERS },
      );
    }

    if (parsed.kind === 'waitlist') {
      const entry = await updateWaitlistStatus(parsed.id, parsed.status);
      return NextResponse.json({ entry }, { headers: ADMIN_PRIVATE_HEADERS });
    }

    if (parsed.kind === 'reset_client_data') {
      if (session.user.role !== 'owner') {
        return NextResponse.json(
          {
            error:
              'Solo la dueña del salón puede reiniciar la lista de clientas y citas.',
          },
          { status: 403, headers: ADMIN_PRIVATE_HEADERS },
        );
      }
      const resetRate = checkRateLimit({
        bucket: 'admin:reset-client-data',
        key: `${session.user.id}:${getRequestIp(request)}`,
        limit: 3,
        windowMs: 5 * 60_000,
      });
      if (!resetRate.allowed) {
        return NextResponse.json(
          {
            code: 'RATE_LIMITED',
            error:
              'Demasiados intentos de reinicio seguidos. Espera unos minutos e intenta de nuevo.',
          },
          {
            status: 429,
            headers: withAdminPrivateHeaders({
              'Retry-After': String(resetRate.retryAfterSeconds),
              'X-RateLimit-Remaining': '0',
            }),
          },
        );
      }
      const pinBlock = await enforceOwnerPinGate(
        request,
        session,
        'Reiniciar las clientas y citas requiere el PIN de autorización de dueña.',
        'reset_client_data',
      );
      if (pinBlock) return pinBlock;

      const result = await resetClientOperationalData();
      await recordAuditEvent({
        actor: {
          id: session.user.id,
          email: session.user.email,
          role: session.user.role,
          fullName: session.user.fullName,
        },
        action: 'client_data_reset',
        entityType: 'settings',
        entityId: 'client_data',
        metadata: {
          restoredInventoryCount: result.restoredInventoryCount,
        },
      }).catch(() => {});
      logInfo('admin_client_data_reset', {
        actorId: session.user.id,
        restoredInventoryCount: result.restoredInventoryCount,
      });
      return NextResponse.json(
        { ok: true, result },
        { headers: ADMIN_PRIVATE_HEADERS },
      );
    }

    if (session.user.role !== 'owner') {
      return NextResponse.json(
        { error: 'Solo la dueña del salón puede editar los recordatorios automáticos.' },
        { status: 403, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    const workflow = await updateWorkflow(parsed.id, parsed.patch);
    return NextResponse.json({ workflow }, { headers: ADMIN_PRIVATE_HEADERS });
  } catch (err) {
    if (err instanceof PolicyError) {
      const status =
        err.code === 'ITEM_NOT_FOUND' ||
        err.code === 'COUPON_NOT_FOUND' ||
        err.code === 'CASH_ENTRY_NOT_FOUND' ||
        err.code === 'WAITLIST_NOT_FOUND' ||
        err.code === 'WORKFLOW_NOT_FOUND'
          ? 404
          : err.code === 'COUPON_CODE_EXISTS'
            ? 409
            : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos ingresados e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_operations_post_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos guardar el movimiento. Intenta de nuevo en unos segundos.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}

export async function PATCH(request: NextRequest) {
  const session = await requireAdmin(['owner', 'admin'], request);
  if (!session) {
    const authenticated = await getAdminSession(request);
    return NextResponse.json(
      {
        error: authenticated
          ? ADMIN_ERROR_MESSAGES.forbidden
          : ADMIN_ERROR_MESSAGES.unauthenticated,
      },
      { status: authenticated ? 403 : 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const rawBody = parsedBody.data;

  try {
    const parsed = AdminOperationsPatchSchema.parse(rawBody);
    const entry = await updateCashEntry(parsed.id, parsed.data);
    return NextResponse.json({ entry }, { headers: ADMIN_PRIVATE_HEADERS });
  } catch (err) {
    if (err instanceof PolicyError) {
      const status = err.code === 'CASH_ENTRY_NOT_FOUND' ? 404 : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos del movimiento e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_operations_patch_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No se pudo actualizar el movimiento de caja.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const session = await requireAdmin(['owner', 'admin'], request);
  if (!session) {
    const authenticated = await getAdminSession(request);
    return NextResponse.json(
      {
        error: authenticated
          ? ADMIN_ERROR_MESSAGES.forbidden
          : ADMIN_ERROR_MESSAGES.unauthenticated,
      },
      { status: authenticated ? 403 : 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const parsed = AdminOperationsDeleteQuerySchema.parse({
      kind: searchParams.get('kind') ?? undefined,
      id: searchParams.get('id') ?? undefined,
    });
    if (parsed.kind === 'cash') {
      const deleted = await deleteCashEntry(parsed.id);
      return NextResponse.json(
        {
          ok: true,
          deletedId: deleted.id,
        },
        { headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    const deleted = await deleteCoupon(parsed.id);
    return NextResponse.json(
      {
        ok: true,
        deletedId: deleted.id,
        code: deleted.code,
      },
      { headers: ADMIN_PRIVATE_HEADERS },
    );
  } catch (err) {
    if (err instanceof PolicyError) {
      const status =
        err.code === 'COUPON_NOT_FOUND' || err.code === 'CASH_ENTRY_NOT_FOUND'
          ? 404
          : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'No pudimos identificar el registro a eliminar. Actualiza la vista e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_operations_delete_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No se pudo eliminar el registro.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
