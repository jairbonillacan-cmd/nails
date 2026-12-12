'use client';

import { createContext, use, useCallback, useMemo, type ComponentProps } from 'react';
import type React from 'react';
import NextLink from 'next/link';
import { SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav';
import { Badge } from '@astryxdesign/core/Badge';
import {
  BarChart3,
  CalendarDays,
  Clock,
  Gift,
  LayoutGrid,
  MessageCircle,
  Palette,
  Scissors,
  SlidersHorizontal,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  NavGroupConfig,
  NavIconId,
  NavItemConfig,
} from './adminNavConfig';

function renderNavIcon(iconId: NavIconId): React.ReactNode {
  switch (iconId) {
    case 'overview':
      return <LayoutGrid size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'bookings':
      return <CalendarDays size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'whatsapp':
      return <MessageCircle size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'clients':
      return <Users size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'cash':
      return <Wallet size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'services':
      return <Scissors size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'availability':
      return <Clock size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'team':
      return <UserCheck size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'loyalty':
      return <Gift size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'brand':
      return <Palette size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'reports':
      return <BarChart3 size={16} strokeWidth={1.85} aria-hidden="true" />;
    case 'settings':
      return <SlidersHorizontal size={16} strokeWidth={1.85} aria-hidden="true" />;
  }
}

const NavPrefetchContext = createContext<(href: string) => void>(() => undefined);

function PrefetchNavLink({
  href,
  onMouseEnter,
  onPointerDown,
  onFocus,
  ...rest
}: ComponentProps<typeof NextLink> & { href: string }) {
  const prefetch = use(NavPrefetchContext);
  return (
    <NextLink
      {...rest}
      href={href}
      onMouseEnter={(event) => {
        prefetch(href);
        onMouseEnter?.(event);
      }}
      onPointerDown={(event) => {
        prefetch(href);
        onPointerDown?.(event);
      }}
      onFocus={(event) => {
        prefetch(href);
        onFocus?.(event);
      }}
    />
  );
}

interface AdminNavGroupsProps {
  pathname: string;
  primaryNavGroups: NavGroupConfig[];
  onPrefetchRoute: (routeId: string, href: string) => void;
  onItemClick?: () => void;
}

export function AdminNavGroups({
  pathname,
  primaryNavGroups,
  onPrefetchRoute,
  onItemClick,
}: AdminNavGroupsProps) {
  const routeIdByHref = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of primaryNavGroups) {
      for (const item of group.items) map.set(item.href, item.id);
    }
    return map;
  }, [primaryNavGroups]);

  const prefetchByHref = useCallback(
    (href: string) => onPrefetchRoute(routeIdByHref.get(href) ?? 'bookings', href),
    [onPrefetchRoute, routeIdByHref],
  );

  const renderNavItem = (item: NavItemConfig) => (
    <SideNavItem
      key={item.id}
      label={item.label}
      as={PrefetchNavLink}
      href={item.href}
      icon={renderNavIcon(item.id)}
      isSelected={pathname === item.matchPath}
      onClick={onItemClick}
      endContent={item.badge ? <Badge label={item.badge} variant="warning" /> : undefined}
    />
  );

  return (
    <NavPrefetchContext value={prefetchByHref}>
      {primaryNavGroups.map((group) => (
        <SideNavSection key={group.id} title={group.title}>
          {group.items.map(renderNavItem)}
        </SideNavSection>
      ))}
    </NavPrefetchContext>
  );
}
