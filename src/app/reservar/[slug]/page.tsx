import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import '../../booking.css';
import { VStack } from '@astryxdesign/core/VStack';
import { readClientSessionToken } from '@/lib/auth/client-session';
import { readSignedInClientProfile } from '@/lib/auth/client-portal-profile';
import { getRuntimeIntegrationStatus } from '@/lib/env';
import { formatDuration, getDateKeyInTimezone } from '@/lib/format';
import {
  getCachedPublicBootstrap,
  getCachedPublicServiceBySlug,
  getCachedServiceReviews,
} from '@/lib/public/bootstrap';
import { getOrLoadAvailabilityMicroCache } from '@/lib/public/public-cache';
import type { PublicReviewDTO } from '@/lib/public-dto';
import { queryAvailabilityWithExtras } from '@/lib/repositories/db';
import { getSiteOrigin } from '@/lib/seo/site-url';
import type { BookingLayoutView } from '@/lib/types';
import type { InitialAvailabilitySeed } from '@/lib/hooks/useBookingAvailability';
import { formatServicePrice } from '@/components/booking/bookingHelpers';
import { resolveInitialBookingSelections } from '@/components/booking/bookingViewHelpers';
import { BookingWidget } from '@/components/BookingWidget';
import { ServiceReviewsSection } from '@/components/ServiceReviewsSection';

export const dynamic = 'force-dynamic';

const PLAIN_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseCsvParam(raw: string | undefined): string[] {
  if (!raw) return [];
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0),
    ),
  );
}

function parseLayoutParam(raw: string | undefined): BookingLayoutView | undefined {
  if (raw === 'month' || raw === 'week' || raw === 'column') {
    return raw;
  }
  return undefined;
}

function parsePlainDateParam(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim() ?? '';
  return PLAIN_DATE_RE.test(trimmed) ? trimmed : undefined;
}

function computeAverageRating(reviews: PublicReviewDTO[]): number | null {
  if (reviews.length === 0) return null;
  const total = reviews.reduce((sum, review) => sum + review.rating, 0);
  return Number((total / reviews.length).toFixed(1));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const bootstrap = await getCachedPublicBootstrap();
  const { settings } = bootstrap;
  const cityShort = (settings.city || 'Puebla').split(',')[0]?.trim() || 'Puebla';
  const service =
    bootstrap.services.find((entry) => entry.slug === slug) ??
    (await getCachedPublicServiceBySlug(slug));

  if (!service) {
    notFound();
  }

  if (service.isPrivate) {
    return {
      title: 'Reservar cita privada',
      description: `Agenda tu cita en tiempo real en ${settings.name}.`,
      robots: { index: false, follow: false },
    };
  }

  const durationLabel = formatDuration(service.durationMinutes);
  const priceLabel = formatServicePrice(
    service.priceCents,
    service.isStartingPrice,
    settings.currency,
  );
  const canonicalPath = `/reservar/${encodeURIComponent(service.slug)}`;
  const title = `Reservar ${service.name} en ${cityShort}`;
  const serviceDescription = service.description.trim().replace(/\.+$/, '');
  const summaryPrefix = `${service.name} (${durationLabel}, ${priceLabel} ${settings.currency}) en ${settings.name}, ${cityShort}.`;
  const description = serviceDescription
    ? `${summaryPrefix} ${serviceDescription}. Agenda en línea con horarios en vivo.`
    : `${summaryPrefix} Consulta horarios en vivo y agenda tu cita en línea.`;
  const socialTitle = `${title} · ${settings.name}`;

  return {
    title,
    description,
    alternates: { canonical: canonicalPath },
    openGraph: {
      title: socialTitle,
      description,
      url: canonicalPath,
      siteName: settings.name,
      locale: 'es_MX',
      type: 'website',
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description,
    },
  };
}

