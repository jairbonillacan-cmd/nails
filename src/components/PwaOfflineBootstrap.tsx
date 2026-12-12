'use client';

import { usePathname } from 'next/navigation';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { WifiOff } from 'lucide-react';
import { useServiceWorker } from '@/lib/hooks/useServiceWorker';

export function PwaOfflineBootstrap() {
  const pathname = usePathname() ?? '';
  const { isOffline } = useServiceWorker({ register: true });

  if (!isOffline) {
    return null;
  }

  const isCachedStaticView =
    pathname === '/links' || pathname.startsWith('/aviso-de-privacidad');
  const message = isCachedStaticView
    ? 'Sin conexión · Mostrando vista guardada'
    : 'Sin conexión · Revisa tu internet para guardar cambios';

  return (
    <HStack
      role="status"
      aria-live="polite"
      align="center"
      gap={2}
      className="pt-offline-pill"
    >
      <WifiOff size={15} aria-hidden="true" />
      <Text type="supporting" color="inherit" weight="semibold">
        {message}
      </Text>
    </HStack>
  );
}
