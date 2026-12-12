'use client';

import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { EmptyStateCard, StatusTag, SurfaceCard } from '@/components/ui';
import type { AcquisitionChannelRow } from '@/lib/analytics/reports';
import { formatCurrency } from '@/lib/format';

interface AcquisitionChannelsCardProps {
  rows: AcquisitionChannelRow[];
  currency: 'MXN' | 'USD';
}

export function AcquisitionChannelsCard({
  rows,
  currency,
}: AcquisitionChannelsCardProps) {
  const totalBookings = rows.reduce((sum, row) => sum + row.bookingsCount, 0);

  return (
    <SurfaceCard
      id="reports-channels-heading"
      title="De dónde llegan tus citas"
      subtitle="Canales que generan reservas desde tu enlace de bio en Instagram, Reels, códigos QR del salón y retoques."
      badge={
        <StatusTag
          tone={rows.length > 0 ? 'accent' : 'neutral'}
          label={
            totalBookings === 1
              ? '1 cita medida'
              : `${totalBookings} citas medidas`
          }
          hasTabularNumbers
        />
      }
    >
      {rows.length === 0 ? (
        <VStack className="ad-empty" gap={2}>
          <EmptyStateCard
            framed={false}
            isCompact
            title="Sin citas registradas en este período"
            description="Comparte tu enlace de bio en Instagram o el QR del salón para ver qué canal te trae más clientas."
          />
        </VStack>
      ) : (
        <VStack as="ul" className="ad-row-list" gap={0}>
          {rows.map((row, index) => (
            <VStack
              as="li"
              key={row.channel}
              className="ad-rank-row"
              gap={1.5}
            >
              <HStack justify="between" align="center" gap={2} wrap="wrap">
                <Text weight="semibold" size="sm">
                  {row.label}
                </Text>
                <Text
                  type="supporting"
                  color="secondary"
                  weight="semibold"
                  hasTabularNumbers
                >
                  {row.bookingsCount} {row.bookingsCount === 1 ? 'cita' : 'citas'} ({row.sharePercent}%)
                  {row.revenueCents > 0
                    ? ` · ${formatCurrency(row.revenueCents, currency)}`
                    : ''}
                </Text>
              </HStack>
              <VStack className="ad-bar-track" aria-hidden="true">
                <VStack
                  className="ad-bar-fill"
                  data-tone={index === 0 ? 'success' : 'accent'}
                  style={{ width: `${Math.max(6, row.sharePercent)}%` }}
                />
              </VStack>
            </VStack>
          ))}
        </VStack>
      )}
    </SurfaceCard>
  );
}
