'use client';

import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { z } from 'zod';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Switch } from '@astryxdesign/core/Switch';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { TextInput } from '@astryxdesign/core/TextInput';
import { NumberInput } from '@astryxdesign/core/NumberInput';
import { Token } from '@astryxdesign/core/Token';
import {
  CheckCircle2,
  FlaskConical,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import {
  CopyableField,
  SkeletonBlock,
  StatusTag,
  SurfaceCard,
  type StatusTagTone,
  DisclosureCard,
} from '@/components/ui';
import type {
  WhatsAppSettingsActionSchema,
  WhatsAppSettingsResponseDTO,
  WhatsAppSimulateEventSchema,
  WhatsAppSimulateResponseDTO,
} from '@/lib/contracts';
import { formatTimeInTimezone } from '@/lib/format';
import { humanizeError } from '@/lib/errors/humanize';
import { canonicalizeWhatsAppPhoneE164 } from '@/lib/notifications/whatsapp-inbox';
import type { AdminRole } from '@/lib/types';

const WhatsAppSimulatorDialog = dynamic(
  () => import('./WhatsAppSimulatorDialog').then((mod) => mod.WhatsAppSimulatorDialog),
  { ssr: false },
);

const WhatsAppTemplatesTable = dynamic(
  () => import('./WhatsAppTemplatesTable').then((mod) => mod.WhatsAppTemplatesTable),
  {
    ssr: false,
    loading: () => <SkeletonBlock width="100%" height="12rem" radius={3} />,
  },
);

type WhatsAppSettingsActionInput = z.infer<typeof WhatsAppSettingsActionSchema>;
type WhatsAppSimulateEventInput = z.infer<typeof WhatsAppSimulateEventSchema>;

export interface WhatsAppConnectionTabProps {
  data: WhatsAppSettingsResponseDTO | null;
  isLoading: boolean;
  errorMessage?: string | null;
  isSubmitting: boolean;
  isCheckingLive: boolean;
  isSimulating: boolean;
  simulationResult: WhatsAppSimulateResponseDTO | null;
  role: AdminRole;
  onRefresh: () => void;
  onRefreshLive: () => void;
  onRunSettingsAction: (action: WhatsAppSettingsActionInput) => Promise<boolean>;
  onRunSimulation: (input: WhatsAppSimulateEventInput) => Promise<boolean>;
  onOpenChat: (phoneE164: string) => void;
}

function qualityTone(rating: string | null): StatusTagTone {
  const upper = (rating ?? '').toUpperCase();
  if (upper === 'GREEN') return 'success';
  if (upper === 'YELLOW') return 'warning';
  if (upper === 'RED') return 'danger';
  return 'neutral';
}

function qualityLabel(rating: string | null): string {
  const upper = (rating ?? '').toUpperCase();
  if (upper === 'GREEN') return 'Calidad alta';
  if (upper === 'YELLOW') return 'Calidad media';
  if (upper === 'RED') return 'Calidad baja';
  return 'Sin calificación';
}

function phoneStatusMeta(status: string): { label: string; tone: StatusTagTone } {
  const upper = status.trim().toUpperCase();
  if (upper === 'CONNECTED') return { label: 'Conectado', tone: 'success' };
  if (upper === 'FLAGGED') return { label: 'En revisión', tone: 'warning' };
  if (upper === 'RESTRICTED') return { label: 'Limitado', tone: 'warning' };
  if (upper === 'PENDING') return { label: 'Pendiente', tone: 'neutral' };
  if (upper === 'UNVERIFIED') return { label: 'Sin verificar', tone: 'warning' };
  if (upper === 'DISCONNECTED' || upper === 'OFFLINE') {
    return { label: 'Desconectado', tone: 'danger' };
  }
  return { label: 'En revisión', tone: 'neutral' };
}

function formatMonthKeyLabel(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) return monthKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return monthKey;
  return new Intl.DateTimeFormat('es-MX', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(year, month - 1, 15, 12)))
    .replace(/\s+de\s+/i, ' ');
}

