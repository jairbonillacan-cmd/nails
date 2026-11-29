import { NextRequest, NextResponse } from 'next/server';
import { integracionesHref, withAdminBaseUrl } from '@/lib/admin-links';
import {
  constantTimeEqual,
  consumeGoogleOAuthNonce,
  getGoogleOAuthCookieOptions,
  GOOGLE_OAUTH_STATE_COOKIE,
  readRequestCookie,
  requireAdmin,
  verifyGoogleOAuthState,
} from '@/lib/auth/admin-session';
import { getRuntimeIntegrationStatus } from '@/lib/env';
import {
  encryptOAuthToken,
  exchangeGoogleOAuthCode,
  fetchGoogleFreeBusy,
  registerGoogleCalendarWatch,
} from '@/lib/integrations/google-calendar';
import { getRepository, updateCalendarConnection } from '@/lib/repositories/db';
import type { CalendarConnection } from '@/lib/types';

const PRIVATE_HEADERS = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };

function clearOAuthCookie(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'private, no-store');
  response.headers.set('Vary', 'Cookie');
  response.cookies.set(GOOGLE_OAUTH_STATE_COOKIE, '', {
    ...getGoogleOAuthCookieOptions(),
    maxAge: 0,
  });
  return response;
}

export async function GET(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: 'Tu sesión venció o no has iniciado sesión. Vuelve a entrar para continuar.' },
      { status: 401, headers: PRIVATE_HEADERS },
    );
  }

  if (session.user.role !== 'owner' && session.user.role !== 'specialist') {
    return clearOAuthCookie(
      NextResponse.json(
        {
          error:
            'Solo la dueña o la profesional de su propia agenda pueden conectar Google Calendar.',
        },
        { status: 403 },
      ),
    );
  }

  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code')?.trim();
  const stateParam = searchParams.get('state')?.trim();

  if (!code || !stateParam) {
    return clearOAuthCookie(
      NextResponse.json(
        {
          error:
            'La respuesta de Google llegó incompleta. Vuelve a iniciar la conexión desde Integraciones.',
        },
        { status: 400 },
      ),
    );
  }

  const nonceCookie = readRequestCookie(request, GOOGLE_OAUTH_STATE_COOKIE);
  if (!nonceCookie) {
    return clearOAuthCookie(
      NextResponse.json(
        {
          error:
            'La sesión para conectar Google Calendar venció. Vuelve a intentarlo desde Integraciones.',
        },
        { status: 403 },
      ),
    );
  }

  const statePayload = verifyGoogleOAuthState(stateParam);
  if (!statePayload) {
    return clearOAuthCookie(
      NextResponse.json(
        {
          error:
            'La autorización con Google Calendar venció o no es válida. Vuelve a intentarlo.',
        },
        { status: 403 },
      ),
    );
  }

  if (!constantTimeEqual(nonceCookie, statePayload.nonce)) {
    return clearOAuthCookie(
      NextResponse.json(
        {
          error:
            'La autorización no coincide con tu sesión actual. Vuelve a iniciar la conexión.',
        },
        { status: 403 },
      ),
    );
  }

  if (statePayload.adminId !== session.user.id) {
    return clearOAuthCookie(
      NextResponse.json(
        {
          error:
            'Esta conexión de Google Calendar fue iniciada desde otra cuenta del panel.',
        },
        { status: 403 },
      ),
    );
  }

  if (
    session.user.role === 'specialist' &&
    (!session.user.staffMemberId || statePayload.staffId !== session.user.staffMemberId)
  ) {
    return clearOAuthCookie(
      NextResponse.json(
        { error: 'No tienes permiso para conectar el calendario de otra profesional.' },
        { status: 403 },
      ),
    );
  }

  const staffExists = await getRepository().staffMemberExists(statePayload.staffId);
  if (!staffExists) {
    return clearOAuthCookie(
      NextResponse.json({ error: 'Profesional no encontrada.' }, { status: 400 }),
    );
  }

  if (!consumeGoogleOAuthNonce(statePayload.nonce, statePayload.exp)) {
    return clearOAuthCookie(
      NextResponse.json(
        {
          error:
            'Este enlace de conexión ya fue utilizado. Inicia una nueva conexión desde Integraciones.',
        },
        { status: 403 },
      ),
    );
  }

  const env = getRuntimeIntegrationStatus();
  const nowIso = new Date().toISOString();
  const basePatch: Partial<CalendarConnection> = {
    isConnected: true,
    lastSyncedAt: nowIso,
  };

  if (env.googleCalendarConfigured) {
    try {
      const exchanged = await exchangeGoogleOAuthCode({ code });
      const encryptedPatch: Partial<CalendarConnection> = {
        ...basePatch,
        accessTokenEncrypted: encryptOAuthToken(exchanged.accessToken),
        refreshTokenEncrypted: exchanged.refreshToken
          ? encryptOAuthToken(exchanged.refreshToken)
          : null,
        tokenExpiresAt: exchanged.expiresAtIso,
        ...(exchanged.accountEmail ? { accountEmail: exchanged.accountEmail } : {}),
      };
      const savedConn = await updateCalendarConnection(
        statePayload.staffId,
        encryptedPatch,
      );

      const postConnectPatch: Partial<CalendarConnection> = {};
      try {
        const freeBusy = await fetchGoogleFreeBusy({ connection: savedConn });
        if (freeBusy.synced) {
          postConnectPatch.externalBusyBlocks = freeBusy.busyBlocks;
        }
      } catch {
        postConnectPatch.lastSyncedAt = nowIso;
      }

      const webhookToken = process.env.GOOGLE_WEBHOOK_TOKEN?.trim();
      if (webhookToken) {
        try {
          const watch = await registerGoogleCalendarWatch({
            connection: savedConn,
            webhookUrl: `${env.appUrl}/api/webhooks/google-calendar`,
            webhookToken,
          });
          if (watch) {
            postConnectPatch.watchChannelId = watch.watchChannelId;
            postConnectPatch.watchResourceId = watch.watchResourceId;
            postConnectPatch.watchExpiration = watch.watchExpiration;
          }
        } catch {
          postConnectPatch.lastSyncedAt = nowIso;
        }
      }

      if (Object.keys(postConnectPatch).length > 0) {
        await updateCalendarConnection(statePayload.staffId, postConnectPatch);
      }

      return clearOAuthCookie(
        NextResponse.redirect(
          withAdminBaseUrl(env.appUrl, integracionesHref({ google: 'connected' })),
        ),
      );
    } catch {
      if (process.env.NODE_ENV === 'production') {
        return clearOAuthCookie(
          NextResponse.json(
            {
              error:
                'No pudimos terminar de conectar tu cuenta de Google Calendar. Intenta de nuevo.',
            },
            { status: 502 },
          ),
        );
      }
    }
  }

  await updateCalendarConnection(statePayload.staffId, basePatch);

  return clearOAuthCookie(
    NextResponse.redirect(
      withAdminBaseUrl(env.appUrl, integracionesHref({ google: 'connected' })),
    ),
  );
}
