import { NextRequest, NextResponse } from 'next/server';
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
  findActiveSupabaseAdminByAuthUserId,
  getAdminCookieOptions,
  getAdminSession,
  getConfirmedAuthUserEmail,
  invalidateAdminUserSessionCache,
  isLocalDemoAuthEnabled,
} from '@/lib/auth/admin-session';
import { DemoLoginSchema, SupabaseLoginSchema } from '@/lib/contracts';
import { parseAdminJsonBody } from '@/lib/http/admin-errors';
import {
  ADMIN_PRIVATE_HEADERS,
  withAdminPrivateHeaders,
} from '@/lib/http/admin-headers';
import { getRepository, recordAuditEvent } from '@/lib/repositories/db';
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
import type { AdminUser } from '@/lib/types';

const SUPABASE_AUTH_COOKIE_RE = /^sb-[a-z0-9-]+-auth-token(?:\.\d+)?$/i;
const UNIFORM_LOGIN_ERROR =
  'El correo o la contraseña no coinciden o tu cuenta no tiene acceso activo.';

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

function clearAllAdminCookies(response: NextResponse, request?: NextRequest): void {
  response.cookies.set(ADMIN_SESSION_COOKIE, '', {
    ...getAdminCookieOptions(),
    maxAge: 0,
  });
  if (!request) return;
  for (const cookie of request.cookies.getAll()) {
    if (SUPABASE_AUTH_COOKIE_RE.test(cookie.name)) {
      response.cookies.set(
        cookie.name,
        '',
        enforceSecureSupabaseCookieOptions({
          path: '/',
          maxAge: 0,
        }),
      );
    }
  }
}

async function resolvePreviousLoginAt(userId: string): Promise<string | null> {
  try {
    const entries = await getRepository().listAuditLogsForEntity({
      entityType: 'admin_session',
      entityId: userId,
      limit: 5,
    });
    const last = entries.find((entry) => entry.action === 'admin_login');
    return last?.createdAt ?? null;
  } catch {
    return null;
  }
}

