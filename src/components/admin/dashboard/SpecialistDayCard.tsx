'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { Ban, CalendarDays, Camera, Check, Sparkles } from 'lucide-react';
import { BookingStatusTag, EmptyStateCard, SurfaceCard } from '@/components/ui';
import { agendaHref } from '@/lib/admin-links';
import { formatCurrency, formatDuration, formatTimeInTimezone } from '@/lib/format';
import type { BookingWithRelations } from '@/lib/types';
import type { AdminOverviewPayload } from '../AdminProvider';
import { buildSpecialistDaySummary } from './specialistDayMetrics';

const BlockTimeForm = dynamic(
  () =>
    import('@/components/admin/disponibilidad/BlockTimeForm').then(
      (mod) => mod.BlockTimeForm,
    ),
  { ssr: false },
);

const BookingResultPhotoSection = dynamic(
  () =>
    import('@/components/admin/citas/BookingResultPhotoSection').then(
      (mod) => mod.BookingResultPhotoSection,
    ),
  { ssr: false },
);

interface SpecialistDayCardProps {
  data: AdminOverviewPayload;
  busyBookingId: string | null;
  onCompleteBooking: (bookingId: string, clientName: string) => Promise<boolean>;
  onRefresh: () => Promise<void>;
  onNotify: (message: string) => void;
}

