import { describe, expect, it } from 'vitest';
import type { WaitlistEntry } from '../types';
import {
  CANCELLATION_REASON_OPTIONS,
  RESCHEDULE_REASON_OPTIONS,
  WAITLIST_OFFER_TTL_MINUTES,
  selectNextWaitlistCandidate,
  shouldSkipWhatsappCascade,
} from './cascade';

function buildWaitlistEntry(overrides: Partial<WaitlistEntry>): WaitlistEntry {
  return {
    id: 'wl-1',
    serviceId: 'srv-gel-semipermanente-manos',
    preferredStaffId: null,
    desiredDate: '2026-12-10',
    preferredWindow: 'morning',
    clientName: 'Clienta Espera',
    clientPhoneE164: '+525511000001',
    clientEmail: 'espera@example.com',
    notes: '',
    status: 'waiting',
    notifiedAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    priorityOfferToken: null,
    priorityOfferExpiresAt: null,
    priorityOfferSlotStartAt: null,
    ...overrides,
  };
}

describe('Cascade notifications & waitlist engine (N5/C8/U3)', () => {
  it('exposes structured Spanish cancel/reschedule reasons including Otro', () => {
    expect(WAITLIST_OFFER_TTL_MINUTES).toBe(30);
    expect(CANCELLATION_REASON_OPTIONS).toContain('Otro');
    expect(RESCHEDULE_REASON_OPTIONS).toContain('Otro');
    expect(CANCELLATION_REASON_OPTIONS.length).toBeGreaterThanOrEqual(4);
    expect(RESCHEDULE_REASON_OPTIONS.length).toBeGreaterThanOrEqual(4);
  });

  it('shouldSkipWhatsappCascade skips confirmed/terminal bookings and escalates unconfirmed bookings', () => {
    expect(
      shouldSkipWhatsappCascade({ status: 'confirmed', confirmedVia: 'email' }, true),
    ).toBe(true);
    expect(
      shouldSkipWhatsappCascade({ status: 'confirmed', confirmedVia: 'manual' }, false),
    ).toBe(true);
    expect(
      shouldSkipWhatsappCascade({ status: 'confirmed', confirmedVia: 'payment' }, false),
    ).toBe(true);
    expect(
      shouldSkipWhatsappCascade({ status: 'confirmed', confirmedVia: 'whatsapp' }, true),
    ).toBe(true);
    expect(
      shouldSkipWhatsappCascade({ status: 'confirmed', confirmedVia: null }, true),
    ).toBe(true);
    expect(
      shouldSkipWhatsappCascade({ status: 'canceled', confirmedVia: null }, false),
    ).toBe(true);
    expect(
      shouldSkipWhatsappCascade({ status: 'completed', confirmedVia: null }, false),
    ).toBe(true);
    expect(
      shouldSkipWhatsappCascade({ status: 'no_show', confirmedVia: null }, false),
    ).toBe(true);

    expect(
      shouldSkipWhatsappCascade({ status: 'pending_confirmation', confirmedVia: null }, true),
    ).toBe(false);
    expect(
      shouldSkipWhatsappCascade({ status: 'pending_payment', confirmedVia: undefined }, true),
    ).toBe(false);
    expect(
      shouldSkipWhatsappCascade({ status: 'confirmed', confirmedVia: null }, false),
    ).toBe(false);
  });

  it('selectNextWaitlistCandidate picks earliest FIFO waiting match, honors staff preference, and skips expired offers', () => {
    const nowMs = new Date('2026-12-10T12:00:00.000Z').getTime();
    const waitlist: WaitlistEntry[] = [
      buildWaitlistEntry({
        id: 'wl-notified',
        status: 'notified',
        createdAt: '2026-12-01T08:00:00.000Z',
      }),
      buildWaitlistEntry({
        id: 'wl-expired-offer',
        status: 'waiting',
        createdAt: '2026-12-01T09:00:00.000Z',
        priorityOfferExpiresAt: '2026-12-10T11:59:59.000Z',
      }),
      buildWaitlistEntry({
        id: 'wl-wrong-staff',
        status: 'waiting',
        preferredStaffId: 'staff-paty',
        createdAt: '2026-12-01T09:30:00.000Z',
      }),
      buildWaitlistEntry({
        id: 'wl-wrong-service',
        status: 'waiting',
        serviceId: 'srv-pedicure-spa',
        createdAt: '2026-12-01T09:40:00.000Z',
      }),
      buildWaitlistEntry({
        id: 'wl-wrong-date',
        status: 'waiting',
        desiredDate: '2026-12-11',
        createdAt: '2026-12-01T09:45:00.000Z',
      }),
      buildWaitlistEntry({
        id: 'wl-later-match',
        status: 'waiting',
        preferredStaffId: 'staff-karla',
        createdAt: '2026-12-01T11:00:00.000Z',
      }),
      buildWaitlistEntry({
        id: 'wl-winner-any-staff',
        status: 'waiting',
        preferredStaffId: null,
        createdAt: '2026-12-01T10:15:00.000Z',
        priorityOfferExpiresAt: '2026-12-10T12:05:00.000Z',
      }),
    ];

    const selected = selectNextWaitlistCandidate(waitlist, {
      serviceId: 'srv-gel-semipermanente-manos',
      staffId: 'staff-karla',
      dateKey: '2026-12-10',
      nowMs,
    });
    expect(selected?.id).toBe('wl-winner-any-staff');

    const patySelected = selectNextWaitlistCandidate(waitlist, {
      serviceId: 'srv-gel-semipermanente-manos',
      staffId: 'staff-paty',
      dateKey: '2026-12-10',
      nowMs,
    });
    expect(patySelected?.id).toBe('wl-wrong-staff');

    const noneSelected = selectNextWaitlistCandidate(waitlist, {
      serviceId: 'srv-nonexistent',
      staffId: 'staff-karla',
      dateKey: '2026-12-10',
      nowMs,
    });
    expect(noneSelected).toBeNull();
  });

  it('selectNextWaitlistCandidate preserves FIFO order on same-millisecond microsecond timestamps even when stored newest-first', () => {
    const newestFirstWaitlist: WaitlistEntry[] = [
      buildWaitlistEntry({
        id: 'wl-second-in-same-ms',
        clientName: 'Espera Segunda',
        createdAt: '2026-12-01T10:00:00.123800+00:00',
      }),
      buildWaitlistEntry({
        id: 'wl-first-in-same-ms',
        clientName: 'Espera Primera',
        createdAt: '2026-12-01T10:00:00.123100+00:00',
      }),
    ];

    const winner = selectNextWaitlistCandidate(newestFirstWaitlist, {
      serviceId: 'srv-gel-semipermanente-manos',
      staffId: 'staff-karla',
      dateKey: '2026-12-10',
      nowMs: new Date('2026-12-10T12:00:00.000Z').getTime(),
    });
    expect(winner?.id).toBe('wl-first-in-same-ms');
    expect(winner?.clientName).toBe('Espera Primera');
  });
});
