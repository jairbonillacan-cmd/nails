'use client';

import { useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { Banner } from '@astryxdesign/core/Banner';
import { Camera, Check, ExternalLink } from 'lucide-react';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { UploadDropzone } from '@/components/ui/UploadDropzone';
import { prepareClientImageFile, readFileAsDataUrl } from '@/components/booking/bookingHelpers';
import { formatFileSize, validateProofImageFile } from '@/components/cita/types';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import { fetchJsonWithTimeout } from '@/lib/http/client-fetch';

interface BookingResultPhotoSectionProps {
  bookingId: string;
  bookingCode: string;
  currentResultPhotoUrl: string | null | undefined;
  canPublishToGallery: boolean;
  embedded?: boolean;
  onSaved: () => Promise<void> | void;
}

export function BookingResultPhotoSection({
  bookingId,
  bookingCode,
  currentResultPhotoUrl,
  canPublishToGallery,
  embedded = false,
  onSaved,
}: BookingResultPhotoSectionProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [readProgress, setReadProgress] = useState<number | null>(null);
  const [publishToGallery, setPublishToGallery] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const isBusy = saving || readProgress !== null;
  const savedUrl = currentResultPhotoUrl?.trim() || null;

  const handleSelectFile = async (file: File | null) => {
    setErrorMessage(null);
    setSavedNotice(null);
    if (!file) {
      setSelectedFile(null);
      setDataUrl(null);
      return;
    }
    setReadProgress(10);
    const prepared = await prepareClientImageFile(file);
    const validationError = prepared.error ?? validateProofImageFile(prepared.file);
    if (validationError) {
      setReadProgress(null);
      setSelectedFile(null);
      setDataUrl(null);
      setErrorMessage(validationError);
      return;
    }
    setReadProgress(30);
    try {
      const nextDataUrl = await readFileAsDataUrl(prepared.file, setReadProgress);
      if (!nextDataUrl.startsWith('data:image/')) {
        setErrorMessage('Formato de imagen no válido. Usa PNG, JPG o WEBP.');
        return;
      }
      setSelectedFile(prepared.file);
      setDataUrl(nextDataUrl);
    } catch {
      setErrorMessage('No pudimos leer la foto seleccionada.');
    } finally {
      setReadProgress(null);
    }
  };

  const handleSave = async () => {
    if (!dataUrl || isBusy) return;
    setSaving(true);
    setErrorMessage(null);
    setSavedNotice(null);
    try {
      const res = await fetchJsonWithTimeout<{ error?: string }>('/api/admin/bookings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'attach_result_photo',
          bookingId,
          resultPhotoUrl: dataUrl,
          publishToGallery: canPublishToGallery ? publishToGallery : false,
        }),
      });
      if (!res.ok) {
        setErrorMessage(res.data?.error || 'No se pudo guardar la foto del resultado.');
        return;
      }
      setSelectedFile(null);
      setDataUrl(null);
      setSavedNotice(
        canPublishToGallery && publishToGallery
          ? `Resultado guardado y publicado en galería (#${bookingCode}).`
          : `Resultado guardado en el expediente (#${bookingCode}).`,
      );
      if (canPublishToGallery && publishToGallery) {
        invalidateAdminDomain('bookings', 'settings');
      } else {
        invalidateAdminDomain('bookings');
      }
      await onSaved();
    } catch {
      setErrorMessage('Error de conexión al guardar la foto del resultado.');
    } finally {
      setSaving(false);
    }
  };

  const content = (
    <VStack gap={3}>
      {savedUrl ? (
        <HStack gap={3} align="center" justify="between" wrap="wrap">
          <VStack className="fx-upload-thumb" data-size="sm">
            <img
              src={savedUrl}
              alt={`Resultado terminado cita ${bookingCode}`}
              loading="lazy"
              decoding="async"
            />
          </VStack>
          <Button
            label="Ver foto"
            variant="secondary"
            size="sm"
            icon={<ExternalLink size={13} aria-hidden="true" />}
            href={savedUrl}
            target="_blank"
            rel="noopener noreferrer"
          />
        </HStack>
      ) : null}

      {errorMessage ? (
        <Banner
          status="error"
          title="No se pudo guardar la foto"
          description={errorMessage}
          isDismissable
          onDismiss={() => setErrorMessage(null)}
        />
      ) : null}

      {savedNotice ? (
        <Banner
          status="success"
          title={savedNotice}
          isDismissable
          onDismiss={() => setSavedNotice(null)}
        />
      ) : null}

      <UploadDropzone
        label={savedUrl ? 'Reemplazar foto' : 'Subir foto'}
        previewUrl={dataUrl}
        previewAlt={`Vista previa del set terminado ${bookingCode}`}
        fileName={selectedFile?.name ?? null}
        fileSizeLabel={selectedFile ? formatFileSize(selectedFile.size) : null}
        progress={saving ? 85 : readProgress}
        error={null}
        isDisabled={isBusy}
        placeholder="Elige o arrastra foto del set"
        readyLabel="Lista para guardar"
        clearLabel="Quitar"
        onSelectFile={(file) => void handleSelectFile(file)}
        onClear={() => {
          setSelectedFile(null);
          setDataUrl(null);
          setErrorMessage(null);
        }}
      />

      {dataUrl && canPublishToGallery ? (
        <Switch
          label="Publicar también en galería pública"
          description="Se agregará a la galería visible en la página principal."
          value={publishToGallery}
          isDisabled={isBusy}
          onChange={setPublishToGallery}
        />
      ) : null}

      {dataUrl ? (
        <Button
          type="button"
          label={saving ? 'Guardando foto...' : 'Guardar foto del resultado'}
          variant="secondary"
          size="sm"
          width="100%"
          icon={<Check size={14} aria-hidden="true" />}
          isLoading={saving}
          isDisabled={isBusy}
          onClick={() => void handleSave()}
        />
      ) : null}
    </VStack>
  );

  if (embedded) {
    return content;
  }

  return (
    <SurfaceCard
      title="Foto del resultado"
      headingLevel={3}
      icon={<Camera size={14} aria-hidden="true" />}
    >
      {content}
    </SurfaceCard>
  );
}
