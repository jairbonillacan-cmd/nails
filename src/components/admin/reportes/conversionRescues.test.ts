import { describe, expect, it } from 'vitest';
import type { AcquisitionChannelRow, SpecialistOccupancyRow } from '@/lib/analytics/reports';
import type { Booking, ScheduledNotification, WaitlistEntry } from '@/lib/types';
import { buildConversionRescueSummary } from './ConversionRescuesCard';

describe('buildConversionRescueSummary', () => {
  it('aggregates waitlist conversions, pending deposits, SPEI rescues, retention, and touch-ups', () => {
    const waitlist: WaitlistEntry[] = [
      {
        id: 'wl-1',
        serviceId: 'srv-1',
        preferredStaffId: null,
        desiredDate: '2026-12-15',
        preferredWindow: 'morning',
        clientName: 'Ana',
        clientPhoneE164: '+522221112233',
        clientEmail: null,
        notes: '',
        status: 'booked',
        notifiedAt: '2026-12-12T10:00:00.000Z',
        createdAt: '2026-12-11T10:00:00.000Z',
      },
      {
        id: 'wl-2',
        serviceId: 'srv-1',
        preferredStaffId: null,
        desiredDate: '2026-12-16',
        preferredWindow: 'any',
        clientName: 'Luz',
        clientPhoneE164: '+522221112244',
        clientEmail: null,
        notes: '',
        status: 'waiting',
        notifiedAt: null,
        createdAt: '2026-12-12T10:00:00.000Z',
      },
    ];

    const bookings: Array<Pick<Booking, 'status' | 'depositAmountCents'>> = [
      {
        status: 'pending_confirmation',
        depositAmountCents: 20_000,
      },
      {
        status: 'confirmed',
        depositAmountCents: 20_000,
      },
    ];

    const notifications: ScheduledNotification[] = [
      {
        id: 'ntf-1',
        bookingId: 'bk-1',
        workflowId: null,
        channel: 'email',
        recipient: 'ana@example.com',
        scheduledFor: '2026-12-12T11:00:00.000Z',
        status: 'sent',
        subject: 'Tu lugar de Rubber vence en 20 minutos · LAIKONA NAILS',
        previewText: 'Sube tu captura para conservar tu horario',
        providerMessageId: 'msg-1',
        errorMessage: null,
        sentAt: '2026-12-12T11:00:00.000Z',
        createdAt: '2026-12-12T11:00:00.000Z',
      },
    ];

    const occupancy: SpecialistOccupancyRow[] = [
      {
        staffId: 'st-1',
        staffName: 'Karla',
        roleTitle: 'Artista',
        bookedMinutes: 300,
        availableMinutes: 600,
        occupancyPercent: 50,
        completedCount: 5,
        noShowCount: 0,
        revenueCents: 200_000,
        newClientsCount: 2,
        returningClientsCount: 3,
        retentionPercent: 60,
      },
    ];

    const acquisitionChannels: AcquisitionChannelRow[] = [
      {
        channel: 'retoque',
        label: 'Retoque',
        bookingsCount: 4,
        completedCount: 3,
        revenueCents: 180_000,
        sharePercent: 40,
      },
    ];

    const summary = buildConversionRescueSummary({
      waitlist,
      bookings,
      notifications,
      occupancy,
      acquisitionChannels,
    });

    expect(summary).toEqual({
      waitlistBookedCount: 1,
      waitlistActiveCount: 1,
      speiRescueSentCount: 1,
      pendingDepositBookingsCount: 1,
      pendingDepositCents: 20_000,
      returningClientsCount: 3,
      retentionPercent: 60,
      touchUpBookingsCount: 4,
      touchUpRevenueCents: 180_000,
    });
  });

  it('uses speiRescueSentCountOverride when notifications are omitted and excludes notified entries from waitlistActiveCount', () => {
    const waitlist: WaitlistEntry[] = [
      {
        id: 'wl-notified',
        serviceId: 'srv-1',
        preferredStaffId: null,
        desiredDate: '2026-12-16',
        preferredWindow: 'any',
        clientName: 'Sofía',
        clientPhoneE164: '+522221112255',
        clientEmail: null,
        notes: '',
        status: 'notified',
        notifiedAt: '2026-12-12T10:00:00.000Z',
        createdAt: '2026-12-12T09:00:00.000Z',
      },
      {
        id: 'wl-waiting',
        serviceId: 'srv-1',
        preferredStaffId: null,
        desiredDate: '2026-12-17',
        preferredWindow: 'morning',
        clientName: 'Valeria',
        clientPhoneE164: '+522221112266',
        clientEmail: null,
        notes: '',
        status: 'waiting',
        notifiedAt: null,
        createdAt: '2026-12-12T09:30:00.000Z',
      },
    ];

    const summary = buildConversionRescueSummary({
      waitlist,
      bookings: [],
      notifications: [],
      speiRescueSentCountOverride: 4,
      occupancy: [],
      acquisitionChannels: [],
    });

    expect(summary.speiRescueSentCount).toBe(4);
    expect(summary.waitlistActiveCount).toBe(1);
    expect(summary.pendingDepositBookingsCount).toBe(0);
  });
});
