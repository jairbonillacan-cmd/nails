export type ClientPortalTab = 'upcoming' | 'history' | 'rewards' | 'profile';

const TAB_TO_QUERY: Readonly<Record<ClientPortalTab, string>> = {
  upcoming: '',
  history: 'historial',
  rewards: 'paquetes',
  profile: 'datos',
};

const QUERY_TO_TAB: Readonly<Record<string, ClientPortalTab>> = {
  upcoming: 'upcoming',
  proximas: 'upcoming',
  history: 'history',
  historial: 'history',
  rewards: 'rewards',
  paquetes: 'rewards',
  sellos: 'rewards',
  profile: 'profile',
  datos: 'profile',
};

export function parseClientPortalTabParam(raw: string | null | undefined): ClientPortalTab {
  if (!raw) return 'upcoming';
  const normalized = raw.trim().toLowerCase();
  return QUERY_TO_TAB[normalized] ?? 'upcoming';
}

export function buildClientPortalTabUrl(
  pathname: string,
  search: string,
  tab: ClientPortalTab,
): string {
  const params = new URLSearchParams(search);
  const slug = TAB_TO_QUERY[tab];
  if (slug) {
    params.set('tab', slug);
  } else {
    params.delete('tab');
  }
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ''}`;
}
