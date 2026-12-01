const ADMIN_HOME = '/admin';
const ADMIN_LOGIN = '/admin/login';
const MAX_RETURN_PATH_LENGTH = 512;
const SAFE_PATH_RE = /^\/admin(?:[/?#][^\s\\]*)?$/;

export function sanitizeAdminReturnPath(raw: string | null | undefined): string {
  const candidate = (raw ?? '').trim();
  if (!candidate || candidate.length > MAX_RETURN_PATH_LENGTH) return ADMIN_HOME;
  if (!SAFE_PATH_RE.test(candidate)) return ADMIN_HOME;
  if (candidate.includes('//')) return ADMIN_HOME;
  const pathOnly = candidate.split(/[?#]/)[0] ?? '';
  if (pathOnly === ADMIN_LOGIN || pathOnly.startsWith(`${ADMIN_LOGIN}/`)) return ADMIN_HOME;
  return candidate;
}

export function buildAdminLoginHref(returnPath: string | null | undefined): string {
  const safe = sanitizeAdminReturnPath(returnPath);
  return safe === ADMIN_HOME ? ADMIN_LOGIN : `${ADMIN_LOGIN}?next=${encodeURIComponent(safe)}`;
}
