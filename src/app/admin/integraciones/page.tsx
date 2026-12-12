'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { PageSkeleton } from '@/components/ui';
import { ajustesHref, parseIntegracionesParams } from '@/lib/admin-links';
import { useExternalSync } from '@/lib/hooks/useExternalSync';

export default function AdminIntegrationsRedirectPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const parsed = parseIntegracionesParams(searchParams);
  const target = ajustesHref({
    tab: 'conexiones',
    ...(parsed.focus ? { focus: parsed.focus } : {}),
    ...(parsed.section ? { section: parsed.section } : {}),
    ...(parsed.google ? { google: parsed.google } : {}),
    ...(parsed.hash ? { hash: parsed.hash } : {}),
  });

  useExternalSync(`redirect-integraciones|${target}`, async (signal) => {
    if (signal.aborted) return;
    router.replace(target);
  });

  return <PageSkeleton kpiCount={0} withSplit={false} ariaLabel="Abriendo conexiones" />;
}
