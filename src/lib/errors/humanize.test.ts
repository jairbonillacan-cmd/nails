import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { z } from 'zod';
import {
  AdminCreateBookingSchema,
  AdminOperationsPostSchema,
  AdminTeamPostSchema,
  BrandPatchSchema,
  CatalogMutationSchema,
  CreateServicePackageSchema,
  PatchClientPackageSchema,
  PublicAvailabilityQuerySchema,
  PutScheduleSchema,
  WhatsAppRemindersActionSchema,
  WhatsAppSendMessageSchema,
  WhatsAppSettingsActionSchema,
  WhatsAppSimulateEventSchema,
} from '@/lib/contracts';
import {
  HUMAN_DEFAULT_FALLBACK,
  humanizeError,
  humanizeHttpError,
  humanizeProviderError,
  humanizeZodError,
} from './humanize';

const FORBIDDEN_LEAK_RE =
  /^(?:Invalid|Too small|Too big|Expected|Required|Unrecognized|Number must|String must|Array must|Cannot |Failed |Unauthorized|Forbidden)|\b(?:Supabase|PostgREST|PGRST\d*|Postgres|Cloudflare|R2|JSON|HTTP|HTTPS|MIME|base64|OAuth|OAuthException|CSRF|AES-GCM|CSV|ARCO|slug|Coexistence|webhook|Owner|UUID|slot|override|token|API|fallback|workflow|outbox|no-show|check-in|WHATSAPP_ACCESS_TOKEN|WHATSAPP_PHONE_NUMBER_ID|WHATSAPP_BUSINESS_ACCOUNT_ID|GOOGLE_CLIENT_ID|phoneE164|staffId|clientId|bookingId|serviceId|inactiveDays|YYYY-MM-DD|HH:mm)\b|E\.164|wa\.me|Cloud\s+API|Gift\s+Card|\(Owner\)|\{\{[^}]*\}\}|(?:#|\(#)13\d{4}\b|\b[a-z0-9]+_[a-z0-9_]+\b|\b[A-Z0-9]{2,}_[A-Z0-9_]+\b/i;

describe('humanizeZodError', () => {
  it('humanizes nested union, discriminator, cents, email, url, and missing field errors in Mexican Spanish', () => {
    const nestedInventory = AdminOperationsPostSchema.safeParse({
      kind: 'inventory',
      data: {
        newItem: {
          sku: 'GEL-1',
          name: 'A',
          category: 'Insumo',
          unit: 'frasco',
          stockQuantity: 1,
          minStockAlert: 1,
          costCents: -100,
          retailPriceCents: 0,
          isForRetail: false,
        },
      },
    });
    expect(nestedInventory.success).toBe(false);
    if (!nestedInventory.success) {
      const msg = humanizeZodError(nestedInventory.error);
      expect(msg).not.toMatch(FORBIDDEN_LEAK_RE);
      expect(msg).toContain('nombre');
    }

    const highPrice = CatalogMutationSchema.safeParse({
      kind: 'service',
      data: {
        name: 'Acrílico escultural',
        durationMinutes: 60,
        priceCents: 25_000_000,
      },
    });
    expect(highPrice.success).toBe(false);
    if (!highPrice.success) {
      const msg = humanizeZodError(highPrice.error);
      expect(msg).toContain('$100,000');
      expect(msg).not.toMatch(FORBIDDEN_LEAK_RE);
    }

    const allContractFailures = [
      BrandPatchSchema.safeParse({ depositClabe: '12345' }),
      BrandPatchSchema.safeParse({ contactEmail: 'mal-correo' }),
      AdminCreateBookingSchema.safeParse({ serviceId: '' }),
      AdminOperationsPostSchema.safeParse({ kind: 'unknown' }),
      PutScheduleSchema.safeParse({ rules: [] }),
      WhatsAppSendMessageSchema.safeParse({ mode: 'invalid' }),
      WhatsAppRemindersActionSchema.safeParse({ action: 'bad' }),
      WhatsAppSettingsActionSchema.safeParse({ action: 'bad' }),
      WhatsAppSimulateEventSchema.safeParse({ event: 'delivery_status', status: 'failed' }),
      CreateServicePackageSchema.safeParse({ kind: 'wrong' }),
      PatchClientPackageSchema.safeParse({ action: 'unknown' }),
      AdminTeamPostSchema.safeParse({ kind: 'staff', data: { name: 'Ana', commissionPercent: 180 } }),
      PublicAvailabilityQuerySchema.safeParse({ startDate: '2026/99/99' }),
    ];

    for (const res of allContractFailures) {
      expect(res.success).toBe(false);
      if (!res.success) {
        const msg = humanizeZodError(res.error);
        expect(msg.length).toBeGreaterThan(5);
        expect(msg).not.toMatch(FORBIDDEN_LEAK_RE);
      }
    }
  });

  it('Property: never leaks raw Zod English, field camelCase, or forbidden jargon across arbitrary invalid inputs', () => {
    const schemas = [
      BrandPatchSchema,
      AdminCreateBookingSchema,
      AdminOperationsPostSchema,
      CatalogMutationSchema,
      PutScheduleSchema,
      WhatsAppSendMessageSchema,
      WhatsAppRemindersActionSchema,
      WhatsAppSettingsActionSchema,
    ] as const;

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: schemas.length - 1 }),
        fc.anything(),
        fc.option(fc.string(), { nil: undefined }),
        (idx, payload, rawFallback) => {
          const schema = schemas[idx] ?? BrandPatchSchema;
          const parsed = schema.safeParse(payload);
          if (!parsed.success) {
            const msg = humanizeZodError(parsed.error, rawFallback);
            expect(msg.trim().length).toBeGreaterThan(0);
            expect(msg).not.toMatch(FORBIDDEN_LEAK_RE);
          }
        },
      ),
      { numRuns: 250 },
    );

    const syntheticSchema = z.object({
      priceCents: z.number().int().min(0).max(500_000),
      durationMinutes: z.number().int().min(15).max(240),
      contactEmail: z.string().email(),
      mapsUrl: z.string().url(),
      overrideDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    });

    fc.assert(
      fc.property(fc.anything(), (payload) => {
        const parsed = syntheticSchema.safeParse(payload);
        if (!parsed.success) {
          const msg = humanizeZodError(parsed.error);
          expect(msg).not.toMatch(FORBIDDEN_LEAK_RE);
        }
      }),
      { numRuns: 150 },
    );
  });
});

