import { describe, expect, it } from 'vitest';
import {
  AdminCreateBookingSchema,
  AdminOperationsPostSchema,
  AdminTeamPostSchema,
  BrandPatchSchema,
  CatalogMutationSchema,
  CreateServicePackageSchema,
  PutScheduleSchema,
  WhatsAppRemindersActionSchema,
  WhatsAppSendMessageSchema,
} from '@/lib/contracts';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  humanizeExternalProviderError,
  parseAdminJsonBody,
} from './admin-errors';

const RAW_ENGLISH_OR_JARGON_RE =
  /^(?:Invalid|Too small|Too big|Expected|Required|Unrecognized)|\b(?:Supabase|Cloud API|Workflow|phoneE164|providerMessageId|inactiveDays|YYYY-MM-DD|HH:mm)\b/i;

describe('formatAdminValidationError', () => {
  it('translates every live Zod failure from admin schemas into warm Spanish without raw English or jargon', () => {
    const cases: Array<{ name: string; run: () => { success: boolean; error?: unknown }; expectedPart: string }> = [
      {
        name: 'invalid CLABE in brand settings',
        run: () => BrandPatchSchema.safeParse({ depositClabe: '12345' }),
        expectedPart: '18 dígitos',
      },
      {
        name: 'invalid contactEmail in brand settings',
        run: () => BrandPatchSchema.safeParse({ contactEmail: 'no-es-correo' }),
        expectedPart: 'correo electrónico válido',
      },
      {
        name: 'short ownerPin in brand settings',
        run: () => BrandPatchSchema.safeParse({ ownerPin: '12' }),
        expectedPart: 'PIN de dueña',
      },
      {
        name: 'empty serviceId in admin create booking',
        run: () =>
          AdminCreateBookingSchema.safeParse({
            serviceId: '',
            startAt: '2026-11-28T16:00:00.000Z',
            clientName: 'Sofía Ramírez',
            clientPhone: '+522224123987',
          }),
        expectedPart: 'servicio',
      },
      {
        name: 'too-short service duration in catalog',
        run: () =>
          CatalogMutationSchema.safeParse({
            kind: 'service',
            data: { name: 'Gel', durationMinutes: 5, priceCents: 20000 },
          }),
        expectedPart: '15 minutos',
      },
      {
        name: 'negative price in catalog',
        run: () =>
          CatalogMutationSchema.safeParse({
            kind: 'service',
            data: { name: 'Gel', durationMinutes: 60, priceCents: -500 },
          }),
        expectedPart: 'no puede ser negativo',
      },
      {
        name: 'non-positive coupon discountValue',
        run: () =>
          AdminOperationsPostSchema.safeParse({
            kind: 'coupon',
            data: {
              code: 'PROMO10',
              kind: 'coupon',
              discountType: 'percent',
              discountValue: 0,
            },
          }),
        expectedPart: 'mayor a 0',
      },
      {
        name: 'invalid coupon kind option',
        run: () =>
          AdminOperationsPostSchema.safeParse({
            kind: 'coupon',
            data: {
              code: 'PROMO10',
              kind: 'invalid_kind',
              discountType: 'percent',
              discountValue: 10,
            },
          }),
        expectedPart: 'Revisa',
      },
      {
        name: 'invalid discriminator in operations',
        run: () => AdminOperationsPostSchema.safeParse({ kind: 'unknown_kind' }),
        expectedPart: 'Revisa',
      },
      {
        name: 'missing staffId in availability schedule',
        run: () => PutScheduleSchema.safeParse({ rules: [] }),
        expectedPart: 'profesional',
      },
      {
        name: 'invalid discriminator in whatsapp send',
        run: () => WhatsAppSendMessageSchema.safeParse({ mode: 'invalid' }),
        expectedPart: 'Revisa',
      },
      {
        name: 'invalid discriminator in whatsapp reminders',
        run: () => WhatsAppRemindersActionSchema.safeParse({ action: 'unknown' }),
        expectedPart: 'Revisa',
      },
      {
        name: 'too few sessions in package',
        run: () =>
          CreateServicePackageSchema.safeParse({
            kind: 'catalog',
            name: 'Paquete Gel',
            serviceId: 'srv-1',
            totalSessions: 1,
            priceCents: 100000,
          }),
        expectedPart: 'número de sesiones',
      },
      {
        name: 'wrong kind literal in package',
        run: () => CreateServicePackageSchema.safeParse({ kind: 'wrong' }),
        expectedPart: 'Revisa',
      },
      {
        name: 'commission percent over 100 in team',
        run: () =>
          AdminTeamPostSchema.safeParse({
            kind: 'staff',
            data: { name: 'Karla', commissionPercent: 150 },
          }),
        expectedPart: '100%',
      },
    ];

    for (const item of cases) {
      const parsed = item.run();
      expect(parsed.success, item.name).toBe(false);
      if (!parsed.success) {
        const message = formatAdminValidationError(
          parsed.error as Parameters<typeof formatAdminValidationError>[0],
        );
        expect(message, item.name).not.toMatch(RAW_ENGLISH_OR_JARGON_RE);
        expect(message, item.name).toContain(item.expectedPart);
      }
    }
  });

  it('accepts valid 18-digit CLABE (with or without spaces) and empty CLABE', () => {
    expect(BrandPatchSchema.safeParse({ depositClabe: '' }).success).toBe(true);
    expect(
      BrandPatchSchema.safeParse({ depositClabe: '7229 6901 3959 779869' }).success,
    ).toBe(true);
    expect(
      BrandPatchSchema.safeParse({ depositClabe: '012345678901234567' }).success,
    ).toBe(true);
    expect(BrandPatchSchema.safeParse({ depositClabe: '123' }).success).toBe(false);
    expect(
      BrandPatchSchema.safeParse({ depositClabe: '01234567890123456a' }).success,
    ).toBe(false);
  });
});

describe('parseAdminJsonBody', () => {
  it('returns plain Spanish 400 with private no-store headers on invalid JSON', async () => {
    const req = new Request('http://localhost/api/admin/brand', {
      method: 'PATCH',
      body: '{invalid-json',
    });
    const parsed = await parseAdminJsonBody(req);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.response.status).toBe(400);
      expect(parsed.response.headers.get('cache-control')).toContain('no-store');
      const body = (await parsed.response.json()) as { error?: string };
      expect(body.error).toBe(ADMIN_ERROR_MESSAGES.invalidBody);
      expect(body.error).not.toMatch(/JSON/i);
    }
  });
});

describe('humanizeExternalProviderError', () => {
  it('translates raw Meta, Twilio, and credential errors without leaking English or env vars', () => {
    const allowlist = humanizeExternalProviderError(
      '(#131030) Recipient phone number not in allowed list',
      'whatsapp',
    );
    expect(allowlist).toContain('autorizado');
    expect(allowlist).not.toMatch(/Recipient|131030/);

    const creds = humanizeExternalProviderError(
      'Faltan WHATSAPP_ACCESS_TOKEN o WHATSAPP_PHONE_NUMBER_ID',
      'meta',
    );
    expect(creds).toContain('credenciales');
    expect(creds).not.toContain('WHATSAPP_ACCESS_TOKEN');

    const windowErr = humanizeExternalProviderError(
      '(#131047) Re-engagement message',
      'whatsapp',
    );
    expect(windowErr).toContain('24 horas');

    const fallback = humanizeExternalProviderError('Meta Graph API HTTP 500', 'meta');
    expect(fallback).not.toMatch(/Meta Graph API|HTTP 500/);
  });
});