async function safeRecordLoginAudit(params: {
  user?: Pick<AdminUser, 'id' | 'email' | 'role' | 'fullName'>;
  emailFallback?: string;
  action: 'admin_login' | 'admin_login_failed' | 'admin_logout';
  metadata?: Record<string, string | number | boolean | null>;
}): Promise<void> {
  try {
    const actor = params.user
      ? {
          id: params.user.id,
          email: params.user.email,
          role: params.user.role,
          fullName: params.user.fullName,
        }
      : {
          id: 'anonymous',
          email: (params.emailFallback ?? 'desconocido').toLowerCase(),
          role: 'admin' as const,
        };
    await recordAuditEvent({
      actor,
      action: params.action,
      entityType: 'admin_session',
      entityId: params.user?.id ?? 'anonymous',
      metadata: params.metadata,
    });
  } catch {
    return;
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
  const requestIp = getRequestIp(request);
  const ipRate = await checkEdgeAwareRateLimit({
    bucket: 'admin:session-login',
    key: requestIp,
    limit: 25,
    windowMs: 60_000,
    bindingName: 'OTP_WRITE_LIMITER',
  });
  if (!ipRate.allowed) {
    return NextResponse.json(
      {
        code: 'RATE_LIMITED',
        error: 'Demasiados intentos de inicio de sesión. Espera unos segundos e intenta de nuevo.',
      },
      {
        status: 429,
        headers: withAdminPrivateHeaders({
          'Retry-After': String(ipRate.retryAfterSeconds),
          'X-RateLimit-Remaining': '0',
        }),
      },
    );
  }

  const baseRateHeaders = withAdminPrivateHeaders({
    'X-RateLimit-Remaining': String(ipRate.remaining),
  });

  const parsedBody = await parseAdminJsonBody(request, baseRateHeaders);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.data;

  const rawEmailCandidate =
    typeof body === 'object' && body !== null && 'email' in body && typeof body.email === 'string'
      ? body.email.trim().toLowerCase()
      : '';
  let rateHeaders = baseRateHeaders;
  if (rawEmailCandidate) {
    const emailRate = await checkEdgeAwareRateLimit({
      bucket: 'admin:session-login-email',
      key: rawEmailCandidate,
      limit: 25,
      windowMs: 5 * 60_000,
      bindingName: 'OTP_WRITE_LIMITER',
    });
    if (!emailRate.allowed) {
      return NextResponse.json(
        {
          code: 'RATE_LIMITED',
          error: 'Demasiados intentos para este correo. Espera unos minutos e intenta de nuevo.',
        },
        {
          status: 429,
          headers: withAdminPrivateHeaders({
            'Retry-After': String(emailRate.retryAfterSeconds),
            'X-RateLimit-Remaining': '0',
          }),
        },
      );
    }
    rateHeaders = withAdminPrivateHeaders({
      'X-RateLimit-Remaining': String(Math.min(ipRate.remaining, emailRate.remaining)),
    });
  }

  if (isSupabaseEnabled()) {
    const parsed = SupabaseLoginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Escribe tu correo y contraseña para entrar al panel.' },
        { status: 400, headers: rateHeaders },
      );
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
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
        email: normalizedEmail,
        password: parsed.data.password,
      });

      if (error || !data.user) {
        await safeRecordLoginAudit({
          emailFallback: normalizedEmail,
          action: 'admin_login_failed',
          metadata: { mode: 'supabase', reason: 'invalid_credentials' },
        });
        return NextResponse.json(
          { error: UNIFORM_LOGIN_ERROR },
          { status: 401, headers: rateHeaders },
        );
      }

      invalidateAdminUserSessionCache();
      const adminUser = await findActiveSupabaseAdminByAuthUserId(
        data.user.id,
        getConfirmedAuthUserEmail(data.user),
      );
      if (!adminUser) {
        try {
          await supabase.auth.signOut();
        } catch {
          invalidateAdminUserSessionCache();
        }
        invalidateAdminUserSessionCache();
        await safeRecordLoginAudit({
          emailFallback: normalizedEmail,
          action: 'admin_login_failed',
          metadata: { mode: 'supabase', reason: 'inactive_or_unassigned' },
        });
        const deniedResponse = NextResponse.json(
          { error: UNIFORM_LOGIN_ERROR },
          { status: 401, headers: rateHeaders },
        );
        clearAllAdminCookies(deniedResponse, request);
        return deniedResponse;
      }

      const lastLoginAt = await resolvePreviousLoginAt(adminUser.id);
      await safeRecordLoginAudit({
        user: adminUser,
        action: 'admin_login',
        metadata: { mode: 'supabase' },
      });

      const response = NextResponse.json(
        { session: { user: adminUser, isDemo: false }, lastLoginAt },
        { headers: rateHeaders },
      );
      applyRecordedSupabaseCookies(response, recordedCookies, recordedHeaders);
      response.cookies.set(ADMIN_SESSION_COOKIE, '', {
        ...getAdminCookieOptions(),
        maxAge: 0,
      });
      return response;
    } catch {
      await safeRecordLoginAudit({
        emailFallback: normalizedEmail,
        action: 'admin_login_failed',
        metadata: { mode: 'supabase', reason: 'auth_error' },
      });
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
    await safeRecordLoginAudit({
      emailFallback: email,
      action: 'admin_login_failed',
      metadata: { mode: 'demo', reason: 'inactive_or_unknown' },
    });
    return NextResponse.json(
      { error: UNIFORM_LOGIN_ERROR },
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

  const lastLoginAt = await resolvePreviousLoginAt(user.id);
  await safeRecordLoginAudit({
    user,
    action: 'admin_login',
    metadata: { mode: 'demo' },
  });

  const response = NextResponse.json(
    { session: { user, isDemo: true }, lastLoginAt },
    { headers: rateHeaders },
  );
  response.cookies.set(ADMIN_SESSION_COOKIE, token, getAdminCookieOptions());
  return response;
}

export async function DELETE(request?: NextRequest) {
  const activeSession = request ? await getAdminSession(request).catch(() => null) : null;
  invalidateAdminUserSessionCache();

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
      clearAllAdminCookies(response, request);
    }
  }

  clearAllAdminCookies(response, request);

  if (activeSession) {
    await safeRecordLoginAudit({
      user: activeSession.user,
      action: 'admin_logout',
      metadata: { mode: activeSession.isDemo ? 'demo' : 'supabase' },
    });
  }

  return response;
}
