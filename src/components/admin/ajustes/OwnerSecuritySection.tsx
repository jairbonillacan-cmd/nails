'use client';

import { useRef, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Switch } from '@astryxdesign/core/Switch';
import { Banner } from '@astryxdesign/core/Banner';
import { Divider } from '@astryxdesign/core/Divider';
import { AlertTriangle, History, KeyRound, Trash2 } from 'lucide-react';
import { OwnerPinDialog } from './OwnerPinDialog';
import { cleanDisplayName } from '@/components/admin/shell/adminNavConfig';
import {
  ActionRow,
  EmptyStateCard,
  StatusTag,
  SurfaceCard,
  type StatusTagTone,
} from '@/components/ui';
import { clientasHref } from '@/lib/admin-links';
import { formatDateShortInTimezone, formatTimeInTimezone } from '@/lib/format';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';
import { ADMIN_ROLE_LABELS } from '@/lib/rbac';
import type { AdminUser, AuditAction, AuditLogEntry } from '@/lib/types';

const HISTORY_ACTION_META: Record<
  AuditAction,
  { label: string; tone: StatusTagTone }
> = {
  booking_canceled: { label: 'Cita cancelada', tone: 'warning' },
  booking_rescheduled: { label: 'Cita reagendada', tone: 'accent' },
  booking_price_override: { label: 'Precio ajustado', tone: 'warning' },
  csv_exported: { label: 'Reporte descargado', tone: 'neutral' },
  past_booking_override: { label: 'Cita pasada editada', tone: 'warning' },
  deposit_approved: { label: 'Anticipo aprobado', tone: 'success' },
  deposit_rejected: { label: 'Anticipo rechazado', tone: 'warning' },
  loyalty_redeemed: { label: 'Premio canjeado', tone: 'accent' },
  media_retention_warned: { label: 'Aviso de respaldo de fotos', tone: 'warning' },
  media_retention_purged: { label: 'Fotos antiguas eliminadas', tone: 'neutral' },
  whatsapp_message_sent: { label: 'Mensaje de WhatsApp enviado', tone: 'accent' },
  reminder_retried: { label: 'Recordatorio reintentado', tone: 'accent' },
  workflow_updated: { label: 'Recordatorio actualizado', tone: 'neutral' },
  admin_login: { label: 'Sesión iniciada', tone: 'success' },
  admin_login_failed: { label: 'Intento de acceso fallido', tone: 'warning' },
  admin_logout: { label: 'Sesión cerrada', tone: 'neutral' },
  owner_pin_updated: { label: 'PIN de dueña actualizado', tone: 'accent' },
  owner_pin_failed: { label: 'PIN de dueña incorrecto', tone: 'warning' },
  admin_user_updated: { label: 'Acceso de equipo actualizado', tone: 'accent' },
  client_arco_exported: { label: 'Datos ARCO exportados', tone: 'neutral' },
  client_deleted: { label: 'Clienta eliminada', tone: 'warning' },
  settings_updated: { label: 'Ajustes guardados', tone: 'neutral' },
  client_data_reset: { label: 'Datos operativos reiniciados', tone: 'warning' },
  ops_alert_failed: { label: 'Alerta de cron o webhook', tone: 'danger' },
};

function friendlyEntityLabel(entityType: string): string {
  const lower = entityType.toLowerCase();
  if (lower === 'booking') return 'Cita';
  if (lower === 'client') return 'Clienta';
  if (lower === 'report' || lower === 'cash' || lower === 'cash_register') return 'Reporte';
  if (lower === 'settings') return 'Ajustes';
  if (lower === 'caja_config') return 'Caja';
  if (lower === 'onboarding') return 'Guía inicial';
  if (lower === 'admin_session') return 'Acceso';
  if (lower === 'admin_user') return 'Permisos';
  if (lower === 'loyalty') return 'Sellos';
  if (lower === 'media_asset') return 'Comprobante o foto';
  if (lower === 'whatsapp_message' || lower === 'whatsapp_thread') return 'WhatsApp';
  if (lower === 'scheduled_notification' || lower === 'notification_workflow') {
    return 'Recordatorio';
  }
  if (lower === 'ops_alert') return 'Operación';
  return 'Registro';
}

interface NoShowPolicyCardProps {
  noShowDepositThreshold: number;
  flaggedNoShowClientsCount: number;
  highlighted?: boolean;
  onChangeNoShowThreshold: (value: number) => void;
}

