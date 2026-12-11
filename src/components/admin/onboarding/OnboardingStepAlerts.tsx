'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Divider } from '@astryxdesign/core/Divider';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { List, ListItem } from '@astryxdesign/core/List';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import {
  ArrowLeft,
  Bell,
  CalendarPlus,
  CheckCircle2,
  LayoutDashboard,
  Mail,
  Sparkles,
  Volume2,
} from 'lucide-react';
import {
  ActionRow,
  CopyableField,
  StatusTag,
  SurfaceCard,
} from '@/components/ui';
import {
  agendaHref,
  ajustesHref,
  equipoHref,
  horariosHref,
  marcaHref,
  resumenHref,
  serviciosHref,
} from '@/lib/admin-links';
import { formatCurrency, formatDuration } from '@/lib/format';

interface OnboardingStepAlertsProps {
  displaySalonName: string;
  address: string;
  bookingUrl: string;
  depositEnabled: boolean;
  depositAmountMxn: number;
  depositBank: string;
  currency: 'MXN' | 'USD';
  serviceName: string;
  serviceDurationMinutes: number;
  soundAlertsEnabled: boolean;
  notificationPermission: NotificationPermission | 'unsupported';
  activeStaffCount: number;
  staffWithNotificationEmailCount: number;
  isDemoMode: boolean;
  notifDialogOpen: boolean;
  saving: boolean;
  onSetNotifDialogOpen: (open: boolean) => void;
  onTestChime: () => void;
  onActivateNotifications: () => void;
  onBackToSteps: () => void;
}

