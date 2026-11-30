import { cache } from 'react';
import type { Metadata } from 'next';
import '../portal.css';
import { readClientPortalSession } from '@/lib/auth/client-portal-otp';
import { getRuntimeIntegrationStatus } from '@/lib/env';
import { getCachedPublicSettings } from '@/lib/public/bootstrap';
import { parseClientPortalTabParam } from '@/lib/hooks/useClientPortalTabSync';
import {
  ClientPortalSnapshotDTOSchema,
  type ClientPortalSnapshotDTO,
} from '@/lib/public-dto';
import { getClientPortalSnapshotByPhoneAsync } from '@/lib/repositories/db';
import { isSupabaseEnabled } from '@/lib/repositories/supabase-client';
import { ClientPortalView } from '@/components/portal/ClientPortalView';

export const dynamic = 'force-dynamic';

const getPortalSettings = cache(async () => getCachedPublicSettings());

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPortalSettings();
  return {
    title: 'Mis citas',
    description: `Consulta tus próximas citas, historial, sellos de fidelidad y paquetes en ${settings.name}.`,
    robots: { index: false, follow: false },
  };
}

export default async function MisCitasPage({
  searchParams,
}: {
  searchParams: Promise<{ telefono?: string; tab?: string }>;
}) {
  const [settings, session, query] = await Promise.all([
    getPortalSettings(),
    readClientPortalSession(),
    searchParams,
  ]);

  let initialSnapshot: ClientPortalSnapshotDTO | null = null;
  if (session) {
    initialSnapshot = ClientPortalSnapshotDTOSchema.parse(
      await getClientPortalSnapshotByPhoneAsync(session.phoneE164),
    );
  }

  const showDemoHint =
    !isSupabaseEnabled() && process.env.NODE_ENV !== 'production';
  const integrationStatus = getRuntimeIntegrationStatus();

  return (
    <ClientPortalView
      settings={settings}
      initialSnapshot={initialSnapshot}
      showDemoHint={showDemoHint}
      turnstileSiteKey={integrationStatus.turnstileSiteKey}
      initialPhone={query.telefono?.trim() || ''}
      initialTab={parseClientPortalTabParam(query.tab)}
    />
  );
}
