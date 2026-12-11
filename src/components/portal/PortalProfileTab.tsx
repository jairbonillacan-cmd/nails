'use client';

import type React from 'react';
import { useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { User } from 'lucide-react';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import type { ClientPortalProfile } from '@/lib/contracts';
import { formatPhoneDisplay, getDateKeyInTimezone } from '@/lib/format';
import type { ClientPortalProfileUpdateInput } from '@/lib/hooks/useClientPortalProfile';
import {
  birthdayInputToIso,
  formatBirthdayInput,
  isAcceptableClientEmail,
  normalizeInstagramHandle,
} from '../booking/bookingHelpers';

interface PortalProfileTabProps {
  panelId?: string;
  phoneE164: string;
  fallbackClientName: string;
  timezone: string;
  profile: ClientPortalProfile | null;
  isLoading: boolean;
  loadError: string | null;
  isSaving: boolean;
  saveError: string | null;
  saveSuccess: string | null;
  onRetryLoad: () => void;
  onSave: (input: ClientPortalProfileUpdateInput) => Promise<ClientPortalProfile | null>;
  onDismissFeedback: () => void;
}

interface PortalProfileFormProps {
  initialProfile: ClientPortalProfile;
  fallbackClientName: string;
  timezone: string;
  isSaving: boolean;
  saveError: string | null;
  saveSuccess: string | null;
  onSave: (input: ClientPortalProfileUpdateInput) => Promise<ClientPortalProfile | null>;
  onDismissFeedback: () => void;
}

interface ProfileFieldErrors {
  fullName: string | null;
  email: string | null;
  birthday: string | null;
}

function PortalProfileForm({
  initialProfile,
  fallbackClientName,
  timezone,
  isSaving,
  saveError,
  saveSuccess,
  onSave,
  onDismissFeedback,
}: PortalProfileFormProps) {
  const [fullName, setFullName] = useState(
    initialProfile.fullName.trim() || fallbackClientName.trim(),
  );
  const [email, setEmail] = useState(initialProfile.email ?? '');
  const [instagramHandle, setInstagramHandle] = useState(initialProfile.instagramHandle ?? '');
  const [birthday, setBirthday] = useState(
    initialProfile.birthday ? formatBirthdayInput(initialProfile.birthday) : '',
  );
  const [marketingOptIn, setMarketingOptIn] = useState(Boolean(initialProfile.marketingOptIn));
  const fullNameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const birthdayRef = useRef<HTMLInputElement>(null);

  const [fieldErrors, setFieldErrors] = useState<ProfileFieldErrors>({
    fullName: null,
    email: null,
    birthday: null,
  });

  const validateField = (field: keyof ProfileFieldErrors, rawValue: string): string | null => {
    const trimmed = rawValue.trim();
    if (field === 'fullName') {
      if (trimmed.length < 2) return 'Escribe tu nombre completo (mínimo 2 caracteres).';
      if (trimmed.split(/\s+/).filter(Boolean).length < 2) {
        return 'Escribe nombre y apellido (al menos dos palabras).';
      }
      if (trimmed.length > 120) return 'Tu nombre debe tener máximo 120 caracteres.';
      return null;
    }
    if (field === 'email') {
      return isAcceptableClientEmail(trimmed) ? null : 'Revisa tu correo, parece incompleto.';
    }
    const todayKey = getDateKeyInTimezone(new Date(), timezone);
    const birthdayIso = trimmed ? birthdayInputToIso(trimmed, todayKey) : null;
    return !trimmed || birthdayIso
      ? null
      : 'Escribe tu cumpleaños como día/mes/año, por ejemplo 15/08/1997.';
  };

  const handleFieldBlur = (e: React.FocusEvent<HTMLFormElement>) => {
    const target = e.target;
    if (!(target instanceof HTMLInputElement)) return;
    const fieldName = target.name;
    const mappedField: keyof ProfileFieldErrors | null =
      fieldName === 'portalFullName'
        ? 'fullName'
        : fieldName === 'portalEmail'
          ? 'email'
          : fieldName === 'portalBirthday'
            ? 'birthday'
            : null;
    if (!mappedField) return;
    if (!target.value.trim() && mappedField !== 'fullName') {
      setFieldErrors((prev) => ({ ...prev, [mappedField]: null }));
      return;
    }
    const nextMessage = validateField(mappedField, target.value);
    setFieldErrors((prev) => ({ ...prev, [mappedField]: nextMessage }));
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isSaving) return;
    onDismissFeedback();

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();
    const trimmedInstagram = instagramHandle.trim();
    const trimmedBirthday = birthday.trim();
    const todayKey = getDateKeyInTimezone(new Date(), timezone);
    const birthdayIso = trimmedBirthday ? birthdayInputToIso(trimmedBirthday, todayKey) : null;

    const nextErrors: ProfileFieldErrors = {
      fullName: validateField('fullName', fullName),
      email: validateField('email', email),
      birthday: validateField('birthday', birthday),
    };

    setFieldErrors(nextErrors);
    if (nextErrors.fullName) {
      fullNameRef.current?.focus();
      return;
    }
    if (nextErrors.email) {
      emailRef.current?.focus();
      return;
    }
    if (nextErrors.birthday) {
      birthdayRef.current?.focus();
      return;
    }

    const normalizedInstagram = trimmedInstagram
      ? normalizeInstagramHandle(trimmedInstagram, '').slice(0, 120)
      : null;

    const updated = await onSave({
      fullName: trimmedName,
      email: trimmedEmail || null,
      instagramHandle: normalizedInstagram,
      birthday: birthdayIso,
      ...(initialProfile.isRegistered ? { marketingOptIn } : {}),
    });

    if (updated) {
      setMarketingOptIn(Boolean(updated.marketingOptIn));
      setFullName(updated.fullName);
      setEmail(updated.email ?? '');
      setInstagramHandle(updated.instagramHandle ?? '');
      setBirthday(updated.birthday ? formatBirthdayInput(updated.birthday) : '');
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} onBlurCapture={handleFieldBlur} noValidate>
      <VStack
        gap={3}
        className="fx-busy"
        data-busy={isSaving ? 'true' : 'false'}
        aria-busy={isSaving}
      >
        {saveSuccess ? (
          <Banner
            status="success"
            role="status"
            title={saveSuccess}
            isDismissable
            dismissLabel="Cerrar aviso"
            onDismiss={onDismissFeedback}
          />
        ) : null}

        {saveError ? (
          <Banner
            status="error"
            role="alert"
            title="No pudimos guardar tus datos"
            description={saveError}
            isDismissable
            dismissLabel="Cerrar aviso"
            onDismiss={onDismissFeedback}
          />
        ) : null}

        <VStack className="pt-profile-grid">
          <TextInput
            htmlName="portalPhone"
            label="Tu WhatsApp verificado"
            type="tel"
            size="md"
            value={formatPhoneDisplay(initialProfile.phoneE164)}
            onChange={() => undefined}
            startIcon={<Text weight="semibold">+52</Text>}
            isDisabled
            description="Es el número vinculado a tus citas, sellos y paquetes."
          />

          <TextInput
            ref={fullNameRef}
            htmlName="portalFullName"
            label="Nombre completo"
            placeholder="Ej. Sofía Ramírez"
            autoComplete="name"
            autoCapitalize="words"
            hasAutoCorrect={false}
            hasSpellCheck={false}
            size="md"
            value={fullName}
            onChange={(val) => {
              setFullName(val);
              if (fieldErrors.fullName) setFieldErrors((prev) => ({ ...prev, fullName: null }));
              if (saveSuccess || saveError) onDismissFeedback();
            }}
            status={fieldErrors.fullName ? { type: 'error', message: fieldErrors.fullName } : undefined}
            isDisabled={isSaving}
            isRequired
          />

          <TextInput
            ref={emailRef}
            htmlName="portalEmail"
            label="Correo electrónico"
            type="email"
            autoComplete="email"
            hasAutoCorrect={false}
            hasSpellCheck={false}
            placeholder="sofia@ejemplo.com"
            size="md"
            value={email}
            onChange={(val) => {
              setEmail(val);
              if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: null }));
              if (saveSuccess || saveError) onDismissFeedback();
            }}
            status={fieldErrors.email ? { type: 'error', message: fieldErrors.email } : undefined}
            isDisabled={isSaving}
            isOptional
            description="Te sirve para recibir confirmaciones y recordatorios de respaldo."
          />

          <TextInput
            htmlName="portalInstagram"
            label="Instagram"
            placeholder="@tuusuario"
            autoComplete="off"
            hasAutoCorrect={false}
            hasSpellCheck={false}
            size="md"
            value={instagramHandle}
            onChange={(val) => {
              setInstagramHandle(val);
              if (saveSuccess || saveError) onDismissFeedback();
            }}
            isDisabled={isSaving}
            isOptional
            description="Así te ubicamos más rápido cuando nos compartes tu diseño de inspiración."
          />

          <TextInput
            ref={birthdayRef}
            htmlName="portalBirthday"
            label="Cumpleaños"
            inputMode="numeric"
            autoComplete="bday"
            hasAutoCorrect={false}
            hasSpellCheck={false}
            placeholder="DD/MM/AAAA"
            size="md"
            value={birthday}
            onChange={(val) => {
              setBirthday(formatBirthdayInput(val));
              if (fieldErrors.birthday) setFieldErrors((prev) => ({ ...prev, birthday: null }));
              if (saveSuccess || saveError) onDismissFeedback();
            }}
            status={fieldErrors.birthday ? { type: 'error', message: fieldErrors.birthday } : undefined}
            isDisabled={isSaving}
            isOptional
            description="Formato día/mes/año, por ejemplo 15/08/1997."
          />

          {initialProfile.isRegistered ? (
            <VStack justify="center">
              <CheckboxInput
                htmlName="portalMarketingOptIn"
                label="Avísame de mi retoque, promociones y en mi cumpleaños"
                description="Puedes quitarlo cuando quieras. Los avisos de tus citas te siguen llegando."
                value={marketingOptIn}
                onChange={(next) => {
                  setMarketingOptIn(next);
                  if (saveSuccess || saveError) onDismissFeedback();
                }}
                isDisabled={isSaving}
                isOptional
              />
            </VStack>
          ) : null}
        </VStack>

        <HStack justify="end" className="pt-profile-submit">
          <Button
            type="submit"
            label={isSaving ? 'Guardando…' : 'Guardar cambios'}
            variant="primary"
            size="md"
            className="fx-press pt-profile-save-btn"
            isLoading={isSaving}
            isDisabled={isSaving}
          />
        </HStack>
      </VStack>
    </form>
  );
}

