import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/admin-session';
import type { BookingActivityResponseDTO } from '@/lib/booking/activity';
import { BookingActivityQuerySchema } from '@/lib/contracts';
import { ADMIN_ERROR_MESSAGES, formatAdminValidationError } from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { logError } from '@/lib/logger';
import { roleCanAccess } from '@/lib/rbac';
import { getBookingStaffOwnerAsync, getRepository } from '@/lib/repositories/db';

const FORBIDDEN_MESSAGE = 'Solo puedes ver la actividad de tus propias citas.';

export async function GET(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
  if (!roleCanAccess(session.user.role, 'bookings')) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.forbidden },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const parsed = BookingActivityQuerySchema.safeParse({
    bookingId: new URL(request.url).searchParams.get('bookingId') ?? '',
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: formatAdminValidationError(parsed.error, 'Falta indicar la cita.') },
      { status: 400, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
  const { bookingId } = parsed.data;

  if (session.user.role === 'specialist') {
    const ownerStaffId = await getBookingStaffOwnerAsync(bookingId);
    if (!session.user.staffMemberId || ownerStaffId !== session.user.staffMemberId) {
      return NextResponse.json(
        { error: FORBIDDEN_MESSAGE },
        { status: 403, headers: ADMIN_PRIVATE_HEADERS },
      );
    }
  }

  try {
    const repo = getRepository();
    const canSeeHistory = session.user.role === 'owner' || session.user.role === 'admin';
    const [notifications, auditLogs] = await Promise.all([
      repo.listScheduledNotifications({
        bookingId,
        limit: 100,
        role: session.user.role,
        staffMemberId: session.user.staffMemberId ?? undefined,
      }),
      canSeeHistory
        ? repo.listAuditLogsForEntity({ entityType: 'booking', entityId: bookingId, limit: 50 })
        : Promise.resolve([]),
    ]);

    const payload: BookingActivityResponseDTO = {
      notifications: notifications
        .filter((item) => item.bookingId === bookingId)
        .map((item) => ({
          id: item.id,
          channel: item.channel,
          recipient: item.recipient,
          status: item.status,
          deliveryStatus: item.deliveryStatus ?? null,
          subject: item.subject,
          workflowId: item.workflowId,
          workflowName: item.workflowName ?? null,
          triggerKey: item.triggerKey ?? null,
          scheduledFor: item.scheduledFor,
          sentAt: item.sentAt,
          createdAt: item.createdAt,
          errorMessage: item.errorMessage,
        })),
      auditLogs: auditLogs.map((entry) => ({
        id: entry.id,
        actorRole: entry.actorRole,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId,
        metadata: entry.metadata,
        createdAt: entry.createdAt,
      })),
    };
    return NextResponse.json(payload, { headers: ADMIN_PRIVATE_HEADERS });
  } catch (error) {
    logError('admin_booking_activity_failed', { bookingId, error });
    return NextResponse.json(
      { error: 'No pudimos cargar la actividad de esta cita. Intenta de nuevo.' },
      { status: 500, headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
