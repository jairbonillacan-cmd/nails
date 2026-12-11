'use client';

import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { BellRing } from 'lucide-react';
import { useAdminPushNotifications } from '@/lib/hooks/useAdminPushNotifications';
import { usePushPromptDismissed } from '@/lib/hooks/usePushPromptDismissed';

export function AdminPushPromptBanner() {
  const push = useAdminPushNotifications();
  const { isDismissed, dismiss } = usePushPromptDismissed();

  if (push.statusMessage && push.isSubscribed) {
    return (
      <Banner
        status="success"
        role="status"
        title={push.statusMessage}
        isDismissable
        dismissLabel="Cerrar aviso"
        onDismiss={dismiss}
      />
    );
  }

  const shouldPrompt =
    push.isSupported &&
    push.isConfigured &&
    push.permission === 'default' &&
    !push.isSubscribed &&
    !isDismissed;

  if (!shouldPrompt) return null;

  return (
    <Banner
      status="info"
      role="status"
      title="Activa notificaciones en este dispositivo"
      description="Entérate al instante de citas nuevas y comprobantes SPEI, incluso con el panel cerrado."
      isDismissable
      dismissLabel="Ahora no"
      onDismiss={dismiss}
      endContent={
        <Button
          type="button"
          label={push.isBusy ? 'Activando…' : 'Activar alertas'}
          variant="primary"
          size="sm"
          icon={<BellRing size={14} aria-hidden="true" />}
          isLoading={push.isBusy}
          isDisabled={push.isBusy}
          onClick={() => void push.toggleSubscription()}
        />
      }
    />
  );
}
