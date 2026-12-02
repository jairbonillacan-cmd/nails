export const MANAGE_LINK_TTL_DAYS = 90;

const DAY_MS = 86_400_000;

export function isManageLinkExpired(endAtIso: string, nowMs: number): boolean {
  const endMs = Date.parse(endAtIso);
  if (Number.isNaN(endMs)) {
    return false;
  }
  return nowMs > endMs + MANAGE_LINK_TTL_DAYS * DAY_MS;
}