export function SpecialistDayCard({
  data,
  busyBookingId,
  onCompleteBooking,
  onRefresh,
  onNotify,
}: SpecialistDayCardProps) {
  const [blockOpen, setBlockOpen] = useState(false);
  const [photoBooking, setPhotoBooking] = useState<BookingWithRelations | null>(null);

  const summary = buildSpecialistDaySummary(data);
  const tz = data.settings.timezone || 'America/Mexico_City';
  const currency = data.settings.currency;
  const staffMemberId = data.session.user.staffMemberId;
  const visibleStaff = summary.staffMember ? [summary.staffMember] : [];

  return (
    <>
      <VStack gap={4}>
        <SurfaceCard
          id="ad-specialist-day"
          icon={<Sparkles size={16} aria-hidden="true" />}
          title="Mi día"
          subtitle={
            summary.todayBookings.length > 0
              ? `${summary.todayBookings.length} ${summary.todayBookings.length === 1 ? 'cita hoy' : 'citas hoy'} · ${summary.completedTodayCount} completada${summary.completedTodayCount === 1 ? '' : 's'}`
              : 'Sin citas agendadas para hoy'
          }
          actions={
            <HStack gap={2} wrap="wrap">
              <Button
                type="button"
                label="Bloquear descanso"
                variant="secondary"
                size="sm"
                icon={<Ban size={14} aria-hidden="true" />}
                isDisabled={!staffMemberId}
                onClick={() => setBlockOpen(true)}
              />
              <Button
                label="Mi agenda"
                variant="ghost"
                size="sm"
                icon={<CalendarDays size={14} aria-hidden="true" />}
                href={agendaHref(staffMemberId ? { staff: staffMemberId } : {})}
              />
            </HStack>
          }
        >
          <VStack gap={4} padding={4}>
            <Grid columns={{ minWidth: 160, max: 3 }} gap={3}>
              <VStack gap={0.5} className="ad-subpanel">
                <Text type="supporting" color="secondary" size="sm">
                  Comisiones (semana)
                </Text>
                <Text className="ad-sub-figure fx-tabular" hasTabularNumbers>
                  {formatCurrency(summary.weekCommissionCents, currency)}
                </Text>
                <Text type="supporting" color="secondary" size="sm">
                  {summary.commissionPercent}% · {summary.weekServicesCount} servicio{summary.weekServicesCount === 1 ? '' : 's'}
                </Text>
              </VStack>

              <VStack gap={0.5} className="ad-subpanel">
                <Text type="supporting" color="secondary" size="sm">
                  Propinas (semana)
                </Text>
                <Text className="ad-sub-figure fx-tabular" hasTabularNumbers>
                  {formatCurrency(summary.weekTipsCents, currency)}
                </Text>
                <Text type="supporting" color="secondary" size="sm">
                  Acumulado esta semana
                </Text>
              </VStack>

              <VStack gap={0.5} className="ad-subpanel">
                <Text type="supporting" color="secondary" size="sm">
                  Total estimado (semana)
                </Text>
                <Text className="ad-sub-figure fx-tabular" hasTabularNumbers>
                  {formatCurrency(summary.weekTotalPayoutCents, currency)}
                </Text>
                <Text type="supporting" color="secondary" size="sm">
                  Comisiones + propinas
                </Text>
              </VStack>
            </Grid>

            {summary.todayBookings.length === 0 ? (
              <EmptyStateCard
                framed={false}
                isCompact
                title="No tienes citas programadas hoy."
                description="Cuando una clienta agende contigo aparecerá aquí con accesos rápidos para cerrarla y subir foto del set."
              />
            ) : (
              <VStack gap={0} className="ad-agenda-list">
                {summary.todayBookings.map((booking) => {
                  const startLabel = formatTimeInTimezone(booking.startAt, tz);
                  const canComplete = booking.status === 'confirmed';
                  const isBusy = busyBookingId === booking.id;
                  return (
                    <article
                      key={booking.id}
                      className={isBusy ? 'ad-row fx-busy' : 'ad-row'}
                      data-past={booking.status === 'completed' ? 'true' : 'false'}
                    >
                      <VStack gap={0} className="ad-row-time">
                        <Text weight="semibold" size="base" hasTabularNumbers>
                          {startLabel}
                        </Text>
                        <Text type="supporting" color="secondary" size="sm">
                          {formatDuration(booking.totalDurationMinutes)}
                        </Text>
                      </VStack>

                      <VStack gap={0.5} className="ad-row-info">
                        <HStack gap={2} align="center" wrap="wrap">
                          <Text weight="semibold" size="base" maxLines={2}>
                            {booking.client.fullName}
                          </Text>
                          <Text type="code" color="secondary" size="sm" className="ad-code-muted">
                            {booking.bookingCode}
                          </Text>
                        </HStack>
                        <Text type="supporting" color="secondary" maxLines={2}>
                          {booking.service.name}
                        </Text>
                      </VStack>

                      <HStack align="center" justify="end" gap={2} wrap="wrap" className="ad-row-actions">
                        <BookingStatusTag
                          status={booking.status}
                          hasPaymentProof={Boolean(booking.paymentProofUrl)}
                          showDot
                        />
                        {canComplete ? (
                          <Button
                            type="button"
                            label={isBusy ? 'Guardando…' : 'Terminar'}
                            variant="secondary"
                            size="sm"
                            icon={<Check size={14} aria-hidden="true" />}
                            isLoading={isBusy}
                            isDisabled={isBusy}
                            onClick={() =>
                              void onCompleteBooking(booking.id, booking.client.fullName)
                            }
                          />
                        ) : null}
                        <Button
                          type="button"
                          label={booking.resultPhotoUrl ? 'Ver foto' : 'Subir foto'}
                          variant="ghost"
                          size="sm"
                          icon={<Camera size={14} aria-hidden="true" />}
                          onClick={() => setPhotoBooking(booking)}
                        />
                      </HStack>
                    </article>
                  );
                })}
              </VStack>
            )}
          </VStack>
        </SurfaceCard>
      </VStack>

      {blockOpen && staffMemberId ? (
        <BlockTimeForm
          isOpen
          onOpenChange={setBlockOpen}
          visibleStaff={visibleStaff}
          allStaff={data.staff}
          lockedStaffId={staffMemberId}
          todayKey={data.serverTodayKey}
          allowedModes={['partial', 'closed']}
          showStaffSelector={false}
          prefill={{
            mode: 'partial',
            staffId: staffMemberId,
            dateKey: data.serverTodayKey,
            reason: 'Comida / descanso',
          }}
          onSaved={async (notice) => {
            onNotify(notice);
            await onRefresh();
          }}
        />
      ) : null}

      {photoBooking ? (
        <Dialog
          isOpen
          onOpenChange={(open) => {
            if (!open) setPhotoBooking(null);
          }}
          width="min(34rem, 94vw)"
          maxHeight="min(90dvh, calc(100dvh - 2rem))"
          padding={5}
          purpose="info"
        >
          <Layout
            header={
              <DialogHeader
                title={`Foto del set · ${photoBooking.client.fullName}`}
                subtitle={`${photoBooking.service.name} · ${photoBooking.bookingCode}`}
                hasDivider
                onOpenChange={(open) => {
                  if (!open) setPhotoBooking(null);
                }}
              />
            }
            content={
              <LayoutContent>
                <BookingResultPhotoSection
                  bookingId={photoBooking.id}
                  bookingCode={photoBooking.bookingCode}
                  currentResultPhotoUrl={photoBooking.resultPhotoUrl}
                  canPublishToGallery={false}
                  onSaved={async () => {
                    onNotify('Foto del set guardada');
                    await onRefresh();
                    setPhotoBooking(null);
                  }}
                />
              </LayoutContent>
            }
          />
        </Dialog>
      ) : null}
    </>
  );
}
