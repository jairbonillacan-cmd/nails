'use client';

import { useCallback, useRef, useState } from 'react';
import NextLink from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Divider } from '@astryxdesign/core/Divider';
import { Avatar } from '@astryxdesign/core/Avatar';
import { ToggleButton } from '@astryxdesign/core/ToggleButton';
import {
  ArrowLeft,
  ArrowRight,
  Compass,
  Eye,
  EyeOff,
  LogOut,
  MapPin,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { sanitizeAdminReturnPath } from '@/lib/admin-return-path';
import { formatDateShortInTimezone, formatTimeInTimezone } from '@/lib/format';
import {
  ADMIN_CACHE_KEYS,
  fetchAdminJson,
  invalidateAdminCache,
  prefetchAdminData,
  setAdminCacheScope,
} from '@/lib/hooks/useAdminCache';
import { useExternalSync } from '@/lib/hooks/useExternalSync';
import { useAutoFocusRef } from '@/lib/hooks/useFocusScroll';
import { useIsNarrowScreen } from '@/lib/hooks/useIsNarrowScreen';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { AdminRole, AdminUser } from '@/lib/types';
import { cleanDisplayName } from '@/components/admin/shell/adminNavConfig';
import { LANDING_ASSETS } from '@/components/landing/landingContent';
import { useSalonAppearance } from '@/components/SalonThemeProvider';
import { StatusTag } from '@/components/ui/StatusTag';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';

type AuthMode = 'supabase' | 'demo' | 'disabled';

interface ActiveSessionInfo {
  user: AdminUser;
  isDemo: boolean;
}

interface ConfirmedSessionState extends ActiveSessionInfo {
  lastLoginAt: string | null;
}

const ROLE_META: Record<
  AdminRole,
  { label: string; scopeTitle: string; hint: string; scopeDetail: string; tone: 'neutral' }
> = {
  owner: {
    label: 'Dueña',
    scopeTitle: 'Dueña · Acceso total',
    hint: 'Ve y cambia todo',
    scopeDetail: 'Agenda, caja, clientas, equipo, ajustes y reportes completos.',
    tone: 'neutral',
  },
  admin: {
    label: 'Recepción',
    scopeTitle: 'Recepción · Operación y caja',
    hint: 'Agenda, cobros y clientas',
    scopeDetail: 'Agenda, cobros, WhatsApp, clientas, inventario y fidelización.',
    tone: 'neutral',
  },
  specialist: {
    label: 'Profesional',
    scopeTitle: 'Profesional · Mi día y agenda propia',
    hint: 'Sus citas y comisiones',
    scopeDetail: 'Tu agenda del día, tus horarios y el resumen de tus comisiones.',
    tone: 'neutral',
  },
};

const DESTINATION_LABELS: Record<string, string> = {
  '/admin': 'Resumen del salón',
  '/admin/citas': 'Agenda y citas',
  '/admin/whatsapp': 'Mensajes de WhatsApp',
  '/admin/clientas': 'Clientas',
  '/admin/caja': 'Caja y cobros',
  '/admin/reportes': 'Reportes',
  '/admin/servicios': 'Servicios y productos',
  '/admin/disponibilidad': 'Horarios y ausencias',
  '/admin/equipo': 'Equipo y horarios',
  '/admin/inventario': 'Productos e insumos',
  '/admin/fidelizacion': 'Sellos, paquetes y cupones',
  '/admin/marca': 'Mi página pública',
  '/admin/ajustes': 'Ajustes del salón',
  '/admin/integraciones': 'Ajustes · Conexiones',
  '/admin/onboarding': 'Guía inicial',
};

const LOGIN_PHOTO = '/landing/fotos-v2/07-rubi-y-negro-4x5.webp';

function describeReturnDestination(safePath: string): string {
  const basePath = (safePath.split(/[?#]/)[0] ?? '/admin').replace(/\/+$/, '') || '/admin';
  return DESTINATION_LABELS[basePath] ?? 'Panel del salón';
}

export default function AdminLoginPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { mode, setMode, settings } = useSalonAppearance();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingEmail, setLoadingEmail] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<ActiveSessionInfo | null>(null);
  const [confirmedSession, setConfirmedSession] = useState<ConfirmedSessionState | null>(null);
  const [enteringPanel, setEnteringPanel] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [demoUsers, setDemoUsers] = useState<AdminUser[]>([]);
  const [loadingSession, setLoadingSession] = useState(true);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probeNonce, setProbeNonce] = useState(0);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const enterPanelButtonRef = useRef<HTMLButtonElement>(null);

  useAutoFocusRef(enterPanelButtonRef, Boolean(confirmedSession));

  const safeReturnPath = sanitizeAdminReturnPath(searchParams.get('next'));
  const destinationLabel = describeReturnDestination(safeReturnPath);
  const timezone = settings.timezone || 'America/Mexico_City';
  const prefersSystemDark = useIsNarrowScreen('(prefers-color-scheme: dark)');
  const isDark = mode === 'dark' || (mode === 'system' && prefersSystemDark);
  const brandLogo = isDark ? LANDING_ASSETS.logoWhite : LANDING_ASSETS.logoBlack;

  useExternalSync(
    `admin-login-session-probe:${probeNonce}`,
    useCallback(async (signal) => {
      setLoadingSession(true);
      setProbeError(null);
      try {
        const res = await fetchJsonWithTimeout<{
          session?: ActiveSessionInfo | null;
          availableDemoUsers?: AdminUser[];
          authMode?: AuthMode;
        }>('/api/admin/session', { cache: 'no-store', signal });
        if (res.aborted || signal.aborted) return;
        if (!res.ok) {
          setProbeError(
            res.error || 'No pudimos verificar el acceso del equipo. Intenta de nuevo.',
          );
          return;
        }
        const users = res.data.availableDemoUsers ?? [];
        const resolvedMode: AuthMode =
          res.data.authMode ?? (users.length > 0 ? 'demo' : 'disabled');
        setActiveSession(res.data.session ?? null);
        setDemoUsers(users);
        setAuthMode(resolvedMode);
        setProbeError(null);
      } finally {
        if (!signal.aborted) {
          setLoadingSession(false);
        }
      }
    }, []),
  );

  const signIn = async (targetEmail: string, targetPassword?: string) => {
    const cleanEmail = targetEmail.trim();
    if (!cleanEmail) {
      setError('Escribe tu correo.');
      emailInputRef.current?.focus();
      return;
    }
    if (authMode === 'supabase' && !(targetPassword ?? '').trim()) {
      setError('Escribe tu contraseña.');
      passwordInputRef.current?.focus();
      return;
    }

    setLoadingEmail(cleanEmail);
    setError(null);
    try {
      const payload =
        authMode === 'supabase'
          ? { email: cleanEmail, password: targetPassword ?? '' }
          : { email: cleanEmail };
      const res = await fetchJsonWithTimeout<{
        session?: ActiveSessionInfo;
        lastLoginAt?: string | null;
        error?: string;
      }>('/api/admin/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const fallback =
          res.status === 400 || res.status === 401
            ? 'El correo o la contraseña no coinciden o tu cuenta no tiene acceso activo.'
            : res.error;
        setError(res.status === 429 ? res.error : (res.data?.error || fallback));
        return;
      }

      const verifiedSession = res.data.session;
      if (!verifiedSession) {
        setError('No pudimos confirmar tu sesión. Intenta iniciar sesión de nuevo.');
        return;
      }

      invalidateAdminCache();
      setAdminCacheScope(verifiedSession.user.id);
      void prefetchAdminData(ADMIN_CACHE_KEYS.overviewLite, (signal) =>
        fetchAdminJson<unknown>(ADMIN_CACHE_KEYS.overviewLite, signal),
      );
      router.prefetch(safeReturnPath);

      setPassword('');
      setActiveSession(verifiedSession);
      setConfirmedSession({
        ...verifiedSession,
        lastLoginAt: res.data.lastLoginAt ?? null,
      });
    } finally {
      setLoadingEmail(null);
    }
  };

  const handleEnterPanel = () => {
    if (enteringPanel || signingOut) return;
    setEnteringPanel(true);
    router.push(safeReturnPath);
    router.refresh();
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setError(null);
    try {
      const res = await fetchJsonWithTimeout<{ ok?: boolean; error?: string }>(
        '/api/admin/session',
        { method: 'DELETE' },
      );
      if (!res.ok) {
        setError(res.error || 'No pudimos cerrar la sesión. Intenta de nuevo.');
        return;
      }
      invalidateAdminCache();
      setAdminCacheScope(null);
      setConfirmedSession(null);
      setActiveSession(null);
      setPassword('');
      setEnteringPanel(false);
    } finally {
      setSigningOut(false);
    }
  };

  const isFormDisabled =
    loadingSession || authMode === null || Boolean(loadingEmail) || authMode === 'disabled';

  const confirmedMeta = confirmedSession ? ROLE_META[confirmedSession.user.role] : null;
  const confirmedName = confirmedSession
    ? cleanDisplayName(confirmedSession.user.fullName)
    : '';
  const formattedLastLogin = confirmedSession?.lastLoginAt
    ? `${formatDateShortInTimezone(confirmedSession.lastLoginAt, timezone)} · ${formatTimeInTimezone(confirmedSession.lastLoginAt, timezone)}`
    : null;

  return (
    <VStack as="main" className="ad-login-wrap" gap={0}>
      <VStack className="ad-login-frame" gap={0}>
        <VStack className="ad-login-mobile-bar" gap={0} aria-hidden="true" />
        <VStack
          as="aside"
          className="ad-login-brand"
          justify="between"
          gap={6}
          aria-label={settings.name}
        >
          <img
            src={LOGIN_PHOTO}
            alt=""
            aria-hidden="true"
            width={800}
            height={1000}
            className="ad-login-photo"
            decoding="async"
          />
          <NextLink href="/" aria-label={`${settings.name}, inicio`} className="ad-logo-link">
            <img
              src={LANDING_ASSETS.logoWhite}
              alt={settings.name}
              width={132}
              height={38}
              className="ad-logo"
            />
          </NextLink>
          <VStack gap={1}>
            <Text color="inherit" weight="semibold">
              {settings.name}
            </Text>
            <HStack gap={1.5} align="center" className="ad-login-brand-sub">
              <MapPin size={14} aria-hidden="true" />
              <Text color="inherit" type="supporting">
                {settings.address}
              </Text>
            </HStack>
          </VStack>
        </VStack>

        <VStack className="ad-login-panel" justify="between" gap={4}>
          <VStack gap={4}>
            <HStack justify="between" align="center" gap={2}>
              <NextLink
                href="/"
                aria-label={`${settings.name}, inicio`}
                className="ad-logo-link ad-login-mobile-logo"
              >
                <img
                  src={brandLogo}
                  alt={settings.name}
                  width={118}
                  height={34}
                  className="ad-logo"
                />
              </NextLink>
              <HStack gap={2} align="center" className="ad-login-topbar-end">
                <ToggleButton
                  size="sm"
                  label={isDark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
                  isPressed={isDark}
                  onPressedChange={(next) => setMode(next ? 'dark' : 'light')}
                  icon={
                    isDark ? (
                      <Sun size={14} aria-hidden="true" />
                    ) : (
                      <Moon size={14} aria-hidden="true" />
                    )
                  }
                >
                  {isDark ? 'Claro' : 'Oscuro'}
                </ToggleButton>
              </HStack>
            </HStack>

            {confirmedSession && confirmedMeta ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleEnterPanel();
                }}
              >
                <VStack gap={4} role="region" aria-label="Confirmación de inicio de sesión">
                  <VStack gap={1.5}>
                    <HStack gap={2} align="center" wrap="wrap">
                      <StatusTag label="Sesión verificada" tone="success" showDot size="sm" />
                      {confirmedSession.isDemo ? (
                        <StatusTag label="Modo prueba" tone="neutral" size="sm" />
                      ) : null}
                    </HStack>
                    <Heading level={1} className="ad-page-title">
                      Confirma tu acceso
                    </Heading>
                    <Text color="secondary" className="ad-page-sub">
                      Verifica tu perfil antes de abrir el panel de {settings.name}.
                    </Text>
                  </VStack>

                  {error ? (
                    <Banner
                      status="error"
                      role="alert"
                      title={error}
                      isDismissable
                      dismissLabel="Cerrar aviso"
                      onDismiss={() => setError(null)}
                    />
                  ) : null}

                  <VStack className="ad-login-confirm-card" gap={3}>
                    <HStack gap={3} align="center" style={{ flexWrap: 'nowrap' }}>
                      <Avatar
                        name={confirmedName}
                        size="lg"
                        tooltip={false}
                        aria-hidden="true"
                        style={{ flexShrink: 0 }}
                      />
                      <VStack gap={0.5} className="rb-grow">
                        <Text weight="semibold" size="base">
                          {confirmedName}
                        </Text>
                        <Text type="supporting" color="secondary" maxLines={1}>
                          {confirmedSession.user.email}
                        </Text>
                      </VStack>
                    </HStack>

                    <Divider />

                    <VStack gap={1}>
                      <HStack gap={2} align="center" wrap="wrap">
                        <Text size="sm" weight="semibold" className="ad-login-confirm-role">
                          {confirmedMeta.scopeTitle}
                        </Text>
                      </HStack>
                      <Text type="supporting" color="secondary">
                        {confirmedMeta.scopeDetail}
                      </Text>
                    </VStack>

                    <VStack className="ad-login-confirm-meta" gap={2}>
                      <HStack justify="between" align="center" gap={2} wrap="wrap">
                        <HStack gap={1.5} align="center">
                          <Compass size={14} aria-hidden="true" />
                          <Text type="supporting" color="secondary">
                            Destino
                          </Text>
                        </HStack>
                        <Text size="sm" weight="medium">
                          {destinationLabel}
                        </Text>
                      </HStack>
                      <HStack justify="between" align="center" gap={2} wrap="wrap">
                        <HStack gap={1.5} align="center">
                          <ShieldCheck size={14} aria-hidden="true" />
                          <Text type="supporting" color="secondary">
                            Seguridad
                          </Text>
                        </HStack>
                        <Text size="sm" weight="medium">
                          {formattedLastLogin
                            ? `Último acceso: ${formattedLastLogin}`
                            : 'Sesión privada activa'}
                        </Text>
                      </HStack>
                    </VStack>
                  </VStack>

                  <VStack gap={2}>
                    <Button
                      ref={enterPanelButtonRef}
                      type="submit"
                      label={enteringPanel ? 'Abriendo panel…' : 'Entrar al panel'}
                      variant="primary"
                      size="lg"
                      width="100%"
                      icon={<ArrowRight size={16} aria-hidden="true" />}
                      className="fx-press"
                      isLoading={enteringPanel}
                      isDisabled={enteringPanel || signingOut}
                    />
                    <Button
                      type="button"
                      label={signingOut ? 'Cerrando sesión…' : 'No soy yo · Cerrar sesión'}
                      variant="ghost"
                      size="md"
                      width="100%"
                      icon={<LogOut size={15} aria-hidden="true" />}
                      className="fx-press"
                      isLoading={signingOut}
                      isDisabled={enteringPanel || signingOut}
                      onClick={() => void handleSignOut()}
                    />
                  </VStack>
                </VStack>
              </form>
            ) : (
              <>
                <VStack gap={1}>
                  <Heading level={1} className="ad-page-title">
                    Entrar
                  </Heading>
                  <Text color="secondary" className="ad-page-sub">
                    Con el correo que tienes registrado en {settings.name}.
                  </Text>
                </VStack>

                {activeSession ? (
                  <Banner
                    status="success"
                    role="status"
                    title={`Ya entraste como ${cleanDisplayName(activeSession.user.fullName)}`}
                    description={`Destino: ${destinationLabel}. Puedes continuar o cambiar de cuenta.`}
                    endContent={
                      <HStack gap={1.5} align="center" wrap="wrap">
                        <Button
                          label="Entrar al panel"
                          variant="primary"
                          size="sm"
                          href={safeReturnPath}
                          className="fx-press"
                        />
                        <Button
                          type="button"
                          label="Salir"
                          variant="ghost"
                          size="sm"
                          isLoading={signingOut}
                          isDisabled={signingOut}
                          onClick={() => void handleSignOut()}
                        />
                      </HStack>
                    }
                  />
                ) : null}

                {!loadingSession && probeError ? (
                  <Banner
                    collapsible={false}
                    status="error"
                    role="alert"
                    title="No pudimos cargar el acceso"
                    description={probeError}
                  >
                    <HStack justify="start" paddingBlockStart={2}>
                      <Button
                        type="button"
                        label="Reintentar"
                        variant="secondary"
                        size="md"
                        className="fx-press"
                        onClick={() => setProbeNonce((prev) => prev + 1)}
                      />
                    </HStack>
                  </Banner>
                ) : null}

                {!loadingSession && !probeError && authMode === 'disabled' ? (
                  <Banner
                    status="info"
                    role="status"
                    title="Todavía no se puede entrar aquí"
                    description="Falta conectar las cuentas del equipo en este sitio. Pídele a quien lo administra que lo active."
                  />
                ) : null}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void signIn(email, password);
                  }}
                  noValidate
                >
                  <VStack gap={4}>
                    {error &&
                    !(!email.trim() || (authMode === 'supabase' && !password.trim())) ? (
                      <Banner
                        status="error"
                        role="alert"
                        title={error}
                        isDismissable
                        dismissLabel="Cerrar aviso"
                        onDismiss={() => setError(null)}
                      />
                    ) : null}

                    <TextInput
                      ref={emailInputRef}
                      label="Correo"
                      type="email"
                      size="lg"
                      value={email}
                      onChange={(nextValue) => {
                        setEmail(nextValue);
                        if (error) setError(null);
                      }}
                      autoComplete="email"
                      autoCapitalize="none"
                      hasAutoCorrect={false}
                      hasSpellCheck={false}
                      isDisabled={isFormDisabled}
                      status={
                        error && !email.trim()
                          ? { type: 'error', message: error }
                          : undefined
                      }
                      isRequired
                    />

                    {authMode === 'supabase' ? (
                      <VStack gap={1.5}>
                        <TextInput
                          ref={passwordInputRef}
                          label="Contraseña"
                          type={showPassword ? 'text' : 'password'}
                          size="lg"
                          value={password}
                          onChange={(nextValue) => {
                            setPassword(nextValue);
                            if (error) setError(null);
                          }}
                          autoComplete="current-password"
                          autoCapitalize="none"
                          hasAutoCorrect={false}
                          hasSpellCheck={false}
                          isDisabled={isFormDisabled}
                          status={
                            error && email.trim().length > 0 && !password.trim()
                              ? { type: 'error', message: error }
                              : undefined
                          }
                          isRequired
                        />
                        <HStack justify="end">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="fx-press"
                            icon={
                              showPassword ? (
                                <EyeOff size={15} aria-hidden="true" />
                              ) : (
                                <Eye size={15} aria-hidden="true" />
                              )
                            }
                            label={showPassword ? 'Ocultar' : 'Mostrar'}
                            aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                            aria-pressed={showPassword}
                            onClick={() => setShowPassword((prev) => !prev)}
                          />
                        </HStack>
                      </VStack>
                    ) : null}

                    <Button
                      type="submit"
                      label="Entrar"
                      variant="primary"
                      size="lg"
                      width="100%"
                      className="fx-press"
                      isLoading={loadingEmail !== null && loadingEmail === email.trim()}
                      isDisabled={isFormDisabled}
                    />
                  </VStack>
                </form>

                {loadingSession ? (
                  <VStack gap={3} aria-hidden="true">
                    <Divider />
                    <VStack className="ad-surface" gap={2} padding={3}>
                      <SkeletonBlock width="100%" height="3.5rem" radius={2} index={0} />
                      <SkeletonBlock width="100%" height="3.5rem" radius={2} index={1} />
                    </VStack>
                  </VStack>
                ) : demoUsers.length > 0 ? (
                  <VStack gap={3}>
                    <Divider label="Cuentas de prueba" />
                    <VStack gap={2}>
                      {demoUsers.map((u) => {
                        const meta = ROLE_META[u.role];
                        const displayName = cleanDisplayName(u.fullName);
                        const isSigning = loadingEmail === u.email;
                        return (
                          <button
                            key={u.id}
                            type="button"
                            className="ad-demo-user-btn fx-press"
                            disabled={Boolean(loadingEmail)}
                            onClick={() => void signIn(u.email)}
                          >
                            <HStack
                              gap={3}
                              align="center"
                              justify="between"
                              width="100%"
                              style={{ flexWrap: 'nowrap' }}
                            >
                              <HStack
                                gap={3}
                                align="center"
                                className="rb-grow"
                                style={{ flexWrap: 'nowrap' }}
                              >
                                <Avatar
                                  name={displayName}
                                  size="sm"
                                  tooltip={false}
                                  aria-hidden="true"
                                  style={{ flexShrink: 0 }}
                                />
                                <VStack gap={0.5} className="rb-grow">
                                  <HStack gap={1.5} align="center" wrap="wrap">
                                    <Text weight="semibold" size="sm">
                                      {displayName}
                                    </Text>
                                    <StatusTag label={meta.label} tone={meta.tone} size="sm" />
                                  </HStack>
                                  <Text type="supporting" color="secondary" maxLines={1}>
                                    {isSigning ? 'Verificando…' : meta.hint}
                                  </Text>
                                </VStack>
                              </HStack>
                              <ArrowRight size={15} aria-hidden="true" />
                            </HStack>
                          </button>
                        );
                      })}
                    </VStack>
                  </VStack>
                ) : null}
              </>
            )}
          </VStack>

          <HStack justify="start" align="center" gap={2} className="ad-login-foot">
            <NextLink href="/" className="ad-foot-link">
              <ArrowLeft size={14} aria-hidden="true" />
              <Text color="inherit" size="sm">
                Volver a la página
              </Text>
            </NextLink>
          </HStack>
        </VStack>
      </VStack>
    </VStack>
  );
}
