'use client';

import { useEffect, useRef } from 'react';
import type { AdminOverviewPayload } from '@/lib/admin/overview-types';
import type { SalonSettings } from '@/lib/types';

interface UseAdminProviderSyncParams {
  initialData: AdminOverviewPayload | null;
  currentData: AdminOverviewPayload | null;
  onHydrateInitial: (next: AdminOverviewPayload) => void;
  onClearSession?: () => void;
  onSyncSettings: (settings: SalonSettings) => void;
}

export function useAdminProviderSync({
  initialData,
  currentData,
  onHydrateInitial,
  onClearSession,
  onSyncSettings,
}: UseAdminProviderSyncParams): void {
  const lastInitialRef = useRef<AdminOverviewPayload | null>(initialData);
  const lastSyncedSettingsRef = useRef<SalonSettings | null>(null);

  useEffect(() => {
    if (initialData !== lastInitialRef.current) {
      lastInitialRef.current = initialData;
      if (initialData) {
        onHydrateInitial(initialData);
      } else if (currentData) {
        onClearSession?.();
      }
      return;
    }
    if (
      initialData &&
      currentData &&
      initialData.session.user.id !== currentData.session.user.id
    ) {
      onHydrateInitial(initialData);
    }
  }, [initialData, currentData, onHydrateInitial, onClearSession]);

  useEffect(() => {
    const nextSettings = currentData?.settings ?? null;
    if (nextSettings && nextSettings !== lastSyncedSettingsRef.current) {
      lastSyncedSettingsRef.current = nextSettings;
      onSyncSettings(nextSettings);
    }
  }, [currentData, onSyncSettings]);
}
