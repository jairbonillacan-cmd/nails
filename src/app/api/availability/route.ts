import { NextRequest, NextResponse } from 'next/server';
import { readClientSessionToken } from '@/lib/auth/client-session';
import { PublicAvailabilityQuerySchema } from '@/lib/contracts';
import { humanizeZodError } from '@/lib/errors/humanize';
import { getDateKeyInTimezone } from '@/lib/format';
import { getCachedPublicBootstrap } from '@/lib/public/bootstrap';
import { getOrLoadAvailabilityMicroCache } from '@/lib/public/public-cache';
import {
  getRepository,
  PolicyError,
  queryAvailabilityWithExtras,
  quickSearchAvailabilityAsync,
} from '@/lib/repositories/db';
import { checkRateLimit, getRequestIp } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const rate = checkRateLimit({
    bucket: 'public:availability',
    key: getRequestIp(request),
    limit: 120,
    windowMs: 60_000,
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        code: 'RATE_LIMITED',
        error: 'Demasiadas consultas de disponibilidad. Espera unos segundos e intenta de nuevo.',
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(rate.retryAfterSeconds),
          'X-RateLimit-Remaining': '0',
        },
      },
    );
  }

  const rateHeaders = { 'X-RateLimit-Remaining': String(rate.remaining) };
  const privateHeaders = {
    ...rateHeaders,
    'Cache-Control': 'private, no-store',
    Vary: 'Cookie',
  };
  const publicCacheHeaders = {
    ...rateHeaders,
    'Cache-Control': 'public, max-age=15, stale-while-revalidate=30',
  };

  try {
    const { searchParams } = new URL(request.url);
    const rawMode = searchParams.get('mode') || 'range';
    const isAdminPreview = searchParams.get('adminPreview') === '1';

    if (rawMode === 'diagnose') {
      return NextResponse.json(
        { error: 'El modo diagnóstico requiere acceso de administrador.' },
        { status: 403, headers: rateHeaders },
      );
    }

    const rawServiceId = searchParams.get('serviceId')?.trim() || undefined;
    const rawStartDate = searchParams.get('startDate')?.trim() || undefined;
    const rawStaffId = searchParams.get('staffId')?.trim() || null;
    const addonIdsParam = searchParams.get('addonIds') || '';
    const addonIds = addonIdsParam ? addonIdsParam.split(',').filter(Boolean) : [];
    const extraServiceIdsParam = searchParams.get('extraServiceIds') || '';
    const extraServiceIds = Array.from(
      new Set(
        extraServiceIdsParam
          .split(',')
          .map((id) => id.trim())
          .filter((id) => id.length > 0 && id !== rawServiceId),
      ),
    );
    if (extraServiceIds.length > 8) {
      return NextResponse.json(
        { error: 'Máximo 8 servicios adicionales por reserva.' },
        { status: 400, headers: rateHeaders },
      );
    }

    const rawDaysStr = searchParams.get('days');
    const rawLimitStr = searchParams.get('limit');
    const parsedDaysRaw = rawDaysStr ? Number(rawDaysStr) : undefined;
    const parsedLimitRaw = rawLimitStr ? Number(rawLimitStr) : undefined;
    const clampedDays =
      parsedDaysRaw !== undefined && Number.isFinite(parsedDaysRaw)
        ? Math.min(Math.max(Math.trunc(parsedDaysRaw), 1), 90)
        : undefined;
    const clampedLimit =
      parsedLimitRaw !== undefined && Number.isFinite(parsedLimitRaw)
        ? Math.min(Math.max(Math.trunc(parsedLimitRaw), 1), 30)
        : undefined;

    const queryResult = PublicAvailabilityQuerySchema.safeParse({
      mode: rawMode,
      serviceId: rawServiceId,
      staffId: rawStaffId,
      startDate: rawStartDate,
      days: clampedDays,
      limit: clampedLimit,
      addonIds,
      extraServiceIds,
      manageToken: searchParams.get('manageToken')?.trim() || undefined,
      offer: searchParams.get('offer')?.trim() || undefined,
    });
    if (!queryResult.success) {
      const modeIssue = queryResult.error.issues.some((i) => i.path.includes('mode'));
      return NextResponse.json(
        {
          error: modeIssue
            ? 'Ese tipo de consulta no es válido. Actualiza la página e intenta de nuevo.'
            : humanizeZodError(
                queryResult.error,
                'Revisa la fecha y el servicio seleccionados.',
              ),
        },
        { status: 400, headers: rateHeaders },
      );
    }

    const query = queryResult.data;
    const repo = getRepository();
    const needsBootstrap =
      !query.serviceId ||
      ((query.mode === 'range' || query.mode === 'quick_search') && !query.startDate);
    const [bootstrap, sessionToken] = await Promise.all([
      needsBootstrap ? getCachedPublicBootstrap() : Promise.resolve(null),
      query.mode === 'quick' ? Promise.resolve(null) : readClientSessionToken(request),
    ]);
    const serviceId = query.serviceId || bootstrap?.services[0]?.id;
    const staffId = query.staffId || null;

    if (!serviceId) {
      return NextResponse.json(
        { error: 'Selecciona un servicio para consultar horarios disponibles.' },
        { status: 400, headers: rateHeaders },
      );
    }

    if (query.mode === 'quick') {
      return NextResponse.json(
        { slots: await repo.getNextQuickSlots(serviceId, staffId) },
        { headers: rateHeaders },
      );
    }

    const startDate =
      query.startDate ||
      getDateKeyInTimezone(
        new Date(),
        bootstrap?.settings.timezone || 'America/Mexico_City',
      );
    const waitlistOfferToken = query.offer ?? null;
    const normalizedExtraIds = query.extraServiceIds.filter((id) => id !== serviceId);
    const isMicroCacheable =
      !sessionToken && !waitlistOfferToken && !query.manageToken && !isAdminPreview;

    if (query.mode === 'quick_search') {
      const days = Math.min(query.days ?? 14, 45);
      const limit = query.limit ?? 12;
      const loadQuick = () =>
        quickSearchAvailabilityAsync({
          serviceId,
          extraServiceIds: normalizedExtraIds,
          addonIds: query.addonIds,
          staffId,
          startDate,
          days,
          limit,
          sessionToken,
          waitlistOfferToken,
        });
      const quickKey = `quick:${serviceId}|${normalizedExtraIds.join(',')}|${query.addonIds.join(',')}|${staffId ?? 'any'}|${startDate}|${days}|${limit}`;
      const quickResult = isMicroCacheable
        ? await getOrLoadAvailabilityMicroCache(quickKey, loadQuick)
        : await loadQuick();
      return NextResponse.json(quickResult, {
        headers: isMicroCacheable ? publicCacheHeaders : privateHeaders,
      });
    }

    const days = query.days ?? 35;
    const resolvedBooking = query.manageToken
      ? await repo.getBookingByToken(query.manageToken)
      : null;

    const loadAvailability = () =>
      queryAvailabilityWithExtras({
        serviceId,
        extraServiceIds: normalizedExtraIds,
        addonIds: query.addonIds,
        staffId,
        startDate,
        days,
        sessionToken,
        ignoreBookingId: resolvedBooking?.id ?? null,
        waitlistOfferToken,
      });

    const availKey = `range:${serviceId}|${normalizedExtraIds.join(',')}|${query.addonIds.join(',')}|${staffId ?? 'any'}|${startDate}|${days}`;
    const data = isMicroCacheable
      ? await getOrLoadAvailabilityMicroCache(availKey, loadAvailability)
      : await loadAvailability();

    return NextResponse.json(data, {
      headers: isMicroCacheable ? publicCacheHeaders : privateHeaders,
    });
  } catch (err) {
    if (err instanceof PolicyError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: 400, headers: rateHeaders },
      );
    }
    return NextResponse.json(
      { error: 'No pudimos consultar los horarios disponibles en este momento. Intenta de nuevo.' },
      { status: 500, headers: rateHeaders },
    );
  }
}
