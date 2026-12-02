import { NextRequest, NextResponse } from 'next/server';
import { summarizeWebVitals, WEB_VITALS_WINDOW_DAYS } from '@/lib/analytics/web-vitals';
import { requireAdmin } from '@/lib/auth/admin-session';
import { ADMIN_ERROR_MESSAGES } from '@/lib/http/admin-errors';
import { ADMIN_PRIVATE_HEADERS } from '@/lib/http/admin-headers';
import { limitAdminExpensiveRequest } from '@/lib/http/admin-rate-limit';
import { logWarn } from '@/lib/logger';
import { roleCanAccess } from '@/lib/rbac';
import { listWebVitalSamplesSince } from '@/lib/repositories/web-vitals';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const session = await requireAdmin(undefined, request);
  if (!session) {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.unauthenticated },
      { status: 401, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  if (!roleCanAccess(session.user.role, 'reports') || session.user.role === 'specialist') {
    return NextResponse.json(
      { error: ADMIN_ERROR_MESSAGES.forbidden },
      { status: 403, headers: ADMIN_PRIVATE_HEADERS },
    );
  }

  const limited = limitAdminExpensiveRequest('reportsVitals', session.user.id);
  if (limited) return limited;

  const sinceIso = new Date(Date.now() - WEB_VITALS_WINDOW_DAYS * 86_400_000).toISOString();
  try {
    const samples = await listWebVitalSamplesSince(sinceIso);
    return NextResponse.json(
      { isAvailable: true, ...summarizeWebVitals(samples) },
      { headers: ADMIN_PRIVATE_HEADERS },
    );
  } catch (error) {
    logWarn('web_vitals_summary_failed', { error });
    return NextResponse.json(
      { isAvailable: false, ...summarizeWebVitals([]) },
      { headers: ADMIN_PRIVATE_HEADERS },
    );
  }
}
