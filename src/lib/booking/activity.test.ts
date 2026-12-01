import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createInitialDemoDatabase } from '../demo-seed';
import type { BookingWithRelations } from '../types';
import {
  buildBookingActivityTimeline,
  type BookingActivityAudit,
  type BookingActivityNotification,
} from './activity';

function sampleBooking(): BookingWithRelations {
  const db = createInitialDemoDatabase();
  const raw = db.bookings[0];
  const service = db.services.find((s) => s.id === raw?.serviceId);
  const staff = db.staff.find((s) => s.id === raw?.staffId);
  const client = db.clients.find((c) => c.id === raw?.clientId);
  if (!raw || !service || !staff || !client) throw new Error('Missing seed relations');
  return {
    ...raw,
    source: 'manual',
    createdAt: '2026-12-01T15:00:00.000Z',
    attendanceConfirmedAt: null,
    proofRejectedAt: null,
    service,
    staff: { ...staff, name: 'Tere', notificationEmail: 'tere@gmail.com' },
    client: { ...client, email: 'clienta@gmail.com', phoneE164: '+522221112233' },
  };
}

function notification(
  overrides: Partial<BookingActivityNotification> & Pick<BookingActivityNotification, 'id'>,
): BookingActivityNotification {
  return {
    channel: 'email',
    recipient: 'clienta@gmail.com',
    status: 'sent',
    deliveryStatus: null,
    subject: 'Tu cita',
    workflowId: 'wf-1',
    workflowName: 'Confirmación',
    triggerKey: null,
    scheduledFor: '2026-12-01T15:01:00.000Z',
    sentAt: '2026-12-01T15:01:00.000Z',
    createdAt: '2026-12-01T15:01:00.000Z',
    errorMessage: null,
    ...overrides,
  };
}

