'use client';

import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { Calendar, ExternalLink } from 'lucide-react';
import { agendaHref } from '@/lib/admin-links';
import {
  formatCurrency,
  formatDateShortInTimezone,
  formatTimeInTimezone,
  getDateKeyInTimezone,
} from '@/lib/format';
import type { BookingWithRelations } from '@/lib/types';
import { ActionRow, BookingStatusTag, SurfaceCard } from '@/components/ui';

function isSafeInspoPhotoUrl(url: string | null): url is string {
  return Boolean(url && url.startsWith('/api/media/'));
}

interface InspoPreviewState {
  url: string;
  title: string;
  subtitle: string;
}

interface ClientVisitHistorySectionProps {
  clientId: string;
  visits: readonly BookingWithRelations[];
  tz: string;
  currency: 'MXN' | 'USD';
}

export function ClientVisitHistorySection({
  clientId,
  visits,
  tz,
  currency,
}: ClientVisitHistorySectionProps) {
  const [lastClientId, setLastClientId] = useState(clientId);
  const [showAllVisits, setShowAllVisits] = useState(false);
  const [previewInspo, setPreviewInspo] = useState<InspoPreviewState | null>(null);

  if (lastClientId !== clientId) {
    setLastClientId(clientId);
    setShowAllVisits(false);
    setPreviewInspo(null);
  }

  if (visits.length === 0) {
    return null;
  }

  const visibleVisits = showAllVisits ? visits : visits.slice(0, 5);

  return (
    <>
      <SurfaceCard
        title="Historial de visitas"
        headingLevel={3}
        icon={<Calendar size={15} aria-hidden="true" />}
        count={visits.length}
      >
        <VStack className="ad-row-list" gap={0}>
          {visibleVisits.map((visit) => {
            const inspoUrl = isSafeInspoPhotoUrl(visit.inspoPhotoUrl)
              ? visit.inspoPhotoUrl
              : null;
            const resultUrl = isSafeInspoPhotoUrl(visit.resultPhotoUrl ?? null)
              ? (visit.resultPhotoUrl ?? null)
              : null;
            const subtitle = `${formatDateShortInTimezone(visit.startAt, tz)} · ${visit.staff.name}`;
            return (
              <ActionRow
                key={visit.id}
                leading={
                  inspoUrl || resultUrl ? (
                    <HStack gap={1} align="center">
                      {inspoUrl ? (
                        <button
                          type="button"
                          className="ad-inspo-thumb"
                          aria-label={`Ver foto de referencia de ${visit.service.name}`}
                          onClick={() =>
                            setPreviewInspo({
                              url: inspoUrl,
                              title: `${visit.service.name} · Referencia`,
                              subtitle,
                            })
                          }
                        >
                          <img
                            src={inspoUrl}
                            alt={`Referencia de ${visit.service.name}`}
                            loading="lazy"
                          />
                        </button>
                      ) : null}
                      {resultUrl ? (
                        <button
                          type="button"
                          className="ad-inspo-thumb"
                          aria-label={`Ver foto de resultado de ${visit.service.name}`}
                          onClick={() =>
                            setPreviewInspo({
                              url: resultUrl,
                              title: `${visit.service.name} · Resultado`,
                              subtitle,
                            })
                          }
                        >
                          <img
                            src={resultUrl}
                            alt={`Resultado de ${visit.service.name}`}
                            loading="lazy"
                          />
                        </button>
                      ) : null}
                    </HStack>
                  ) : undefined
                }
                title={visit.service.name}
                subtitle={`${formatDateShortInTimezone(visit.startAt, tz)} · ${formatTimeInTimezone(visit.startAt, tz)} con ${visit.staff.name}`}
                meta={`${formatCurrency(visit.totalPriceCents, currency)} · #${visit.bookingCode}`}
                status={
                  <BookingStatusTag
                    status={visit.status}
                    hasPaymentProof={Boolean(visit.paymentProofUrl)}
                  />
                }
                actions={
                  <Button
                    label="Agenda"
                    variant="ghost"
                    size="sm"
                    icon={<ExternalLink size={13} aria-hidden="true" />}
                    href={agendaHref({
                      bookingId: visit.id,
                      date: getDateKeyInTimezone(new Date(visit.startAt), tz),
                    })}
                  />
                }
              />
            );
          })}
        </VStack>
        {visits.length > 5 ? (
          <HStack justify="center" paddingBlock={2} paddingInline={3}>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              label={showAllVisits ? 'Mostrar últimas 5' : `Ver todas (${visits.length})`}
              onClick={() => setShowAllVisits((prev) => !prev)}
            />
          </HStack>
        ) : null}
        {previewInspo ? (
          <VStack gap={3} padding={3} role="region" aria-label={previewInspo.title}>
            <VStack gap={0.5}>
              <Text weight="semibold">{previewInspo.title}</Text>
              <Text type="supporting" color="secondary">
                {previewInspo.subtitle}
              </Text>
            </VStack>
            <img
              src={previewInspo.url}
              alt={previewInspo.title}
              className="ad-inspo-preview-img"
            />
            <HStack justify="end" gap={2} wrap="wrap">
              <Button
                label="Abrir imagen"
                variant="secondary"
                size="sm"
                icon={<ExternalLink size={14} aria-hidden="true" />}
                href={previewInspo.url}
                target="_blank"
                rel="noopener noreferrer"
              />
              <Button
                type="button"
                label="Cerrar foto"
                variant="secondary"
                size="sm"
                onClick={() => setPreviewInspo(null)}
              />
            </HStack>
          </VStack>
        ) : null}
      </SurfaceCard>
    </>
  );
}
