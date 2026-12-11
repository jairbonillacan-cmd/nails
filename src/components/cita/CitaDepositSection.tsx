'use client';

import { BrandIcon } from '@/components/brand/BrandIcon';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Check, ExternalLink } from 'lucide-react';
import { CopyableField } from '@/components/ui/CopyableField';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { resolveDepositInstructions } from '@/lib/cita/cita-settings';
import { formatCurrency } from '@/lib/format';
import type { PublicSettingsDTO } from '@/lib/public-dto';
import { hasConfiguredDeposit } from '../booking/bookingHelpers';
import { CitaDepositProofUpload } from './CitaDepositProofUpload';
import {
  appendManageTokenToMediaUrl,
  isDisplayableMediaUrl,
  resolveSafeHttpUrl,
  type PublicManageBooking,
} from './types';

interface CitaDepositSectionProps {
  booking: PublicManageBooking;
  settings: PublicSettingsDTO;
  isUploading: boolean;
  isCreatingCheckout?: boolean;
  justUploadedMessage?: string | null;
  uploadError?: string | null;
  onClearUploadError?: () => void;
  onUploadProof: (dataUrl: string, speiTrackingKey?: string) => Promise<boolean>;
  onCreateCheckout?: () => Promise<void>;
}

export function CitaDepositSection({
  booking,
  settings,
  isUploading,
  isCreatingCheckout = false,
  justUploadedMessage = null,
  uploadError = null,
  onClearUploadError,
  onUploadProof,
  onCreateCheckout,
}: CitaDepositSectionProps) {
  const isPendingDeposit =
    booking.status === 'pending_confirmation' || booking.status === 'pending_payment';
  if (!isPendingDeposit) return null;

  const safeCheckoutUrl = resolveSafeHttpUrl(booking.checkoutUrl);
  const canCreateOnlineCheckout =
    !safeCheckoutUrl &&
    Boolean(onCreateCheckout) &&
    (settings.paymentMode === 'mercadopago' || settings.paymentMode === 'stripe');
  const showSpei = hasConfiguredDeposit(settings, booking.depositAmountCents);
  const customDepositInstructions = settings.depositInstructions?.trim() || null;
  const depositInstructionsCopy = resolveDepositInstructions(settings.depositInstructions);

  if (!showSpei && !safeCheckoutUrl && !canCreateOnlineCheckout) {
    return (
      <SurfaceCard
        id="ck-deposit-title"
        tone="accent"
        padded
        headingLevel={2}
        title="Tu solicitud está en revisión"
        subtitle="Siguiente paso · En revisión por el estudio"
        icon={<BrandIcon name="pago-despues" size={1.375} className="lk-cereza-text" />}
        className="ck-panel rb-deposit fx-fade-up"
      >
        <Text type="supporting" textWrap="pretty">
          {customDepositInstructions ??
            `Ya recibimos tu cita en ${settings.name}. En breve confirmaremos tu horario y te avisaremos por WhatsApp.`}
        </Text>
      </SurfaceCard>
    );
  }

  const effectiveDepositCents =
    booking.depositAmountCents > 0
      ? booking.depositAmountCents
      : Math.max(0, settings.depositAmountCents ?? 0);
  const displayAmount = formatCurrency(effectiveDepositCents, settings.currency);
  const beneficiary = settings.depositBeneficiary || settings.depositAccountHolder;
  const hasExistingProof = Boolean(booking.paymentProofUrl?.trim());
  const isExternalProofLink =
    booking.proofDeliveryMethod === 'web_link' ||
    Boolean(booking.paymentProofUrl?.startsWith('https://'));
  const authorizedProofUrl = appendManageTokenToMediaUrl(booking.paymentProofUrl, booking.manageToken);
  const canPreviewProof = !isExternalProofLink && isDisplayableMediaUrl(authorizedProofUrl);
  const safeExternalProofUrl = isExternalProofLink
    ? resolveSafeHttpUrl(booking.paymentProofUrl)
    : null;
  const cleanClabe = settings.depositClabe.replace(/\s+/g, '');

  if (hasExistingProof) {
    return (
      <SurfaceCard
        id="ck-deposit-title"
        tone="accent"
        padded
        headingLevel={2}
        title="Comprobante recibido · En revisión por el estudio"
        icon={<BrandIcon name="cita-confirmada" size={1.625} className="lk-cereza-text fx-pop" />}
        className="ck-panel rb-deposit fx-fade-up"
      >
        <VStack gap={3}>
          {justUploadedMessage ? (
            <HStack className="fx-save-pill" data-state="saved" role="status" aria-live="polite">
              <Check size={13} aria-hidden="true" />
              <Text type="supporting" color="inherit" weight="semibold">
                {justUploadedMessage}
              </Text>
            </HStack>
          ) : null}
          <Text type="supporting" textWrap="pretty">
            Ya recibimos tu comprobante de anticipo de {displayAmount}. El equipo lo valida y te confirmamos por WhatsApp en cuanto quede aprobado.
          </Text>
          {customDepositInstructions ? (
            <Text type="supporting" color="secondary" textWrap="pretty">
              {customDepositInstructions}
            </Text>
          ) : null}
          {canPreviewProof && authorizedProofUrl ? (
            <VStack className="fx-upload-thumb" data-size="lg">
              <img
                src={authorizedProofUrl}
                alt="Comprobante de anticipo adjunto"
                loading="lazy"
                decoding="async"
              />
            </VStack>
          ) : safeExternalProofUrl ? (
            <HStack gap={3} align="center" justify="between" padding={3} className="rb-card" wrap="wrap">
              <VStack gap={0.5} className="rb-grow" style={{ minWidth: 0 }}>
                <Text weight="semibold">Enlace de comprobante registrado</Text>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  Anticipo {displayAmount} · Código {booking.bookingCode}
                </Text>
              </VStack>
              <Button
                label="Abrir enlace"
                variant="secondary"
                size="sm"
                icon={<ExternalLink size={14} aria-hidden="true" />}
                href={safeExternalProofUrl}
                target="_blank"
                rel="noopener noreferrer"
              />
            </HStack>
          ) : (
            <HStack gap={3} align="center" padding={3} className="rb-card">
              <BrandIcon name="comprobante" size={1.625} className="lk-cereza-text" />
              <VStack gap={0.5} className="rb-grow" style={{ minWidth: 0 }}>
                <Text weight="semibold">Comprobante adjunto registrado</Text>
                <Text type="supporting" color="secondary" hasTabularNumbers>
                  Anticipo {displayAmount} · Código {booking.bookingCode}
                </Text>
              </VStack>
            </HStack>
          )}
          {booking.speiTrackingKey ? (
            <CopyableField
              label="Clave de rastreo SPEI"
              value={booking.speiTrackingKey}
              copyValue={booking.speiTrackingKey}
              copyLabel="Copiar clave"
              copiedLabel="Clave copiada ✓"
              feedbackMessage="Clave de rastreo copiada"
              monospace
            />
          ) : null}
          <Collapsible
            key={booking.paymentProofUrl ?? 'existing-proof'}
            className="rb-fold"
            defaultIsOpen={false}
            trigger={
              <HStack justify="between" align="center" gap={2} width="100%" style={{ minHeight: '2.75rem' }}>
                <Text weight="semibold">Reemplazar comprobante</Text>
              </HStack>
            }
          >
            <VStack gap={3} className="rb-fold-body">
              <CitaDepositProofUpload
                submitLabel="Reemplazar comprobante"
                isUploading={isUploading}
                uploadError={uploadError}
                onClearUploadError={onClearUploadError}
                onUploadProof={onUploadProof}
              />
            </VStack>
          </Collapsible>
        </VStack>
      </SurfaceCard>
    );
  }

  return (
    <SurfaceCard
      id="ck-deposit-title"
      tone="accent"
      padded
      headingLevel={2}
      title={`Anticipo de ${displayAmount}`}
      subtitle="Siguiente paso · Confirma tu horario · Se descuenta de tu total"
      icon={<BrandIcon name="pago-despues" size={1.375} className="lk-cereza-text" />}
      className="ck-panel rb-deposit fx-fade-up"
    >
      <VStack gap={3}>
        {booking.proofRejectedAt ? (
          <Banner
            status="warning"
            title="Necesitamos un nuevo comprobante"
            description={
              booking.proofRejectionReason ||
              'No pudimos validar el comprobante anterior. Sube una nueva captura o pega el enlace de tu recibo.'
            }
          />
        ) : null}

        {safeCheckoutUrl ? (
          <VStack gap={2}>
            <Text type="supporting" textWrap="pretty">
              Completa tu anticipo en línea para confirmar tu horario al instante.
            </Text>
            <Button
              label="Pagar anticipo con Mercado Pago"
              variant="primary"
              size="lg"
              width="100%"
              className="fx-press"
              icon={<BrandIcon name="transferencia-spei" size={1.25} />}
              href={safeCheckoutUrl}
              target="_blank"
              rel="noopener noreferrer"
            />
          </VStack>
        ) : canCreateOnlineCheckout ? (
          <VStack gap={2}>
            <Text type="supporting" textWrap="pretty">
              Paga tu anticipo con tarjeta, débito o wallet en línea para confirmar al instante.
            </Text>
            <Button
              type="button"
              label={
                isCreatingCheckout
                  ? 'Abriendo pago seguro...'
                  : 'Pagar anticipo con Mercado Pago'
              }
              variant="primary"
              size="lg"
              width="100%"
              className="fx-press"
              icon={<BrandIcon name="transferencia-spei" size={1.25} />}
              isLoading={isCreatingCheckout}
              isDisabled={isCreatingCheckout || isUploading}
              onClick={() => void onCreateCheckout?.()}
            />
          </VStack>
        ) : null}

        {showSpei && cleanClabe ? (
          <VStack className="ck-deposit-split">
            <VStack gap={2} className="ck-deposit-spei">
              <Text type="supporting" textWrap="pretty">
                Transferencia a {settings.depositBankName} · {beneficiary}
              </Text>

              <CopyableField
                label="CLABE"
                value={settings.depositClabe}
                copyValue={cleanClabe}
                copyLabel="Copiar CLABE"
                copiedLabel="CLABE copiada"
                feedbackMessage="CLABE copiada al portapapeles"
                monospace
              />

              <VStack className="ck-spei-pair">
                {effectiveDepositCents > 0 ? (
                  <CopyableField
                    label="Monto"
                    value={displayAmount}
                    copyValue={(effectiveDepositCents / 100).toFixed(2)}
                    copyLabel="Copiar monto"
                    copiedLabel="Monto copiado"
                    feedbackMessage="Monto copiado al portapapeles"
                    monospace
                  />
                ) : null}

                <CopyableField
                  label="Concepto sugerido"
                  value={booking.bookingCode}
                  copyLabel="Copiar concepto"
                  copiedLabel="Concepto copiado"
                  feedbackMessage="Concepto copiado al portapapeles"
                  monospace
                />
              </VStack>

              <Text type="supporting" color="secondary" textWrap="pretty">
                {depositInstructionsCopy}
              </Text>
            </VStack>

            <VStack className="ck-deposit-upload">
              <CitaDepositProofUpload
                submitLabel="Subir comprobante"
                isUploading={isUploading}
                uploadError={uploadError}
                onClearUploadError={onClearUploadError}
                onUploadProof={onUploadProof}
              />
            </VStack>
          </VStack>
        ) : customDepositInstructions ? (
          <Text type="supporting" color="secondary" textWrap="pretty">
            {customDepositInstructions}
          </Text>
        ) : null}
      </VStack>
    </SurfaceCard>
  );
}