export function NoShowPolicyCard({
  noShowDepositThreshold,
  flaggedNoShowClientsCount,
  highlighted = false,
  onChangeNoShowThreshold,
}: NoShowPolicyCardProps) {
  return (
    <SurfaceCard
      id="brand-noshow-policy-heading"
      className={highlighted ? 'ad-row-highlight' : undefined}
      icon={<AlertTriangle size={16} aria-hidden="true" />}
      title="Política si no llegan"
      subtitle="Pide anticipo obligatorio en automático a clientas que han faltado sin avisar."
      badge={
        <StatusTag
          tone={flaggedNoShowClientsCount > 0 ? 'warning' : 'success'}
          label={
            flaggedNoShowClientsCount > 0
              ? `${flaggedNoShowClientsCount} clienta${flaggedNoShowClientsCount === 1 ? '' : 's'} con aviso`
              : 'Sin clientas marcadas'
          }
          hasTabularNumbers
        />
      }
    >
      <VStack gap={3} className="ad-card-body" paddingBlockStart={4}>
        <NumberInput
          label="¿Después de cuántas faltas pedir anticipo obligatorio? (1 a 5)"
          description="Cuando una clienta llega a este número de inasistencias, el sistema siempre le pedirá anticipo."
          value={noShowDepositThreshold}
          min={1}
          max={5}
          isIntegerOnly
          onChange={(v) =>
            onChangeNoShowThreshold(Math.max(1, Math.min(5, Math.round(v || 2))))
          }
        />
        <HStack className="ad-subpanel" justify="between" align="center" wrap="wrap" gap={2}>
          <Text type="supporting" color="secondary" hasTabularNumbers>
            Con {noShowDepositThreshold} o más faltas → se pide anticipo obligatorio.
          </Text>
          <HStack gap={2} align="center" wrap="wrap">
            {flaggedNoShowClientsCount > 0 ? (
              <Button
                label="Ver clientas con aviso"
                variant="secondary"
                size="sm"
                href={clientasHref({ filter: 'alerts' })}
              />
            ) : null}
            <StatusTag
              tone="accent"
              label={`Límite: ${noShowDepositThreshold} falta${noShowDepositThreshold === 1 ? '' : 's'}`}
              hasTabularNumbers
            />
          </HStack>
        </HStack>
      </VStack>
    </SurfaceCard>
  );
}

interface OwnerPinCardProps {
  hasOwnerPin: boolean;
  ownerPinEnabled: boolean;
  highlighted?: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (message: string) => void;
}

