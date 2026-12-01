'use client';

import { useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Check, Download, ExternalLink, QrCode, Share2 } from 'lucide-react';
import {
  CopyableField,
  FilterPillBar,
  StatusTag,
  SurfaceCard,
} from '@/components/ui';
import { appendUtmParams } from '@/lib/attribution';
import { generateQrSvg } from '@/lib/qr';
import { useEphemeralMessage } from '@/lib/hooks/useEphemeralMessage';
import { useIsNarrowScreen } from '@/lib/hooks/useIsNarrowScreen';
import { useWebShare } from '@/lib/hooks/useWebShare';

interface QrShareCardProps {
  appUrl: string;
  salonName: string;
}

type QrTargetMode = 'reservar' | 'links';
type QrPlacement = 'qr_mostrador' | 'qr_mesa' | 'ig_qr';

const QR_TARGET_OPTIONS = [
  { value: 'reservar' as const, label: 'Agenda de citas' },
  { value: 'links' as const, label: 'Enlaces de Instagram' },
];

const QR_PLACEMENT_OPTIONS = [
  { value: 'qr_mostrador' as const, label: 'Mostrador' },
  { value: 'qr_mesa' as const, label: 'Mesa' },
  { value: 'ig_qr' as const, label: 'Instagram' },
];

function sanitizeFilenameSegment(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'salon';
}

