'use client';

import NextLink from 'next/link';
import { MobileNav } from '@astryxdesign/core/MobileNav';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import {
  CalendarDays,
  LayoutGrid,
  Menu,
  MessageCircle,
  Wallet,
} from 'lucide-react';
import { roleCanAccess } from '@/lib/rbac';
import { selectWhatsAppAttentionCounts } from '@/lib/metrics';
import type { AdminOverviewPayload } from '../AdminProvider';
import type { NavGroupConfig, NavItemConfig } from './adminNavConfig';
import { AdminSidebar } from './AdminSidebar';

interface AdminBottomNavProps {
  data: AdminOverviewPayload;
  pathname: string;
  mobileMenuOpen: boolean;
  onMobileMenuOpenChange: (open: boolean) => void;
  onPrefetchRoute: (routeId: string, href: string) => void;
}

export function AdminBottomNav({
  data,
  pathname,
  mobileMenuOpen,
  onMobileMenuOpenChange,
  onPrefetchRoute,
}: AdminBottomNavProps) {
  const role = data.session.user.role;
  const pendingCount = data.kpis.pendingConfirmationsCount;
  const unreadWhatsAppCount = selectWhatsAppAttentionCounts(
    data.whatsappInboxSummary,
  ).totalAttentionCount;
  const cashAttentionCount =
    data.pendingDeposits.length + data.uncollectedBookings.length;

  const bottomItems = [
    {
      id: 'overview',
      label: 'Resumen',
      href: '/admin',
      icon: <LayoutGrid size={18} strokeWidth={1.8} aria-hidden="true" />,
      dot: false,
      visible: true,
    },
    {
      id: 'bookings',
      label: 'Agenda',
      href: '/admin/citas',
      icon: <CalendarDays size={18} strokeWidth={1.8} aria-hidden="true" />,
      dot: pendingCount > 0,
      visible: true,
    },
    {
      id: 'whatsapp',
      label: 'WhatsApp',
      href: '/admin/whatsapp',
      icon: <MessageCircle size={18} strokeWidth={1.8} aria-hidden="true" />,
      dot: unreadWhatsAppCount > 0,
      visible: roleCanAccess(role, 'whatsapp'),
    },
    {
      id: 'cash',
      label: 'Caja',
      href: '/admin/caja',
      icon: <Wallet size={18} strokeWidth={1.8} aria-hidden="true" />,
      dot: cashAttentionCount > 0,
      visible: roleCanAccess(role, 'cash'),
    },
  ].filter((item) => item.visible);

  return (
    <HStack
      as="nav"
      aria-label="Rápida móvil"
      className="ad-bottom"
      justify="around"
      align="center"
      gap={0}
    >
      {bottomItems.map((item) => {
        const isCurrent = pathname === item.href;
        return (
          <NextLink
            key={item.id}
            href={item.href}
            className="ad-bottom-item fx-press"
            data-on={isCurrent ? 'true' : 'false'}
            aria-current={isCurrent ? 'page' : undefined}
            onPointerDown={() => onPrefetchRoute(item.id, item.href)}
          >
            <VStack className="ad-bottom-icon" align="center" justify="center" gap={0}>
              {item.icon}
              {item.dot ? (
                <Text className="ad-bottom-dot" aria-hidden="true">
                  {'​'}
                </Text>
              ) : null}
            </VStack>
            <Text color="inherit" className="ad-bottom-label">
              {item.label}
            </Text>
          </NextLink>
        );
      })}

      <button
        type="button"
        className="ad-bottom-item fx-press"
        data-on={mobileMenuOpen ? 'true' : 'false'}
        aria-expanded={mobileMenuOpen}
        aria-label="Abrir todo el menú"
        onClick={() => onMobileMenuOpenChange(true)}
      >
        <VStack className="ad-bottom-icon" align="center" justify="center" gap={0}>
          <Menu size={18} strokeWidth={1.8} aria-hidden="true" />
        </VStack>
        <Text color="inherit" className="ad-bottom-label">
          Menú
        </Text>
      </button>
    </HStack>
  );
}

interface AdminMobileDrawerProps {
  data: AdminOverviewPayload;
  pathname: string;
  brandLogo: string;
  mobileMenuOpen: boolean;
  primaryNavGroups: NavGroupConfig[];
  footerNavItems: NavItemConfig[];
  soundActive: boolean;
  soundFeedbackMessage: string | null;
  isDark: boolean;
  onMobileMenuOpenChange: (open: boolean) => void;
  onPrefetchRoute: (routeId: string, href: string) => void;
  onToggleMute: () => void;
  onTestSound: () => void;
  onToggleTheme: () => void;
  onSwitchDemoUser: (email: string) => void;
  onLogout: () => void;
}

export function AdminMobileDrawer({
  data,
  pathname,
  brandLogo,
  mobileMenuOpen,
  primaryNavGroups,
  footerNavItems,
  soundActive,
  soundFeedbackMessage,
  isDark,
  onMobileMenuOpenChange,
  onPrefetchRoute,
  onToggleMute,
  onTestSound,
  onToggleTheme,
  onSwitchDemoUser,
  onLogout,
}: AdminMobileDrawerProps) {
  const closeDrawer = () => onMobileMenuOpenChange(false);

  return (
    <MobileNav
      isOpen={mobileMenuOpen}
      onOpenChange={onMobileMenuOpenChange}
      label="Menú del salón"
      width={288}
      header={
        <NextLink
          href="/admin"
          aria-label={`${data.settings.name}, inicio del panel`}
          className="ad-logo-link"
          onClick={closeDrawer}
        >
          <img
            src={brandLogo}
            alt={data.settings.name}
            width={112}
            height={30}
            className="ad-logo-sm"
          />
        </NextLink>
      }
    >
      <AdminSidebar
        data={data}
        pathname={pathname}
        brandLogo={brandLogo}
        sidebarCollapsed={false}
        isDrawer
        primaryNavGroups={primaryNavGroups}
        footerNavItems={footerNavItems}
        soundActive={soundActive}
        soundFeedbackMessage={soundFeedbackMessage}
        isDark={isDark}
        onToggleSidebar={closeDrawer}
        onPrefetchRoute={onPrefetchRoute}
        onItemClick={closeDrawer}
        onToggleMute={onToggleMute}
        onTestSound={onTestSound}
        onToggleTheme={onToggleTheme}
        onSwitchDemoUser={onSwitchDemoUser}
        onLogout={onLogout}
      />
    </MobileNav>
  );
}