export function OwnerPinCard({
  hasOwnerPin,
  ownerPinEnabled,
  highlighted = false,
  onRefresh,
  onNotify,
}: OwnerPinCardProps) {
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [currentPinBlurred, setCurrentPinBlurred] = useState(false);
  const [newPinBlurred, setNewPinBlurred] = useState(false);
  const [confirmPinBlurred, setConfirmPinBlurred] = useState(false);
  const [hasTriedPinSubmit, setHasTriedPinSubmit] = useState(false);
  const [pinSaving, setPinSaving] = useState(false);
  const [pinDialogBusy, setPinDialogBusy] = useState(false);
  const [pinSuccessMsg, setPinSuccessMsg] = useState<string | null>(null);
  const [pinErrorMsg, setPinErrorMsg] = useState<string | null>(null);
  const [pendingPinAction, setPendingPinAction] = useState<'pause' | 'clear' | null>(null);
  const [dialogPinError, setDialogPinError] = useState<string | null>(null);
  const currentPinInputRef = useRef<HTMLInputElement>(null);
  const newPinInputRef = useRef<HTMLInputElement>(null);
  const confirmPinInputRef = useRef<HTMLInputElement>(null);

  const handleToggleOwnerPin = async (nextEnabled: boolean) => {
    if (pinSaving) return;
    setPinErrorMsg(null);
    setPinSuccessMsg(null);
    if (nextEnabled && !hasOwnerPin) {
      setPinErrorMsg('Primero crea un PIN de 4 a 6 números y pulsa "Guardar PIN".');
      newPinInputRef.current?.focus();
      return;
    }
    if (!nextEnabled && hasOwnerPin && ownerPinEnabled) {
      setDialogPinError(null);
      setPendingPinAction('pause');
      return;
    }
    setPinSaving(true);
    try {
      const result = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/brand', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ownerPinEnabled: nextEnabled }),
      });
      if (!result.ok) {
        setPinErrorMsg(result.data?.error || result.error || 'No se pudo actualizar el PIN.');
        return;
      }
      await onRefresh();
      setPinSuccessMsg(nextEnabled ? 'PIN de dueña activado.' : 'PIN de dueña pausado.');
      onNotify(nextEnabled ? 'PIN activado' : 'PIN pausado');
    } finally {
      setPinSaving(false);
    }
  };

  const handleSaveOwnerPin = async () => {
    if (pinSaving) return;
    setHasTriedPinSubmit(true);
    setPinErrorMsg(null);
    setPinSuccessMsg(null);
    if (hasOwnerPin && !/^\d{4,6}$/.test(currentPin)) {
      setPinErrorMsg('Escribe tu PIN actual de 4 a 6 números para poder cambiarlo.');
      currentPinInputRef.current?.focus();
      return;
    }
    if (!/^\d{4,6}$/.test(newPin)) {
      setPinErrorMsg('El PIN debe tener entre 4 y 6 números.');
      newPinInputRef.current?.focus();
      return;
    }
    if (newPin !== confirmPin) {
      setPinErrorMsg('Los dos PIN no coinciden.');
      confirmPinInputRef.current?.focus();
      return;
    }
    setPinSaving(true);
    try {
      const result = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/brand', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerPin: newPin,
          ownerPinEnabled: true,
          ...(hasOwnerPin ? { currentOwnerPin: currentPin } : {}),
        }),
      });
      if (!result.ok) {
        setPinErrorMsg(result.data?.error || result.error || 'No se pudo guardar el PIN de dueña.');
        return;
      }
      await onRefresh();
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setCurrentPinBlurred(false);
      setNewPinBlurred(false);
      setConfirmPinBlurred(false);
      setHasTriedPinSubmit(false);
      setPinSuccessMsg(
        hasOwnerPin ? 'PIN de dueña actualizado y activado.' : 'PIN de dueña creado y activado.',
      );
      onNotify('PIN guardado');
    } finally {
      setPinSaving(false);
    }
  };

  const handleConfirmProtectedPinAction = async (verifiedCurrentPin: string) => {
    if (pinSaving || pinDialogBusy || !pendingPinAction) return;
    setPinDialogBusy(true);
    setDialogPinError(null);
    setPinErrorMsg(null);
    setPinSuccessMsg(null);
    try {
      const payload =
        pendingPinAction === 'clear'
          ? { clearOwnerPin: true, ownerPinEnabled: false, currentOwnerPin: verifiedCurrentPin }
          : { ownerPinEnabled: false, currentOwnerPin: verifiedCurrentPin };
      const result = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/brand', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!result.ok) {
        setDialogPinError(
          result.data?.error || result.error || 'El PIN actual no es correcto.',
        );
        return;
      }
      await onRefresh();
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setCurrentPinBlurred(false);
      setNewPinBlurred(false);
      setConfirmPinBlurred(false);
      setHasTriedPinSubmit(false);
      const completedAction = pendingPinAction;
      setPendingPinAction(null);
      setPinSuccessMsg(
        completedAction === 'clear'
          ? 'PIN de dueña borrado y desactivado.'
          : 'PIN de dueña pausado temporalmente.',
      );
      onNotify(completedAction === 'clear' ? 'PIN borrado' : 'PIN pausado');
    } finally {
      setPinDialogBusy(false);
    }
  };

  const isCurrentPinValid = !hasOwnerPin || /^\d{4,6}$/.test(currentPin);
  const isPinLengthValid = /^\d{4,6}$/.test(newPin);
  const doPinsMatch = newPin === confirmPin;
  const showCurrentPinError =
    hasOwnerPin && (hasTriedPinSubmit || currentPinBlurred) && !isCurrentPinValid;
  const showNewPinError = (hasTriedPinSubmit || newPinBlurred) && !isPinLengthValid;
  const showConfirmPinError =
    (hasTriedPinSubmit || confirmPinBlurred) &&
    (confirmPin.length > 0 || hasTriedPinSubmit) &&
    !doPinsMatch;
  const pinValidationHint = !isCurrentPinValid
    ? 'Ingresa tu PIN actual para autorizar el cambio.'
    : !isPinLengthValid || !doPinsMatch
      ? (hasTriedPinSubmit || confirmPinBlurred) && isPinLengthValid && !doPinsMatch
        ? 'Los dos PIN no coinciden. Escribe el mismo PIN en ambos campos.'
        : 'Escribe un PIN de 4 a 6 números y confírmalo igual en ambos campos.'
      : 'Tu PIN se guarda protegido y nunca se muestra en pantalla.';

  return (
    <>
      <SurfaceCard
        id="brand-owner-pin-heading"
        className={highlighted ? 'ad-row-highlight' : undefined}
        icon={<KeyRound size={16} aria-hidden="true" />}
        title="PIN de dueña"
        subtitle="Protege cancelaciones, cambios manuales de precio y descargas de reportes."
        badge={
          <StatusTag
            tone={
              hasOwnerPin && ownerPinEnabled
                ? 'success'
                : hasOwnerPin
                  ? 'neutral'
                  : 'warning'
            }
            showDot
            label={
              hasOwnerPin && ownerPinEnabled
                ? 'Activo'
                : hasOwnerPin
                  ? 'Pausado'
                  : 'Sin configurar'
            }
          />
        }
      >
        <VStack
          gap={3}
          className={pinSaving || pinDialogBusy ? 'ad-card-body fx-busy' : 'ad-card-body'}
          paddingBlockStart={4}
          aria-busy={pinSaving || undefined}
        >
          {pinSuccessMsg ? (
            <Banner
              status="success"
              role="status"
              title={pinSuccessMsg}
              isDismissable
              onDismiss={() => setPinSuccessMsg(null)}
            />
          ) : null}
          {pinErrorMsg ? (
            <Banner
              status="error"
              role="alert"
              title={pinErrorMsg}
              isDismissable
              onDismiss={() => setPinErrorMsg(null)}
            />
          ) : null}

          <Switch
            label="Pedir PIN de dueña en acciones importantes"
            description="Lo pedirá al cancelar citas, cambiar precios a mano o descargar reportes."
            value={ownerPinEnabled}
            isDisabled={pinSaving}
            onChange={(next) => void handleToggleOwnerPin(next)}
          />

          <Divider />

          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveOwnerPin();
            }}
          >
            <VStack gap={3}>
              <Grid columns={{ minWidth: 160, max: hasOwnerPin ? 3 : 2 }} gap={3}>
                {hasOwnerPin ? (
                  <TextInput
                    ref={currentPinInputRef}
                    type="password"
                    label="PIN actual"
                    placeholder="••••"
                    inputMode="numeric"
                    autoComplete="current-password"
                    autoCapitalize="none"
                    hasAutoCorrect={false}
                    hasSpellCheck={false}
                    containerClassName="ad-pin-input"
                    value={currentPin}
                    isRequired
                    status={
                      showCurrentPinError
                        ? { type: 'error', message: 'Escribe tu PIN actual (4 a 6 números).' }
                        : undefined
                    }
                    onBlur={() => setCurrentPinBlurred(true)}
                    onChange={(val) => {
                      const next = val.replace(/\D/g, '').slice(0, 6);
                      setCurrentPin(next);
                      if (pinErrorMsg) setPinErrorMsg(null);
                    }}
                  />
                ) : null}
                <TextInput
                  ref={newPinInputRef}
                  type="password"
                  label={hasOwnerPin ? 'Nuevo PIN (4 a 6 números)' : 'Crear PIN (4 a 6 números)'}
                  placeholder="••••"
                  inputMode="numeric"
                  autoComplete="new-password"
                  autoCapitalize="none"
                  hasAutoCorrect={false}
                  hasSpellCheck={false}
                  containerClassName="ad-pin-input"
                  value={newPin}
                  isRequired
                  status={
                    showNewPinError
                      ? { type: 'error', message: 'El PIN debe tener entre 4 y 6 números.' }
                      : undefined
                  }
                  onBlur={() => setNewPinBlurred(true)}
                  onChange={(val) => {
                    const next = val.replace(/\D/g, '').slice(0, 6);
                    setNewPin(next);
                    if (pinErrorMsg && /^\d{4,6}$/.test(next) && next === confirmPin) {
                      setPinErrorMsg(null);
                    }
                  }}
                />
                <TextInput
                  ref={confirmPinInputRef}
                  type="password"
                  label="Repite el PIN"
                  placeholder="••••"
                  inputMode="numeric"
                  autoComplete="new-password"
                  autoCapitalize="none"
                  hasAutoCorrect={false}
                  hasSpellCheck={false}
                  containerClassName="ad-pin-input"
                  value={confirmPin}
                  isRequired
                  status={
                    showConfirmPinError
                      ? { type: 'error', message: 'Los dos PIN no coinciden.' }
                      : undefined
                  }
                  onBlur={() => setConfirmPinBlurred(true)}
                  onChange={(val) => {
                    const next = val.replace(/\D/g, '').slice(0, 6);
                    setConfirmPin(next);
                    if (pinErrorMsg && /^\d{4,6}$/.test(newPin) && newPin === next) {
                      setPinErrorMsg(null);
                    }
                  }}
                />
              </Grid>

              <Text type="supporting" color="secondary" role="status">
                {pinValidationHint}
              </Text>

              <HStack gap={2} wrap="wrap">
                <Button
                  type="submit"
                  label={
                    pinSaving ? 'Guardando PIN…' : hasOwnerPin ? 'Cambiar PIN' : 'Guardar PIN'
                  }
                  variant="primary"
                  size="sm"
                  icon={<KeyRound size={14} aria-hidden="true" />}
                  isLoading={pinSaving}
                  isDisabled={pinSaving || pinDialogBusy}
                />
                {hasOwnerPin ? (
                  <Button
                    type="button"
                    label={pinDialogBusy && pendingPinAction === 'clear' ? 'Borrando…' : 'Quitar PIN'}
                    variant="ghost"
                    size="sm"
                    icon={<Trash2 size={14} aria-hidden="true" />}
                    isLoading={pinDialogBusy && pendingPinAction === 'clear'}
                    isDisabled={pinSaving || pinDialogBusy}
                    onClick={() => {
                      setDialogPinError(null);
                      setPendingPinAction('clear');
                    }}
                  />
                ) : null}
              </HStack>
            </VStack>
          </form>
        </VStack>
      </SurfaceCard>

      <OwnerPinDialog
        isOpen={pendingPinAction !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingPinAction(null);
            setDialogPinError(null);
          }
        }}
        title={
          pendingPinAction === 'clear'
            ? 'Confirma tu PIN para quitarlo'
            : 'Confirma tu PIN para pausarlo'
        }
        description={
          pendingPinAction === 'clear'
            ? 'Se desactivará la protección por PIN en cancelaciones, cambios de precio y descargas hasta que crees uno nuevo.'
            : 'Mientras esté pausado no se pedirá PIN en cancelaciones, precios manuales ni descargas.'
        }
        actionLabel={pendingPinAction === 'clear' ? 'Quitar PIN' : 'Pausar PIN'}
        isSubmitting={pinDialogBusy}
        error={dialogPinError}
        onConfirm={handleConfirmProtectedPinAction}
      />
    </>
  );
}

