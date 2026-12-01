import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
} from '@/lib/auth/admin-session';
import { createFixedClock } from '@/lib/clock';
import { AdminTeamPostSchema } from '@/lib/contracts';
import { getSnapshot } from '@/lib/repositories/db';
import { createSupabaseRepository } from '@/lib/repositories/supabase-repo';
import { POST as postAdminTeam } from './route';

const TEMP_DB_PATH = path.join(
  os.tmpdir(),
  `nails-team-route-test-${process.pid}-${crypto.randomUUID()}.json`,
);

let originalDbPathEnv: string | undefined;

function resetIsolatedDb(): void {
  globalThis.nailsDbCache = undefined;
  globalThis.nailsDbCachePath = undefined;
  globalThis.nailsDbPersistedToDisk = undefined;
  if (fs.existsSync(TEMP_DB_PATH)) {
    fs.unlinkSync(TEMP_DB_PATH);
  }
}

function makeCookie(role: 'owner' | 'admin' | 'specialist'): {
  cookie: string;
  userId: string;
  email: string;
} {
  const user = getSnapshot().adminUsers.find((u) => u.role === role && u.isActive);
  if (!user) {
    throw new Error(`Missing seeded admin user for role ${role}`);
  }
  const token = createAdminSessionToken(user);
  if (!token) {
    throw new Error('Expected signed session token');
  }
  return {
    cookie: `${ADMIN_SESSION_COOKIE}=${token}`,
    userId: user.id,
    email: user.email,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function isObjectAccept(init?: RequestInit): boolean {
  const headers = new Headers(init?.headers);
  const accept = headers.get('accept') ?? '';
  return accept.includes('vnd.pgrst.object+json');
}

describe('/api/admin/team contracts, RBAC, password provisioning & booking concurrency', () => {
  beforeAll(() => {
    originalDbPathEnv = process.env.NAILS_DEMO_DB_PATH;
    process.env.NAILS_DEMO_DB_PATH = TEMP_DB_PATH;
    resetIsolatedDb();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.stubEnv('ADMIN_SESSION_SECRET', 'team-route-test-secret');
    resetIsolatedDb();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  afterAll(() => {
    resetIsolatedDb();
    if (originalDbPathEnv === undefined) {
      delete process.env.NAILS_DEMO_DB_PATH;
    } else {
      process.env.NAILS_DEMO_DB_PATH = originalDbPathEnv;
    }
  });

  it('validates optional admin_user password in AdminTeamPostSchema', () => {
    const omitted = AdminTeamPostSchema.safeParse({
      kind: 'admin_user',
      data: {
        email: 'paty@laikona.nails',
        fullName: 'Paty',
        role: 'admin',
      },
    });
    expect(omitted.success).toBe(true);
    if (omitted.success && omitted.data.kind === 'admin_user') {
      expect(omitted.data.data.password).toBeUndefined();
    }

    const emptyStr = AdminTeamPostSchema.safeParse({
      kind: 'admin_user',
      data: {
        email: 'paty@laikona.nails',
        fullName: 'Paty',
        role: 'admin',
        password: '',
      },
    });
    expect(emptyStr.success).toBe(true);
    if (emptyStr.success && emptyStr.data.kind === 'admin_user') {
      expect(emptyStr.data.data.password).toBeUndefined();
    }

    const tooShort = AdminTeamPostSchema.safeParse({
      kind: 'admin_user',
      data: {
        email: 'paty@laikona.nails',
        fullName: 'Paty',
        role: 'admin',
        password: '1234567',
      },
    });
    expect(tooShort.success).toBe(false);
    if (!tooShort.success) {
      expect(tooShort.error.issues[0]?.message).toBe(
        'La contraseña debe tener al menos 8 caracteres.',
      );
    }

    const tooLong = AdminTeamPostSchema.safeParse({
      kind: 'admin_user',
      data: {
        email: 'paty@laikona.nails',
        fullName: 'Paty',
        role: 'admin',
        password: 'a'.repeat(129),
      },
    });
    expect(tooLong.success).toBe(false);

    const valid = AdminTeamPostSchema.safeParse({
      kind: 'admin_user',
      data: {
        email: 'paty@laikona.nails',
        fullName: 'Paty',
        role: 'admin',
        password: 'Laikona2026!',
      },
    });
    expect(valid.success).toBe(true);
    if (valid.success && valid.data.kind === 'admin_user') {
      expect(valid.data.data.password).toBe('Laikona2026!');
    }
  });

  it('enforces owner RBAC, password validation, self-lockout guard, and never echoes passwords', async () => {
    const owner = makeCookie('owner');
    const admin = makeCookie('admin');

    const forbiddenRes = await postAdminTeam(
      new NextRequest('http://localhost:3000/api/admin/team', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: admin.cookie },
        body: JSON.stringify({
          kind: 'admin_user',
          data: {
            email: 'nuevo@laikona.nails',
            fullName: 'Nuevo',
            role: 'admin',
            password: 'Laikona2026!',
          },
        }),
      }),
    );
    expect(forbiddenRes.status).toBe(403);

    const shortPwRes = await postAdminTeam(
      new NextRequest('http://localhost:3000/api/admin/team', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: owner.cookie },
        body: JSON.stringify({
          kind: 'admin_user',
          data: {
            email: 'nuevo@laikona.nails',
            fullName: 'Nuevo Acceso',
            role: 'admin',
            password: 'short',
          },
        }),
      }),
    );
    expect(shortPwRes.status).toBe(400);
    const shortPwJson = (await shortPwRes.json()) as { error: string };
    expect(shortPwJson.error).toContain('8 caracteres');

    const selfDemoteRes = await postAdminTeam(
      new NextRequest('http://localhost:3000/api/admin/team', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: owner.cookie },
        body: JSON.stringify({
          kind: 'admin_user',
          data: {
            id: owner.userId,
            email: owner.email,
            fullName: 'Dueña',
            role: 'admin',
            isActive: true,
          },
        }),
      }),
    );
    expect(selfDemoteRes.status).toBe(400);
    const selfDemoteJson = (await selfDemoteRes.json()) as { code: string };
    expect(selfDemoteJson.code).toBe('SELF_ACCESS_LOCKED');

    const okRes = await postAdminTeam(
      new NextRequest('http://localhost:3000/api/admin/team', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: owner.cookie },
        body: JSON.stringify({
          kind: 'admin_user',
          data: {
            email: 'paty@laikona.nails',
            fullName: 'Paty Recepción',
            role: 'admin',
            password: 'SecretValue99!',
          },
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    const rawOkText = await okRes.text();
    expect(rawOkText).not.toContain('SecretValue99!');
    expect(rawOkText).not.toContain('"password"');

    const storedUser = getSnapshot().adminUsers.find(
      (u) => u.email === 'paty@laikona.nails',
    );
    expect(storedUser).toBeDefined();
    expect(JSON.stringify(storedUser)).not.toContain('SecretValue99!');
  });

  it('saves, edits and clears the staff notification email for owner and reception, rejecting invalid emails and specialists', async () => {
    const owner = makeCookie('owner');
    const admin = makeCookie('admin');
    const specialist = makeCookie('specialist');
    const target = getSnapshot().staff[0];
    if (!target) throw new Error('Missing seeded staff');

    const postStaff = (cookie: string, notificationEmail: string | null | undefined) =>
      postAdminTeam(
        new NextRequest('http://localhost:3000/api/admin/team', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie },
          body: JSON.stringify({
            kind: 'staff',
            data: {
              id: target.id,
              name: target.name,
              ...(notificationEmail === undefined ? {} : { notificationEmail }),
            },
          }),
        }),
      );

    const saved = await postStaff(owner.cookie, '  Karlaaa.Rodriguez20@Gmail.com ');
    expect(saved.status).toBe(200);
    const savedJson = (await saved.json()) as { staff: { notificationEmail: string | null } };
    expect(savedJson.staff.notificationEmail).toBe('karlaaa.rodriguez20@gmail.com');

    const edited = await postStaff(admin.cookie, 'karla.avisos@outlook.com');
    expect(edited.status).toBe(200);
    expect(getSnapshot().staff.find((s) => s.id === target.id)?.notificationEmail).toBe(
      'karla.avisos@outlook.com',
    );

    const untouched = await postStaff(admin.cookie, undefined);
    expect(untouched.status).toBe(200);
    expect(getSnapshot().staff.find((s) => s.id === target.id)?.notificationEmail).toBe(
      'karla.avisos@outlook.com',
    );

    const invalid = await postStaff(owner.cookie, 'karla@@gmail');
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { error: string }).error).toContain('correo');

    const forbidden = await postStaff(specialist.cookie, 'otra@gmail.com');
    expect(forbidden.status).toBe(403);

    const cleared = await postStaff(admin.cookie, '   ');
    expect(cleared.status).toBe(200);
    expect(getSnapshot().staff.find((s) => s.id === target.id)?.notificationEmail).toBeNull();

    await postStaff(owner.cookie, 'temporal@gmail.com');
    const clearedNull = await postStaff(owner.cookie, null);
    expect(clearedNull.status).toBe(200);
    expect(getSnapshot().staff.find((s) => s.id === target.id)?.notificationEmail).toBeNull();
  });

  it('provisions and updates confirmed Supabase Auth users in upsertAdminUser', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://mock.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'mock-anon-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'mock-service-role-key');

    const authCalls: Array<{ url: string; method: string; body: Record<string, unknown> | null }> =
      [];
    const insertedAdminPayloads: Array<Record<string, unknown>> = [];
    const updatedAdminPayloads: Array<Record<string, unknown>> = [];

    let existingAuthCollision = false;

    const authNewUuid = '10000000-0000-4000-8000-000000000901';
    const authExistingUuid = '10000000-0000-4000-8000-000000000902';
    const authEditUuid = '10000000-0000-4000-8000-000000000903';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const rawBody = typeof init?.body === 'string' ? init.body : null;
      const parsedBody = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null;

      if (url.endsWith('/auth/v1/admin/users') && method === 'POST') {
        authCalls.push({ url, method, body: parsedBody });
        if (existingAuthCollision) {
          return jsonResponse(
            {
              code: 'email_exists',
              msg: 'A user with this email address has already been registered',
            },
            422,
          );
        }
        return jsonResponse({
          id: authNewUuid,
          aud: 'authenticated',
          email: parsedBody?.email,
          email_confirmed_at: '2026-06-01T12:00:00.000Z',
          user_metadata: parsedBody?.user_metadata ?? {},
        });
      }

      if (url.includes('/auth/v1/admin/users?') && method === 'GET') {
        authCalls.push({ url, method, body: null });
        return jsonResponse({
          users: [
            {
              id: authExistingUuid,
              aud: 'authenticated',
              email: 'paty@laikona.nails',
            },
          ],
          aud: 'authenticated',
        });
      }

      if (url.includes('/auth/v1/admin/users/') && method === 'PUT') {
        authCalls.push({ url, method, body: parsedBody });
        const id = url.split('/').pop() ?? authExistingUuid;
        return jsonResponse({
          id,
          aud: 'authenticated',
          email: 'paty@laikona.nails',
          email_confirmed_at: '2026-06-01T12:00:00.000Z',
        });
      }

      if (url.includes('/rest/v1/admin_users')) {
        if (method === 'GET') {
          if (url.includes('id=eq.adm-edit-1')) {
            const row = {
              id: 'adm-edit-1',
              email: 'tere@laikona.nails',
              auth_user_id: authEditUuid,
            };
            return jsonResponse(isObjectAccept(init) ? row : [row]);
          }
          return jsonResponse(isObjectAccept(init) ? null : []);
        }

        if (method === 'POST' && parsedBody) {
          insertedAdminPayloads.push(parsedBody);
          const row = {
            id: 'adm-created-1',
            auth_user_id: parsedBody.auth_user_id ?? null,
            email: parsedBody.email,
            full_name: parsedBody.full_name,
            role: parsedBody.role,
            staff_member_id: parsedBody.staff_member_id ?? null,
            is_active: parsedBody.is_active ?? true,
            created_at: '2026-06-01T12:00:00.000Z',
            updated_at: '2026-06-01T12:00:00.000Z',
          };
          return jsonResponse(isObjectAccept(init) ? row : [row], 201);
        }

        if (method === 'PATCH' && parsedBody) {
          updatedAdminPayloads.push(parsedBody);
          const row = {
            id: 'adm-edit-1',
            auth_user_id: authEditUuid,
            email: parsedBody.email,
            full_name: parsedBody.full_name,
            role: parsedBody.role,
            staff_member_id: parsedBody.staff_member_id ?? null,
            is_active: parsedBody.is_active ?? true,
            created_at: '2026-06-01T12:00:00.000Z',
            updated_at: '2026-06-01T12:00:00.000Z',
          };
          return jsonResponse(isObjectAccept(init) ? row : [row]);
        }
      }

      return jsonResponse({ error: 'unexpected_url', url }, 404);
    });

    const repo = createSupabaseRepository(createFixedClock('2026-06-01T12:00:00.000Z', 'team-test'));

    const created = await repo.upsertAdminUser({
      email: 'Karla@Laikona.nails',
      fullName: 'Karla Rodríguez',
      role: 'owner',
      staffMemberId: null,
      isActive: true,
      password: 'PasswordCrear1!',
    });
    expect(created.email).toBe('karla@laikona.nails');
    expect(authCalls[0]?.method).toBe('POST');
    expect(authCalls[0]?.body?.email_confirm).toBe(true);
    expect(authCalls[0]?.body?.password).toBe('PasswordCrear1!');
    expect(insertedAdminPayloads[0]?.auth_user_id).toBe(authNewUuid);
    expect(JSON.stringify(created)).not.toContain('PasswordCrear1!');

    existingAuthCollision = true;
    await repo.upsertAdminUser({
      email: 'paty@laikona.nails',
      fullName: 'Paty',
      role: 'admin',
      staffMemberId: null,
      isActive: true,
      password: 'PasswordSync2!',
    });
    const updateCall = authCalls.find((c) => c.method === 'PUT');
    expect(updateCall?.url).toContain(`/auth/v1/admin/users/${authExistingUuid}`);
    expect(updateCall?.body?.password).toBe('PasswordSync2!');
    expect(updateCall?.body?.email_confirm).toBe(true);
    expect(insertedAdminPayloads[1]?.auth_user_id).toBe(authExistingUuid);

    await repo.upsertAdminUser({
      id: 'adm-edit-1',
      email: 'tere@laikona.nails',
      fullName: 'Tere',
      role: 'specialist',
      staffMemberId: 'staff-tere',
      isActive: true,
      password: 'NewPassword3!',
    });
    const editPutCall = authCalls.filter((c) => c.method === 'PUT').at(-1);
    expect(editPutCall?.url).toContain(`/auth/v1/admin/users/${authEditUuid}`);
    expect(editPutCall?.body?.password).toBe('NewPassword3!');
    expect(updatedAdminPayloads[0]?.role).toBe('specialist');
  });

  it('recovers from 23505 client phone race and booking_code collision in createBookingAtomic', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://mock.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'mock-anon-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'mock-service-role-key');

    const clock = createFixedClock('2026-06-02T14:00:00.000Z', 'race-seed');
    let clientSelectCalls = 0;
    let clientPatchCalls = 0;
    let bookingCodeAttempts: string[] = [];
    let rpcCallCount = 0;

    const settingsRow = {
      id: 'default',
      name: 'Laikona Nails',
      tagline: 'Studio',
      description: 'Studio de uñas',
      logo_url: null,
      cover_image_url: null,
      address: 'Calle 1',
      maps_url: '',
      instagram_handle: '@laikona',
      whatsapp_number: '+522221112233',
      contact_email: 'hola@laikona.nails',
      timezone: 'America/Mexico_City',
      brand_accent_light: 'rgb(17, 17, 17)',
      brand_accent_dark: 'rgb(255, 255, 255)',
      default_public_mode: 'light',
      default_admin_mode: 'light',
      corner_style: 'soft',
      default_booking_layout: 'column',
      enabled_booking_layouts: ['month', 'week', 'column'],
      lock_timezone: true,
      slot_interval_minutes: 30,
      enable_slot_hold: true,
      slot_hold_minutes: 10,
      min_booking_notice_minutes: 60,
      max_booking_days_ahead: 30,
      min_cancel_hours: 12,
      min_reschedule_hours: 12,
      cancellation_policy_text: 'Política',
      booking_instructions_text: 'Instrucciones',
      payment_mode: 'manual_transfer',
      deposit_bank_name: 'BBVA',
      deposit_account_holder: 'Karla',
      deposit_clabe: '012345678901234567',
      deposit_instructions: 'Envia comprobante',
      currency: 'MXN',
      landing_content: null,
      whatsapp_booking_enabled: false,
      sms_reminders_enabled: false,
      meta_pixel_id: null,
      ga4_measurement_id: null,
      google_review_url: null,
      default_commission_percent: 50,
      updated_at: '2026-06-01T00:00:00.000Z',
    };

    const serviceRow = {
      id: 'svc-1',
      category_id: 'cat-1',
      name: 'Gelish',
      slug: 'gelish',
      description: 'Gelish clásico',
      duration_minutes: 60,
      buffer_before_minutes: 0,
      buffer_after_minutes: 0,
      price_cents: 35000,
      deposit_required: false,
      deposit_amount_cents: 0,
      requires_confirmation: false,
      is_featured: true,
      is_active: true,
      display_order: 1,
      image_url: null,
      created_at: '2026-06-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    };

    const staffRow = {
      id: 'staff-1',
      name: 'Karla',
      booking_slug: 'karla',
      role_title: 'Master',
      bio: 'Nail artist',
      avatar_url: null,
      commission_percent: 50,
      is_active: true,
      display_order: 1,
      created_at: '2026-06-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    };

    const clientRow = {
      id: 'cli-race-1',
      full_name: 'Sofía Pérez',
      phone_e164: '+522221234567',
      email: 'sofia@example.com',
      instagram_handle: null,
      birthday: null,
      notes: 'Cliente VIP',
      no_show_count: 1,
      loyalty_stamps: 2,
      loyalty_reward_available: false,
      created_at: '2026-06-02T13:59:59.000Z',
      updated_at: '2026-06-02T13:59:59.000Z',
    };

    const bookingRow = {
      id: 'bk-race-1',
      booking_code: 'NL-RETRY2',
      manage_token: 'tok-race-1',
      idempotency_key: 'idem-race-1',
      service_id: 'svc-1',
      staff_id: 'staff-1',
      client_id: 'cli-race-1',
      start_at: '2026-06-03T16:00:00.000Z',
      end_at: '2026-06-03T17:00:00.000Z',
      occupied_start_at: '2026-06-03T16:00:00.000Z',
      occupied_end_at: '2026-06-03T17:00:00.000Z',
      total_duration_minutes: 60,
      subtotal_cents: 35000,
      discount_cents: 0,
      total_price_cents: 35000,
      deposit_amount_cents: 0,
      coupon_code: null,
      status: 'confirmed',
      source: 'web',
      client_notes: '',
      internal_notes: '',
      inspo_photo_url: null,
      payment_proof_url: null,
      google_event_id: null,
      cancellation_reason: null,
      rescheduled_from_id: null,
      created_at: '2026-06-02T14:00:00.000Z',
      updated_at: '2026-06-02T14:00:00.000Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const rawBody = typeof init?.body === 'string' ? init.body : null;
      const parsedBody = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null;
      const asSingle = isObjectAccept(init);

      if (url.includes('/rest/v1/salon_settings')) {
        return jsonResponse(asSingle ? settingsRow : [settingsRow]);
      }
      if (url.includes('/rest/v1/services')) {
        return jsonResponse(asSingle ? serviceRow : [serviceRow]);
      }
      if (url.includes('/rest/v1/service_addons')) {
        return jsonResponse([]);
      }
      if (url.includes('/rest/v1/staff_members')) {
        return jsonResponse(asSingle ? staffRow : [staffRow]);
      }
      if (url.includes('/rest/v1/staff_services')) {
        return jsonResponse([]);
      }
      if (url.includes('/rest/v1/availability_schedules')) {
        return jsonResponse([
          {
            id: 'sched-1',
            staff_id: 'staff-1',
            name: 'Base',
            timezone: 'America/Mexico_City',
            is_default: true,
            created_at: '2026-06-01T00:00:00.000Z',
          },
        ]);
      }
      if (url.includes('/rest/v1/availability_rules')) {
        return jsonResponse([
          {
            id: 'rule-1',
            schedule_id: 'sched-1',
            day_of_week: 3,
            start_time: '09:00',
            end_time: '19:00',
          },
        ]);
      }
      if (
        url.includes('/rest/v1/public_busy_overrides') ||
        url.includes('/rest/v1/public_busy_intervals') ||
        url.includes('/rest/v1/recurring_blocks') ||
        url.includes('/rest/v1/slot_holds') ||
        url.includes('/rest/v1/calendar_connections') ||
        url.includes('/rest/v1/waitlist_entries') ||
        url.includes('/rest/v1/booking_addons')
      ) {
        return jsonResponse([]);
      }

      if (url.includes('/rest/v1/clients')) {
        if (method === 'GET') {
          clientSelectCalls += 1;
          if (url.includes('id=eq.')) {
            return jsonResponse(asSingle ? clientRow : [clientRow]);
          }
          if (clientSelectCalls === 1) {
            return jsonResponse(asSingle ? null : []);
          }
          return jsonResponse(asSingle ? clientRow : [clientRow]);
        }
        if (method === 'POST') {
          return jsonResponse(
            {
              code: '23505',
              message: 'duplicate key value violates unique constraint "clients_phone_e164_key"',
            },
            409,
          );
        }
        if (method === 'PATCH') {
          clientPatchCalls += 1;
          return jsonResponse(asSingle ? clientRow : [clientRow]);
        }
      }

      if (url.includes('/rest/v1/bookings')) {
        if (method === 'GET') {
          if (url.includes('idempotency_key=eq.') && rpcCallCount === 0) {
            return jsonResponse(asSingle ? null : []);
          }
          if (url.includes('idempotency_key=eq.') && rpcCallCount > 0) {
            return jsonResponse(asSingle ? null : []);
          }
          return jsonResponse(asSingle ? bookingRow : [bookingRow]);
        }
        return jsonResponse(asSingle ? bookingRow : [bookingRow]);
      }

      if (url.includes('/rest/v1/rpc/create_booking_atomic') && method === 'POST') {
        rpcCallCount += 1;
        bookingCodeAttempts.push(String(parsedBody?.p_booking_code ?? ''));
        if (rpcCallCount === 1) {
          return jsonResponse(
            {
              code: '23505',
              message:
                'duplicate key value violates unique constraint "bookings_booking_code_key"',
            },
            409,
          );
        }
        if (typeof parsedBody?.p_manage_token === 'string') {
          bookingRow.manage_token = parsedBody.p_manage_token;
        }
        return jsonResponse('bk-race-1');
      }

      if (url.includes('/rest/v1/outbox_events')) {
        return jsonResponse([]);
      }

      return jsonResponse({ error: 'unexpected_url', url, method }, 404);
    });

    const repo = createSupabaseRepository(clock);
    const created = await repo.createBookingAtomic({
      serviceId: 'svc-1',
      addonIds: [],
      staffId: 'staff-1',
      startAt: '2026-06-03T16:00:00.000Z',
      clientName: 'Sofía Pérez',
      clientPhone: '2221234567',
      clientEmail: 'sofia@example.com',
      idempotencyKey: 'idem-race-1',
    });

    expect(created.id).toBe('bk-race-1');
    expect(created.client.id).toBe('cli-race-1');
    expect(clientSelectCalls).toBe(2);
    expect(clientPatchCalls).toBe(1);
    expect(rpcCallCount).toBe(2);
    expect(bookingCodeAttempts).toHaveLength(2);
    expect(bookingCodeAttempts[0]).toMatch(/^NL-/);
    expect(bookingCodeAttempts[1]).toMatch(/^NL-/);
    expect(bookingCodeAttempts[0]).not.toBe(bookingCodeAttempts[1]);
  });
});
