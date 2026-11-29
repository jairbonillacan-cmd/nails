import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { findActiveSupabaseAdminByAuthUserId } from '@/lib/auth/admin-session';
import {
  GET as getAdminSessionRoute,
  POST as postAdminSessionRoute,
} from '@/app/api/admin/session/route';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('findActiveSupabaseAdminByAuthUserId & session email auto-linking', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('links auth_user_id automatically when confirmed user matches active unlinked admin_users row', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://mock.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'mock-anon-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'mock-service-role-key');

    let linkedAuthUserId: string | null = null;
    const patchedBodies: Array<Record<string, unknown>> = [];

    const unlinkedRow = {
      id: 'adm-karla-1',
      email: 'karla@laikona.nails',
      full_name: 'Karla Rodríguez',
      role: 'owner',
      staff_member_id: '10000000-0000-4000-8000-000000000101',
      is_active: true,
      created_at: '2026-06-01T00:00:00.000Z',
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();

      if (url.includes('/auth/v1/token')) {
        return jsonResponse({
          access_token: 'mock-jwt-karla',
          token_type: 'bearer',
          expires_in: 3600,
          refresh_token: 'mock-refresh-karla',
          user: {
            id: 'auth-karla-uid',
            aud: 'authenticated',
            email: 'karla@laikona.nails',
            email_confirmed_at: '2026-06-01T00:00:00.000Z',
            confirmed_at: '2026-06-01T00:00:00.000Z',
            app_metadata: {},
            user_metadata: {},
            created_at: '2026-06-01T00:00:00.000Z',
          },
        });
      }

      if (url.includes('/auth/v1/user')) {
        return jsonResponse({
          id: 'auth-karla-uid',
          aud: 'authenticated',
          email: 'karla@laikona.nails',
          email_confirmed_at: '2026-06-01T00:00:00.000Z',
          confirmed_at: '2026-06-01T00:00:00.000Z',
          app_metadata: {},
          user_metadata: {},
          created_at: '2026-06-01T00:00:00.000Z',
        });
      }

      if (url.includes('/rest/v1/admin_users')) {
        if (method === 'GET') {
          if (url.includes('auth_user_id=eq.auth-karla-uid')) {
            return jsonResponse(linkedAuthUserId === 'auth-karla-uid' ? unlinkedRow : null);
          }
          if (url.includes('email=eq.karla%40laikona.nails') && url.includes('auth_user_id=is.null')) {
            return jsonResponse(linkedAuthUserId === null ? unlinkedRow : null);
          }
          return jsonResponse(null);
        }

        if (method === 'PATCH') {
          const rawBody = typeof init?.body === 'string' ? init.body : '{}';
          const body = JSON.parse(rawBody) as Record<string, unknown>;
          patchedBodies.push(body);
          if (typeof body.auth_user_id === 'string') {
            linkedAuthUserId = body.auth_user_id;
          }
          return jsonResponse(unlinkedRow);
        }
      }

      return jsonResponse({ error: 'not_found' }, 404);
    });

    const loginRes = await postAdminSessionRoute(
      new NextRequest('http://localhost:3000/api/admin/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'karla@laikona.nails',
          password: 'Laikona2026!',
        }),
      }),
    );

    expect(loginRes.status).toBe(200);
    const loginJson = (await loginRes.json()) as {
      session: { user: { id: string; email: string; role: string }; isDemo: boolean };
    };
    expect(loginJson.session.isDemo).toBe(false);
    expect(loginJson.session.user.email).toBe('karla@laikona.nails');
    expect(loginJson.session.user.role).toBe('owner');
    expect(patchedBodies).toHaveLength(1);
    expect(patchedBodies[0]?.auth_user_id).toBe('auth-karla-uid');

    const cookieHeader = loginRes.headers
      .getSetCookie()
      .map((entry) => entry.split(';')[0] ?? '')
      .filter((pair) => pair.startsWith('sb-'))
      .join('; ');

    const getRes = await getAdminSessionRoute(
      new NextRequest('http://localhost:3000/api/admin/session', {
        headers: { cookie: cookieHeader },
      }),
    );
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as {
      session: { user: { id: string; email: string }; isDemo: boolean } | null;
    };
    expect(getJson.session?.user.id).toBe('adm-karla-1');
    expect(patchedBodies).toHaveLength(1);
  });

  it('rejects unconfirmed auth users and never links inactive admin rows', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://mock.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'mock-anon-key');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'mock-service-role-key');

    let patchAttempted = false;
    let signOutAttempted = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();

      if (url.includes('/auth/v1/token')) {
        return jsonResponse({
          access_token: 'mock-jwt-unconfirmed',
          token_type: 'bearer',
          expires_in: 3600,
          refresh_token: 'mock-refresh-unconfirmed',
          user: {
            id: 'auth-unconfirmed-uid',
            aud: 'authenticated',
            email: 'karla@laikona.nails',
            email_confirmed_at: null,
            confirmed_at: null,
            app_metadata: {},
            user_metadata: {},
            created_at: '2026-06-01T00:00:00.000Z',
          },
        });
      }

      if (url.includes('/auth/v1/logout')) {
        signOutAttempted = true;
        return new Response(null, { status: 204 });
      }

      if (url.includes('/rest/v1/admin_users')) {
        if (method === 'PATCH') {
          patchAttempted = true;
        }
        return jsonResponse(null);
      }

      return jsonResponse({ error: 'not_found' }, 404);
    });

    const unconfirmedLoginRes = await postAdminSessionRoute(
      new NextRequest('http://localhost:3000/api/admin/session', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'karla@laikona.nails',
          password: 'Laikona2026!',
        }),
      }),
    );

    expect(unconfirmedLoginRes.status).toBe(401);
    expect(signOutAttempted).toBe(true);
    expect(patchAttempted).toBe(false);

    const directNoRow = await findActiveSupabaseAdminByAuthUserId(
      'auth-inactive-uid',
      'inactive@laikona.nails',
    );
    expect(directNoRow).toBeNull();
    expect(patchAttempted).toBe(false);
  });
});
