import { equipoHref } from '@/lib/admin-links';
import { ADMIN_ROLE_LABELS, roleCanAccess } from '@/lib/rbac';
import { selectWhatsAppAttentionCounts } from '@/lib/metrics';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  prefetchAdminData,
  prefetchAdminWhatsAppData,
} from '@/lib/hooks/useAdminCache';
import type { AdminOverviewPayload } from '../AdminProvider';

type SidebarSectionId = 'operacion' | 'estudio';

export const ROLE_LABELS = ADMIN_ROLE_LABELS;

export type NavIconId =
  | 'overview'
  | 'bookings'
  | 'whatsapp'
  | 'clients'
  | 'cash'
  | 'services'
  | 'availability'
  | 'team'
  | 'loyalty'
  | 'brand'
  | 'settings'
  | 'reports';

export interface NavItemConfig {
  id: NavIconId;
  label: string;
  href: string;
  matchPath: string;
  badge?: string | null;
}

export interface NavGroupConfig {
  id: SidebarSectionId;
  title: string;
  items: NavItemConfig[];
}

export const ROUTES_WITH_OWN_PRIMARY_CTA: ReadonlySet<string> = new Set([
  '/admin/caja',
  '/admin/whatsapp',
  '/admin/servicios',
  '/admin/clientas',
  '/admin/equipo',
  '/admin/fidelizacion',
  '/admin/onboarding',
]);

export type TopBarNewBookingVariant = 'primary' | 'secondary' | 'hidden';

export function getTopBarNewBookingVariant(pathname: string): TopBarNewBookingVariant {
  if (pathname === '/admin/citas') return 'hidden';
  if (ROUTES_WITH_OWN_PRIMARY_CTA.has(pathname)) return 'secondary';
  return 'primary';
}

export function cleanDisplayName(fullName: string): string {
  const cleaned = fullName.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return cleaned || fullName.trim();
}

export function resolvePublicOrigin(appUrl: string): string {
  const cleaned = appUrl.trim().replace(/\/+$/, '');
  const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleaned);
  if (cleaned && !isLoopback) return cleaned;
  if (typeof window !== 'undefined' && window.location.origin) {
    return window.location.origin.replace(/\/+$/, '');
  }
  return cleaned;
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}

export function getDisplayBookingHost(appUrl: string): string {
  const cleaned = appUrl.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!cleaned || cleaned.startsWith('localhost') || cleaned.startsWith('127.0.0.1')) {
    return '/reservar';
  }
  return `${cleaned}/reservar`;
}

export function getBookingCopyUrl(appUrl: string): string {
  const origin = resolvePublicOrigin(appUrl);
  return origin ? `${origin}/reservar` : '/reservar';
}

