'use client';

import { BrandIcon } from '@/components/brand/BrandIcon';
import type React from 'react';
import { useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Link } from '@astryxdesign/core/Link';
import { List, ListItem } from '@astryxdesign/core/List';
import { Switch } from '@astryxdesign/core/Switch';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  BadgeCheck,
  LogOut,
  PackageCheck,
  PencilLine,
  RefreshCw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import type { AvailableSlot } from '@/lib/availability/engine';
import type { ClientPortalProfile, RedeemableClientPackageSummary } from '@/lib/contracts';
import { formatDateShortInTimezone, formatTimeInTimezone } from '@/lib/format';
import type { PublicServiceDTO, PublicSettingsDTO } from '@/lib/public-dto';
import type { ServiceAddon } from '@/lib/types';
import type { ActiveBookingSummary, AppliedCouponState } from './bookingApi';
import { ClientExtraDetailsBox } from './ClientExtraDetailsBox';
import type { ClientSignInIntent } from './ClientSignInDialog';
import { CouponRedeemBox } from './CouponRedeemBox';
import { DepositCard } from './DepositCard';
import { DesignDetailsSection } from './DesignStep';
import {
  formatMxPhoneDisplay,
  hasClientFieldErrors,
  hasConfiguredDeposit,
  isValidMxPhone,
  prefersReducedMotion,
  validateClientBookingFields,
  type ClientFieldErrors,
} from './bookingHelpers';
import { isPhoneMatchingSession } from './clientAccountHelpers';

export interface ClientAccountBinding {
  isEnabled: boolean;
  profile: ClientPortalProfile | null;
  isSigningOut: boolean;
  onOpenSignIn: (intent: ClientSignInIntent, phone: string) => void;
  onSignOut: () => void;
}

export interface ClientConfirmStepProps {
  todayKey: string;
  account: ClientAccountBinding;
  formId: string;
  settings: PublicSettingsDTO;
  selectedService: PublicServiceDTO | undefined;
  selectedExtraServices: PublicServiceDTO[];
  activeSelectedAddons: ServiceAddon[];
  selectedSlot: AvailableSlot | null;
  artistName: string | null;
  allowInspo: boolean;
  clientNotes: string;
  inspoFile: File | null;
  inspoDataUrl: string | null;
  timeFormat: '12h' | '24h';
  totalDurationMinutes: number;
  subtotalCents: number;
  totalPriceCents: number;
  depositAmountCents: number;
  couponInput: string;
  appliedCoupon: AppliedCouponState | null;
  couponError: string | null;
  couponLoading: boolean;
  eligiblePackages: RedeemableClientPackageSummary[];
  redeemClientPackageId: string | null;
  showTurnstile?: boolean;
  turnstileContainerRef?: React.RefObject<HTMLElement | null>;
  clientName: string;
  clientPhone: string;
  clientInstagram: string;
  clientEmail: string;
  clientBirthday: string;
  privacyConsentAccepted: boolean;
  marketingOptIn: boolean;
  privacyConsentError: string | null;
  fieldErrors: ClientFieldErrors;
  formError: string | null;
  formErrorCode: string | null;
  activeBookings: ActiveBookingSummary[];
  isSubmitting: boolean;
  onChangeSchedule?: (() => void) | null;
  onChangeCouponInput: (value: string) => void;
  onApplyCoupon: () => void;
  onRemoveCoupon: () => void;
  onChangeRedeemClientPackageId: (packageId: string | null) => void;
  onChangeClientName: (value: string) => void;
  onChangeClientPhone: (value: string) => void;
  onChangeClientInstagram: (value: string) => void;
  onChangeClientEmail: (value: string) => void;
  onChangeClientBirthday: (value: string) => void;
  onChangeClientNotes: (value: string) => void;
  onChangeInspoFile: (file: File | null, dataUrl: string | null) => void;
  onChangePrivacyConsent: (accepted: boolean) => void;
  onChangeMarketingOptIn: (optedIn: boolean) => void;
  onSubmit: (e: React.FormEvent) => void;
}

