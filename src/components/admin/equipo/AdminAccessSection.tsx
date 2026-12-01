'use client';

import type React from 'react';
import { useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Avatar } from '@astryxdesign/core/Avatar';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Eye, EyeOff, Pencil, Save, Shield, UserPlus } from 'lucide-react';
import {
  ActionRow,
  StatusTag,
  SurfaceCard,
  type StatusTagTone,
} from '@/components/ui';
import { FormDialog, type FormDialogControls } from '@/components/ui/FormDialog';
import { FormDialogLauncher } from '@/components/ui/FormDialogLauncher';
import {
  FORM_SUBMIT_OK,
  formSubmitResultFromFetch,
  type FormSubmitResult,
} from '@/lib/forms/form-submit';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import type { AdminRole, AdminUser, StaffMember } from '@/lib/types';

const ROLE_META: Record<AdminRole, { label: string; tone: StatusTagTone }> = {
  owner: { label: 'Dueña', tone: 'neutral' },
  admin: { label: 'Recepción', tone: 'neutral' },
  specialist: { label: 'Profesional', tone: 'neutral' },
};

const ROLE_OPTIONS: Array<{ value: AdminRole; label: string }> = [
  { value: 'admin', label: 'Recepción' },
  { value: 'specialist', label: 'Profesional' },
  { value: 'owner', label: 'Dueña' },
];

const ROLE_HINT: Record<AdminRole, string> = {
  owner: 'Ve y cambia todo, incluso pagos y conexiones.',
  admin: 'Agenda, cobros, servicios y clientas.',
  specialist: 'Solo su agenda, horarios y comisiones.',
};

export function cleanAccessDisplayName(fullName: string): string {
  const stripped = fullName.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return stripped || fullName.trim();
}

interface AdminAccessSectionProps {
  adminUsers: AdminUser[];
  staff: StaffMember[];
  currentUserId: string;
  isOwner: boolean;
  busyId: string | null;
  onRequestToggleAccessActive: (user: AdminUser, checked: boolean) => void;
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
}

const ACCESS_CREATE_FORM_ID = 'admin-access-create-form';
const ACCESS_EDIT_FORM_ID = 'admin-access-edit-form';

