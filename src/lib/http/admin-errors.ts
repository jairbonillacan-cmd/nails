import { NextResponse } from 'next/server';
import type { z } from 'zod';
import {
  humanizeProviderError,
  humanizeZodError,
  type ExternalErrorProvider,
} from '@/lib/errors/humanize';
import { ADMIN_PRIVATE_HEADERS } from './admin-headers';

export const ADMIN_ERROR_MESSAGES = {
  unauthenticated:
    'Tu sesión se cerró por seguridad. Inicia sesión nuevamente para continuar.',
  forbidden:
    'Esta acción no está disponible para tu perfil. Si la necesitas, pídela a la dueña del salón.',
  ownerOnly: 'Solo la dueña del salón puede realizar este cambio.',
  invalidBody:
    'No pudimos leer los datos enviados. Recarga la página e intenta de nuevo.',
  packagesUnavailable:
    'Los paquetes de sesiones todavía no están activados en esta cuenta. Muy pronto podrás crearlos aquí.',
} as const;

export function formatAdminValidationError(
  error: z.ZodError,
  fallback = 'Revisa los datos ingresados e intenta de nuevo.',
): string {
  return humanizeZodError(error, fallback);
}

export async function parseAdminJsonBody(
  request: Request,
  headers: Record<string, string> = ADMIN_PRIVATE_HEADERS,
): Promise<{ ok: true; data: unknown } | { ok: false; response: NextResponse }> {
  try {
    const data = (await request.json()) as unknown;
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: ADMIN_ERROR_MESSAGES.invalidBody },
        { status: 400, headers },
      ),
    };
  }
}

export function humanizeExternalProviderError(
  rawMessage: string | null | undefined,
  provider: ExternalErrorProvider,
): string {
  return humanizeProviderError(rawMessage, provider);
}
