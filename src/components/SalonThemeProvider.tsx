'use client';

import React, { createContext, useContext, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import NextLink from 'next/link';
import { usePathname } from 'next/navigation';
import Script from 'next/script';
import {
  defineTheme,
  generateThemeCSS,
  Theme,
  type DefinedTheme,
} from '@astryxdesign/core/theme';
import { InternationalizationProvider } from '@astryxdesign/core/i18n';
import esES from '@astryxdesign/core/locales/es-ES.generated.js';
import { LinkProvider } from '@astryxdesign/core/Link';
import { nailsTheme } from '../themes/nails/nails.js';
import '../themes/nails/nails.css';
import {
  CORNER_RADIUS_MAP,
  DEFAULT_BRAND_ACCENT_DARK,
  DEFAULT_BRAND_ACCENT_LIGHT,
} from '@/lib/theme-presets';
import { usePersistedThemeMode } from '@/lib/hooks/usePersistedThemeMode';
import { useAnalyticsConsent } from '@/lib/hooks/useAnalyticsConsent';
import { shouldAskAnalyticsConsent, shouldLoadTrackers } from '@/lib/analytics-consent';
import { AnalyticsConsentBanner } from './AnalyticsConsentBanner';
import type { SalonSettings, ThemeModePreference } from '@/lib/types';
import type { PublicSettingsDTO } from '@/lib/public-dto';

const ASTRYX_MESSAGES = { 'es-MX': esES };

const AdminAstryxTheme = dynamic(
  () =>
    import('../astryx-themes').then(({ themes }) => {
      function AdminThemeHost({
        mode,
        children,
      }: {
        mode: ThemeModePreference;
        children: React.ReactNode;
      }) {
        return (
          <Theme theme={themes['nails-admin']} mode={mode}>
            {children}
          </Theme>
        );
      }
      return AdminThemeHost;
    }),
  { ssr: true },
);

export type AppearanceSettings =
  | (Omit<PublicSettingsDTO, 'landingContent'> & {
      landingContent?: PublicSettingsDTO['landingContent'];
    })
  | SalonSettings;

interface AppearanceContextValue {
  mode: ThemeModePreference;
  setMode: (mode: ThemeModePreference) => void;
  settings: AppearanceSettings;
  setSettingsOverride: (next: AppearanceSettings) => void;
}

interface ResolvedSalonTheme {
  theme: DefinedTheme;
  ssrStyleId: string | null;
  ssrCss: string | null;
}

const THEME_LAYER_ORDER = '@layer reset, astryx-base, astryx-theme;';
const SAFE_HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const SAFE_GA4_ID_RE = /^(?:G|GT|AW|DC)-[A-Z0-9]{4,20}$/i;
const SAFE_META_PIXEL_ID_RE = /^\d{5,20}$/;

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export function useSalonAppearance() {
  const ctx = useContext(AppearanceContext);
  if (!ctx) {
    throw new Error('useSalonAppearance must be used inside SalonThemeProvider');
  }
  return ctx;
}

const NextLinkAdapter = React.forwardRef<
  HTMLAnchorElement,
  React.AnchorHTMLAttributes<HTMLAnchorElement> & { href?: string }
>(function NextLinkAdapter({ href, ...rest }, ref) {
  if (
    !href ||
    href.startsWith('http') ||
    href.startsWith('mailto:') ||
    href.startsWith('tel:') ||
    href.startsWith('#') ||
    href.startsWith('/api/')
  ) {
    return <a ref={ref} href={href} {...rest} />;
  }
  return <NextLink ref={ref} href={href} {...rest} />;
});

function normalizeHexColor(value: string | undefined | null, fallback: string): string {
  const trimmed = value?.trim() ?? '';
  return SAFE_HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

function sanitizeGa4MeasurementId(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return SAFE_GA4_ID_RE.test(trimmed) ? trimmed.toUpperCase() : null;
}

function sanitizeMetaPixelId(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return SAFE_META_PIXEL_ID_RE.test(trimmed) ? trimmed : null;
}

function resolveSalonTheme(settings: AppearanceSettings): ResolvedSalonTheme {
  const baseTheme = nailsTheme;
  const cornerStyle = settings.cornerStyle ?? 'soft';
  const accentLight = normalizeHexColor(
    settings.brandAccentLight,
    DEFAULT_BRAND_ACCENT_LIGHT,
  );
  const accentDark = normalizeHexColor(
    settings.brandAccentDark,
    DEFAULT_BRAND_ACCENT_DARK,
  );

  if (
    cornerStyle === 'soft' &&
    accentLight.toLowerCase() === DEFAULT_BRAND_ACCENT_LIGHT.toLowerCase() &&
    accentDark.toLowerCase() === DEFAULT_BRAND_ACCENT_DARK.toLowerCase()
  ) {
    return { theme: baseTheme, ssrStyleId: null, ssrCss: null };
  }

  const radii = CORNER_RADIUS_MAP[cornerStyle] ?? CORNER_RADIUS_MAP.soft;
  const themeName = `salon-${cornerStyle}-${accentLight.slice(1).toLowerCase()}-${accentDark.slice(1).toLowerCase()}`;

  const extended = defineTheme({
    name: themeName,
    extends: baseTheme,
    tokens: {
      '--color-accent': [accentLight, accentDark],
      '--focus-outline-color': [accentLight, accentDark],
      '--radius-element': radii.element,
      '--radius-container': radii.container,
      '--radius-inner': radii.inner,
    },
  });

  const { prose, component } = generateThemeCSS(extended);
  const cssBlocks: string[] = [THEME_LAYER_ORDER];
  if (prose) {
    cssBlocks.push(`@layer reset {\n${prose}\n}`);
  }
  if (component) {
    cssBlocks.push(`@layer astryx-theme {\n${component}\n}`);
  }

  const preRenderedTheme: DefinedTheme = {
    ...extended,
    __built: true,
  };

  return {
    theme: preRenderedTheme,
    ssrStyleId: `astryx-theme-${themeName}`,
    ssrCss: cssBlocks.join('\n'),
  };
}

export function SalonThemeProvider({
  initialSettings,
  initialThemeMode = 'light',
  children,
}: {
  initialSettings: AppearanceSettings;
  initialThemeMode?: ThemeModePreference;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [settings, setSettingsOverride] = useState<AppearanceSettings>(initialSettings);
  const [mode, setMode] = usePersistedThemeMode(initialThemeMode);
  const [consent, setConsent] = useAnalyticsConsent();

  const safePathname = pathname ?? '';
  const isAdminRoute = safePathname === '/admin' || safePathname.startsWith('/admin/');
  const effectiveMode: ThemeModePreference = isAdminRoute ? mode : 'light';

  const resolvedTheme = useMemo<ResolvedSalonTheme | null>(
    () => (isAdminRoute ? null : resolveSalonTheme(settings)),
    [isAdminRoute, settings],
  );
  const safeGa4Id = sanitizeGa4MeasurementId(settings.ga4MeasurementId);
  const safeMetaPixelId = sanitizeMetaPixelId(settings.metaPixelId);

  const contextValue = useMemo<AppearanceContextValue>(
    () => ({
      mode,
      setMode,
      settings,
      setSettingsOverride,
    }),
    [mode, setMode, settings],
  );

  const hasTrackers = !isAdminRoute && Boolean(safeGa4Id || safeMetaPixelId);
  const loadTrackers = hasTrackers && shouldLoadTrackers(consent);

  const analyticsAndChildren = (
    <>
      {loadTrackers && safeGa4Id ? (
        <>
          <Script
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(safeGa4Id)}`}
            strategy="lazyOnload"
          />
          <Script
            id="nails-ga4"
            src="/analytics/ga4.js"
            strategy="lazyOnload"
            data-measurement-id={safeGa4Id}
          />
        </>
      ) : null}

      {loadTrackers && safeMetaPixelId ? (
        <Script
          id="nails-meta-pixel"
          src="/analytics/meta-pixel.js"
          strategy="lazyOnload"
          data-pixel-id={safeMetaPixelId}
        />
      ) : null}

      {children}

      {shouldAskAnalyticsConsent(consent, hasTrackers) ? (
        <AnalyticsConsentBanner onChoose={setConsent} />
      ) : null}
    </>
  );

  return (
    <AppearanceContext.Provider value={contextValue}>
      <InternationalizationProvider locale="es-MX" messages={ASTRYX_MESSAGES}>
        <LinkProvider component={NextLinkAdapter}>
          {!isAdminRoute && resolvedTheme?.ssrStyleId && resolvedTheme.ssrCss ? (
            <style href={resolvedTheme.ssrStyleId} precedence="astryx-theme">
              {resolvedTheme.ssrCss}
            </style>
          ) : null}
          {isAdminRoute ? (
            <AdminAstryxTheme mode={effectiveMode}>{analyticsAndChildren}</AdminAstryxTheme>
          ) : (
            <Theme theme={resolvedTheme?.theme ?? nailsTheme} mode={effectiveMode}>
              {analyticsAndChildren}
            </Theme>
          )}
        </LinkProvider>
      </InternationalizationProvider>
    </AppearanceContext.Provider>
  );
}
