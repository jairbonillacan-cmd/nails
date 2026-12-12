'use client';

import { useId, useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Token } from '@astryxdesign/core/Token';
import { ExternalLink, Send } from 'lucide-react';
import type {
  WhatsAppTemplateCatalogItemDTO,
  WhatsAppThreadBookingContextDTO,
  WhatsAppThreadSummaryDTO,
} from '@/lib/contracts';
import {
  FORM_SUBMIT_OK,
  formSubmitError,
  type FormSubmitResult,
} from '@/lib/forms/form-submit';
import {
  WHATSAPP_TEMPLATE_CATALOG,
  getWhatsAppTemplateCatalogItem,
  renderWhatsAppTemplatePreview,
} from '@/lib/notifications/whatsapp-inbox';
import type { WhatsAppTemplateConfig, WhatsAppTemplateTriggerKey } from '@/lib/types';
import { FormDialog } from '@/components/ui/FormDialog';
import {
  buildWaMeDirectUrl,
  filterManualWhatsAppTemplates,
  normalizeWhatsAppActionResult,
  prefillWhatsAppTemplateParameters,
  resolveConfiguredTemplateName,
  type WhatsAppInboxActionResult,
  type WhatsAppSendMessageInput,
} from './whatsappUiHelpers';

interface WhatsAppTemplateComposerDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  thread: WhatsAppThreadSummaryDTO;
  nextBooking: WhatsAppThreadBookingContextDTO | null;
  templates: readonly WhatsAppTemplateConfig[];
  templateCatalog: readonly WhatsAppTemplateCatalogItemDTO[];
  quotaPercent: number;
  quotaReached: boolean;
  studioAddress?: string;
  timezone: string;
  appUrl?: string;
  onSendMessage: (input: WhatsAppSendMessageInput) => Promise<WhatsAppInboxActionResult>;
}