export function QrShareCard({ appUrl, salonName }: QrShareCardProps) {
  const [target, setTarget] = useState<QrTargetMode>('reservar');
  const [placement, setPlacement] = useState<QrPlacement>('qr_mostrador');
  const [lastAction, setLastAction] = useState<'svg' | 'png' | null>(null);
  const feedback = useEphemeralMessage(2600);
  const isNarrow = useIsNarrowScreen();
  const { canShare, shareUrl } = useWebShare();

  const baseOrigin = (
    appUrl.trim() ||
    (typeof window !== 'undefined' ? window.location.origin : 'https://laikona.nails')
  ).replace(/\/+$/, '');

  const relativePath = target === 'links' ? '/links' : '/reservar';
  const baseTargetUrl = `${baseOrigin}${relativePath}`;
  const targetUrl =
    target === 'reservar'
      ? appendUtmParams(baseTargetUrl, {
          utmSource: placement,
          utmMedium: 'qr',
        })
      : baseTargetUrl;
  const qrLabel =
    target === 'links'
      ? `Código QR de enlaces para Instagram de ${salonName}`
      : `Código QR para agendar en ${salonName}`;

  const svgMarkup = useMemo(
    () => generateQrSvg(targetUrl, qrLabel),
    [targetUrl, qrLabel],
  );
  const svgDataUri = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`,
    [svgMarkup],
  );

  const filePrefix =
    target === 'reservar'
      ? `qr-${sanitizeFilenameSegment(salonName)}-${placement}`
      : `qr-${sanitizeFilenameSegment(salonName)}-${target}`;

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
  };

  const handleDownloadSvg = () => {
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    triggerBlobDownload(blob, `${filePrefix}.svg`);
    setLastAction('svg');
    feedback.show('Archivo listo para imprimir descargado.');
  };

  const handleDownloadPng = () => {
    const img = new window.Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1024;
      canvas.height = 1024;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        feedback.show('No se pudo preparar la imagen.');
        return;
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, 1024, 1024);
      canvas.toBlob((blob) => {
        if (!blob) {
          feedback.show('No se pudo descargar la imagen.');
          return;
        }
        triggerBlobDownload(blob, `${filePrefix}.png`);
        setLastAction('png');
        feedback.show('Imagen de alta calidad descargada.');
      }, 'image/png');
    };
    img.onerror = () => {
      feedback.show('No se pudo generar la imagen del código QR.');
    };
    img.src = svgDataUri;
  };

  const isSvgActive = lastAction === 'svg' && Boolean(feedback.message);
  const isPngActive = lastAction === 'png' && Boolean(feedback.message);

  return (
    <SurfaceCard
      id="qr-share-heading"
      icon={<QrCode size={16} aria-hidden="true" />}
      title="Enlace de reservas y QR para el mostrador"
      subtitle="Compártelo por Instagram o imprímelo para tu espejo, mesa o tarjetas."
      badge={
        <StatusTag
          label={target === 'links' ? 'Página de enlaces' : 'Agenda directa'}
          tone="accent"
        />
      }
      footer={
        <Text type="supporting" color="secondary" role="status" aria-live="polite">
          {feedback.message ??
            'Se escanea con la cámara de cualquier celular, sin descargar apps.'}
        </Text>
      }
    >
      <VStack gap={4} className="ad-card-body" paddingBlockStart={4}>
        <FilterPillBar
          ariaLabel="A dónde lleva el código QR"
          mode={isNarrow ? 'pills' : 'segmented'}
          layout={isNarrow ? 'hug' : 'fill'}
          value={target}
          options={QR_TARGET_OPTIONS}
          onChange={setTarget}
        />

        {target === 'reservar' ? (
          <VStack gap={1.5}>
            <Text type="supporting" color="secondary">
              Dónde lo vas a colocar (se mide en Reportes)
            </Text>
            <FilterPillBar
              ariaLabel="Ubicación del código QR"
              mode={isNarrow ? 'pills' : 'segmented'}
              layout={isNarrow ? 'hug' : 'fill'}
              value={placement}
              options={QR_PLACEMENT_OPTIONS}
              onChange={setPlacement}
            />
          </VStack>
        ) : null}

        <VStack className="ad-subpanel" gap={3} align="center">
          <VStack className="ad-qr-stage" align="center" justify="center">
            <img
              src={svgDataUri}
              alt={qrLabel}
              width={200}
              height={200}
              style={{
                display: 'block',
                maxWidth: '100%',
                height: 'auto',
                borderRadius: 'var(--radius-inner)',
              }}
            />
          </VStack>

          <CopyableField
            label="Enlace para compartir"
            value={targetUrl}
            copyLabel="Copiar enlace"
            copiedLabel="Enlace copiado"
            feedbackMessage="Enlace de reservas copiado."
            layout="stacked"
            monospace
          />
        </VStack>

        <HStack gap={2} wrap="wrap">
          <Button
            type="button"
            label={isPngActive ? 'Imagen lista' : 'Descargar QR'}
            variant="secondary"
            size="sm"
            icon={
              isPngActive ? (
                <Check size={14} aria-hidden="true" className="fx-pop" />
              ) : (
                <Download size={14} aria-hidden="true" />
              )
            }
            onClick={handleDownloadPng}
          />
          <Button
            type="button"
            label={isSvgActive ? 'Archivo listo' : 'Para imprenta (alta definición)'}
            variant="secondary"
            size="sm"
            icon={
              isSvgActive ? (
                <Check size={14} aria-hidden="true" className="fx-pop" />
              ) : (
                <Download size={14} aria-hidden="true" />
              )
            }
            onClick={handleDownloadSvg}
          />
          {canShare ? (
            <Button
              type="button"
              label="Compartir"
              variant="secondary"
              size="sm"
              icon={<Share2 size={14} aria-hidden="true" />}
              onClick={() => {
                void shareUrl({
                  title: qrLabel,
                  text: `Agenda tu cita en ${salonName}`,
                  url: targetUrl,
                }).then((outcome) => {
                  if (outcome === 'shared') {
                    feedback.show('Enlace compartido.');
                  }
                });
              }}
            />
          ) : null}
          <Button
            label="Abrir página"
            variant="ghost"
            size="sm"
            icon={<ExternalLink size={14} aria-hidden="true" />}
            href={relativePath}
            target="_blank"
            rel="noopener noreferrer"
          />
        </HStack>
      </VStack>
    </SurfaceCard>
  );
}
