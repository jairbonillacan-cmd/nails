'use client';

import type React from 'react';
import { useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { TextArea } from '@astryxdesign/core/TextArea';
import { ExternalLink, FileText, Send } from 'lucide-react';
import type {
  WhatsAppThreadBookingContextDTO,
  WhatsAppThreadSummaryDTO,
} from '@/lib/contracts';
import { isImeComposingKeyEvent } from '@/lib/keyboard/ime';
import { buildWhatsAppQuickReplies } from '@/lib/notifications/whatsapp-inbox';
import {
  buildWaMeDirectUrl,
  normalizeWhatsAppActionResult,
  type WhatsAppInboxActionResult,
  type WhatsAppSendMessageInput,
} from './whatsappUiHelpers';

interface WhatsAppComposerProps {
  thread: WhatsAppThreadSummaryDTO;
  nextBooking: WhatsAppThreadBookingContextDTO | null;
  quickReplies: ReadonlyArray<{ id: string; label: string; text: string }>;
  waMeUrl: string;
  isWindowOpen: boolean;
  isSending: boolean;
  quotaPercent: number;
  quotaReached: boolean;
  studioName: string;
  studioAddress?: string;
  timezone: string;
  appUrl?: string;
  onOpenTemplateDialog: () => void;
  onSendMessage: (input: WhatsAppSendMessageInput) => Promise<WhatsAppInboxActionResult>;
}

export function WhatsAppComposer({
  thread,
  nextBooking,
  quickReplies,
  waMeUrl,
  isWindowOpen,
  isSending,
  quotaPercent,
  quotaReached,
  studioName,
  studioAddress,
  timezone,
  appUrl,
  onOpenTemplateDialog,
  onSendMessage,
}: WhatsAppComposerProps) {
  const [draftText, setDraftText] = useState('');
  const [sendError, setSendError] = useState<{
    message: string;
    fallbackWaMeUrl: string | null;
  } | null>(null);

  const resolvedQuickReplies = useMemo(() => {
    if (quickReplies.length > 0) return quickReplies;
    return buildWhatsAppQuickReplies({
      clientName: thread.contactName,
      salonName: studioName,
      address: studioAddress,
      timezone,
      nextBooking,
      appUrl,
    });
  }, [quickReplies, thread.contactName, studioName, studioAddress, timezone, nextBooking, appUrl]);

  const directWaMeHref = draftText.trim()
    ? buildWaMeDirectUrl(thread.phoneE164, draftText)
    : waMeUrl || buildWaMeDirectUrl(thread.phoneE164);

  const submitFreeText = async () => {
    const cleaned = draftText.trim();
    if (!cleaned || isSending || quotaReached || !isWindowOpen) return;
    setSendError(null);
    const outcome = normalizeWhatsAppActionResult(
      await onSendMessage({
        mode: 'text',
        threadId: thread.id,
        clientId: thread.clientId ?? undefined,
        phoneE164: thread.phoneE164,
        contactName: thread.contactName,
        bookingId: nextBooking?.bookingId ?? null,
        bodyText: cleaned,
      }),
      'No se pudo enviar el mensaje por WhatsApp.',
    );

    if (outcome.ok) {
      setDraftText('');
    } else {
      setSendError({
        message: outcome.error ?? 'No se pudo enviar el mensaje.',
        fallbackWaMeUrl: outcome.fallbackWaMeUrl,
      });
    }
  };

  const handleTextFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submitFreeText();
  };

  const handleTextKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !isImeComposingKeyEvent(e)) {
      e.preventDefault();
      void submitFreeText();
    }
  };

  return (
    <VStack as="footer" className="ad-wa-composer" gap={2} aria-label="Redactor de WhatsApp">
      {quotaReached ? (
        <Banner
          status="warning"
          role="status"
          title="Límite mensual alcanzado (100%)"
          description="Continúa desde tu WhatsApp directo para evitar cobros extra."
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
          title={`Has usado el ${quotaPercent}% de tu límite mensual`}
        />
      ) : null}

      {sendError ? (
        <Banner
          status="error"
          role="alert"
          title={sendError.message}
          isDismissable
          onDismiss={() => setSendError(null)}
          endContent={
            sendError.fallbackWaMeUrl ? (
              <Button
                label="Abrir en WhatsApp"
                variant="secondary"
                size="sm"
                icon={<ExternalLink size={14} aria-hidden="true" />}
                href={sendError.fallbackWaMeUrl}
                target="_blank"
                rel="noopener noreferrer"
              />
            ) : undefined
          }
        />
      ) : null}

      {!isWindowOpen ? (
        <HStack
          className="ad-wa-closed-bar"
          justify="between"
          align="center"
          gap={2}
          wrap="wrap"
        >
          <VStack gap={0.5} style={{ minWidth: 0, flex: '1 1 14rem' }}>
            <Text size="sm" weight="semibold">
              Ventana de 24 h cerrada
            </Text>
            <Text type="supporting" color="secondary" size="sm">
              Para escribirle de nuevo usa una plantilla preaprobada o abre tu WhatsApp.
            </Text>
          </VStack>
          <HStack gap={1.5} align="center" wrap="wrap">
            <Button
              type="button"
              label="Elegir plantilla"
              variant="primary"
              size="sm"
              icon={<FileText size={14} aria-hidden="true" />}
              isDisabled={isSending || quotaReached}
              onClick={onOpenTemplateDialog}
            />
            <Button
              label="Abrir en WhatsApp"
              variant="secondary"
              size="sm"
              icon={<ExternalLink size={14} aria-hidden="true" />}
              href={directWaMeHref}
              target="_blank"
              rel="noopener noreferrer"
            />
          </HStack>
        </HStack>
      ) : (
        <VStack gap={1.5}>
          {resolvedQuickReplies.length > 0 ? (
            <HStack
              className="ad-wa-quick-replies"
              gap={1}
              align="center"
              wrap="wrap"
              aria-label="Respuestas rápidas"
            >
              {resolvedQuickReplies.map((reply) => (
                <Button
                  key={reply.id}
                  type="button"
                  label={reply.label}
                  variant="secondary"
                  size="sm"
                  isDisabled={isSending || quotaReached}
                  onClick={() => setDraftText(reply.text)}
                />
              ))}
            </HStack>
          ) : null}

          <form onSubmit={handleTextFormSubmit}>
            <VStack gap={1.5}>
              <TextArea
                label={`Escribir mensaje a ${thread.contactName}`}
                isLabelHidden
                placeholder={`Escribe un mensaje para ${thread.contactName}…`}
                rows={2}
                value={draftText}
                onChange={setDraftText}
                onKeyDown={handleTextKeyDown}
                isDisabled={isSending || quotaReached}
              />
              <HStack justify="between" align="center" gap={2} wrap="wrap">
                <HStack gap={1.5} align="center" wrap="wrap">
                  <Button
                    type="button"
                    label="Plantilla"
                    variant="ghost"
                    size="sm"
                    icon={<FileText size={14} aria-hidden="true" />}
                    isDisabled={isSending || quotaReached}
                    onClick={onOpenTemplateDialog}
                  />
                  <Text type="supporting" color="secondary" className="ad-hide-touch">
                    Enter envía · Shift+Enter salto
                  </Text>
                </HStack>
                <Button
                  type="submit"
                  label={isSending ? 'Enviando…' : 'Enviar'}
                  variant="primary"
                  size="sm"
                  icon={<Send size={14} aria-hidden="true" />}
                  isLoading={isSending}
                  isDisabled={isSending || quotaReached || !draftText.trim()}
                />
              </HStack>
            </VStack>
          </form>
        </VStack>
      )}
    </VStack>
  );
}
