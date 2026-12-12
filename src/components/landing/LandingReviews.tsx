import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Carousel } from '@astryxdesign/core/Carousel';
import { Link } from '@astryxdesign/core/Link';
import { resolveSafeHttpsHref } from '@/lib/contracts';
import type { PublicReviewDTO } from '@/lib/public-dto';
import { SectionHeading } from './LandingParts';

const DEFAULT_TIMEZONE = 'America/Mexico_City';

function formatReviewDate(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('es-MX', {
      month: 'long',
      year: 'numeric',
      timeZone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('es-MX', {
      month: 'long',
      year: 'numeric',
      timeZone: DEFAULT_TIMEZONE,
    }).format(date);
  }
}

interface LandingReviewsProps {
  title?: string;
  subtitle?: string;
  reviews: PublicReviewDTO[];
  summary: { count: number; average: number };
  reviewUrl: string;
  timezone?: string;
}

export function LandingReviews({
  title = 'Lo que dicen nuestras clientas',
  subtitle = 'Reseñas reales en Google de quienes ya salieron con su set.',
  reviews,
  summary,
  reviewUrl,
  timezone = DEFAULT_TIMEZONE,
}: LandingReviewsProps) {
  const average = summary.average.toFixed(1);
  const safeTimezone = timezone.trim() || DEFAULT_TIMEZONE;
  return (
    <VStack as="section" id="resenas" aria-labelledby="resenas-t" className="lk-section">
      <VStack gap={6} className="lk-wrap">
        <SectionHeading
          id="resenas-t"
          title={title}
          subtitle={subtitle}
          tone="cereza"
        />
        <HStack gap={6} align="center" wrap="wrap" className="lk-reveal">
          <VStack gap={1} align="center" style={{ flex: '1 1 13rem', minWidth: 0, textAlign: 'center' }}>
            {summary.count > 0 ? (
              <>
                <Text className="lk-serif lk-rating-num" color="inherit" hasTabularNumbers>
                  {average}
                </Text>
                <VStack className="lk-cereza-text lk-review-stars" role="img" aria-label={`${average} de 5 estrellas`}>
                  <Text size="2xl" color="inherit" aria-hidden="true">★★★★★</Text>
                </VStack>
                <Text weight="semibold" size="base">Excelente</Text>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {summary.count} {summary.count === 1 ? 'reseña' : 'reseñas'} en Google
                </Text>
              </>
            ) : (
              <Text color="secondary" textWrap="pretty">
                Comparte tu experiencia después de tu cita.
              </Text>
            )}
            {resolveSafeHttpsHref(reviewUrl) ? (
              <Link href={resolveSafeHttpsHref(reviewUrl) ?? '#'} isExternalLink>
                Escribir una reseña
              </Link>
            ) : null}
          </VStack>
          {reviews.length > 0 ? (
            <VStack style={{ flex: '999 1 28rem', minWidth: 0, maxWidth: '100%' }}>
              <Carousel gap={4} hasSnap hasLoop aria-label="Reseñas de clientas">
                {reviews.map((review) => (
                  <VStack
                    key={review.id}
                    gap={3}
                    padding={5}
                    className="lk-card lk-review fx-card-lift"
                    style={{ width: 'min(20rem, 78vw)' }}
                  >
                    <HStack gap={3} align="center">
                      <VStack className="lk-initial" aria-hidden="true">
                        {review.clientFirstName.slice(0, 1).toUpperCase()}
                      </VStack>
                      <VStack gap={0} style={{ minWidth: 0 }}>
                        <Text weight="semibold">{review.clientFirstName}</Text>
                        <Text type="supporting" color="secondary" className="rb-first-upper">
                          {formatReviewDate(review.createdAt, safeTimezone)}
                        </Text>
                      </VStack>
                    </HStack>
                    <VStack className="lk-cereza-text lk-review-stars" role="img" aria-label={`${review.rating} de 5 estrellas`}>
                      <Text color="inherit" aria-hidden="true">
                        {'★'.repeat(review.rating)}
                      </Text>
                    </VStack>
                    <Text textWrap="pretty">{review.comment}</Text>
                  </VStack>
                ))}
              </Carousel>
            </VStack>
          ) : null}
        </HStack>
      </VStack>
    </VStack>
  );
}