export function buildPrimaryNavGroups(data: AdminOverviewPayload): NavGroupConfig[] {
  const role = data.session.user.role;
  const whatsappBadgeCount = selectWhatsAppAttentionCounts(
    data.whatsappInboxSummary,
  ).totalAttentionCount;
  const rawGroups: Array<{
    id: SidebarSectionId;
    title: string;
    items: Array<NavItemConfig & { visible: boolean }>;
  }> = [
    {
      id: 'operacion',
      title: 'Operación',
      items: [
        {
          id: 'overview',
          label: 'Resumen',
          href: '/admin',
          matchPath: '/admin',
          visible: true,
        },
        {
          id: 'bookings',
          label: 'Agenda',
          href: '/admin/citas',
          matchPath: '/admin/citas',
          badge:
            data.kpis.pendingConfirmationsCount > 0
              ? String(data.kpis.pendingConfirmationsCount)
              : null,
          visible: true,
        },
        {
          id: 'whatsapp',
          label: 'WhatsApp',
          href: '/admin/whatsapp',
          matchPath: '/admin/whatsapp',
          badge: whatsappBadgeCount > 0 ? String(whatsappBadgeCount) : null,
          visible: roleCanAccess(role, 'whatsapp'),
        },
        {
          id: 'clients',
          label: 'Clientas',
          href: '/admin/clientas',
          matchPath: '/admin/clientas',
          visible: roleCanAccess(role, 'clients'),
        },
        {
          id: 'cash',
          label: 'Caja',
          href: '/admin/caja',
          matchPath: '/admin/caja',
          badge:
            data.uncollectedBookings.length > 0
              ? String(data.uncollectedBookings.length)
              : null,
          visible: roleCanAccess(role, 'cash'),
        },
        {
          id: 'reports',
          label: 'Reportes',
          href: '/admin/reportes',
          matchPath: '/admin/reportes',
          visible: roleCanAccess(role, 'reports'),
        },
      ],
    },
    {
      id: 'estudio',
      title: 'Estudio',
      items: [
        {
          id: 'services',
          label: 'Servicios',
          href: '/admin/servicios',
          matchPath: '/admin/servicios',
          badge:
            roleCanAccess(role, 'inventory') && data.kpis.lowStockCount > 0
              ? String(data.kpis.lowStockCount)
              : null,
          visible: roleCanAccess(role, 'services'),
        },
        ...(role === 'specialist'
          ? [
              {
                id: 'availability' as const,
                label: 'Mi horario',
                href: equipoHref({ tab: 'horarios' }),
                matchPath: '/admin/equipo',
                visible: roleCanAccess(role, 'availability'),
              },
            ]
          : [
              {
                id: 'team' as const,
                label: 'Equipo',
                href: '/admin/equipo',
                matchPath: '/admin/equipo',
                visible: roleCanAccess(role, 'team'),
              },
            ]),
        {
          id: 'loyalty',
          label: 'Fidelización',
          href: '/admin/fidelizacion',
          matchPath: '/admin/fidelizacion',
          visible: roleCanAccess(role, 'loyalty'),
        },
        {
          id: 'brand',
          label: 'Mi página',
          href: '/admin/marca',
          matchPath: '/admin/marca',
          visible: roleCanAccess(role, 'brand'),
        },
        {
          id: 'settings',
          label: 'Ajustes',
          href: '/admin/ajustes',
          matchPath: '/admin/ajustes',
          visible: roleCanAccess(role, 'settings'),
        },
      ],
    },
  ];

  return rawGroups
    .map((group) => ({
      id: group.id,
      title: group.title,
      items: group.items
        .filter((item) => item.visible)
        .map(({ visible: _visible, ...item }) => item),
    }))
    .filter((group) => group.items.length > 0);
}

export function prefetchAdminRoute(
  routeId: string,
  href: string,
  data: AdminOverviewPayload | null,
  routerPrefetch: (path: string) => void,
): void {
  if (!data) return;
  const currentRole = data.session.user.role;
  routerPrefetch(href);

  if (routeId === 'overview' || routeId === 'bookings') {
    void prefetchAdminData(ADMIN_CACHE_KEYS.overviewLite, (signal) =>
      fetchAdminJson<AdminOverviewPayload>(ADMIN_CACHE_KEYS.overviewLite, signal),
    );
    return;
  }

  if (routeId === 'whatsapp' && roleCanAccess(currentRole, 'whatsapp')) {
    prefetchAdminWhatsAppData();
    return;
  }

  if (routeId === 'cash' && roleCanAccess(currentRole, 'cash')) {
    void prefetchAdminData(ADMIN_CACHE_KEYS.cash, (signal) =>
      fetchAdminJson<unknown>(ADMIN_CACHE_KEYS.cash, signal),
    );
    return;
  }

  if (routeId === 'services' && roleCanAccess(currentRole, 'inventory')) {
    void prefetchAdminData(ADMIN_CACHE_KEYS.inventory, (signal) =>
      fetchAdminJson<unknown>(ADMIN_CACHE_KEYS.inventory, signal),
    );
    return;
  }

  if (routeId === 'reports' && roleCanAccess(currentRole, 'reports')) {
    void prefetchAdminData(ADMIN_CACHE_KEYS.reports('month'), (signal) =>
      fetchAdminJson<unknown>(ADMIN_CACHE_KEYS.reports('month'), signal),
    );
    return;
  }

  if (routeId === 'loyalty' && roleCanAccess(currentRole, 'loyalty')) {
    void prefetchAdminData(ADMIN_CACHE_KEYS.domain('loyalty'), (signal) =>
      fetchAdminJson<unknown>(ADMIN_CACHE_KEYS.domain('loyalty'), signal),
    );
    return;
  }

  if (routeId === 'brand' && roleCanAccess(currentRole, 'brand')) {
    void prefetchAdminData(ADMIN_CACHE_KEYS.domain('brand'), (signal) =>
      fetchAdminJson<unknown>(ADMIN_CACHE_KEYS.domain('brand'), signal),
    );
    return;
  }

  if (routeId === 'settings' && roleCanAccess(currentRole, 'settings')) {
    void prefetchAdminData(ADMIN_CACHE_KEYS.domain('settings'), (signal) =>
      fetchAdminJson<unknown>(ADMIN_CACHE_KEYS.domain('settings'), signal),
    );
    return;
  }
}
