import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSession, requireAdmin } from '@/lib/auth/admin-session';
import {
  ADMIN_ERROR_MESSAGES,
  formatAdminValidationError,
  parseAdminJsonBody,
} from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { executeWhatsAppBookingFlow } from '@/lib/integrations/whatsapp-booking';
import { getRepository } from '@/lib/repositories/db';

const simulateSchema = z.object({
  clientName: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().min(8).max(32).optional(),
  serviceId: z.string().trim().min(1).max(128).optional(),
  addonIds: z.array(z.string().trim().min(1).max(128)).max(30).optional(),
  staffId: z.string().trim().min(1).max(128).nullable().optional(),
  startAt: z.string().trim().min(1).max(64).optional(),
});

export async function POST(request: NextRequest) {
  const session = await requireAdmin(['owner'], request);
  if (!session) {
    const authenticated = await getAdminSession(request);
    return NextResponse.json(
      {
        error: authenticated
          ? 'Solo la dueña puede usar el simulador de pruebas.'
          : ADMIN_ERROR_MESSAGES.unauthenticated,
      },
      { status: authenticated ? 403 : 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  if (process.env.NODE_ENV === 'production') {
    return NextResponse.json(
      { error: 'El simulador de WhatsApp está deshabilitado en producción.' },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsedBody = await parseAdminJsonBody(request);
  if (!parsedBody.ok) return parsedBody.response;

  const parsed = simulateSchema.safeParse(parsedBody.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: formatAdminValidationError(parsed.error, 'Revisa los datos de prueba e intenta de nuevo.') },
      { status: 400, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  let serviceId = parsed.data.serviceId;
  if (!serviceId) {
    const activeServices = await getRepository().listActiveServices(1);
    serviceId = activeServices[0]?.id;
  }
  if (!serviceId) {
    return NextResponse.json(
      { error: 'No hay servicios activos para simular.' },
      { status: 400, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const result = await executeWhatsAppBookingFlow({
    phone: parsed.data.phone ?? '+525599887766',
    clientName: parsed.data.clientName ?? 'Clienta WhatsApp',
    serviceId,
    addonIds: parsed.data.addonIds ?? [],
    staffId: parsed.data.staffId ?? null,
    startAt: parsed.data.startAt,
  });

  return NextResponse.json(result, {
    status: result.ok ? 201 : 409,
    headers: ADMIN_PRIVATE_HEADERS,
  });
}
