import { describe, expect, it } from 'vitest';
import { RESEND_TEMPLATES } from '../../../scripts/sync-resend-templates.mjs';
import { createInitialDemoDatabase } from '../demo-seed';
import type { BookingWithRelations } from '../types';
import {
  buildBookingTemplatePayload,
  buildClientOtpTemplatePayload,
  buildRetentionWarningTemplatePayload,
  buildSalonAlertTemplatePayload,
  buildWaitlistOfferTemplatePayload,
  RESEND_TEMPLATE_ALIASES,
  type EmailTemplateSituation,
  type ResendTemplateDispatchPayload,
  type SalonAlertKind,
} from './resend-templates';

const APP_URL = 'https://laikona.devand.net';

function sampleBooking() {
  const db = createInitialDemoDatabase();
  const raw = db.bookings[0];
  const service = db.services.find((s) => s.id === raw?.serviceId);
  const staff = db.staff.find((s) => s.id === raw?.staffId);
  const client = db.clients.find((c) => c.id === raw?.clientId);
  if (!raw || !service || !staff || !client) {
    throw new Error('Missing seed booking relations');
  }
  const booking: BookingWithRelations = {
    ...raw,
    bookingCode: 'NL-SNAP01',
    manageToken: 'tok-snapshot',
    startAt: '2026-12-04T17:00:00.000Z',
    endAt: '2026-12-04T18:30:00.000Z',
    service,
    staff,
    client,
  };
  return { booking, settings: db.settings };
}

const SITUATIONS: readonly EmailTemplateSituation[] = [
  'pending_spei',
  'confirmed',
  'reminder_24h',
  'reminder_2h',
  'rescheduled',
  'canceled',
  'touchup',
];

const ALERT_KINDS: readonly SalonAlertKind[] = [
  'created',
  'confirmed',
  'proof_uploaded',
  'canceled',
  'rescheduled',
  'reassigned_away',
];

function allPayloads(): ResendTemplateDispatchPayload[] {
  const { booking, settings } = sampleBooking();
  const whatsappUrl = 'https://wa.me/522220000000';
  return [
    ...SITUATIONS.map((situation) =>
      buildBookingTemplatePayload({ booking, settings, appUrl: APP_URL, whatsappUrl, situation }),
    ),
    ...ALERT_KINDS.map((kind) =>
      buildSalonAlertTemplatePayload({ kind, booking, settings, appUrl: APP_URL, reason: 'Prueba' }),
    ),
    buildClientOtpTemplatePayload({ clientName: 'Sofía', otpCode: '123456', settings, appUrl: APP_URL }),
    buildWaitlistOfferTemplatePayload({
      clientName: 'Sofía',
      serviceName: 'Rubber',
      staffName: 'Karla',
      dateLabel: 'viernes 4 de diciembre',
      timeLabel: '11:00 a.m.',
      ttlMinutes: 30,
      offerUrl: `${APP_URL}/reservar`,
      settings,
      appUrl: APP_URL,
    }),
    ...(['30d', '7d'] as const).map((stage) =>
      buildRetentionWarningTemplatePayload({
        stage,
        assets: [
          { storagePath: 'proofs/a.jpg', folder: 'proofs', createdAt: '2025-12-01T00:00:00Z', sizeBytes: 120_000 },
        ],
        settings,
        appUrl: APP_URL,
      }),
    ),
  ];
}

function placeholdersIn(source: string): Set<string> {
  return new Set([...source.matchAll(/\{\{\{\s*([A-Z0-9_]+)\s*\}\}\}/g)].map((m) => m[1] ?? ''));
}

describe('Resend template contract', () => {
  it('has one synced template for every alias the app sends', () => {
    const synced = new Set(RESEND_TEMPLATES.map((tpl) => tpl.alias));
    for (const alias of Object.values(RESEND_TEMPLATE_ALIASES)) {
      expect(synced.has(alias)).toBe(true);
    }
  });

  it('every placeholder a template shows is declared and is filled by the app, so no client sees demo fallbacks', () => {
    const payloadsByAlias = new Map<string, ResendTemplateDispatchPayload[]>();
    for (const payload of allPayloads()) {
      payloadsByAlias.set(payload.id, [...(payloadsByAlias.get(payload.id) ?? []), payload]);
    }
    for (const tpl of RESEND_TEMPLATES) {
      const declared = new Set(tpl.variables.map((v) => v.key));
      const used = placeholdersIn(`${tpl.subject}\n${tpl.html}\n${tpl.text}`);
      for (const key of used) {
        expect({ alias: tpl.alias, key, declared: declared.has(key) }).toEqual({
          alias: tpl.alias,
          key,
          declared: true,
        });
      }
      const payloads = payloadsByAlias.get(tpl.alias) ?? [];
      expect({ alias: tpl.alias, covered: payloads.length > 0 }).toEqual({ alias: tpl.alias, covered: true });
      for (const payload of payloads) {
        const sent = Object.keys(payload.variables);
        for (const key of used) {
          expect({ alias: tpl.alias, key, sent: sent.includes(key) }).toEqual({ alias: tpl.alias, key, sent: true });
        }
        for (const key of sent) {
          expect({ alias: tpl.alias, key, declared: declared.has(key) }).toEqual({
            alias: tpl.alias,
            key,
            declared: true,
          });
        }
      }
    }
  });

  it('keeps each message stable unless its copy is changed on purpose', () => {
    const snapshot = Object.fromEntries(
      allPayloads().map((payload, index) => [`${String(index).padStart(2, '0')}:${payload.id}`, payload.variables]),
    );
    expect(snapshot).toMatchSnapshot();
  });
});
