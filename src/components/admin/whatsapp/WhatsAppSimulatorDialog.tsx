'use client';

import { useState } from 'react';
import type { z } from 'zod';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Token } from '@astryxdesign/core/Token';
import { Card } from '@astryxdesign/core/Card';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CalendarPlus,
  CalendarX2,
  Check,
  FlaskConical,
  Send,
  Smartphone,
} from 'lucide-react';
import { EmptyStateCard, StatusTag } from '@/components/ui';
import type {
  WhatsAppSimulateEventSchema,
  WhatsAppSimulateResponseDTO,
} from '@/lib/contracts';
import { formatPhoneDisplay } from '@/lib/format';
import { canonicalizeWhatsAppPhoneE164 } from '@/lib/notifications/whatsapp-inbox';

type WhatsAppSimulateEventInput = z.infer<typeof WhatsAppSimulateEventSchema>;

interface WhatsAppSimulatorDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  simulatorAllowed: boolean;
  isSimulating: boolean;
  simulationResult: WhatsAppSimulateResponseDTO | null;
  onRunSimulation: (input: WhatsAppSimulateEventInput) => Promise<boolean>;
  onOpenChat: (phoneE164: string) => void;
}

interface PresetClientOption {
  id: string;
  label: string;
  name: string;
  phone: string;
  sampleMessageId: string;
}

const PRESET_CLIENTS: readonly PresetClientOption[] = [
  {
    id: 'sofia',
    label: 'Sofía Ramírez · 222 412 3987 (Cita NL-1042)',
    name: 'Sofía Ramírez',
    phone: '+522224123987',
    sampleMessageId: 'wmsg-sofia-2',
  },
  {
    id: 'andrea',
    label: 'Andrea López · 222 876 5112 (Anticipo NL-1044)',
    name: 'Andrea López',
    phone: '+522228765112',
    sampleMessageId: 'wmsg-andrea-3',
  },
  {
    id: 'mariana',
    label: 'Mariana Torres · 222 398 7441 (Softgel NL-1043)',
    name: 'Mariana Torres',
    phone: '+522223987441',
    sampleMessageId: 'wmsg-mariana-2',
  },
  {
    id: 'paula',
    label: 'Paula Herrera · 222 210 9883 (Completada NL-1039)',
    name: 'Paula Herrera',
    phone: '+522222109883',
    sampleMessageId: 'wmsg-paula-1',
  },
  {
    id: 'valeria',
    label: 'Valeria Mendoza · 222 771 1223 (Más de 24 h sin escribir)',
    name: 'Valeria Mendoza',
    phone: '+522227711223',
    sampleMessageId: 'wmsg-valeria-1',
  },
  {
    id: 'custom',
    label: 'Otro número personalizado…',
    name: 'Daniela Prueba',
    phone: '+522229112233',
    sampleMessageId: 'wmsg-sofia-2',
  },
];

function formatSimulationEventLabel(event: string): string {
  switch (event) {
    case 'inbound_text':
      return 'Mensaje de clienta';
    case 'inbound_button':
      return 'Respuesta rápida';
    case 'booking_flow':
      return 'Cita por WhatsApp';
    case 'coexistence_echo':
      return 'Mensaje desde celular';
    case 'delivery_status':
      return 'Estado de entrega';
    default:
      return 'Prueba ejecutada';
  }
}