function AccessFormBody({
  formId,
  initialUser,
  staff,
  onRefresh,
  onNotice,
  controls,
}: {
  formId: string;
  initialUser?: AdminUser | null;
  staff: StaffMember[];
  onRefresh: () => Promise<void>;
  onNotice: (message: string) => void;
  controls: FormDialogControls;
}) {
  const [aName, setAName] = useState(
    initialUser ? cleanAccessDisplayName(initialUser.fullName) : '',
  );
  const [aEmail, setAEmail] = useState(initialUser?.email ?? '');
  const [aRole, setARole] = useState<AdminRole>(initialUser?.role ?? 'admin');
  const [aStaffId, setAStaffId] = useState<string>(initialUser?.staffMemberId ?? 'none');
  const [aPassword, setAPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [passwordSubmitBlocked, setPasswordSubmitBlocked] = useState(false);
  const [hasTriedSubmit, setHasTriedSubmit] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const isEditing = Boolean(initialUser);
  const passwordErrorMessage =
    aPassword.length > 128
      ? 'La contraseña no puede tener más de 128 caracteres.'
      : aPassword.length > 0 && aPassword.length < 8
        ? 'La contraseña debe tener al menos 8 caracteres.'
        : null;
  const showPasswordError =
    Boolean(passwordErrorMessage) && (passwordTouched || passwordSubmitBlocked);

  const saveAccess = async (): Promise<FormSubmitResult> => {
    const result = await fetchJsonWithTimeout('/api/admin/team', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'admin_user',
        data: {
          ...(initialUser ? { id: initialUser.id, isActive: initialUser.isActive } : { isActive: true }),
          fullName: aName.trim(),
          email: aEmail.trim(),
          role: aRole,
          staffMemberId: aRole === 'specialist' && aStaffId !== 'none' ? aStaffId : null,
          ...(aPassword.length > 0 ? { password: aPassword } : {}),
        },
      }),
    });
    if (!result.ok) {
      return formSubmitResultFromFetch(
        result,
        isEditing
          ? 'No se pudieron guardar los cambios de acceso.'
          : 'No se pudo dar acceso a esta persona.',
      );
    }
    setAPassword('');
    setShowPassword(false);
    await onRefresh();
    onNotice(isEditing ? 'Acceso actualizado' : 'Acceso creado');
    return FORM_SUBMIT_OK;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setHasTriedSubmit(true);
    if (!aEmail.trim() || !aName.trim()) return;
    if (passwordErrorMessage) {
      setPasswordSubmitBlocked(true);
      passwordInputRef.current?.focus();
      return;
    }
    controls.submit(saveAccess);
  };

  return (
    <form id={formId} onSubmit={handleSubmit} noValidate>
      <VStack gap={3}>
        <TextInput
          label="Nombre"
          value={aName}
          onChange={setAName}
          autoComplete="name"
          isRequired
          hasAutoFocus={!isEditing}
          status={
            hasTriedSubmit && !aName.trim()
              ? { type: 'error', message: 'Escribe su nombre.' }
              : undefined
          }
        />
        <TextInput
          label="Correo con el que entrará"
          type="email"
          value={aEmail}
          onChange={setAEmail}
          autoComplete="email"
          autoCapitalize="none"
          hasAutoCorrect={false}
          hasSpellCheck={false}
          isDisabled={isEditing}
          isRequired
          status={
            hasTriedSubmit && !aEmail.trim()
              ? { type: 'error', message: 'Escribe el correo con el que entrará.' }
              : undefined
          }
        />
        <VStack gap={1.5}>
          <TextInput
            ref={passwordInputRef}
            label={isEditing ? 'Nueva contraseña' : 'Contraseña'}
            description={
              isEditing
                ? 'Opcional. Mínimo 8 caracteres solo si quieres cambiarla.'
                : 'Opcional. Mínimo 8 caracteres para que entre con correo y contraseña.'
            }
            type={showPassword ? 'text' : 'password'}
            value={aPassword}
            onChange={(nextValue) => {
              setAPassword(nextValue);
              if (nextValue.length === 0 || (nextValue.length >= 8 && nextValue.length <= 128)) {
                setPasswordSubmitBlocked(false);
              }
            }}
            onBlur={() => {
              if (aPassword.length > 0) {
                setPasswordTouched(true);
              } else {
                setPasswordTouched(false);
              }
            }}
            autoComplete="new-password"
            enterKeyHint="done"
            status={
              showPasswordError && passwordErrorMessage
                ? { type: 'error', message: passwordErrorMessage }
                : undefined
            }
            statusVariant="detached"
            isOptional
          />
          <HStack justify="end">
            <Button
              type="button"
              variant="ghost"
              size="sm"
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
        <Selector
          label="Qué puede hacer"
          description={ROLE_HINT[aRole]}
          value={aRole}
          onChange={(v) => {
            const next = ROLE_OPTIONS.find((option) => option.value === v);
            if (next) setARole(next.value);
          }}
          options={ROLE_OPTIONS}
        />
        {aRole === 'specialist' ? (
          <Selector
            label="¿Cuál es su agenda?"
            value={aStaffId}
            onChange={(v) => v && setAStaffId(v)}
            options={[
              { value: 'none', label: 'Elegir después' },
              ...staff.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        ) : null}
      </VStack>
    </form>
  );
}

export function AdminAccessSection({
  adminUsers,
  staff,
  currentUserId,
  isOwner,
  busyId,
  onRequestToggleAccessActive,
  onRefresh,
  onNotice,
}: AdminAccessSectionProps) {
  const [editingUser, setEditingUser] = useState<AdminUser | null>(null);
  const staffNameById = new Map(staff.map((st) => [st.id, st.name]));

  return (
    <VStack gap={4}>
      <SurfaceCard
        id="team-access-heading"
        icon={<Shield size={16} aria-hidden="true" />}
        title="Accesos al panel"
        subtitle="Quién puede entrar y qué puede ver: Dueña, Recepción o Profesional."
        count={adminUsers.length}
        actions={
          isOwner ? (
            <FormDialogLauncher
              triggerLabel="Agregar persona"
              title="Agregar persona al panel"
              subtitle="Entrará con su propio correo y solo verá lo que le permitas."
              triggerVariant="secondary"
              triggerSize="sm"
              icon={<UserPlus size={14} aria-hidden="true" />}
              width="min(30rem, 94vw)"
              submitFooter={{
                formId: ACCESS_CREATE_FORM_ID,
                submitLabel: 'Dar acceso',
                submitIcon: <UserPlus size={15} aria-hidden="true" />,
              }}
            >
              {(controls) => (
                <AccessFormBody
                  formId={ACCESS_CREATE_FORM_ID}
                  staff={staff}
                  onRefresh={onRefresh}
                  onNotice={onNotice}
                  controls={controls}
                />
              )}
            </FormDialogLauncher>
          ) : undefined
        }
      >
        <VStack as="ul" className="ad-row-list" gap={0}>
          {adminUsers.map((u) => {
            const roleMeta = ROLE_META[u.role];
            const displayName = cleanAccessDisplayName(u.fullName);
            const isSelf = u.id === currentUserId;
            const linkedStaff = u.staffMemberId ? staffNameById.get(u.staffMemberId) : null;
            const isRowBusy = busyId === u.id;

            return (
              <li
                key={u.id}
                className={isRowBusy ? 'fx-busy' : undefined}
                aria-busy={isRowBusy || undefined}
              >
                <ActionRow
                  leading={<Avatar name={displayName} size="sm" />}
                  title={
                    <HStack gap={1.5} align="center" wrap="wrap">
                      <Text weight="semibold">{displayName}</Text>
                      {isSelf ? <StatusTag label="Tú" tone="accent" /> : null}
                      {!u.isActive ? <StatusTag label="Pausado" tone="neutral" /> : null}
                    </HStack>
                  }
                  subtitle={`${u.email}${linkedStaff ? ` · Agenda de ${linkedStaff}` : ''}`}
                  isMuted={!u.isActive}
                  status={<StatusTag label={roleMeta.label} tone={roleMeta.tone} />}
                  actions={
                    isOwner && !isSelf ? (
                      <HStack gap={2} align="center" wrap="wrap">
                        <Button
                          type="button"
                          label="Editar"
                          variant="ghost"
                          size="sm"
                          icon={<Pencil size={13} aria-hidden="true" />}
                          isDisabled={Boolean(busyId)}
                          onClick={() => setEditingUser(u)}
                        />
                        <Switch
                          label={`Acceso de ${displayName}`}
                          isLabelHidden
                          size="sm"
                          value={u.isActive}
                          isLoading={isRowBusy}
                          isDisabled={Boolean(busyId) && !isRowBusy}
                          onChange={(checked) => onRequestToggleAccessActive(u, checked)}
                        />
                      </HStack>
                    ) : undefined
                  }
                />
              </li>
            );
          })}
        </VStack>
      </SurfaceCard>

      <FormDialog
        isOpen={Boolean(editingUser)}
        onOpenChange={(open) => {
          if (!open) setEditingUser(null);
        }}
        title={
          editingUser
            ? `Editar acceso de ${cleanAccessDisplayName(editingUser.fullName)}`
            : 'Editar acceso'
        }
        subtitle="Cambia su rol o vincula su agenda individual."
        width="min(30rem, 94vw)"
        submitFooter={{
          formId: ACCESS_EDIT_FORM_ID,
          submitLabel: 'Guardar cambios',
          submitIcon: <Save size={15} aria-hidden="true" />,
        }}
      >
        {(controls) =>
          editingUser ? (
            <AccessFormBody
              key={editingUser.id}
              formId={ACCESS_EDIT_FORM_ID}
              initialUser={editingUser}
              staff={staff}
              onRefresh={onRefresh}
              onNotice={onNotice}
              controls={controls}
            />
          ) : null
        }
      </FormDialog>
    </VStack>
  );
}
