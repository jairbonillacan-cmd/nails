'use client';

import NextLink from 'next/link';
import { SideNav } from '@astryxdesign/core/SideNav';
import { LANDING_ASSETS } from '../../landing/landingContent';
import type { AdminOverviewPayload } from '../AdminProvider';
import type { NavGroupConfig, NavItemConfig, SidebarStaffRow } from './adminNavConfig';
import { AdminNavGroups } from './AdminNavGroups';
import { AdminFooterControls } from './AdminFooterControls';

interface AdminSidebarProps {
  data: AdminOverviewPayload;
  pathname: string;
  brandLogo: string;
  sidebarCollapsed: boolean;
  isDrawer?: boolean;
  primaryNavGroups: NavGroupConfig[];
  footerNavItems: NavItemConfig[];
  staffRows: SidebarStaffRow[];
  soundActive: boolean;
  soundFeedbackMessage: string | null;
  isDark: boolean;
  onToggleSidebar: () => void;
  onPrefetchRoute: (routeId: string, href: string) => void;
  onItemClick?: () => void;
  onToggleMute: () => void;
  onTestSound: () => void;
  onToggleTheme: () => void;
  onSwitchDemoUser: (email: string) => void;
  onLogout: () => void;
}

export function AdminSidebar({
  data,
  pathname,
  brandLogo,
  sidebarCollapsed,
  isDrawer = false,
  primaryNavGroups,
  footerNavItems,
  staffRows,
  soundActive,
  soundFeedbackMessage,
  isDark,
  onToggleSidebar,
  onPrefetchRoute,
  onItemClick,
  onToggleMute,
  onTestSound,
  onToggleTheme,
  onSwitchDemoUser,
  onLogout,
}: AdminSidebarProps) {
  const isCompactRail = !isDrawer && sidebarCollapsed;

  return (
    <SideNav
      aria-label={isDrawer ? 'Menú móvil' : 'Principal'}
      header={
        isDrawer ? undefined : (
          <NextLink
            href="/admin"
            aria-label={`${data.settings.name}, inicio del panel`}
            className="ad-logo-link"
          >
            <img
              src={
                isCompactRail
                  ? isDark
                    ? LANDING_ASSETS.cherriesWhite
                    : LANDING_ASSETS.cherriesCereza
                  : brandLogo
              }
              alt=""
              aria-hidden="true"
              width={isCompactRail ? 24 : 118}
              height={isCompactRail ? 28 : 32}
              className={isCompactRail ? 'ad-logo-mark' : 'ad-logo'}
            />
          </NextLink>
        )
      }
      collapsible={
        isDrawer
          ? false
          : {
              isCollapsed: sidebarCollapsed,
              onCollapsedChange: (next: boolean) => {
                if (next !== sidebarCollapsed) onToggleSidebar();
              },
              hasButton: true,
            }
      }
      footer={
        <AdminFooterControls
          data={data}
          isCompactRail={isCompactRail}
          soundActive={soundActive}
          soundFeedbackMessage={soundFeedbackMessage}
          isDark={isDark}
          onToggleMute={onToggleMute}
          onTestSound={onTestSound}
          onToggleTheme={onToggleTheme}
          onSwitchDemoUser={onSwitchDemoUser}
          onLogout={onLogout}
          closeDrawer={isDrawer ? onItemClick : undefined}
        />
      }
    >
      <AdminNavGroups
        pathname={pathname}
        primaryNavGroups={primaryNavGroups}
        footerNavItems={footerNavItems}
        staffRows={staffRows}
        isCompactRail={isCompactRail}
        onPrefetchRoute={onPrefetchRoute}
        onItemClick={onItemClick}
      />
    </SideNav>
  );
}