export function PortalProfileTab({
  panelId,
  phoneE164,
  fallbackClientName,
  timezone,
  profile,
  isLoading,
  loadError,
  isSaving,
  saveError,
  saveSuccess,
  onRetryLoad,
  onSave,
  onDismissFeedback,
}: PortalProfileTabProps) {
  return (
    <VStack id={panelId} role="tabpanel" className="pt-tab-panel" aria-label="Mis datos">
      <SurfaceCard
        id="pt-profile-title"
        headingLevel={2}
        title="Mis datos"
        subtitle="Mantén actualizada tu información para agilizar tus próximas reservas."
        icon={<User size={18} aria-hidden="true" className="lk-cereza-text" />}
        padded
        className="pt-card fx-fade-up"
      >
        {isLoading && !profile ? (
          <VStack gap={3} aria-busy="true">
            <Text type="supporting" color="secondary" role="status" aria-live="polite">
              Cargando tus datos...
            </Text>
            <SkeletonBlock width="100%" height="3.25rem" radius={2} index={0} />
            <SkeletonBlock width="100%" height="3.25rem" radius={2} index={1} />
            <SkeletonBlock width="100%" height="3.25rem" radius={2} index={2} />
          </VStack>
        ) : loadError && !profile ? (
          <Banner
            collapsible={false}
            status="error"
            role="alert"
            title="No pudimos cargar tus datos"
            description={loadError}
          >
            <HStack justify="start" paddingBlockStart={2}>
              <Button
                type="button"
                label="Reintentar"
                variant="primary"
                size="md"
                className="fx-press"
                onClick={onRetryLoad}
              />
            </HStack>
          </Banner>
        ) : profile ? (
          <PortalProfileForm
            key={`profile-${profile.phoneE164}`}
            initialProfile={profile}
            fallbackClientName={fallbackClientName}
            timezone={timezone}
            isSaving={isSaving}
            saveError={saveError}
            saveSuccess={saveSuccess}
            onSave={onSave}
            onDismissFeedback={onDismissFeedback}
          />
        ) : (
          <VStack gap={2}>
            <Text type="supporting" color="secondary">
              Cargando perfil para +52 {formatPhoneDisplay(phoneE164)}...
            </Text>
          </VStack>
        )}
      </SurfaceCard>
    </VStack>
  );
}
