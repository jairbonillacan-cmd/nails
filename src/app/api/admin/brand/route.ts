import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth/admin-session';
import { BrandPatchSchema, GalleryItemInputSchema } from '@/lib/contracts';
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
import { invalidatePublicEdgeCache } from '@/lib/public/public-cache';
import { toAdminSettingsDTO } from '@/lib/public-dto';
import {
  deleteGalleryItem,
  getRepository,
  normalizeInstagramHandle,
  persistBrandMediaField,
  PolicyError,
  recordAuditEvent,
  updateSalonSettings,
  upsertGalleryItem,
  upsertLoyaltyProgram,
  verifyStoredOwnerPinAsync,
} from '@/lib/repositories/db';
import { hashOwnerPin, isValidOwnerPinFormat } from '@/lib/security/auth-pin';
import { checkEdgeAwareRateLimit, getRequestIp } from '@/lib/security/rate-limit';
import type { SalonSettings } from '@/lib/types';

export async function PATCH(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
  if (session.user.role !== 'owner') {
    return NextResponse.json(
      { error: 'Solo la dueña del salón puede modificar los ajustes y la página del estudio.' },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const rawBody = parsedBody.data;

  try {
    const parsed = BrandPatchSchema.parse(rawBody);
    const {
      landingContent,
      loyaltyProgram,
      ownerPin,
      currentOwnerPin,
      clearOwnerPin,
      ...rest
    } = parsed;
    const patch: Partial<SalonSettings> = { ...rest };

    const isPinMutation =
      Boolean(clearOwnerPin) ||
      ownerPin !== undefined ||
      rest.ownerPinEnabled !== undefined;

    if (isPinMutation) {
      const existing = await getRepository().getSalonSettings();
      const requiresExistingPinCheck =
        Boolean(existing.ownerPinHash) &&
        (Boolean(clearOwnerPin) ||
          ownerPin !== undefined ||
          (existing.ownerPinEnabled && rest.ownerPinEnabled === false));

      if (clearOwnerPin || ownerPin !== undefined || requiresExistingPinCheck) {
        const actorRate = await checkEdgeAwareRateLimit({
          bucket: 'admin:owner-pin-manage',
          key: `${session.user.id}:${getRequestIp(request)}`,
          limit: 10,
          windowMs: 5 * 60_000,
          bindingName: 'OTP_WRITE_LIMITER',
        });
        const salonRate = actorRate.allowed
          ? await checkEdgeAwareRateLimit({
              bucket: 'admin:owner-pin-manage-salon',
              key: 'salon',
              limit: 25,
              windowMs: 5 * 60_000,
              bindingName: 'OTP_WRITE_LIMITER',
            })
          : actorRate;
        const rate = actorRate.allowed ? salonRate : actorRate;
        if (!rate.allowed) {
          return NextResponse.json(
            {
              code: 'RATE_LIMITED',
              error:
                'Demasiados cambios de PIN de autorización. Espera unos minutos e intenta de nuevo.',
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
      }

      if (requiresExistingPinCheck) {
        const providedCurrentPin =
          currentOwnerPin ?? request.headers.get('x-owner-pin') ?? undefined;
        const check = await verifyStoredOwnerPinAsync(providedCurrentPin, {
          ...existing,
          ownerPinEnabled: true,
          ownerPinHash: existing.ownerPinHash ?? null,
        });
        if (!check.valid) {
          const hasAttempt = Boolean(providedCurrentPin?.trim());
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
              metadata: { source: 'brand_pin_manage' },
            }).catch(() => {});
          }
          return NextResponse.json(
            {
              code: hasAttempt ? 'OWNER_PIN_INVALID' : 'OWNER_PIN_REQUIRED',
              error: hasAttempt
                ? 'El PIN actual de dueña es incorrecto.'
                : 'Escribe tu PIN actual de dueña para cambiar o desactivar la protección.',
            },
            { status: 403, headers: ADMIN_PRIVATE_HEADERS },
          );
        }
      }
    }

    if (clearOwnerPin) {
      patch.ownerPinHash = null;
      patch.ownerPinEnabled = false;
    } else if (ownerPin !== undefined) {
      if (!isValidOwnerPinFormat(ownerPin)) {
        return NextResponse.json(
          {
            code: 'INVALID_OWNER_PIN',
            error: 'El PIN de dueña debe tener entre 4 y 6 dígitos numéricos.',
          },
          { status: 400, headers: ADMIN_PRIVATE_HEADERS },
        );
      }
      patch.ownerPinHash = hashOwnerPin(ownerPin);
      if (patch.ownerPinEnabled === undefined) {
        patch.ownerPinEnabled = true;
      }
    }

    if (parsed.instagramHandle !== undefined) {
      patch.instagramHandle = parsed.instagramHandle.trim()
        ? (normalizeInstagramHandle(parsed.instagramHandle) ?? '')
        : '';
    }
    if (parsed.sisterStudioHandle !== undefined) {
      patch.sisterStudioHandle = parsed.sisterStudioHandle.trim()
        ? normalizeInstagramHandle(parsed.sisterStudioHandle)
        : '';
    }
    if (parsed.depositBeneficiary !== undefined && parsed.depositAccountHolder === undefined) {
      patch.depositAccountHolder = parsed.depositBeneficiary;
    }

    const sanitizedLandingContent = landingContent ? { ...landingContent } : undefined;
    const [persistedLogoUrl, persistedCoverImageUrl, persistedHeroDesktopUrl, persistedHeroMobileUrl] =
      await Promise.all([
        parsed.logoUrl !== undefined
          ? persistBrandMediaField(parsed.logoUrl)
          : Promise.resolve(undefined),
        parsed.coverImageUrl !== undefined
          ? persistBrandMediaField(parsed.coverImageUrl)
          : Promise.resolve(undefined),
        sanitizedLandingContent && sanitizedLandingContent.heroImageDesktopUrl !== undefined
          ? persistBrandMediaField(sanitizedLandingContent.heroImageDesktopUrl)
          : Promise.resolve(undefined),
        sanitizedLandingContent && sanitizedLandingContent.heroImageMobileUrl !== undefined
          ? persistBrandMediaField(sanitizedLandingContent.heroImageMobileUrl)
          : Promise.resolve(undefined),
      ]);

    if (parsed.logoUrl !== undefined) {
      patch.logoUrl = persistedLogoUrl;
    }
    if (parsed.coverImageUrl !== undefined) {
      patch.coverImageUrl = persistedCoverImageUrl;
    }
    if (sanitizedLandingContent && sanitizedLandingContent.heroImageDesktopUrl !== undefined) {
      sanitizedLandingContent.heroImageDesktopUrl = persistedHeroDesktopUrl;
    }
    if (sanitizedLandingContent && sanitizedLandingContent.heroImageMobileUrl !== undefined) {
      sanitizedLandingContent.heroImageMobileUrl = persistedHeroMobileUrl;
    }

    const settings = await updateSalonSettings({
      ...patch,
      ...(sanitizedLandingContent ? { landingContent: sanitizedLandingContent } : {}),
    });

    const updatedProgram = loyaltyProgram
      ? await upsertLoyaltyProgram(loyaltyProgram)
      : undefined;

    if (clearOwnerPin || ownerPin !== undefined || rest.ownerPinEnabled !== undefined) {
      const pinOperation = clearOwnerPin
        ? 'cleared'
        : ownerPin !== undefined
          ? 'updated'
          : rest.ownerPinEnabled
            ? 'enabled'
            : 'paused';
      await recordAuditEvent({
        actor: {
          id: session.user.id,
          email: session.user.email,
          role: session.user.role,
          fullName: session.user.fullName,
        },
        action: 'owner_pin_updated',
        entityType: 'settings',
        entityId: 'owner_pin',
        metadata: { operation: pinOperation },
      }).catch(() => {});
    } else {
      await recordAuditEvent({
        actor: {
          id: session.user.id,
          email: session.user.email,
          role: session.user.role,
          fullName: session.user.fullName,
        },
        action: 'settings_updated',
        entityType: 'settings',
        entityId: 'default',
        metadata: { fieldCount: Object.keys(parsed).length },
      }).catch(() => {});
    }

    invalidatePublicEdgeCache('all');
    return NextResponse.json(
      {
        settings: toAdminSettingsDTO(settings),
        ...(updatedProgram ? { loyaltyProgram: updatedProgram } : {}),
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
        { error: formatAdminValidationError(err, 'Revisa los ajustes ingresados e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_brand_patch_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos guardar los cambios. Intenta de nuevo en unos segundos.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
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
      { error: 'Solo la dueña del salón puede modificar la galería de fotos.' },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;
  const rawBody = parsedBody.data;

  try {
    const parsed = GalleryItemInputSchema.parse(rawBody);
    const storedImageUrl = await persistBrandMediaField(parsed.imageUrl);
    if (!storedImageUrl) {
      return NextResponse.json(
        { error: 'Agrega una imagen válida (PNG, JPG o WEBP).' },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    const item = await upsertGalleryItem({
      ...parsed,
      imageUrl: storedImageUrl,
    });
    invalidatePublicEdgeCache('all');
    return NextResponse.json({ item }, { headers: ADMIN_PRIVATE_HEADERS });
  } catch (err) {
    if (err instanceof PolicyError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { error: formatAdminValidationError(err, 'Revisa los datos de la imagen e intenta de nuevo.') },
        { status: 400, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
    logError('admin_brand_post_error', {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: 'No pudimos guardar la imagen. Intenta de nuevo en unos segundos.' },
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
  if (session.user.role !== 'owner') {
    return NextResponse.json(
      { error: 'Solo la dueña del salón puede modificar la galería de fotos.' },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (id) {
    await deleteGalleryItem(id);
    invalidatePublicEdgeCache('all');
  }
  return NextResponse.json({ ok: true }, { headers: ADMIN_PRIVATE_HEADERS });
}
