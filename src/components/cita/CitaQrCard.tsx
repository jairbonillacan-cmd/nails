'use client';

import { useMemo } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { QrCode, Share2 } from 'lucide-react';
import { CopyableField } from '@/components/ui/CopyableField';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { useWebShare } from '@/lib/hooks/useWebShare';
import { generateQrSvg } from '@/lib/qr';

interface CitaQrCardProps {
  bookingCode: string;
  salonName: string;
  manageUrl: string;
}

export function CitaQrCard({ bookingCode, salonName, manageUrl }: CitaQrCardProps) {
  const shareFeedback = useEphemeralMessage(2600);
  const { canShare, shareUrl } = useWebShare();
  const qrLabel = `Código QR de tu cita ${bookingCode} en ${salonName}`;
  const qrSvgMarkup = useMemo(
    () => generateQrSvg(manageUrl, qrLabel),
    [manageUrl, qrLabel],
  );
  const qrDataUri = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvgMarkup)}`,
    [qrSvgMarkup],
  );

  return (
    <SurfaceCard
      id="ck-qr-title"
      headingLevel={3}
      title="Código QR de tu cita"
      subtitle={`Guarda este pase para abrir tu cita al instante y muéstralo en recepción al llegar para check-in rápido (${bookingCode}).`}
      icon={<QrCode size={16} aria-hidden="true" className="lk-cereza-text" />}
      padded
      className="ck-panel fx-fade-up"
    >
      <HStack gap={4} align="center" className="ck-qr-wrap">
        <VStack className="ck-qr-box" align="center" justify="center">
          <img
            src={qrDataUri}
            alt={qrLabel}
            width={120}
            height={120}
            loading="lazy"
            decoding="async"
            className="ck-qr-img"
          />
        </VStack>
        <VStack gap={2} className="rb-grow" style={{ minWidth: 0 }}>
          <CopyableField
            label="Enlace de tu cita"
            value={manageUrl}
            copyLabel="Copiar enlace"
            copiedLabel="Enlace copiado"
            feedbackMessage="Enlace copiado"
          />
          <HStack gap={2} wrap="wrap" align="center">
            {canShare ? (
              <Button
                type="button"
                label="Compartir"
                variant="secondary"
                size="md"
                className="fx-press"
                icon={<Share2 size={15} aria-hidden="true" />}
                onClick={() => {
                  void shareUrl({
                    title: `Tu cita en ${salonName} (${bookingCode})`,
                    text: `Gestiona o consulta tu cita ${bookingCode} en ${salonName}`,
                    url: manageUrl,
                  }).then((outcome) => {
                    if (outcome === 'shared') {
                      shareFeedback.show('Enlace compartido');
                    }
                  });
                }}
              />
            ) : null}
            <Text
              type="supporting"
              color="accent"
              role="status"
              aria-live="polite"
              className={shareFeedback.message ? 'fx-fade-up' : 'rb-sr-only'}
            >
              {shareFeedback.message ?? ''}
            </Text>
          </HStack>
        </VStack>
      </HStack>
    </SurfaceCard>
  );
}