export function WhatsAppConnectionTab({
  data,
  isLoading,
  errorMessage = null,
  isSubmitting,
  isCheckingLive,
  isSimulating,
  simulationResult,
  role,
  onRefresh,
  onRefreshLive,
  onRunSettingsAction,
  onRunSimulation,
  onOpenChat,
}: WhatsAppConnectionTabProps) {
  const [testPhoneDraft, setTestPhoneDraft] = useState<string | null>(null);
  const [testPhoneBlurred, setTestPhoneBlurred] = useState(false);
  const [hasTriedTestSubmit, setHasTriedTestSubmit] = useState(false);
  const [quotaDraft, setQuotaDraft] = useState<number | null>(null);
  const [sendingTest, setSendingTest] = useState(false);
  const [savingQuota, setSavingQuota] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{
    status: 'success' | 'error';
    text: string;
  } | null>(null);
  const testPhoneInputRef = useRef<HTMLInputElement>(null);

  if (isLoading && !data) {
    return (
      <VStack gap={4} role="status" aria-live="polite" aria-busy="true" aria-label="Cargando conexión de WhatsApp">
        <SkeletonBlock width="100%" height="14rem" radius={3} index={0} />
        <SkeletonBlock width="100%" height="16rem" radius={3} index={1} />
        <SkeletonBlock width="100%" height="12rem" radius={3} index={2} />
      </VStack>
    );
  }

  if (!data) {
    return (
      <Banner
        collapsible={false}
        status="error"
        role="alert"
        title="No pudimos cargar el estado de WhatsApp"
        description={
          errorMessage
            ? humanizeError(
                errorMessage,
                'Intenta recargar el estado de conexión y los mensajes preaprobados de WhatsApp.',
              )
            : 'Intenta recargar el estado de conexión y los mensajes preaprobados de WhatsApp.'
        }
      >
        <HStack justify="start" paddingBlockStart={2}>
          <Button
            type="button"
            label="Reintentar"
            variant="secondary"
            size="md"
            icon={<RefreshCw size={14} aria-hidden="true" />}
            onClick={onRefresh}
          />
        </HStack>
      </Banner>
    );
  }

  const isOwner = role === 'owner';
  const { readiness, settings, usage, liveMeta } = data;
  const remaining = Math.max(0, usage.quotaLimit - usage.sentCount);
  const activeTestPhone = testPhoneDraft ?? settings.whatsappNumber ?? '';
  const testPhoneDigits = activeTestPhone.replace(/\D/g, '').length;
  const hasValidTestPhone = testPhoneDigits >= 10;
  const activeQuota = quotaDraft ?? settings.whatsappMonthlyQuota;
  const isQuotaDirty = activeQuota !== settings.whatsappMonthlyQuota;
  const timezone = settings.timezone || 'America/Mexico_City';

  const handleToggleBooking = (enabled: boolean) => {
    if (!isOwner || isSubmitting) return;
    void onRunSettingsAction({
      action: 'update_settings',
      patch: { whatsappBookingEnabled: enabled },
    });
  };

  const handleSaveQuota = async () => {
    if (!isOwner || savingQuota || isSubmitting) return;
    const clamped = Math.max(50, Math.min(50_000, Math.round(activeQuota)));
    setSavingQuota(true);
    try {
      const ok = await onRunSettingsAction({
        action: 'update_settings',
        patch: { whatsappMonthlyQuota: clamped },
      });
      if (ok) {
        setQuotaDraft(null);
      }
    } finally {
      setSavingQuota(false);
    }
  };

  const handleSendLiveTest = async () => {
    if (sendingTest || isSubmitting) return;
    setHasTriedTestSubmit(true);
    const canonical = canonicalizeWhatsAppPhoneE164(activeTestPhone);
    if (!canonical) {
      setTestFeedback({
        status: 'error',
        text: 'Escribe un número de WhatsApp válido de 10 dígitos.',
      });
      testPhoneInputRef.current?.focus();
      return;
    }
    setSendingTest(true);
    setTestFeedback(null);
    try {
      const ok = await onRunSettingsAction({
        action: 'send_test',
        toPhone: canonical,
      });
      setTestFeedback(
        ok
          ? {
              status: 'success',
              text: readiness.cloudReady
                ? 'Mensaje de prueba enviado desde WhatsApp Business.'
                : 'Prueba guardada en modo de prueba.',
            }
          : {
              status: 'error',
              text: 'No se pudo enviar el mensaje de prueba. Revisa tu conexión e intenta de nuevo.',
            },
      );
    } finally {
      setSendingTest(false);
    }
  };

  return (
    <VStack gap={4} style={{ minWidth: 0 }}>
      <SurfaceCard
        id="wa-connection-status-heading"
        icon={<ShieldCheck size={17} aria-hidden="true" />}
        title="Conexión con WhatsApp Business"
        subtitle={
          readiness.cloudReady
            ? 'Tu número oficial está listo para enviar recordatorios automáticos y responder mensajes.'
            : data.mode === 'demo'
              ? 'Operando en modo de prueba: revisa conversaciones y mensajes sin escribir a clientas reales.'
              : 'Mientras conectas tu número oficial, los avisos salen por correo y WhatsApp manual.'
        }
        badge={
          <StatusTag
            tone={readiness.cloudReady ? 'success' : data.mode === 'demo' ? 'info' : 'warning'}
            showDot
            label={
              readiness.cloudReady
                ? 'WhatsApp automático conectado'
                : data.mode === 'demo'
                  ? 'Modo de prueba'
                  : 'Pendiente de conectar'
            }
          />
        }
        actions={
          <HStack gap={2} align="center" wrap="wrap">
            <Switch
              label={
                isOwner
                  ? 'Recibir citas por WhatsApp'
                  : 'Recibir citas por WhatsApp (solo Dueña)'
              }
              size="sm"
              value={settings.whatsappBookingEnabled}
              isDisabled={!isOwner || isSubmitting}
              onChange={handleToggleBooking}
            />
            <Button
              type="button"
              label="Simulador"
              variant="secondary"
              size="sm"
              icon={<FlaskConical size={14} aria-hidden="true" />}
              onClick={() => setSimulatorOpen(true)}
            />
            <Button
              type="button"
              label={isCheckingLive ? 'Verificando…' : 'Verificar conexión'}
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={14} aria-hidden="true" />}
              isLoading={isCheckingLive}
              isDisabled={isCheckingLive || isSubmitting}
              onClick={onRefreshLive}
            />
          </HStack>
        }
      >
        <VStack gap={4} className="ad-card-body" paddingBlockStart={4}>
          <Grid columns={{ minWidth: 165, max: 4 }} gap={2}>
            <VStack gap={1} className="ad-subpanel">
              <Text type="supporting" color="secondary">
                Envío automático
              </Text>
              <HStack justify="start">
                <StatusTag
                  tone={readiness.cloudReady ? 'success' : 'warning'}
                  showDot
                  label={readiness.cloudReady ? 'Conectado' : 'Por conectar'}
                />
              </HStack>
            </VStack>

            <VStack gap={1} className="ad-subpanel">
              <Text type="supporting" color="secondary">
                También desde tu celular
              </Text>
              <HStack justify="start">
                <StatusTag
                  tone={readiness.coexistenceEnabled ? 'success' : 'neutral'}
                  showDot={readiness.coexistenceEnabled}
                  label={readiness.coexistenceEnabled ? 'Activo' : 'Sin activar'}
                />
              </HStack>
            </VStack>

            <VStack gap={1} className="ad-subpanel">
              <Text type="supporting" color="secondary">
                Recepción de mensajes
              </Text>
              <HStack justify="start">
                <StatusTag
                  tone={readiness.webhookReady ? 'success' : 'neutral'}
                  showDot={readiness.webhookReady}
                  label={readiness.webhookReady ? 'Verificado' : 'Pendiente'}
                />
              </HStack>
            </VStack>

            <VStack gap={1} className="ad-subpanel">
              <Text type="supporting" color="secondary">
                Respaldo automático
              </Text>
              <HStack justify="start">
                <StatusTag tone="success" showDot label="Correo y WhatsApp manual" />
              </HStack>
            </VStack>
          </Grid>

          {liveMeta?.phone ? (
            <HStack className="ad-subpanel" gap={2} align="center" justify="between" wrap="wrap">
              <HStack gap={2} align="center" wrap="wrap">
                <CheckCircle2 size={16} aria-hidden="true" />
                <Text size="sm" weight="semibold" hasTabularNumbers>
                  {liveMeta.phone.verifiedName || settings.salonName} ·{' '}
                  {liveMeta.phone.displayPhoneNumber || settings.whatsappNumber}
                </Text>
                <StatusTag
                  tone={qualityTone(liveMeta.phone.qualityRating)}
                  label={qualityLabel(liveMeta.phone.qualityRating)}
                />
                {liveMeta.phone.status ? (
                  <StatusTag
                    tone={phoneStatusMeta(liveMeta.phone.status).tone}
                    label={phoneStatusMeta(liveMeta.phone.status).label}
                  />
                ) : null}
              </HStack>
              <Text type="supporting" color="secondary" size="sm" hasTabularNumbers>
                Comprobado a las {formatTimeInTimezone(liveMeta.checkedAt, timezone)}
              </Text>
            </HStack>
          ) : null}

          {liveMeta?.error ? (
            <Banner
              status="warning"
              role="status"
              title="No se pudo revisar el estado en vivo de WhatsApp"
              description={humanizeError(
                liveMeta.error,
                'Revisa la conexión de tu cuenta de WhatsApp Business e intenta de nuevo.',
              )}
            />
          ) : null}

          <VStack gap={3} className="ad-subpanel">
            <HStack justify="between" align="center" wrap="wrap" gap={2}>
              <VStack gap={0.5} style={{ minWidth: 0, flex: '1 1 16rem' }}>
                <Text weight="semibold" size="sm">
                  Límite mensual de mensajes automáticos ({formatMonthKeyLabel(usage.monthKey)})
                </Text>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  {usage.sentCount} de {usage.quotaLimit} mensajes usados este mes ·{' '}
                  {remaining > 0
                    ? `te quedan ${remaining} disponibles`
                    : 'límite mensual alcanzado'}
                </Text>
              </VStack>
              <StatusTag
                tone={
                  usage.alertLevel === 'limit_100'
                    ? 'danger'
                    : usage.alertLevel === 'warning_80'
                      ? 'warning'
                      : 'success'
                }
                label={
                  usage.alertLevel === 'limit_100'
                    ? 'Límite alcanzado'
                    : `${usage.percentUsed}% usado`
                }
                hasTabularNumbers
              />
            </HStack>

            <ProgressBar
              label="Mensajes de WhatsApp usados este mes"
              isLabelHidden
              value={usage.sentCount}
              max={usage.quotaLimit}
              variant={
                usage.alertLevel === 'limit_100'
                  ? 'error'
                  : usage.alertLevel === 'warning_80'
                    ? 'warning'
                    : 'accent'
              }
            />

            {usage.alertLevel === 'warning_80' ? (
              <Banner
                status="warning"
                role="status"
                title={`Ya usaste el ${usage.percentUsed}% de tu límite mensual de WhatsApp`}
                description={`Te quedan ${remaining} mensajes automáticos. Al llegar a ${usage.quotaLimit}, los avisos continuarán automáticamente por correo y WhatsApp manual.`}
              />
            ) : null}

            {usage.alertLevel === 'limit_100' ? (
              <Banner
                status="error"
                role="alert"
                title={`Alcanzaste los ${usage.quotaLimit} mensajes automáticos de este mes`}
                description="Para evitar cobros inesperados, los avisos siguen saliendo por correo y puedes abrir WhatsApp directo desde cada conversación."
              />
            ) : null}

            {isOwner ? (
              <VStack gap={1}>
                <HStack gap={2} align="end" wrap="wrap">
                  <VStack style={{ width: 'min(13rem, 100%)' }}>
                    <NumberInput
                      label="Tope mensual de mensajes"
                      value={activeQuota}
                      min={50}
                      max={50_000}
                      isIntegerOnly
                      isDisabled={savingQuota || isSubmitting}
                      onChange={(val) => setQuotaDraft(val || 500)}
                    />
                  </VStack>
                  <Button
                    type="button"
                    label={savingQuota ? 'Guardando…' : 'Guardar límite'}
                    variant="secondary"
                    size="sm"
                    icon={<Save size={14} aria-hidden="true" />}
                    isLoading={savingQuota}
                    isDisabled={!isQuotaDirty || savingQuota || isSubmitting}
                    onClick={() => void handleSaveQuota()}
                  />
                </HStack>
                {!isQuotaDirty ? (
                  <Text type="supporting" color="secondary">
                    Modifica el tope mensual para guardar un nuevo límite.
                  </Text>
                ) : null}
              </VStack>
            ) : null}
          </VStack>

          <VStack gap={3} className="ad-subpanel">
            <form
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void handleSendLiveTest();
              }}
            >
              <HStack gap={2} align="end" wrap="wrap">
                <VStack style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <TextInput
                    ref={testPhoneInputRef}
                    label="Enviar mensaje de prueba rápida"
                    type="tel"
                    inputMode="tel"
                    autoCapitalize="none"
                    hasAutoCorrect={false}
                    hasSpellCheck={false}
                    placeholder="+52 222 000 0000"
                    description={
                      activeTestPhone.trim().length === 0
                        ? 'Escribe un WhatsApp válido de 10 dígitos para enviar la prueba.'
                        : hasValidTestPhone
                          ? 'Recibirás un mensaje de prueba para confirmar que el envío funciona.'
                          : undefined
                    }
                    status={
                      (hasTriedTestSubmit || testPhoneBlurred) && !hasValidTestPhone
                        ? {
                            type: 'error',
                            message: 'Escribe un WhatsApp válido de 10 dígitos para enviar la prueba.',
                          }
                        : undefined
                    }
                    value={activeTestPhone}
                    onBlur={() => setTestPhoneBlurred(true)}
                    onChange={(val) => {
                      setTestPhoneDraft(val);
                      if (testFeedback?.status === 'error') setTestFeedback(null);
                    }}
                    isDisabled={sendingTest || isSubmitting}
                    isRequired
                  />
                </VStack>
                <Button
                  type="submit"
                  label={sendingTest ? 'Enviando…' : 'Enviar prueba'}
                  variant="secondary"
                  size="sm"
                  icon={<Send size={14} aria-hidden="true" />}
                  isLoading={sendingTest}
                  isDisabled={sendingTest || isSubmitting}
                />
              </HStack>
            </form>

            {testFeedback ? (
              <Banner
                status={testFeedback.status}
                role={testFeedback.status === 'error' ? 'alert' : 'status'}
                title={testFeedback.text}
                isDismissable
                onDismiss={() => setTestFeedback(null)}
              />
            ) : null}
          </VStack>
        </VStack>
      </SurfaceCard>

      <WhatsAppTemplatesTable
        templates={data.templates}
        catalog={data.templateCatalog}
        liveTemplates={liveMeta?.templates ?? []}
        cloudReady={readiness.cloudReady}
        managementReady={readiness.managementReady}
        role={role}
        isSubmitting={isSubmitting}
        onRunSettingsAction={onRunSettingsAction}
      />

      {isOwner ? (
        <DisclosureCard
          defaultIsOpen={false}
          trigger={
            <HStack gap={2} align="center" wrap="wrap">
              <Wrench size={15} aria-hidden="true" />
              <Text weight="semibold" size="sm">
                Configuración avanzada (solo soporte técnico)
              </Text>
              <Text type="supporting" color="secondary" size="sm">
                Enlace de recepción y variables técnicas de conexión
              </Text>
            </HStack>
          }
        >
          <VStack gap={3} paddingBlockStart={3}>
            <VStack gap={3} className="ad-subpanel">
              <CopyableField
                label="Dirección de recepción para soporte técnico"
                value={readiness.webhookUrl}
                copyLabel="Copiar enlace"
                copiedLabel="Enlace copiado"
                feedbackMessage="Enlace técnico copiado"
                monospace
              />

              <HStack gap={1.5} align="center" wrap="wrap">
                <Text type="supporting" color="secondary" size="sm">
                  Eventos requeridos ({readiness.graphApiVersion}):
                </Text>
                {readiness.requiredWebhookFields.map((field) => (
                  <Token key={field} size="sm" label={field} />
                ))}
              </HStack>

              {readiness.missingVars.length > 0 ? (
                <VStack gap={2}>
                  <Text type="supporting" color="secondary" size="sm">
                    Variables técnicas pendientes ({readiness.missingVars.length}). Comparte esta lista con soporte para activar el envío directo:
                  </Text>
                  <HStack gap={1.5} wrap="wrap">
                    {readiness.missingVars.map((envVar) => (
                      <Token key={envVar} size="sm" label={envVar} />
                    ))}
                  </HStack>
                </VStack>
              ) : null}
            </VStack>
          </VStack>
        </DisclosureCard>
      ) : null}

      {simulatorOpen ? (
        <WhatsAppSimulatorDialog
          isOpen={simulatorOpen}
          onOpenChange={setSimulatorOpen}
          simulatorAllowed={data.simulatorAllowed && (data.mode !== 'supabase' || isOwner)}
          isSimulating={isSimulating}
          simulationResult={simulationResult}
          onRunSimulation={onRunSimulation}
          onOpenChat={onOpenChat}
        />
      ) : null}
    </VStack>
  );
}
