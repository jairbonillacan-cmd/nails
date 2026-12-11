import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import {
  AssignClientPackageSchema,
  CreateServicePackageSchema,
  PatchClientPackageSchema,
} from '@/lib/contracts';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  parseAdminJsonBody,
} from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { logError } from '@/lib/logger';
import { invalidatePublicEdgeCache } from '@/lib/public/public-cache';
import {
  addCashEntry,
  assignClientPackage,
  cancelClientPackage,
  getRepository,
  listClientPackagesAsync,
  listServicePackagesAsync,
  PolicyError,
  redeemClientPackageSession,
  toggleServicePackage,
  upsertServicePackage,
} from '@/lib/repositories/db';

export async function GET(request: NextRequest) {
  const session = await requireAdmin(['owner', 'admin', 'specialist'], request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const { searchParams } = new URL(request.url);
  const clientId = searchParams.get('clientId')?.trim() || undefined;
  const [servicePackages, allClientPackages] = await Promise.all([
    listServicePackagesAsync(),
    listClientPackagesAsync(clientId),
  ]);

  if (session.user.role === 'specialist') {
    const staffMemberId = session.user.staffMemberId;
    if (!staffMemberId || allClientPackages.length === 0) {
      return NextResponse.json(
        { supported: true, servicePackages, clientPackages: [] },
        { headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    const visibleClientIds = new Set(
      await getRepository().listStaffClientIds(staffMemberId),
    );
    if (clientId && !visibleClientIds.has(clientId)) {
      return NextResponse.json(
        { supported: true, servicePackages, clientPackages: [] },
        { headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    return NextResponse.json(
      {
        supported: true,
        servicePackages,
        clientPackages: allClientPackages.filter((pkg) =>
          visibleClientIds.has(pkg.clientId),
        ),
      },
      { headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  return NextResponse.json(
    {
      supported: true,
      servicePackages,
      clientPackages: allClientPackages,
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
      { error: 'Solo dueña o recepción pueden administrar paquetes de sesiones.' },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const raw = parsedBody.data;

  try {
    const rawKind =
      typeof raw === 'object' && raw !== null && 'kind' in raw
        ? (raw as { kind?: unknown }).kind
        : undefined;

    if (rawKind === 'assign') {
      const parsed = AssignClientPackageSchema.parse(raw);
      let resolvedCommissionPct: number | null = null;
      if (parsed.staffId) {
        const staffMember = await getRepository().getStaffMemberById(parsed.staffId);
        if (!staffMember) {
          throw new PolicyError('STAFF_NOT_FOUND', 'La profesional seleccionada no existe.');
        }
        resolvedCommissionPct = staffMember.commissionPercent;
      }
      const clientPackage = await assignClientPackage({
        clientId: parsed.clientId,
        packageId: parsed.packageId,
        notes: parsed.notes,
      });
      let cashEntry = null;
      if (parsed.recordPayment) {
        const [servicePackages, client, settings] = await Promise.all([
          listServicePackagesAsync(),
          getRepository().getClientById(parsed.clientId),
          getRepository().getSalonSettings(),
        ]);
        const matchedPkg = servicePackages.find((p) => p.id === parsed.packageId);
        if (matchedPkg && matchedPkg.priceCents > 0) {
          const pct = parsed.staffId
            ? (resolvedCommissionPct ?? settings.defaultCommissionPercent)
            : 0;
          try {
            cashEntry = await addCashEntry({
              bookingId: null,
              staffId: parsed.staffId ?? null,
              entryType: 'service_income',
              description: `Paquete ${clientPackage.packageName}${client?.fullName ? ` · ${client.fullName}` : ''}`,
              amountCents: matchedPkg.priceCents,
              tipCents: 0,
              commissionCents: Math.round((matchedPkg.priceCents * pct) / 100),
              paymentMethod: parsed.paymentMethod ?? 'cash',
              recordedBy: session.user.fullName,
            });
          } catch (err) {
            await cancelClientPackage(clientPackage.id).catch(() => {});
            throw err;
          }
        }
      }
      return NextResponse.json(
        { clientPackage, cashEntry },
        { status: 201, headers: ADMIN_PRIVATE_HEADERS },
      );
    }

    const parsed = CreateServicePackageSchema.parse(raw);
    const servicePackage = await upsertServicePackage({
      id: parsed.id,
      name: parsed.name,
      description: parsed.description,
      serviceId: parsed.serviceId,
      totalSessions: parsed.totalSessions,
      priceCents: parsed.priceCents,
      validDays: parsed.validDays,
      isActive: parsed.isActive,
    });
    invalidatePublicEdgeCache('all');
    return NextResponse.json(
      { servicePackage },
      { status: 201, headers: ADMIN_PRIVATE_HEADERS },
    );
  } catch (err) {
    if (err instanceof PolicyError) {
      const status =
        err.code === 'CLIENT_NOT_FOUND' ||
        err.code === 'PACKAGE_NOT_FOUND' ||
        err.code === 'SERVICE_NOT_FOUND'
          ? 404
          : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos del paquete e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_packages_post_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos guardar el paquete. Intenta de nuevo en unos segundos.' },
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
      { error: 'Solo dueña o recepción pueden modificar paquetes de sesiones.' },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const rawBody = parsedBody.data;

  try {
    const parsed = PatchClientPackageSchema.parse(rawBody);
    if (parsed.action === 'toggle_catalog') {
      const servicePackage = await toggleServicePackage(
        parsed.packageId,
        parsed.isActive,
      );
      invalidatePublicEdgeCache('all');
      return NextResponse.json({ servicePackage }, { headers: ADMIN_PRIVATE_HEADERS });
    }
    if (parsed.action === 'redeem') {
      const clientPackage = await redeemClientPackageSession({
        clientPackageId: parsed.clientPackageId,
        bookingId: parsed.bookingId ?? null,
      });
      return NextResponse.json({ clientPackage }, { headers: ADMIN_PRIVATE_HEADERS });
    }
    const clientPackage = await cancelClientPackage(parsed.clientPackageId);
    return NextResponse.json({ clientPackage }, { headers: ADMIN_PRIVATE_HEADERS });
  } catch (err) {
    if (err instanceof PolicyError) {
      const status =
        err.code === 'PACKAGE_NOT_FOUND'
          ? 404
          : err.code === 'PACKAGE_ALREADY_REDEEMED'
            ? 409
            : 400;
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos del paquete e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_packages_patch_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos actualizar el paquete. Intenta de nuevo en unos segundos.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
