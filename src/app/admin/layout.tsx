import type { Metadata, Viewport } from 'next';
import { cookies, headers } from 'next/headers';
import React, { Suspense } from 'react';
import localFont from 'next/font/local';
import { VStack } from '@astryxdesign/core/VStack';
import '@/astryx-themes';
import './admin.css';
import { getAdminSession } from '@/lib/auth/admin-session';
import { buildAdminOverviewPayload } from '@/lib/admin/overview-loader';
import {
  ADMIN_THEME_COLOR_DARK,
  ADMIN_THEME_COLOR_LIGHT,
  SIDEBAR_COLLAPSED_COOKIE,
} from '@/lib/theme-presets';
import { AdminProvider } from '@/components/admin/AdminProvider';
import { AdminShell } from '@/components/admin/AdminShell';
import { AdminShellSkeleton } from '@/components/ui/SkeletonBlock';

export const dynamic = 'force-dynamic';

const adminSans = localFont({
  src: [
    {
      path: '../../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-400-normal.woff2',
      weight: '400',
      style: 'normal',
    },
    {
      path: '../../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-500-normal.woff2',
      weight: '500',
      style: 'normal',
    },
    {
      path: '../../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-600-normal.woff2',
      weight: '600',
      style: 'normal',
    },
    {
      path: '../../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-700-normal.woff2',
      weight: '700',
      style: 'normal',
    },
  ],
  variable: '--font-admin-sans',
  display: 'swap',
  preload: false,
  adjustFontFallback: 'Arial',
});

export const metadata: Metadata = {
  title: {
    default: 'Panel',
    template: '%s · Panel LAIKONA NAILS',
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: ADMIN_THEME_COLOR_LIGHT },
    { media: '(prefers-color-scheme: dark)', color: ADMIN_THEME_COLOR_DARK },
  ],
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [session, cookieStore, headerStore] = await Promise.all([
    getAdminSession(),
    cookies(),
    headers(),
  ]);
  const isLoginRoute = headerStore.get('x-nails-admin-login') === '1';
  const initialData =
    session && !isLoginRoute
      ? await buildAdminOverviewPayload(session, { scope: 'lite' })
      : null;
  const initialSidebarCollapsed =
    cookieStore.get(SIDEBAR_COLLAPSED_COOKIE)?.value === '1';

  return (
    <VStack
      gap={0}
      width="100%"
      className={adminSans.variable}
    >
      <Suspense fallback={<AdminShellSkeleton ariaLabel="Abriendo tu panel de LAIKONA NAILS" />}>
        <AdminProvider initialData={initialData}>
          <AdminShell initialSidebarCollapsed={initialSidebarCollapsed}>
            {children}
          </AdminShell>
        </AdminProvider>
      </Suspense>
    </VStack>
  );
}