type BlurTrackedField = 'name' | 'phone' | 'email' | 'birthday';

const BLUR_FIELD_NAME_MAP: Record<string, BlurTrackedField> = {
  clientName: 'name',
  clientPhone: 'phone',
  clientEmail: 'email',
  clientBirthday: 'birthday',
};

function resolveErrorTitle(code: string | null): string {
  if (code === 'MAX_ACTIVE_BOOKINGS') return 'Límite de citas activas alcanzado';
  if (code === 'PRIVACY_CONSENT_REQUIRED') return 'Confirma el Aviso de Privacidad';
  return 'No pudimos registrar la cita';
}

function focusFieldSmoothly(
  primary: HTMLInputElement | null,
  form: HTMLFormElement,
  fallbackSelector: string,
): void {
  const target = primary ?? form.querySelector<HTMLElement>(fallbackSelector);
  if (!target) return;
  target.scrollIntoView({
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    block: 'center',
  });
  target.focus({ preventScroll: true });
}

export function ClientConfirmStep(props: ClientConfirmStepProps) {
  const nameInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const privacyCheckboxRef = useRef<HTMLInputElement>(null);
  const [blurredFields, setBlurredFields] = useState<
    Partial<Record<BlurTrackedField, boolean>>
  >({});

  const showDepositCard =
    !props.redeemClientPackageId && hasConfiguredDeposit(props.settings, props.depositAmountCents);
  const timezone = props.settings.timezone || 'America/Mexico_City';
  const liveFieldErrors = validateClientBookingFields(
    {
      name: props.clientName,
      phone: props.clientPhone,
      email: props.clientEmail,
      birthday: props.clientBirthday,
    },
    props.todayKey,
  );
  const effectiveErrors: ClientFieldErrors = {
    name: props.fieldErrors.name ?? (blurredFields.name ? liveFieldErrors.name : null),
    phone: props.fieldErrors.phone ?? (blurredFields.phone ? liveFieldErrors.phone : null),
    email: props.fieldErrors.email ?? (blurredFields.email ? liveFieldErrors.email : null),
    birthday:
      props.fieldErrors.birthday ??
      (blurredFields.birthday ? liveFieldErrors.birthday : null),
  };
  const showFormBanner =
    Boolean(props.formError) &&
    props.formErrorCode !== 'PRIVACY_CONSENT_REQUIRED' &&
    !effectiveErrors.name &&
    !effectiveErrors.phone;

  const todayKey = props.todayKey;
  const contactInput = {
    name: props.clientName,
    phone: props.clientPhone,
    email: props.clientEmail,
    birthday: props.clientBirthday,
  };
  const handleFormBlurCapture = (e: React.FocusEvent<HTMLFormElement>) => {
    if (!(e.target instanceof HTMLInputElement)) return;
    const fieldKey = BLUR_FIELD_NAME_MAP[e.target.name];
    if (!fieldKey) return;
    const hasContent = e.target.value.trim().length > 0;
    setBlurredFields((prev) =>
      prev[fieldKey] === hasContent ? prev : { ...prev, [fieldKey]: hasContent },
    );
  };
  const resetBlurIfEmpty = (fieldKey: BlurTrackedField, value: string) => {
    if (value.trim().length === 0 && blurredFields[fieldKey]) {
      setBlurredFields((prev) => ({ ...prev, [fieldKey]: false }));
    }
  };
  const profile = props.account.profile;
  const phoneMatchesSession = profile
    ? isPhoneMatchingSession(props.clientPhone, profile.phoneE164)
    : true;
  const hasPhoneMismatch =
    Boolean(profile) && isValidMxPhone(props.clientPhone) && !phoneMatchesSession;
  const hasContactErrors = hasClientFieldErrors(
    validateClientBookingFields(contactInput, todayKey),
  );
  const profileSessionKey = profile
    ? `${profile.phoneE164}:${profile.isRegistered ? '1' : '0'}`
    : null;
  const defaultEditing =
    !profile || !profile.isRegistered || !phoneMatchesSession || hasContactErrors;
  const [detailsView, setDetailsView] = useState<{
    sessionKey: string | null;
    isEditing: boolean;
  }>(() => ({
    sessionKey: profileSessionKey,
    isEditing: defaultEditing,
  }));
  if (detailsView.sessionKey !== profileSessionKey) {
    setDetailsView({
      sessionKey: profileSessionKey,
      isEditing: defaultEditing,
    });
  }
  const showCompactSummary = Boolean(profile) && phoneMatchesSession && !detailsView.isEditing;
  const displayName = props.clientName.trim() || profile?.fullName.trim() || '';
  const displaySessionPhone = profile ? formatMxPhoneDisplay(profile.phoneE164) : '';
  const savedDetailsLine = [
    props.clientEmail.trim(),
    props.clientInstagram.trim(),
    props.clientBirthday.trim() ? `Cumple ${props.clientBirthday.trim()}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const recapDate = props.selectedSlot ? new Date(props.selectedSlot.startAt) : null;
  const recapMonth = recapDate
    ? new Intl.DateTimeFormat('es-MX', { month: 'short', timeZone: timezone })
        .format(recapDate)
        .replace('.', '')
    : '';
  const recapDay = recapDate
    ? new Intl.DateTimeFormat('es-MX', { day: 'numeric', timeZone: timezone }).format(recapDate)
    : '';
  const recapWeekday = recapDate
    ? new Intl.DateTimeFormat('es-MX', { weekday: 'long', timeZone: timezone }).format(recapDate)
    : '';

  const handleFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    if (hasPhoneMismatch) {
      e.preventDefault();
      focusFieldSmoothly(phoneInputRef.current, e.currentTarget, 'input[name="clientPhone"]');
      return;
    }
    const errors = validateClientBookingFields(contactInput, todayKey);
    if (errors.name) {
      focusFieldSmoothly(nameInputRef.current, e.currentTarget, 'input[name="clientName"]');
    } else if (errors.phone) {
      focusFieldSmoothly(phoneInputRef.current, e.currentTarget, 'input[name="clientPhone"]');
    } else if (errors.email) {
      focusFieldSmoothly(null, e.currentTarget, 'input[name="clientEmail"]');
    } else if (errors.birthday) {
      focusFieldSmoothly(null, e.currentTarget, 'input[name="clientBirthday"]');
    } else if (!props.privacyConsentAccepted) {
      focusFieldSmoothly(
        privacyCheckboxRef.current,
        e.currentTarget,
        'input[name="privacyConsentAccepted"]',
      );
    }
    props.onSubmit(e);
  };

  return (
    <form
      id={props.formId}
      onSubmit={handleFormSubmit}
      onBlurCapture={handleFormBlurCapture}
      noValidate
    >
      <VStack
        gap={4}
        className="fx-step-in fx-busy rb-step-section rb-details-step"
        data-busy={props.isSubmitting ? 'true' : 'false'}
        aria-busy={props.isSubmitting ? 'true' : 'false'}
      >
        <VStack gap={0.5} className="rb-step-head">
          <Heading level={2} className="lk-serif rb-h2">
            Tus datos y apartar
          </Heading>
          <Text color="secondary" className="rb-step-sub">
            Confirma tus datos y acepta el aviso de privacidad.
          </Text>
        </VStack>

        {props.selectedSlot ? (
          <HStack gap={3} align="center" className="rb-details-recap rb-m fx-fade-up">
            <VStack className="rb-details-recap-date" align="center" justify="center" gap={0}>
              <Text type="supporting" color="inherit" className="rb-details-recap-month">
                {recapMonth}
              </Text>
              <Text weight="semibold" color="inherit" className="rb-details-recap-day" hasTabularNumbers>
                {recapDay}
              </Text>
            </VStack>
            <VStack gap={0.5} className="rb-grow">
              <Text weight="semibold" maxLines={1}>
                {props.selectedService?.name ?? 'Tu cita'}
                {props.selectedExtraServices.length > 0
                  ? ` + ${props.selectedExtraServices.length}`
                  : ''}
              </Text>
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {recapWeekday} ·{' '}
                {formatTimeInTimezone(
                  props.selectedSlot.startAt,
                  timezone,
                  props.timeFormat === '24h',
                )}
                {props.selectedSlot.staffName
                  ? ` · Te atiende ${props.selectedSlot.staffName}`
                  : ''}
              </Text>
            </VStack>
            {props.onChangeSchedule ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                label="Cambiar"
                className="rb-details-recap-cta"
                isDisabled={props.isSubmitting}
                onClick={props.onChangeSchedule}
              />
            ) : (
              <BrandIcon name="calendario" size={1.625} className="rb-details-recap-icon" />
            )}
          </HStack>
        ) : null}

        {showFormBanner ? (
          <VStack gap={2} className="fx-fade-up">
            <Banner
              status="error"
              role="alert"
              title={resolveErrorTitle(props.formErrorCode)}
              description={props.formError ?? ''}
              icon={<ShieldAlert size={18} aria-hidden="true" />}
            />
            {props.formErrorCode === 'MAX_ACTIVE_BOOKINGS' &&
            props.activeBookings.length === 0 ? (
              <HStack gap={2} wrap="wrap">
                {props.account.isEnabled ? (
                  <Button
                    type="button"
                    variant="primary"
                    size="md"
                    label="Verificar mi WhatsApp"
                    onClick={() => props.account.onOpenSignIn('signin', props.clientPhone)}
                  />
                ) : null}
                <Button
                  variant="secondary"
                  size="md"
                  label="Ir a Mis citas"
                  href="/mis-citas"
                />
              </HStack>
            ) : null}
          </VStack>
        ) : null}

        {props.activeBookings.length > 0 ? (
          <SurfaceCard
            tone="subtle"
            padded
            headingLevel={3}
            title="Tus citas activas"
            subtitle="Ya tienes el máximo de citas activas. Si quieres, mueve alguna de estas a otro día:"
            className="rb-note fx-fade-up"
          >
            <List hasDividers density="balanced">
              {props.activeBookings.map((item) => (
                <ListItem
                  key={item.bookingCode}
                  label={`${item.serviceName} · ${item.bookingCode}`}
                  description={
                    <Text type="supporting" color="secondary" hasTabularNumbers>
                      {formatDateShortInTimezone(item.startAt, timezone)} ·{' '}
                      {formatTimeInTimezone(item.startAt, timezone, props.timeFormat === '24h')} ·{' '}
                      {item.staffName}
                    </Text>
                  }
                  endContent={
                    <Button
                      label="Reprogramar"
                      variant="primary"
                      size="md"
                      icon={<RefreshCw size={14} aria-hidden="true" />}
                      href={`${item.manageUrl}?action=reschedule`}
                    />
                  }
                />
              ))}
            </List>
          </SurfaceCard>
        ) : null}

        {profile ? (
          <VStack gap={3} className="rb-account-card fx-fade-up">
            <HStack gap={3} align="center">
              <VStack className="rb-account-avatar" align="center" justify="center" aria-hidden="true">
                {displayName ? (
                  <Text weight="semibold" color="inherit">
                    {displayName.charAt(0).toUpperCase()}
                  </Text>
                ) : (
                  <UserCheck size={20} aria-hidden="true" />
                )}
              </VStack>
              <VStack gap={0.5} className="rb-grow">
                <Heading level={3} className="rb-account-name">
                  {displayName ? `Hola, ${displayName.split(/\s+/)[0]}` : 'WhatsApp verificado'}
                </Heading>
                <HStack gap={1.5} align="center" wrap="wrap">
                  <BadgeCheck size={14} aria-hidden="true" className="rb-account-check" />
                  <Text type="supporting" color="secondary" hasTabularNumbers>
                    {displaySessionPhone}
                  </Text>
                </HStack>
              </VStack>
            </HStack>
            {!profile.isRegistered || (showCompactSummary && savedDetailsLine) ? (
              <Text type="supporting" color="secondary" textWrap="pretty">
                {!profile.isRegistered
                  ? 'Al terminar esta cita guardamos tus datos para la próxima.'
                  : savedDetailsLine}
              </Text>
            ) : null}
            <HStack gap={2} wrap="wrap" className="rb-account-actions">
              {showCompactSummary ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  label="Editar mis datos"
                  icon={<PencilLine size={14} aria-hidden="true" />}
                  isDisabled={props.isSubmitting}
                  onClick={() => setDetailsView((prev) => ({ ...prev, isEditing: true }))}
                />
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                label="Salir"
                icon={<LogOut size={14} aria-hidden="true" />}
                isLoading={props.account.isSigningOut}
                isDisabled={props.isSubmitting}
                onClick={props.account.onSignOut}
              />
            </HStack>
          </VStack>
        ) : null}

        {hasPhoneMismatch ? (
          <Banner
            status="warning"
            role="alert"
            title="Ese WhatsApp no es el de tu sesión"
            description="Verifica el número nuevo o toca «Salir» para seguir sin cuenta."
            endContent={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                label="Verificar número"
                onClick={() => props.account.onOpenSignIn('signin', props.clientPhone)}
              />
            }
          />
        ) : null}

        {!showCompactSummary ? (
          <VStack as="fieldset" gap={3} className="rb-fieldset rb-details-card fx-fade-up">
            <legend className="rb-sr-only">Tus datos</legend>
            {!profile && props.account.isEnabled ? (
              <HStack align="center" className="rb-returning-row">
                <button
                  type="button"
                  className="rb-returning-trigger fx-press"
                  disabled={props.isSubmitting}
                  onClick={() => props.account.onOpenSignIn('signin', props.clientPhone)}
                >
                  <BrandIcon name="whatsapp" size={1.125} />
                  <Text color="inherit" weight="semibold" size="sm">
                    ¿Ya viniste? Llena tus datos con WhatsApp
                  </Text>
                </button>
              </HStack>
            ) : null}
            <VStack className="rb-details-fields">
              <TextInput
                ref={nameInputRef}
                htmlName="clientName"
                label="Nombre completo"
                placeholder="Nombre y apellido"
                autoComplete="name"
                autoCapitalize="words"
                hasAutoCorrect={false}
                hasSpellCheck={false}
                enterKeyHint="next"
                size="lg"
                startIcon={<BrandIcon name="iniciar-sesion" size={1.375} />}
                value={props.clientName}
                onChange={(value) => {
                  resetBlurIfEmpty('name', value);
                  props.onChangeClientName(value);
                }}
                isDisabled={props.isSubmitting}
                isRequired
                status={
                  effectiveErrors.name
                    ? { type: 'error', message: effectiveErrors.name }
                    : undefined
                }
                statusVariant="detached"
              />
              <TextInput
                ref={phoneInputRef}
                htmlName="clientPhone"
                label="Tu WhatsApp"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                hasAutoCorrect={false}
                hasSpellCheck={false}
                enterKeyHint="done"
                size="lg"
                placeholder="10 dígitos"
                startIcon={<Text weight="semibold">+52</Text>}
                value={props.clientPhone}
                onChange={(value) => {
                  resetBlurIfEmpty('phone', value);
                  props.onChangeClientPhone(value);
                }}
                isDisabled={props.isSubmitting}
                isRequired
                status={
                  effectiveErrors.phone
                    ? { type: 'error', message: effectiveErrors.phone }
                    : undefined
                }
                statusVariant="detached"
              />
            </VStack>
          </VStack>
        ) : null}

        <VStack className="rb-details-optionals" data-single={showCompactSummary ? 'true' : undefined}>
          {!showCompactSummary ? (
            <ClientExtraDetailsBox
              clientInstagram={props.clientInstagram}
              clientEmail={props.clientEmail}
              clientBirthday={props.clientBirthday}
              emailError={effectiveErrors.email}
              birthdayError={effectiveErrors.birthday}
              isDisabled={props.isSubmitting}
              onChangeClientInstagram={props.onChangeClientInstagram}
              onChangeClientEmail={(value) => {
                resetBlurIfEmpty('email', value);
                props.onChangeClientEmail(value);
              }}
              onChangeClientBirthday={(value) => {
                resetBlurIfEmpty('birthday', value);
                props.onChangeClientBirthday(value);
              }}
            />
          ) : null}

          <DesignDetailsSection
            artistName={props.artistName}
            clientNotes={props.clientNotes}
            allowInspo={props.allowInspo}
            inspoFile={props.inspoFile}
            inspoDataUrl={props.inspoDataUrl}
            isDisabled={props.isSubmitting}
            onChangeClientNotes={props.onChangeClientNotes}
            onChangeInspoFile={props.onChangeInspoFile}
          />
        </VStack>

        <VStack className="rb-details-bottom">
          <VStack gap={2} id="rb-privacy-consent" className="rb-details-consent">
            <CheckboxInput
              ref={privacyCheckboxRef}
              htmlName="privacyConsentAccepted"
              label="Acepto el Aviso de Privacidad"
              description="Usamos tus datos solo para tu cita, tus recordatorios y tu anticipo."
              value={props.privacyConsentAccepted}
              onChange={props.onChangePrivacyConsent}
              isDisabled={props.isSubmitting}
              isRequired
              status={
                props.privacyConsentError
                  ? { type: 'error', message: props.privacyConsentError }
                  : undefined
              }
            />
            <Link
              href="/aviso-de-privacidad"
              target="_blank"
              rel="noopener noreferrer"
              isExternalLink
              type="supporting"
            >
              Leer el Aviso de Privacidad
            </Link>
            <CheckboxInput
              htmlName="marketingOptIn"
              label="Avísame de mi retoque y en mi cumpleaños"
              value={props.marketingOptIn}
              onChange={props.onChangeMarketingOptIn}
              isDisabled={props.isSubmitting}
              isOptional
            />
            <Text type="supporting" color="secondary" className="rb-details-policy">
              {props.settings.cancellationPolicyText}
            </Text>
          </VStack>

          <VStack gap={3} className="rb-details-payment">
            {props.eligiblePackages.length > 0 ? (
              <SurfaceCard
                tone="accent"
                padded
                headingLevel={3}
                title="Tu paquete prepagado"
                subtitle="Úsalo para cubrir tu servicio base y apartar sin anticipo"
                icon={<PackageCheck size={16} aria-hidden="true" />}
              >
                <VStack gap={2}>
                  {props.eligiblePackages.map((pkg) => {
                    const isSelected = props.redeemClientPackageId === pkg.id;
                    const expiryText = pkg.expiresAt
                      ? ` · Vence ${formatDateShortInTimezone(pkg.expiresAt, timezone)}`
                      : '';
                    const sessionsLabel =
                      pkg.remainingSessions === 1
                        ? '1 sesión disponible'
                        : `${pkg.remainingSessions} sesiones disponibles`;
                    return (
                      <Switch
                        key={pkg.id}
                        label={`Usar 1 sesión de ${pkg.packageName}`}
                        description={`Tienes ${sessionsLabel}${expiryText}.`}
                        value={isSelected}
                        isDisabled={props.isSubmitting}
                        onChange={(checked) =>
                          props.onChangeRedeemClientPackageId(checked ? pkg.id : null)
                        }
                      />
                    );
                  })}
                </VStack>
              </SurfaceCard>
            ) : null}

            {showDepositCard ? (
              <DepositCard
                settings={props.settings}
                depositAmountCents={props.depositAmountCents}
              />
            ) : null}

            {!props.redeemClientPackageId ? (
              <CouponRedeemBox
                currency={props.settings.currency}
                couponInput={props.couponInput}
                appliedCoupon={props.appliedCoupon}
                couponError={props.couponError}
                couponLoading={props.couponLoading}
                isDisabled={props.isSubmitting}
                onChangeCouponInput={props.onChangeCouponInput}
                onApplyCoupon={props.onApplyCoupon}
                onRemoveCoupon={props.onRemoveCoupon}
              />
            ) : null}

            {props.showTurnstile && props.turnstileContainerRef ? (
              <VStack ref={props.turnstileContainerRef} align="center" />
            ) : null}
          </VStack>
        </VStack>
      </VStack>
    </form>
  );
}