export function WhatsAppSimulatorDialog({
  isOpen,
  onOpenChange,
  simulatorAllowed,
  isSimulating,
  simulationResult,
  onRunSimulation,
  onOpenChat,
}: WhatsAppSimulatorDialogProps) {
  const [selectedPresetId, setSelectedPresetId] = useState<string>('sofia');
  const [customName, setCustomName] = useState('Daniela Prueba');
  const [customPhone, setCustomPhone] = useState('+522229112233');
  const [customText, setCustomText] = useState('');
  const [activeScenario, setActiveScenario] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const selectedPreset =
    PRESET_CLIENTS.find((item) => item.id === selectedPresetId) ?? PRESET_CLIENTS[0]!;
  const isCustom = selectedPresetId === 'custom';
  const targetName = (isCustom ? customName : selectedPreset.name).trim() || 'Clienta prueba';
  const rawPhone = isCustom ? customPhone : selectedPreset.phone;
  const targetPhone = canonicalizeWhatsAppPhoneE164(rawPhone);
  const latestCreatedMessageId =
    simulationResult?.createdMessages && simulationResult.createdMessages.length > 0
      ? simulationResult.createdMessages[simulationResult.createdMessages.length - 1]?.id
      : null;
  const targetMessageId = latestCreatedMessageId || selectedPreset.sampleMessageId;

  const triggerSimulation = async (scenarioKey: string, input: WhatsAppSimulateEventInput) => {
    if (isSimulating) return;
    setValidationError(null);
    setActiveScenario(scenarioKey);
    try {
      await onRunSimulation(input);
    } finally {
      setActiveScenario(null);
    }
  };

  const handlePhoneRequiredScenario = (
    scenarioKey: string,
    buildInput: (phone: string) => WhatsAppSimulateEventInput,
  ) => {
    if (!targetPhone) {
      setValidationError('Escribe un número de WhatsApp válido de al menos 10 dígitos.');
      return;
    }
    void triggerSimulation(scenarioKey, buildInput(targetPhone));
  };

  const handleCustomTextSubmit = () => {
    const cleanText = customText.trim();
    if (!cleanText) {
      setValidationError('Escribe un texto de prueba como si fuera la clienta.');
      return;
    }
    if (!targetPhone) {
      setValidationError('Escribe un número de WhatsApp válido de al menos 10 dígitos.');
      return;
    }
    void triggerSimulation('custom_text', {
      event: 'inbound_text',
      phone: targetPhone,
      clientName: targetName,
      bodyText: cleanText,
    }).then(() => {
      setCustomText('');
    });
  };

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      purpose="info"
      width="min(58rem, 94vw)"
      maxHeight="min(90dvh, calc(100dvh - 2rem))"
      padding={5}
    >
      <Layout
        header={
          <DialogHeader
            title="Simulador de pruebas de WhatsApp"
            subtitle="Prueba mensajes entrantes, respuestas automáticas, mensajes desde celular y estados de entrega."
            hasDivider
            onOpenChange={onOpenChange}
          />
        }
        content={
          <LayoutContent>
            {!simulatorAllowed ? (
              <Banner
                status="info"
                role="status"
                title="Simulador desactivado en producción"
                description="Para proteger las conversaciones reales de tus clientas, el simulador solo está disponible en modo demo o en entornos de prueba."
              />
            ) : (
              <VStack className="ad-wa-dialog-cols" gap={0}>
                <VStack gap={3} style={{ minWidth: 0 }}>
                  {validationError ? (
                    <Banner
                      status="error"
                      role="alert"
                      title={validationError}
                      isDismissable
                      onDismiss={() => setValidationError(null)}
                    />
                  ) : null}

                  <VStack gap={2} className="ad-subpanel">
                    <Selector
                      label="Clienta de prueba"
                      size="sm"
                      value={selectedPresetId}
                      isDisabled={isSimulating}
                      onChange={(val) => {
                        if (val) {
                          setSelectedPresetId(val);
                          setValidationError(null);
                        }
                      }}
                      options={PRESET_CLIENTS.map((item) => ({
                        value: item.id,
                        label: item.label,
                      }))}
                    />

                    {isCustom ? (
                      <Grid columns={{ minWidth: 160, max: 2 }} gap={2}>
                        <TextInput
                          label="Nombre"
                          size="sm"
                          value={customName}
                          onChange={setCustomName}
                          isDisabled={isSimulating}
                        />
                        <TextInput
                          label="WhatsApp (+52)"
                          size="sm"
                          placeholder="+52 222 911 2233"
                          value={customPhone}
                          onChange={setCustomPhone}
                          isDisabled={isSimulating}
                        />
                      </Grid>
                    ) : (
                      <Text type="supporting" color="secondary" hasTabularNumbers>
                        Simulando como {selectedPreset.name} ({formatPhoneDisplay(selectedPreset.phone)}).
                      </Text>
                    )}
                  </VStack>

                  <VStack gap={2}>
                    <Text size="sm" weight="semibold">
                      Escenarios en 1 clic
                    </Text>
                    <HStack gap={1.5} wrap="wrap">
                      <Button
                        type="button"
                        label="CONFIRMAR"
                        variant="secondary"
                        size="sm"
                        icon={<Check size={14} aria-hidden="true" />}
                        isLoading={isSimulating && activeScenario === 'confirm'}
                        isDisabled={isSimulating}
                        onClick={() =>
                          handlePhoneRequiredScenario('confirm', (phone) => ({
                            event: 'inbound_button',
                            phone,
                            clientName: targetName,
                            buttonAction: 'confirm',
                          }))
                        }
                      />
                      <Button
                        type="button"
                        label="REAGENDAR"
                        variant="secondary"
                        size="sm"
                        icon={<CalendarClock size={14} aria-hidden="true" />}
                        isLoading={isSimulating && activeScenario === 'reschedule'}
                        isDisabled={isSimulating}
                        onClick={() =>
                          handlePhoneRequiredScenario('reschedule', (phone) => ({
                            event: 'inbound_button',
                            phone,
                            clientName: targetName,
                            buttonAction: 'reschedule',
                          }))
                        }
                      />
                      <Button
                        type="button"
                        label="CANCELAR"
                        variant="secondary"
                        size="sm"
                        icon={<CalendarX2 size={14} aria-hidden="true" />}
                        isLoading={isSimulating && activeScenario === 'cancel'}
                        isDisabled={isSimulating}
                        onClick={() =>
                          handlePhoneRequiredScenario('cancel', (phone) => ({
                            event: 'inbound_button',
                            phone,
                            clientName: targetName,
                            buttonAction: 'cancel',
                          }))
                        }
                      />
                      <Button
                        type="button"
                        label="Agendar cita"
                        variant="secondary"
                        size="sm"
                        icon={<CalendarPlus size={14} aria-hidden="true" />}
                        isLoading={isSimulating && activeScenario === 'booking_flow'}
                        isDisabled={isSimulating}
                        onClick={() =>
                          handlePhoneRequiredScenario('booking_flow', (phone) => ({
                            event: 'booking_flow',
                            phone,
                            clientName: targetName,
                          }))
                        }
                      />
                      <Button
                        type="button"
                        label="Desde celular"
                        variant="secondary"
                        size="sm"
                        icon={<Smartphone size={14} aria-hidden="true" />}
                        isLoading={isSimulating && activeScenario === 'coexistence_echo'}
                        isDisabled={isSimulating}
                        onClick={() =>
                          handlePhoneRequiredScenario('coexistence_echo', (phone) => ({
                            event: 'coexistence_echo',
                            phone,
                            clientName: targetName,
                            bodyText:
                              '¡Hola! Te confirmo desde el celular del estudio que ya tenemos listo tu espacio.',
                          }))
                        }
                      />
                      <Button
                        type="button"
                        label="Error de entrega"
                        variant="ghost"
                        size="sm"
                        icon={<AlertTriangle size={14} aria-hidden="true" />}
                        isLoading={isSimulating && activeScenario === 'delivery_failed'}
                        isDisabled={isSimulating}
                        onClick={() =>
                          void triggerSimulation('delivery_failed', {
                            event: 'delivery_status',
                            messageId: targetMessageId,
                            status: 'failed',
                            errorCode: '131047',
                            errorMessage:
                              'Pasaron más de 24 horas desde el último mensaje de la clienta (simulado); usa una plantilla.',
                          })
                        }
                      />
                    </HStack>
                  </VStack>

                  <HStack gap={2} align="end" wrap="wrap">
                    <VStack style={{ flex: '1 1 12rem', minWidth: 0 }}>
                      <TextInput
                        label="Mensaje entrante libre"
                        size="sm"
                        placeholder="Ej. Hola, ¿tienen lugar hoy a las 4:00 p.m.?"
                        value={customText}
                        onChange={setCustomText}
                        isDisabled={isSimulating}
                      />
                    </VStack>
                    <Button
                      type="button"
                      label={isSimulating && activeScenario === 'custom_text' ? 'Simulando…' : 'Simular'}
                      variant="primary"
                      size="sm"
                      icon={<Send size={14} aria-hidden="true" />}
                      isLoading={isSimulating && activeScenario === 'custom_text'}
                      isDisabled={isSimulating || !customText.trim()}
                      onClick={handleCustomTextSubmit}
                    />
                  </HStack>
                </VStack>

                <VStack gap={3} style={{ minWidth: 0 }}>
                  {simulationResult ? (
                    <VStack role="status" aria-live="polite">
                      <Card variant="blue" padding={4}>
                        <VStack gap={3}>
                          <HStack justify="between" align="center" wrap="wrap" gap={2}>
                            <HStack gap={1.5} align="center" wrap="wrap">
                              <StatusTag
                                tone={simulationResult.ok ? 'success' : 'warning'}
                                showDot
                                label={simulationResult.ok ? 'Prueba completada' : 'Sin cambios'}
                              />
                              <Token
                                size="sm"
                                label={formatSimulationEventLabel(simulationResult.event)}
                              />
                              {simulationResult.bookingCode ? (
                                <Token
                                  size="sm"
                                  color="green"
                                  label={`Cita ${simulationResult.bookingCode}`}
                                />
                              ) : null}
                            </HStack>
                            {simulationResult.phoneE164 ? (
                              <Button
                                type="button"
                                label="Ver en Mensajes"
                                variant="secondary"
                                size="sm"
                                icon={<ArrowRight size={14} aria-hidden="true" />}
                                onClick={() => {
                                  onOpenChange(false);
                                  onOpenChat(simulationResult.phoneE164);
                                }}
                              />
                            ) : null}
                          </HStack>

                          {simulationResult.sideEffectSummary ? (
                            <Text size="sm" weight="medium">
                              {simulationResult.sideEffectSummary}
                            </Text>
                          ) : null}

                          {simulationResult.replyText ? (
                            <VStack gap={1}>
                              <Text type="supporting" color="secondary" weight="semibold">
                                Respuesta automática generada
                              </Text>
                              <Text
                                type="supporting"
                                color="secondary"
                                textWrap="pretty"
                                className="ad-msg-preview"
                              >
                                {simulationResult.replyText}
                              </Text>
                            </VStack>
                          ) : null}

                          <HStack gap={1.5} wrap="wrap">
                            <StatusTag
                              tone="neutral"
                              hasTabularNumbers
                              label={`${simulationResult.createdMessages.length} ${simulationResult.createdMessages.length === 1 ? 'mensaje' : 'mensajes'}`}
                            />
                            {simulationResult.processed.attendanceConfirmed > 0 ? (
                              <StatusTag
                                tone="success"
                                hasTabularNumbers
                                label={`${simulationResult.processed.attendanceConfirmed} confirmada`}
                              />
                            ) : null}
                            {simulationResult.processed.echoes > 0 ? (
                              <StatusTag
                                tone="info"
                                hasTabularNumbers
                                label={`${simulationResult.processed.echoes} desde celular`}
                              />
                            ) : null}
                            {simulationResult.processed.statuses > 0 ? (
                              <StatusTag
                                tone="warning"
                                hasTabularNumbers
                                label={`${simulationResult.processed.statuses} estado`}
                              />
                            ) : null}
                          </HStack>
                        </VStack>
                      </Card>
                    </VStack>
                  ) : (
                    <VStack className="ad-subpanel" padding={4}>
                      <EmptyStateCard
                        framed={false}
                        isCompact
                        icon={<FlaskConical size={20} aria-hidden="true" />}
                        title="Sin pruebas ejecutadas aún"
                        description="Elige una clienta a la izquierda y dispara un escenario para ver aquí la respuesta automática."
                      />
                    </VStack>
                  )}
                </VStack>
              </VStack>
            )}
          </LayoutContent>
        }
      />
    </Dialog>
  );
}
