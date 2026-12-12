const ADMIN_HOME = '/admin';
const ADMIN_LOGIN = '/admin/login';
const INTERNAL_ORIGIN = 'https://laikona.internal';
const MAX_RETURN_PATH_LENGTH = 512;
const SAFE_PATH_RE = /^\/admin(?:[/?#][^\s\\]*)?$/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c|00)/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

export function sanitizeAdminReturnPath(raw: string | null | undefined): string {
  const candidate = (raw ?? '').trim();
  if (!candidate || candidate.length > MAX_RETURN_PATH_LENGTH) return ADMIN_HOME;
  if (hasControlChar(candidate)) return ADMIN_HOME;
  if (!SAFE_PATH_RE.test(candidate)) return ADMIN_HOME;
  if (candidate.includes('//')) return ADMIN_HOME;

  const rawPathOnly = candidate.split(/[?#]/)[0] ?? '';
  if (ENCODED_TRAVERSAL_RE.test(rawPathOnly)) return ADMIN_HOME;
  const rawSegments = rawPathOnly.split('/');
  if (rawSegments.some((segment) => segment === '.' || segment === '..')) {
    return ADMIN_HOME;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate, INTERNAL_ORIGIN);
  } catch {
    return ADMIN_HOME;
  }
  if (parsed.origin !== INTERNAL_ORIGIN) return ADMIN_HOME;
  if (parsed.pathname !== ADMIN_HOME && !parsed.pathname.startsWith(`${ADMIN_HOME}/`)) {
    return ADMIN_HOME;
  }
  if (parsed.pathname === ADMIN_LOGIN || parsed.pathname.startsWith(`${ADMIN_LOGIN}/`)) {
    return ADMIN_HOME;
  }
  if (parsed.pathname.includes('//')) return ADMIN_HOME;

  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function buildAdminLoginHref(returnPath: string | null | undefined): string {
  const safe = sanitizeAdminReturnPath(returnPath);
  return safe === ADMIN_HOME ? ADMIN_LOGIN : `${ADMIN_LOGIN}?next=${encodeURIComponent(safe)}`;
}
