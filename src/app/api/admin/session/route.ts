import { NextRequest, NextResponse } from 'next/server';
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
  findActiveSupabaseAdminByAuthUserId,
  getAdminCookieOptions,
  getAdminSession,
  getConfirmedAuthUserEmail,
  isLocalDemoAuthEnabled,
} from '@/lib/auth/admin-session';
import { DemoLoginSchema, SupabaseLoginSchema } from '@/lib/contracts';
import { parseAdminJsonBody } from '@/lib/http/admin-errors';
import {
  ADMIN_PRIVATE_HEADERS,
  withAdminPrivateHeaders,
} from '@/lib/http/admin-headers';
import { getRepository } from '@/lib/repositories/db';
import {
  createSupabaseServerClient,
  enforceSecureSupabaseCookieOptions,
  isSupabaseEnabled,
  type RecordedSupabaseCookie,
} from '@/lib/repositories/supabase-client';
import {
  checkEdgeAwareRateLimit,
  getRequestIp,
} from '@/lib/security/rate-limit';

function applyRecordedSupabaseCookies(
  response: NextResponse,
  recordedCookies: RecordedSupabaseCookie[],
  recordedHeaders: Record<string, string>,
): void {
  for (const cookie of recordedCookies) {
    response.cookies.set(
      cookie.name,
      cookie.value,
      enforceSecureSupabaseCookieOptions(cookie.options),
    );
  }
  for (const [key, value] of Object.entries(recordedHeaders)) {
    response.headers.set(key, value);
  }
}

export async function GET(request: NextRequest) {
  const session = await getAdminSession(request);
  const supabaseActive = isSupabaseEnabled();
  const demoEnabled = !supabaseActive && isLocalDemoAuthEnabled();
  const authMode: 'supabase' | 'demo' | 'disabled' = supabaseActive
    ? 'supabase'
    : demoEnabled
      ? 'demo'
      : 'disabled';
  const availableDemoUsers = demoEnabled
    ? await getRepository().listActiveAdminUsers()
    : [];

  return NextResponse.json(
    {
      session,
      availableDemoUsers,
      authMode,
    },
    { headers: ADMIN_PRIVATE_HEADERS },
  );
}

export async function POST(request: NextRequest) {
  const rate = await checkEdgeAwareRateLimit({
    bucket: 'admin:session-login',
    key: getRequestIp(request),
    limit: 25,
    windowMs: 60_000,
    bindingName: 'OTP_WRITE_LIMITER',
  });
  if (!rate.allowed) {
    return NextResponse.json(
      {
        code: 'RATE_LIMITED',
        error: 'Demasiados intentos de inicio de sesión. Espera unos segundos e intenta de nuevo.',
      },
      {
        status: 429,
        headers: withAdminPrivateHeaders({
          'Retry-After': String(rate.retryAfterSeconds),
          'X-RateLimit-Remaining': '0',
        }),
      },
    );
  }

  const rateHeaders = withAdminPrivateHeaders({
    'X-RateLimit-Remaining': String(rate.remaining),
  });

  const parsedBody = await parseAdminJsonBody(request, rateHeaders);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.data;

  if (isSupabaseEnabled()) {
    const parsed = SupabaseLoginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Escribe tu correo y contraseña para entrar al panel.' },
        { status: 400, headers: rateHeaders },
      );
    }

    const recordedCookies: RecordedSupabaseCookie[] = [];
    const recordedHeaders: Record<string, string> = {};

    try {
      const supabase = await createSupabaseServerClient({
        request,
        onSetCookies(cookiesToSet, headers) {
          recordedCookies.push(...cookiesToSet);
          Object.assign(recordedHeaders, headers);
        },
      });

      const { data, error } = await supabase.auth.signInWithPassword({
        email: parsed.data.email.toLowerCase(),
        password: parsed.data.password,
      });

      if (error || !data.user) {
        return NextResponse.json(
          { error: 'El correo o la contraseña no coinciden. Revísalos e intenta de nuevo.' },
          { status: 401, headers: rateHeaders },
        );
      }

      const adminUser = await findActiveSupabaseAdminByAuthUserId(
        data.user.id,
        getConfirmedAuthUserEmail(data.user),
      );
      if (!adminUser) {
        try {
          await supabase.auth.signOut();
        } catch {
          return NextResponse.json(
            {
              error:
                'Tu cuenta no tiene acceso activo al panel del salón. Pide a la dueña activarla en Equipo.',
            },
            { status: 401, headers: rateHeaders },
          );
        }
        return NextResponse.json(
          {
            error:
              'Tu cuenta no tiene acceso activo al panel del salón. Pide a la dueña activarla en Equipo.',
          },
          { status: 401, headers: rateHeaders },
        );
      }

      const response = NextResponse.json(
        { session: { user: adminUser, isDemo: false } },
        { headers: rateHeaders },
      );
      applyRecordedSupabaseCookies(response, recordedCookies, recordedHeaders);
      response.cookies.set(ADMIN_SESSION_COOKIE, '', {
        ...getAdminCookieOptions(),
        maxAge: 0,
      });
      return response;
    } catch {
      return NextResponse.json(
        { error: 'No pudimos verificar tu correo y contraseña. Intenta de nuevo en unos segundos.' },
        { status: 401, headers: rateHeaders },
      );
    }
  }

  if (!isLocalDemoAuthEnabled()) {
    return NextResponse.json(
      { error: 'Este salón requiere iniciar sesión con tu correo y contraseña.' },
      { status: 503, headers: rateHeaders },
    );
  }

  const parsed = DemoLoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Escribe un correo electrónico válido.' },
      { status: 400, headers: rateHeaders },
    );
  }

  const email = parsed.data.email.toLowerCase();
  const activeAdmins = await getRepository().listActiveAdminUsers();
  const user = activeAdmins.find((u) => u.email.toLowerCase() === email && u.isActive);
  if (!user) {
    return NextResponse.json(
      {
        error:
          'Este correo no tiene acceso activo al panel del salón. Pide a la dueña activarlo en Equipo.',
      },
      { status: 401, headers: rateHeaders },
    );
  }

  const token = createAdminSessionToken(user);
  if (!token) {
    return NextResponse.json(
      {
        error:
          'El inicio de sesión no está disponible en este momento. Intenta más tarde o avisa a soporte.',
      },
      { status: 503, headers: rateHeaders },
    );
  }

  const response = NextResponse.json(
    { session: { user, isDemo: true } },
    { headers: rateHeaders },
  );
  response.cookies.set(ADMIN_SESSION_COOKIE, token, getAdminCookieOptions());
  return response;
}

export async function DELETE(request?: NextRequest) {
  const response = NextResponse.json({ ok: true }, { headers: ADMIN_PRIVATE_HEADERS });

  if (isSupabaseEnabled()) {
    const recordedCookies: RecordedSupabaseCookie[] = [];
    const recordedHeaders: Record<string, string> = {};
    try {
      const supabase = await createSupabaseServerClient({
        request,
        onSetCookies(cookiesToSet, headers) {
          recordedCookies.push(...cookiesToSet);
          Object.assign(recordedHeaders, headers);
        },
      });
      await supabase.auth.signOut();
      applyRecordedSupabaseCookies(response, recordedCookies, recordedHeaders);
    } catch {
      response.cookies.set(ADMIN_SESSION_COOKIE, '', {
        ...getAdminCookieOptions(),
        maxAge: 0,
      });
      return response;
    }
  }

  response.cookies.set(ADMIN_SESSION_COOKIE, '', {
    ...getAdminCookieOptions(),
    maxAge: 0,
  });
  return response;
}
