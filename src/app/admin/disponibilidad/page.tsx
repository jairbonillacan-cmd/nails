'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { PageSkeleton } from '@/components/ui';
import { horariosHref, parseHorariosParams } from '@/lib/admin-links';
import { useExternalSync } from '@/lib/hooks/useExternalSync';

export default function AdminAvailabilityRedirectPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const parsed = parseHorariosParams(searchParams);
  const target = horariosHref(parsed);

  useExternalSync(`redirect-disponibilidad|${target}`, async (signal) => {
    if (signal.aborted) return;
    router.replace(target);
  });

  return <PageSkeleton kpiCount={0} withSplit={false} ariaLabel="Abriendo horarios" />;
}
