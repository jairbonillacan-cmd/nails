'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { Banner } from '@astryxdesign/core/Banner';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Button } from '@astryxdesign/core/Button';
import { roleCanAccess } from '@/lib/rbac';
import type { AdminRole } from '@/lib/types';

interface AdminAccessGuardProps {
  role: AdminRole;
  section: string;
  sectionLabel: string;
  children: React.ReactNode;
}

export function AdminAccessGuard({
  role,
  section,
  sectionLabel,
  children,
}: AdminAccessGuardProps) {
  if (roleCanAccess(role, section)) {
    return <>{children}</>;
  }

  return (
    <VStack className="ad-page" gap={4}>
      <Heading level={1} className="ad-page-title">
        {sectionLabel}
      </Heading>
      <Banner
        status="warning"
        role="status"
        title={`No tienes acceso a ${sectionLabel}`}
        description="Tu perfil no incluye esta sección. Si la necesitas, pídele a la dueña del salón que cambie tu rol en Equipo › Accesos al panel."
        collapsible={false}
      >
        <HStack justify="start" paddingBlockStart={2}>
          <Button label="Volver al resumen" variant="secondary" size="md" href="/admin" />
        </HStack>
      </Banner>
    </VStack>
  );
}
