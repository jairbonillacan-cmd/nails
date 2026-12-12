import { describe, expect, it } from 'vitest';
import { createInitialDemoDatabase } from '@/lib/demo-seed';
import type { BookingWithRelations, ClientProfile } from '@/lib/types';
import {
  buildChairSideQuickSignals,
  hasRemovalInBooking,
  summarizeDayAttendance,
} from './attendanceSummary';

function makeSeedBooking(overrides: Partial<BookingWithRelations> = {}): BookingWithRelations {
  const db = createInitialDemoDatabase();
  const baseBooking = db.bookings[0];
  const service = db.services.find((s) => s.id === baseBooking?.serviceId) ?? db.services[0];
  const staff = db.staff.find((s) => s.id === baseBooking?.staffId) ?? db.staff[0];
  const client = db.clients.find((c) => c.id === baseBooking?.clientId) ?? db.clients[0];
  if (!baseBooking || !service || !staff || !client) {
    throw new Error('Expected seeded booking relations');
  }
  return {
    ...baseBooking,
    id: 'bk-test-1',
    status: 'confirmed',
    startAt: '2026-12-13T16:00:00.000Z',
    endAt: '2026-12-13T17:30:00.000Z',
    reminder24hSentAt: null,
    attendanceStatus: undefined,
    clientNotes: '',
    internalNotes: '',
    extraServiceIds: [],
    addons: [],
    service,
    staff,
    client,
    ...overrides,
  };
}

describe('attendanceSummary and chair-side signals', () => {
  const nowMs = new Date('2026-12-12T18:00:00.000Z').getTime();

  it('counts confirmed, unconfirmed, reminded, and pending-deposit upcoming bookings while ignoring past and canceled ones', () => {
    const bookings = [
      makeSeedBooking({ id: 'b1', status: 'confirmed', attendanceStatus: 'confirmed' }),
      makeSeedBooking({
        id: 'b2',
        status: 'confirmed',
        attendanceStatus: undefined,
        reminder24hSentAt: '2026-12-12T17:00:00.000Z',
      }),
      makeSeedBooking({ id: 'b3', status: 'pending_confirmation', attendanceStatus: undefined }),
      makeSeedBooking({ id: 'b4', status: 'canceled', attendanceStatus: undefined }),
      makeSeedBooking({
        id: 'b5',
        status: 'confirmed',
        startAt: '2026-12-12T10:00:00.000Z',
        endAt: '2026-12-12T11:30:00.000Z',
      }),
    ];

    expect(summarizeDayAttendance(bookings, nowMs)).toEqual({
      activeCount: 3,
      confirmedCount: 1,
      unconfirmedCount: 2,
      pendingDepositCount: 1,
      remindedCount: 1,
    });
  });

  it('detects removal requests across extra services, addons, and notes', () => {
    expect(hasRemovalInBooking(makeSeedBooking(), ['Retiro de acrílico'])).toBe(true);
    expect(
      hasRemovalInBooking(
        makeSeedBooking({
          addons: [
            {
              addonId: 'ad-1',
              name: 'Retiro de gel previo',
              extraMinutes: 20,
              extraPriceCents: 10000,
            },
          ],
        }),
      ),
    ).toBe(true);
    expect(
      hasRemovalInBooking(
        makeSeedBooking({ clientNotes: 'Traigo gel puesto, necesito quitar gel' }),
      ),
    ).toBe(true);
    expect(hasRemovalInBooking(makeSeedBooking({ clientNotes: 'Color vino mate' }))).toBe(false);
  });

  it('builds concise chair-side alerts, removal badge, and trimmed free note preview', () => {
    const baseClient = makeSeedBooking().client;
    const clientProfile: ClientProfile = {
      ...baseClient,
      notes:
        '[Ficha técnica] Forma: Almendra · Alertas: Cutícula sensible, Alergia a acetona\nPrefiere limado suave y diseño minimalista con línea fina en tonos neutros sin brillo extra en pulgar.',
    };

    const signals = buildChairSideQuickSignals({
      booking: makeSeedBooking({
        extraServiceIds: ['srv-retiro'],
        addons: [
          {
            addonId: 'ad-2',
            name: 'Efecto espejo',
            extraMinutes: 15,
            extraPriceCents: 12000,
          },
        ],
      }),
      clientProfile,
      extraServiceNames: ['Retiro de gel'],
    });

    expect(signals.allergyAlert).toBe('Cutícula sensible · Alergia a acetona');
    expect(signals.hasRemoval).toBe(true);
    expect(signals.extrasCount).toBe(2);
    expect(signals.freeNotePreview?.length).toBeLessThanOrEqual(90);
    expect(signals.freeNotePreview?.endsWith('…')).toBe(true);
  });
});