interface OwnerAuditHistoryCardProps {
  recentAuditLogs: AuditLogEntry[];
  adminUsers?: AdminUser[];
  timezone: string;
}

export function OwnerAuditHistoryCard({
  recentAuditLogs,
  adminUsers = [],
  timezone,
}: OwnerAuditHistoryCardProps) {
  const actorNameByEmail = new Map(
    adminUsers.map((user) => [user.email.trim().toLowerCase(), cleanDisplayName(user.fullName)]),
  );

  return (
    <SurfaceCard
      id="brand-history-heading"
      icon={<History size={16} aria-hidden="true" />}
      title="Historial de cambios"
      subtitle="Accesos, cambios de PIN, cancelaciones, precios ajustados, anticipos y exportaciones."
      count={recentAuditLogs.length}
    >
      {recentAuditLogs.length === 0 ? (
        <VStack className="ad-empty" gap={2}>
          <EmptyStateCard
            framed={false}
            isCompact
            icon={<History size={22} aria-hidden="true" />}
            title="Aún no hay movimientos registrados"
            description="Cada cambio importante quedará guardado aquí con fecha y quién lo hizo."
          />
        </VStack>
      ) : (
        <VStack as="ul" className="ad-row-list" gap={0}>
          {recentAuditLogs.slice(0, 12).map((entry) => {
            const meta = HISTORY_ACTION_META[entry.action];
            const roleLabel = ADMIN_ROLE_LABELS[entry.actorRole] ?? 'Equipo';
            const resolvedName = actorNameByEmail.get(entry.actorEmail.trim().toLowerCase());
            const actorLabel =
              resolvedName && resolvedName.toLowerCase() !== roleLabel.toLowerCase()
                ? `${resolvedName} (${roleLabel})`
                : roleLabel;
            return (
              <li key={entry.id}>
                <ActionRow
                  title={friendlyEntityLabel(entry.entityType)}
                  meta={`${actorLabel} · ${formatDateShortInTimezone(entry.createdAt, timezone)} ${formatTimeInTimezone(entry.createdAt, timezone)}`}
                  status={<StatusTag label={meta.label} tone={meta.tone} />}
                />
              </li>
            );
          })}
        </VStack>
      )}
    </SurfaceCard>
  );
}