export function WhatsAppTemplateComposerDialog({
  isOpen,
  onOpenChange,
  thread,
  nextBooking,
  templates,
  templateCatalog,
  quotaPercent,
  quotaReached,
  studioAddress,
  timezone,
  appUrl,
  onSendMessage,
}: WhatsAppTemplateComposerDialogProps) {
  const formId = useId();
  const effectiveCatalog =
    templateCatalog.length > 0 ? templateCatalog : WHATSAPP_TEMPLATE_CATALOG;
  const selectableTemplates = useMemo(
    () => filterManualWhatsAppTemplates(effectiveCatalog, templates),
    [effectiveCatalog, templates],
  );
  const defaultTrigger: WhatsAppTemplateTriggerKey =
    (nextBooking &&
      selectableTemplates.find((tpl) => tpl.triggerKey === 'reminder_24h')?.triggerKey) ||
    selectableTemplates[0]?.triggerKey ||
    'booking_confirmed';

  const [wasOpen, setWasOpen] = useState(isOpen);
  const [selectedTrigger, setSelectedTrigger] =
    useState<WhatsAppTemplateTriggerKey>(defaultTrigger);
  const [templateParams, setTemplateParams] = useState<string[]>(() =>
    prefillWhatsAppTemplateParameters(defaultTrigger, {
      clientName: thread.contactName,
      studioAddress,
      nextBooking,
      timezone,
      appUrl,
    }),
  );
  const [fallbackWaMeUrl, setFallbackWaMeUrl] = useState<string | null>(null);

  if (wasOpen !== isOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setSelectedTrigger(defaultTrigger);
      setTemplateParams(
        prefillWhatsAppTemplateParameters(defaultTrigger, {
          clientName: thread.contactName,
          studioAddress,
          nextBooking,
          timezone,
          appUrl,
        }),
      );
      setFallbackWaMeUrl(null);
    }
  }

  const activeSpec = getWhatsAppTemplateCatalogItem(selectedTrigger);
  const previewText = useMemo(
    () => renderWhatsAppTemplatePreview(selectedTrigger, templateParams),
    [selectedTrigger, templateParams],
  );
  const templateOptions = useMemo(
    () =>
      selectableTemplates.map((tpl) => ({
        value: tpl.triggerKey,
        label: tpl.friendlyTitle,
        description: tpl.description,
      })),
    [selectableTemplates],
  );
  const directWaMeHref = buildWaMeDirectUrl(thread.phoneE164, previewText);

  const handleSelectTemplate = (nextVal: string) => {
    const matched = selectableTemplates.find((tpl) => tpl.triggerKey === nextVal);
    if (!matched) return;
    setSelectedTrigger(matched.triggerKey);
    setTemplateParams(
      prefillWhatsAppTemplateParameters(matched.triggerKey, {
        clientName: thread.contactName,
        studioAddress,
        nextBooking,
        timezone,
        appUrl,
      }),
    );
    setFallbackWaMeUrl(null);
  };

  const handleParamChange = (index: number, nextValue: string) => {
    setTemplateParams((prev) => prev.map((item, idx) => (idx === index ? nextValue : item)));
  };

  const handleSubmit = async (): Promise<FormSubmitResult> => {
    setFallbackWaMeUrl(null);
    const sanitizedParams = activeSpec.parameterLabels.map((_, idx) => {
      const value = templateParams[idx]?.trim();
      return value && value.length > 0 ? value : activeSpec.exampleParameters[idx] ?? '-';
    });

    const outcome = normalizeWhatsAppActionResult(
      await onSendMessage({
        mode: 'template',
        threadId: thread.id,
        clientId: thread.clientId ?? undefined,
        phoneE164: thread.phoneE164,
        contactName: thread.contactName,
        bookingId: nextBooking?.bookingId ?? null,
        triggerKey: selectedTrigger,
        templateName: resolveConfiguredTemplateName(selectedTrigger, templates),
        parameters: sanitizedParams,
      }),
      'No se pudo enviar el mensaje preaprobado de WhatsApp.',
    );

    if (!outcome.ok) {
      if (outcome.fallbackWaMeUrl) {
        setFallbackWaMeUrl(outcome.fallbackWaMeUrl);
      }
      return formSubmitError(outcome.error);
    }
    return FORM_SUBMIT_OK;
  };

  const regularParams = activeSpec.parameterLabels
    .map((paramLabel, idx) => ({ paramLabel, idx }))
    .filter(({ paramLabel }) => !paramLabel.toLowerCase().includes('enlace'));
  const linkParams = activeSpec.parameterLabels
    .map((paramLabel, idx) => ({ paramLabel, idx }))
    .filter(({ paramLabel }) => paramLabel.toLowerCase().includes('enlace'));

  return (
    <FormDialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={`Enviar plantilla a ${thread.contactName}`}
      subtitle="Mensajes preaprobados por Meta para reactivar conversaciones después de 24 h."
      width="min(56rem, 94vw)"
      submitFooter={{
        formId,
        submitLabel: 'Enviar plantilla',
        submitIcon: <Send size={14} aria-hidden="true" />,
        blockedReason: quotaReached
          ? 'Límite mensual alcanzado: continúa desde tu WhatsApp.'
          : null,
      }}
    >
      {(controls) => (
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            controls.submit(handleSubmit);
          }}
        >
          <VStack gap={3}>
            {quotaReached ? (
              <Banner
                status="warning"
                role="status"
                title="Límite mensual de WhatsApp alcanzado (100%)"
                description="Para evitar cargos extra, envía este mensaje directamente desde tu WhatsApp."
                endContent={
                  <Button
                    label="Abrir en WhatsApp"
                    variant="secondary"
                    size="sm"
                    icon={<ExternalLink size={14} aria-hidden="true" />}
                    href={directWaMeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                }
              />
            ) : quotaPercent >= 80 ? (
              <Banner
                status="warning"
                role="status"
                title={`Has usado el ${quotaPercent}% de tu límite mensual de WhatsApp`}
                description="Responde dentro de las primeras 24 horas para ahorrar envíos de plantilla."
              />
            ) : null}

            <VStack className="ad-wa-dialog-cols" gap={0}>
              <VStack gap={3} style={{ minWidth: 0 }}>
                <Selector
                  label="Plantilla preaprobada"
                  size="sm"
                  value={selectedTrigger}
                  options={templateOptions}
                  onChange={handleSelectTemplate}
                />

                {regularParams.length > 0 ? (
                  <Grid columns={{ minWidth: 140, max: 2 }} gap={2}>
                    {regularParams.map(({ paramLabel, idx }) => (
                      <TextInput
                        key={`${selectedTrigger}-p-${idx}`}
                        label={paramLabel}
                        size="sm"
                        placeholder={activeSpec.exampleParameters[idx] ?? ''}
                        value={templateParams[idx] ?? ''}
                        onChange={(nextVal) => handleParamChange(idx, nextVal)}
                      />
                    ))}
                  </Grid>
                ) : null}

                {linkParams.map(({ paramLabel, idx }) => (
                  <TextInput
                    key={`${selectedTrigger}-p-${idx}`}
                    label={paramLabel}
                    size="sm"
                    placeholder={activeSpec.exampleParameters[idx] ?? ''}
                    value={templateParams[idx] ?? ''}
                    onChange={(nextVal) => handleParamChange(idx, nextVal)}
                  />
                ))}
              </VStack>

              <VStack gap={3} style={{ minWidth: 0 }}>
                <VStack className="ad-wa-template-preview" gap={2}>
                  <HStack justify="between" align="center" gap={2} wrap="wrap">
                    <Text type="supporting" color="secondary" weight="semibold">
                      Vista previa en WhatsApp
                    </Text>
                    <Token size="sm" label={activeSpec.friendlyTitle} />
                  </HStack>
                  <Text size="sm" textWrap="pretty">
                    {previewText}
                  </Text>
                  {activeSpec.quickReplyButtons && activeSpec.quickReplyButtons.length > 0 ? (
                    <HStack gap={1.5} wrap="wrap">
                      {activeSpec.quickReplyButtons.map((btnLabel) => (
                        <Token key={btnLabel} size="sm" label={btnLabel} />
                      ))}
                    </HStack>
                  ) : null}
                </VStack>

                <HStack justify="between" align="center" gap={2} wrap="wrap" className="ad-subpanel">
                  <Text type="supporting" color="secondary" size="sm">
                    ¿Prefieres enviarlo desde tu teléfono?
                  </Text>
                  <Button
                    label="Abrir en WhatsApp"
                    variant="secondary"
                    size="sm"
                    icon={<ExternalLink size={14} aria-hidden="true" />}
                    href={fallbackWaMeUrl ?? directWaMeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                  />
                </HStack>
              </VStack>
            </VStack>
          </VStack>
        </form>
      )}
    </FormDialog>
  );
}
