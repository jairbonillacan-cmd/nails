'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Download, Shield, Trash2 } from 'lucide-react';
import { DisclosureCard, InlineConfirm } from '@/components/ui';
import type { ClientProfile } from '@/lib/types';

interface ClientProfilePrivacyCardProps {
  client: ClientProfile;
  hasHistory: boolean;
  canDelete: boolean;
  confirmDeleteOpen: boolean;
  deletingClient: boolean;
  savingEdit: boolean;
  deleteError: string | null;
  onDismissDeleteError: () => void;
  onRequestDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: () => void;
}

export function ClientProfilePrivacyCard({
  client,
  hasHistory,
  canDelete,
  confirmDeleteOpen,
  deletingClient,
  savingEdit,
  deleteError,
  onDismissDeleteError,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
}: ClientProfilePrivacyCardProps) {
  return (
    <DisclosureCard
      defaultIsOpen={false}
      trigger={
        <HStack gap={2} align="center">
          <Shield size={15} aria-hidden="true" />
          <Text weight="semibold" size="sm">
            Privacidad y gestión
          </Text>
        </HStack>
      }
    >
      <VStack gap={3} paddingBlockStart={2}>
        <VStack gap={1.5}>
          <Text type="supporting" color="secondary">
            Descarga una copia con los datos y citas de esta clienta (sin tus notas internas del
            salón).
          </Text>
          <HStack justify="start">
            <Button
              label="Descargar copia de sus datos"
              variant="secondary"
              size="sm"
              icon={<Download size={14} aria-hidden="true" />}
              href={`/api/admin/clients?exportClientId=${encodeURIComponent(client.id)}`}
            />
          </HStack>
        </VStack>

        {canDelete ? (
          <VStack gap={1.5}>
            {deleteError ? (
              <Banner
                status="error"
                role="alert"
                title={deleteError}
                isDismissable
                onDismiss={onDismissDeleteError}
              />
            ) : null}
            <Text type="supporting" color="secondary">
              {hasHistory
                ? 'No se puede eliminar porque tiene citas o paquetes registrados en el historial del salón.'
                : 'Elimina permanentemente esta ficha si fue creada por error y no tiene citas ni paquetes.'}
            </Text>
            {confirmDeleteOpen && !hasHistory ? (
              <InlineConfirm
                title={`¿Borrar la ficha de ${client.fullName}?`}
                description="No se puede deshacer."
                confirmLabel="Sí, borrar ficha"
                isLoading={deletingClient}
                onCancel={onCancelDelete}
                onConfirm={onConfirmDelete}
              />
            ) : (
              <HStack justify="start">
                <Button
                  type="button"
                  label="Eliminar clienta"
                  variant="destructive"
                  size="sm"
                  icon={<Trash2 size={14} aria-hidden="true" />}
                  isDisabled={hasHistory || savingEdit || deletingClient}
                  onClick={onRequestDelete}
                />
              </HStack>
            )}
          </VStack>
        ) : null}
      </VStack>
    </DisclosureCard>
  );
}