describe('buildBookingActivityTimeline', () => {
  it('labels client, worker and team messages with their delivery state', () => {
    const booking = sampleBooking();
    const timeline = buildBookingActivityTimeline({
      booking,
      notifications: [
        notification({ id: 'n1' }),
        notification({
          id: 'n2',
          recipient: 'Tere@Gmail.com',
          workflowId: null,
          subject: 'Nueva cita confirmada para Tere',
        }),
        notification({
          id: 'n3',
          channel: 'whatsapp',
          recipient: '+522221112233',
          status: 'failed',
          errorMessage: 'WhatsApp no está conectado.',
        }),
        notification({ id: 'n4', recipient: 'recepcion@gmail.com', workflowId: null }),
        notification({
          id: 'n5',
          channel: 'whatsapp',
          recipient: '+522221112233',
          deliveryStatus: 'read',
        }),
      ],
      auditLogs: [],
      paymentSplits: [],
      cashEntries: [],
      currency: 'MXN',
    });

    const byId = new Map(timeline.history.map((entry) => [entry.id, entry]));
    expect(byId.get('ntf:n1')).toMatchObject({ title: 'Correo a la clienta', statusLabel: 'Enviado' });
    expect(byId.get('ntf:n2')).toMatchObject({ title: 'Aviso a Tere', tone: 'success' });
    expect(byId.get('ntf:n3')).toMatchObject({
      title: 'WhatsApp a la clienta',
      statusLabel: 'No se envió',
      tone: 'danger',
      detail: 'WhatsApp no está conectado.',
    });
    expect(byId.get('ntf:n4')?.title).toBe('Aviso al equipo (recepcion@gmail.com)');
    expect(byId.get('ntf:n5')?.statusLabel).toBe('Leído');
    expect(byId.get(`bk:${booking.id}:created`)?.title).toBe('Agendada desde el panel');
  });

  it('splits pending reminders into upcoming (soonest first) and adds payments and audit changes to history', () => {
    const booking = sampleBooking();
    const audit: BookingActivityAudit = {
      id: 'a1',
      actorRole: 'admin',
      action: 'booking_canceled',
      entityType: 'booking',
      entityId: booking.id,
      metadata: { reason: 'La clienta avisó' },
      createdAt: '2026-12-01T16:00:00.000Z',
    };
    const timeline = buildBookingActivityTimeline({
      booking,
      notifications: [
        notification({ id: 'p2', status: 'pending', scheduledFor: '2026-12-03T10:00:00.000Z', sentAt: null }),
        notification({ id: 'p1', status: 'pending', scheduledFor: '2026-12-02T10:00:00.000Z', sentAt: null }),
      ],
      auditLogs: [
        audit,
        { ...audit, id: 'other', entityId: 'another-booking' },
      ],
      paymentSplits: [
        {
          id: 's1',
          bookingId: booking.id,
          method: 'cash',
          amountCents: 35000,
          tipCents: 5000,
          tipStaffId: null,
          createdAt: '2026-12-01T17:00:00.000Z',
        },
      ],
      cashEntries: [],
      currency: 'MXN',
    });

    expect(timeline.upcoming.map((entry) => entry.id)).toEqual(['ntf:p1', 'ntf:p2']);
    expect(timeline.upcoming[0]?.statusLabel).toBe('Programado');
    const ids = timeline.history.map((entry) => entry.id);
    expect(ids).toContain('aud:a1');
    expect(ids).not.toContain('aud:other');
    const payment = timeline.history.find((entry) => entry.id === 'pay:s1');
    expect(payment?.title).toContain('350');
    expect(payment?.detail).toContain('propina');
    expect(timeline.history.find((e) => e.id === 'aud:a1')?.detail).toBe(
      'Por Recepción · La clienta avisó',
    );
  });

  it('shows a deposit recorded both as payment split and cash entry only once', () => {
    const booking = sampleBooking();
    const timeline = buildBookingActivityTimeline({
      booking,
      notifications: [],
      auditLogs: [],
      paymentSplits: [
        {
          id: 'split-deposit',
          bookingId: booking.id,
          method: 'transfer',
          amountCents: 20000,
          tipCents: 0,
          tipStaffId: null,
          createdAt: '2026-11-29T19:30:00.000Z',
        },
        {
          id: 'split-rest',
          bookingId: booking.id,
          method: 'cash',
          amountCents: 47000,
          tipCents: 0,
          tipStaffId: null,
          createdAt: '2026-12-01T22:30:00.000Z',
        },
      ],
      cashEntries: [
        {
          id: 'cash-deposit',
          bookingId: booking.id,
          staffId: null,
          entryType: 'deposit',
          description: 'Anticipo',
          amountCents: 20000,
          tipCents: 0,
          commissionCents: 0,
          paymentMethod: 'transfer',
          occurredAt: '2026-11-29T19:30:00.000Z',
          recordedBy: 'Sistema',
        },
      ],
      currency: 'MXN',
    });
    const payments = timeline.history.filter((entry) => entry.kind === 'payment');
    expect(payments.map((entry) => entry.id)).toEqual(['pay:split-rest', 'dep:cash-deposit']);
    expect(payments.find((entry) => entry.id === 'dep:cash-deposit')?.detail).toBe('Transferencia');
  });

  it('keeps every notification exactly once and the history newest first', () => {
    const booking = sampleBooking();
    const statusArb = fc.constantFrom('pending', 'sent', 'failed', 'canceled' as const);
    const dateArb = fc
      .integer({ min: Date.parse('2026-01-01'), max: Date.parse('2027-12-31') })
      .map((ms) => new Date(ms).toISOString());
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            id: fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'),
            status: statusArb,
            at: dateArb,
          }),
          { maxLength: 12 },
        ),
        (rows) => {
          const timeline = buildBookingActivityTimeline({
            booking,
            notifications: rows.map((row) =>
              notification({
                id: row.id,
                status: row.status,
                scheduledFor: row.at,
                sentAt: row.status === 'pending' ? null : row.at,
                createdAt: row.at,
              }),
            ),
            auditLogs: [],
            paymentSplits: [],
            cashEntries: [],
            currency: 'MXN',
          });
          const messageIds = [...timeline.upcoming, ...timeline.history]
            .filter((entry) => entry.kind === 'message')
            .map((entry) => entry.id);
          expect(new Set(messageIds).size).toBe(messageIds.length);
          expect(messageIds.length).toBe(new Set(rows.map((row) => row.id)).size);
          const times = timeline.history.map((entry) => Date.parse(entry.at));
          for (let i = 1; i < times.length; i++) {
            expect(times[i - 1]!).toBeGreaterThanOrEqual(times[i]!);
          }
        },
      ),
    );
  });
});