export default async function ReservarServicioPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    servicio?: string;
    extras?: string;
    addons?: string;
    staff?: string;
    date?: string;
    layout?: string;
    slot?: string;
    inspo?: string;
    paquete?: string;
    embed?: string;
    offer?: string;
  }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const bootstrap = await getCachedPublicBootstrap();
  const { settings } = bootstrap;
  const timezone = settings.timezone || 'America/Mexico_City';
  const initialTodayKey = getDateKeyInTimezone(new Date(), timezone);

  const matchedPublicService = bootstrap.services.find((entry) => entry.slug === slug);
  const privateMatchedService = matchedPublicService
    ? null
    : await getCachedPublicServiceBySlug(slug);
  const activeServices = privateMatchedService
    ? [...bootstrap.services, privateMatchedService].toSorted(
        (a, b) => a.displayOrder - b.displayOrder,
      )
    : bootstrap.services;

  if (!activeServices.some((service) => service.slug === slug)) {
    notFound();
  }

  const requestedOverride = query.servicio?.trim();
  const resolvedSlug =
    requestedOverride &&
    activeServices.some((service) => service.slug === requestedOverride)
      ? requestedOverride
      : slug;

  const selectedService =
    activeServices.find((service) => service.slug === resolvedSlug) ??
    activeServices[0] ??
    null;
  const selectedCategoryName = selectedService
    ? bootstrap.categories.find((cat) => cat.id === selectedService.categoryId)?.name
    : undefined;
  const siteOrigin = getSiteOrigin();
  const integrationStatus = getRuntimeIntegrationStatus();
  const isEmbedded = query.embed === '1';

  const parsedExtraSlugs = parseCsvParam(query.extras);
  const parsedAddonIds = parseCsvParam(query.addons);
  const parsedStaffSlug = query.staff?.trim() || undefined;
  const parsedDate = parsePlainDateParam(query.date);
  const parsedLayout = parseLayoutParam(query.layout);
  const parsedSlot = query.slot?.trim() || undefined;
  const canPrefetchInitialAvailability =
    Boolean(selectedService) && !query.offer?.trim() && !parsedDate && !parsedSlot;

  const initialSelection = canPrefetchInitialAvailability
    ? resolveInitialBookingSelections({
        settings,
        services: activeServices,
        addons: bootstrap.addons,
        staff: bootstrap.staff,
        initialTodayKey,
        initialServiceSlug: resolvedSlug,
        initialExtraServiceSlugs: parsedExtraSlugs,
        initialAddonIds: parsedAddonIds,
        initialStaffSlug: parsedStaffSlug,
        initialDate: parsedDate,
        initialSlot: parsedSlot,
        initialLayout: parsedLayout,
      })
    : null;

  const loadInitialAvailability = async (): Promise<InitialAvailabilitySeed | null> => {
    if (!initialSelection?.initialServiceId) return null;
    try {
      const sessionToken = await readClientSessionToken();
      const serviceId = initialSelection.initialServiceId;
      const extraServiceIds = initialSelection.initialExtraIds.filter((id) => id !== serviceId);
      const addonIds = initialSelection.initialAddonIds;
      const staffId =
        initialSelection.initialPinnedStaff && initialSelection.initialPinnedStaff !== 'any'
          ? initialSelection.initialPinnedStaff
          : null;
      const startDate = initialSelection.initialDate;
      const runQuery = () =>
        queryAvailabilityWithExtras({
          serviceId,
          extraServiceIds,
          addonIds,
          staffId,
          startDate,
          days: 35,
          sessionToken,
          ignoreBookingId: null,
          waitlistOfferToken: null,
        });
      const data = sessionToken
        ? await runQuery()
        : await getOrLoadAvailabilityMicroCache(
            `range:${serviceId}|${extraServiceIds.join(',')}|${addonIds.join(',')}|${staffId ?? 'any'}|${startDate}|35`,
            runQuery,
          );
      return {
        query: {
          serviceId,
          extraServiceIds,
          addonIds,
          staffId: staffId ?? 'any',
          windowStartDate: startDate,
        },
        days: data.days,
      };
    } catch {
      return null;
    }
  };

  const [initialClientProfile, reviewsData, initialAvailability] = await Promise.all([
    readSignedInClientProfile({
      services: activeServices,
      staff: bootstrap.staff,
    }),
    getCachedServiceReviews(selectedService?.id ?? null),
    loadInitialAvailability(),
  ]);
  const { studioReviews, serviceReviews } = reviewsData;

  return (
    <VStack gap={0} width="100%">
      <BookingWidget
        settings={settings}
        categories={bootstrap.categories}
        services={activeServices}
        addons={bootstrap.addons}
        staff={bootstrap.staff}
        initialTodayKey={initialTodayKey}
        initialServiceSlug={resolvedSlug}
        initialExtraServiceSlugs={parsedExtraSlugs}
        initialAddonIds={parsedAddonIds}
        initialStaffSlug={parsedStaffSlug}
        initialDate={parsedDate}
        initialLayout={parsedLayout}
        initialSlot={parsedSlot}
        initialInspoNote={query.inspo?.trim() || undefined}
        initialPackageId={query.paquete?.trim() || undefined}
        initialClientProfile={initialClientProfile}
        turnstileSiteKey={integrationStatus.turnstileSiteKey}
        initialAvailability={initialAvailability}
      />
      {selectedService && !isEmbedded ? (
        <ServiceReviewsSection
          studioName={settings.name}
          serviceName={selectedService.name}
          timezone={timezone}
          serviceReviews={serviceReviews}
          studioReviews={studioReviews}
          serviceAverage={computeAverageRating(serviceReviews)}
          studioAverage={computeAverageRating(studioReviews)}
          studioReviewCount={studioReviews.length}
          googleReviewUrl={settings.googleReviewUrl}
          service={selectedService}
          currency={settings.currency}
          siteOrigin={siteOrigin}
          serviceType={selectedCategoryName}
        />
      ) : null}
    </VStack>
  );
}
