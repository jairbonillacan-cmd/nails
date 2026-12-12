import { NextResponse, type NextRequest } from 'next/server';
import { ADMIN_PRIVATE_HEADERS } from './admin-headers';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'none']);

function isSensitiveAdminGet(request: NextRequest): boolean {
  const { searchParams } = request.nextUrl;
  return (
    searchParams.get('export') === 'csv' ||
    Boolean(searchParams.get('exportClientId')?.trim())
  );
}

function normalizeOrigin(raw: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === 'null') return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function collectExpectedOrigins(request: NextRequest): Set<string> {
  const origins = new Set<string>();
  const urlOrigin = normalizeOrigin(request.nextUrl.origin);
  if (urlOrigin) origins.add(urlOrigin);

  const protoHeader = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const proto =
    protoHeader === 'https' || protoHeader === 'http'
      ? protoHeader
      : request.nextUrl.protocol.replace(':', '') || 'https';

  const hostHeader = request.headers.get('host')?.split(',')[0]?.trim();
  if (hostHeader) {
    const hostOrigin = normalizeOrigin(`${proto}://${hostHeader}`);
    if (hostOrigin) origins.add(hostOrigin);
  }

  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  if (forwardedHost) {
    const fwdOrigin = normalizeOrigin(`${proto}://${forwardedHost}`);
    if (fwdOrigin) origins.add(fwdOrigin);
  }

  return origins;
}

function buildCsrfRejectionResponse(): NextResponse {
  return NextResponse.json(
    {
      code: 'CSRF_ORIGIN_MISMATCH',
      error: 'Solicitud bloqueada por seguridad de origen. Recarga el panel e intenta de nuevo.',
    },
    { status: 403, headers: ADMIN_PRIVATE_HEADERS },
  );
}

export function assertSameOriginAdminRequest(request: NextRequest): NextResponse | null {
  const method = request.method.toUpperCase();
  const requiresCheck =
    MUTATING_METHODS.has(method) || (method === 'GET' && isSensitiveAdminGet(request));
  if (!requiresCheck) return null;

  const fetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase();
  if (fetchSite && !ALLOWED_FETCH_SITES.has(fetchSite)) {
    return buildCsrfRejectionResponse();
  }

  const expectedOrigins = collectExpectedOrigins(request);
  const originHeader = request.headers.get('origin');
  if (originHeader !== null) {
    const parsedOrigin = normalizeOrigin(originHeader);
    if (!parsedOrigin || !expectedOrigins.has(parsedOrigin)) {
      return buildCsrfRejectionResponse();
    }
    return null;
  }

  const refererHeader = request.headers.get('referer');
  if (refererHeader !== null) {
    const parsedRefererOrigin = normalizeOrigin(refererHeader);
    if (!parsedRefererOrigin || !expectedOrigins.has(parsedRefererOrigin)) {
      return buildCsrfRejectionResponse();
    }
    return null;
  }

  return null;
}