describe('humanizeError, humanizeHttpError & humanizeProviderError', () => {
  it('translates Postgres, OAuth, R2, MIME, outbox, snake_case, and Meta errors to plain Spanish', () => {
    const samples: Array<[unknown, string]> = [
      ['skipped_cascade', 'confirmado su asistencia'],
      ['manual_admin_cancel', 'cancelado manualmente'],
      ['booking_already_completed', 'completada'],
      ['Outbox dispatch failed', 'aviso automático'],
      ['#131047 Ventana de 24 h cerrada; reintenta enviando la plantilla aprobada.', '24 horas'],
      ['PROMOTIONAL_CONTENT_IN_UTILITY', 'categoría'],
      ['duplicate key value violates unique constraint "clients_phone_e164_key"', 'Ya existe'],
      ['invalid input syntax for type uuid: "not-a-uuid"', 'identificar ese registro'],
      ['new row violates row-level security policy for table "bookings"', 'perfil'],
      ['Supabase error', 'Intenta de nuevo'],
      ['El tipo MIME declarado no coincide con la firma binaria de la imagen.', 'imagen'],
      ['No se pudo subir la imagen a Cloudflare R2 (HTTP 502).', 'imagen'],
      ['Cookie CSRF de OAuth ausente o expirada.', 'Google Calendar'],
      ['Fecha inválida (usa formato YYYY-MM-DD): 2026/01/01', 'calendario'],
      ['Parámetros de rango inválidos', 'calendario'],
      ['No autorizado', 'sesión'],
      ['Permisos insuficientes', 'dueña del salón'],
      ['Esta Gift Card ya no tiene saldo disponible.', 'tarjeta de regalo'],
      ['Exportar el reporte CSV requiere el PIN de autorización de dueña.', 'Excel'],
      [new TypeError('Failed to fetch'), 'conexión'],
    ];

    for (const [raw, expectedFragment] of samples) {
      const msg = humanizeError(raw);
      expect(msg, String(raw)).toContain(expectedFragment);
      expect(msg, String(raw)).not.toMatch(FORBIDDEN_LEAK_RE);
    }

    expect(humanizeError('')).toBe(HUMAN_DEFAULT_FALLBACK);
    expect(humanizeError('Ya existe una clienta con este teléfono.')).toBe(
      'Ya existe una clienta con este teléfono.',
    );
  });

  it('humanizes HTTP status codes and sanitizes leaked server errors', () => {
    expect(
      humanizeHttpError(429, 'Demasiados intentos.', { retryAfterSeconds: 30 }),
    ).toContain('30 s');
    expect(
      humanizeHttpError(400, 'Invalid discriminator value. Expected "cash" | "coupon"'),
    ).not.toMatch(FORBIDDEN_LEAK_RE);
    expect(humanizeHttpError(502, '<html>502 Bad Gateway</html>')).toContain(
      'servicio tardó en responder',
    );
    expect(
      humanizeProviderError(
        'Se requieren WHATSAPP_ACCESS_TOKEN y WHATSAPP_BUSINESS_ACCOUNT_ID',
        'meta',
      ),
    ).not.toMatch(FORBIDDEN_LEAK_RE);
  });

  it('Property: humanizeError and humanizeHttpError never emit forbidden English/jargon tokens for any input', () => {
    const adversarialArb = fc.oneof(
      fc.string(),
      fc.constantFrom(
        'Invalid input: expected string, received undefined',
        'Too small: expected string to have >=1 characters',
        'Supabase PGRST116 JSON object requested, multiple (or no) rows returned',
        'Solicitud JSON inválida.',
        'Error HTTP 500: Internal Server Error',
        'WHATSAPP_ACCESS_TOKEN missing in Cloud API',
        'No disponible en Supabase para (Owner) via wa.me',
        '{{client_name}} {{manage_url}}',
        '(#131030) Recipient phone number not in allowed list',
        'Fecha inválida (usa formato YYYY-MM-DD)',
        'Parámetros de disponibilidad inválidos',
        'No autorizado.',
        'Permisos insuficientes.',
        'snake_case_internal_code',
        'SCREAMING_META_REASON',
      ),
      fc.string().map((m) => new Error(m)),
      fc.record({ error: fc.string() }),
      fc.constant(null),
      fc.constant(undefined),
    );

    fc.assert(
      fc.property(
        adversarialArb,
        fc.option(fc.string(), { nil: undefined }),
        fc.integer({ min: 200, max: 599 }),
        (input, fallback, status) => {
          const direct = humanizeError(input, fallback);
          expect(direct.trim().length).toBeGreaterThan(0);
          expect(direct).not.toMatch(FORBIDDEN_LEAK_RE);

          const rawStr = typeof input === 'string' ? input : null;
          const httpMsg = humanizeHttpError(status, rawStr, { fallback });
          expect(httpMsg.trim().length).toBeGreaterThan(0);
          expect(httpMsg).not.toMatch(FORBIDDEN_LEAK_RE);
        },
      ),
      { numRuns: 400 },
    );
  });
});
