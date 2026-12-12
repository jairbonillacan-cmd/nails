'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { PageSkeleton } from '@/components/ui';
import { parseInventarioParams, serviciosHref } from '@/lib/admin-links';
import { useExternalSync } from '@/lib/hooks/useExternalSync';

export default function AdminInventoryRedirectPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const parsed = parseInventarioParams(searchParams);
  const target = serviciosHref({
    tab: 'productos',
    ...(parsed.filter ? { filter: parsed.filter } : {}),
    ...(parsed.itemId ? { itemId: parsed.itemId } : {}),
    ...(parsed.q ? { q: parsed.q } : {}),
  });

  useExternalSync(`redirect-inventario|${target}`, async (signal) => {
    if (signal.aborted) return;
    router.replace(target);
  });

  return <PageSkeleton kpiCount={0} withSplit={false} ariaLabel="Abriendo productos e insumos" />;
}
