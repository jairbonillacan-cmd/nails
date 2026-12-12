import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import { OnboardingPostSchema } from '@/lib/contracts';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  parseAdminJsonBody,
} from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { logError } from '@/lib/logger';
import { invalidatePublicEdgeCache } from '@/lib/public/public-cache';
import { toAdminSettingsDTO } from '@/lib/public-dto';
import {
  getRepository,
  PolicyError,
  recordAuditEvent,
  saveOnboardingSetup,
} from '@/lib/repositories/db';

export async function GET(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
  if (session.user.role !== 'owner') {
    return NextResponse.json(
      { error: 'Solo la dueña del salón puede acceder a la guía inicial.' },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const repo = getRepository();
  const [settings, starterServices] = await Promise.all([
    repo.getSalonSettings(),
    repo.listActiveServices(5),
  ]);
  return NextResponse.json(
    {
      onboarding: {
        businessType: settings.businessType ?? '',
        teamSizeTier: settings.teamSizeTier ?? '',
        salonName: settings.name,
        serviceMode: settings.serviceMode ?? 'studio',
        address: settings.address,
        soundAlertsEnabled: settings.soundAlertsEnabled ?? true,
        onboardingCompleted: settings.onboardingCompleted ?? false,
      },
      starterServices,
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
  if (session.user.role !== 'owner') {
    return NextResponse.json(
      { error: 'Solo la dueña del salón puede guardar la guía inicial.' },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const rawBody = parsedBody.data;

  try {
    const parsed = OnboardingPostSchema.parse(rawBody);
    const result = await saveOnboardingSetup(parsed);
    await recordAuditEvent({
      actor: {
        id: session.user.id,
        email: session.user.email,
        role: session.user.role,
        fullName: session.user.fullName,
      },
      action: 'settings_updated',
      entityType: 'onboarding',
      entityId: 'default',
      metadata: { completed: Boolean(parsed.onboardingCompleted) },
    }).catch(() => {});
    invalidatePublicEdgeCache('all');
    return NextResponse.json(
      {
        ...result,
        settings: toAdminSettingsDTO(result.settings),
      },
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
        { error: formatAdminValidationError(err, 'Revisa los datos de la guía inicial e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_onboarding_post_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos guardar los cambios de tu salón. Intenta de nuevo en unos segundos.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