export function OnboardingStepAlerts({
  displaySalonName,
  address,
  bookingUrl,
  depositEnabled,
  depositAmountMxn,
  depositBank,
  currency,
  serviceName,
  serviceDurationMinutes,
  soundAlertsEnabled,
  notificationPermission,
  activeStaffCount,
  staffWithNotificationEmailCount,
  isDemoMode,
  notifDialogOpen,
  saving,
  onSetNotifDialogOpen,
  onTestChime,
  onActivateNotifications,
  onBackToSteps,
}: OnboardingStepAlertsProps) {
  return (
    <>
      <SurfaceCard padded>
        <VStack key="wizard-step-live" gap={5}>
          <VStack gap={2}>
            <HStack gap={2} align="center">
              <StatusDot variant="success" label="Lista para compartir" />
              <StatusTag tone="success" label="¡Todo listo!" className="fx-pop" />
            </HStack>
            <Heading level={2} className="lk-serif ad-h2">
              ¡{displaySalonName} está lista para recibir citas!
            </Heading>
            <Text color="secondary">
              Ya puedes pegar tu enlace en Instagram, enviarlo por WhatsApp o imprimir tu QR para el mostrador.
            </Text>
          </VStack>

          <CopyableField
            label="Tu enlace de citas (para tu bio de Instagram o WhatsApp)"
            value={bookingUrl}
            copyLabel="Copiar enlace"
            copiedLabel="Enlace copiado"
            feedbackMessage="Enlace de citas copiado"
            monospace
            endExtra={
              <Button
                label="Abrir mi agenda"
                variant="secondary"
                size="md"
                href="/reservar"
              />
            }
          />

          <SurfaceCard>
            <VStack as="ul" className="ad-row-list" gap={0}>
              <li>
                <ActionRow
                  leading={<CheckCircle2 size={18} aria-hidden="true" />}
                  title="Salón configurado"
                  subtitle={`${displaySalonName} · ${address || 'Puebla, México'}`}
                  status={<StatusTag tone="success" label="Listo" />}
                  actions={
                    <HStack gap={1.5} wrap="wrap">
                      <Button label="Mi página" variant="ghost" size="sm" href={marcaHref()} />
                      <Button label="Equipo" variant="ghost" size="sm" href={equipoHref()} />
                    </HStack>
                  }
                />
              </li>
              <li>
                <ActionRow
                  leading={<CheckCircle2 size={18} aria-hidden="true" />}
                  title="Anticipo"
                  meta={
                    depositEnabled
                      ? `${formatCurrency(Math.round(depositAmountMxn * 100), currency)} · ${depositBank || 'Transferencia'}`
                      : 'Sin anticipo obligatorio'
                  }
                  status={<StatusTag tone="success" label="Listo" />}
                  actions={
                    <Button
                      label="Editar cobros"
                      variant="ghost"
                      size="sm"
                      href={ajustesHref({ tab: 'cobro', focus: 'clabe' })}
                    />
                  }
                />
              </li>
              <li>
                <ActionRow
                  leading={<CheckCircle2 size={18} aria-hidden="true" />}
                  title="Turnos y servicio estrella"
                  subtitle={`${serviceName.trim() || 'Rubber'} · ${formatDuration(serviceDurationMinutes)}`}
                  status={<StatusTag tone="success" label="Listo" />}
                  actions={
                    <HStack gap={1.5} wrap="wrap">
                      <Button label="Horarios" variant="ghost" size="sm" href={horariosHref()} />
                      <Button label="Servicios" variant="ghost" size="sm" href={serviciosHref()} />
                    </HStack>
                  }
                />
              </li>
              <li>
                <ActionRow
                  leading={<Mail size={18} aria-hidden="true" />}
                  title="Correos de aviso del equipo"
                  subtitle={
                    activeStaffCount > 0 && staffWithNotificationEmailCount >= activeStaffCount
                      ? `${staffWithNotificationEmailCount} de ${activeStaffCount} especialistas reciben avisos por correo`
                      : `${staffWithNotificationEmailCount} de ${activeStaffCount} especialistas con correo configurado`
                  }
                  status={
                    <StatusTag
                      tone={
                        activeStaffCount > 0 && staffWithNotificationEmailCount >= activeStaffCount
                          ? 'success'
                          : 'warning'
                      }
                      label={
                        activeStaffCount > 0 && staffWithNotificationEmailCount >= activeStaffCount
                          ? 'Listo'
                          : 'Pendiente'
                      }
                    />
                  }
                  actions={
                    <Button label="Configurar correos" variant="ghost" size="sm" href={equipoHref()} />
                  }
                />
              </li>
              <li>
                <ActionRow
                  leading={<Sparkles size={18} aria-hidden="true" />}
                  title="Arrancar operación real"
                  subtitle={
                    isDemoMode
                      ? 'Estás viendo datos de ejemplo. Al conectar Supabase podrás iniciar tu agenda real limpia.'
                      : 'Revisa y limpia citas o movimientos de prueba antes de compartir tu enlace público.'
                  }
                  status={
                    <StatusTag
                      tone={isDemoMode ? 'info' : 'neutral'}
                      label={isDemoMode ? 'Modo demo' : 'Producción'}
                    />
                  }
                  actions={
                    <HStack gap={1.5} wrap="wrap">
                      <Button label="Revisar agenda" variant="ghost" size="sm" href={agendaHref()} />
                      <Button label="Seguridad" variant="ghost" size="sm" href={ajustesHref({ tab: 'seguridad' })} />
                    </HStack>
                  }
                />
              </li>
            </VStack>
          </SurfaceCard>

          <HStack
            className="ad-subpanel"
            justify="between"
            align="center"
            wrap="wrap"
            gap={3}
          >
            <HStack gap={2} align="center" className="rb-grow">
              <Bell size={18} aria-hidden="true" />
              <VStack gap={0.5} className="rb-grow">
                <Text weight="semibold" size="sm">
                  Sonido de nuevas citas
                </Text>
                <Text type="supporting" color="secondary">
                  {soundAlertsEnabled
                    ? 'Te avisará con un sonido suave cuando llegue una reserva.'
                    : 'Sonido en silencio por ahora.'}{' '}
                  Notificaciones:{' '}
                  {notificationPermission === 'granted'
                    ? 'activas'
                    : notificationPermission === 'denied'
                      ? 'bloqueadas'
                      : notificationPermission === 'unsupported'
                        ? 'no disponibles en este navegador'
                        : 'pendientes'}
                  .
                </Text>
              </VStack>
            </HStack>
            <HStack gap={2} wrap="wrap">
              <Button
                type="button"
                label="Probar sonido"
                variant="secondary"
                size="sm"
                icon={<Volume2 size={15} aria-hidden="true" />}
                onClick={onTestChime}
              />
              <Button
                type="button"
                label="Activar avisos"
                variant="secondary"
                size="sm"
                icon={<Bell size={15} aria-hidden="true" />}
                onClick={() => onSetNotifDialogOpen(true)}
              />
            </HStack>
          </HStack>

          <Divider />

          <HStack justify="between" align="center" wrap="wrap" gap={3}>
            <Button
              type="button"
              label="Editar pasos anteriores"
              variant="ghost"
              icon={<ArrowLeft size={15} aria-hidden="true" />}
              onClick={onBackToSteps}
            />
            <HStack gap={2} wrap="wrap">
              <Button
                label="Ir al inicio"
                variant="secondary"
                href={resumenHref()}
                icon={<LayoutDashboard size={16} aria-hidden="true" />}
              />
              <Button
                label="Agendar primera cita"
                variant="primary"
                href={agendaHref({ new: true })}
                icon={<CalendarPlus size={16} aria-hidden="true" />}
              />
            </HStack>
          </HStack>
        </VStack>
      </SurfaceCard>

      <Dialog
        isOpen={notifDialogOpen}
        onOpenChange={onSetNotifDialogOpen}
        width="min(30rem, 94vw)"
        maxHeight="min(90dvh, calc(100dvh - 2rem))"
        padding={5}
        purpose="info"
      >
        <Layout
          header={
            <DialogHeader
              title="Entérate cuando alguien agende"
              subtitle="Recibe avisos suaves mientras trabajas en mesa"
              hasDivider
              onOpenChange={onSetNotifDialogOpen}
            />
          }
          content={
            <LayoutContent>
              <List hasDividers>
                <ListItem
                  label="Nuevas citas y cambios"
                  description={
                    <Text type="supporting" color="secondary">
                      Aviso inmediato cuando una clienta reserva, cambia de hora o cancela.
                    </Text>
                  }
                  startContent={<CalendarPlus size={17} aria-hidden="true" />}
                />
                <ListItem
                  label="Anticipos listos para revisar"
                  description={
                    <Text type="supporting" color="secondary">
                      Te avisamos cuando una clienta sube su comprobante.
                    </Text>
                  }
                  startContent={<Bell size={17} aria-hidden="true" />}
                />
                <ListItem
                  label="Timbre suave de nueva cita"
                  description={
                    <Text type="supporting" color="secondary">
                      Puedes silenciarlo cuando quieras desde el menú del salón.
                    </Text>
                  }
                  startContent={<Volume2 size={17} aria-hidden="true" />}
                />
              </List>
            </LayoutContent>
          }
          footer={
            <LayoutFooter hasDivider>
              <HStack justify="end" gap={2} wrap="wrap">
                <Button
                  type="button"
                  label="Ahora no"
                  variant="secondary"
                  onClick={() => onSetNotifDialogOpen(false)}
                />
                <Button
                  type="button"
                  label="Activar avisos"
                  variant="primary"
                  icon={<Bell size={15} aria-hidden="true" />}
                  isLoading={saving}
                  onClick={onActivateNotifications}
                />
              </HStack>
            </LayoutFooter>
          }
        />
      </Dialog>
    </>
  );
}
