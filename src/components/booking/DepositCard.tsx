'use client';

import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Info } from 'lucide-react';
import { SurfaceCard } from '@/components/ui/SurfaceCard';
import { formatCurrency } from '@/lib/format';
import type { PublicSettingsDTO } from '@/lib/public-dto';

interface DepositCardProps {
  settings: PublicSettingsDTO;
  depositAmountCents: number;
}

export function DepositCard({
  settings,
  depositAmountCents,
}: DepositCardProps) {
  const displayAmount = formatCurrency(
    Math.max(0, depositAmountCents),
    settings.currency,
  );

  return (
    <SurfaceCard
      tone="accent"
      padded
      headingLevel={3}
      title={`Anticipo de ${displayAmount}`}
      subtitle="Se descuenta del total el día de tu cita"
      className="rb-deposit"
    >
      <HStack gap={2} align="start">
        <Info size={16} aria-hidden="true" className="ck-icon lk-cereza-text" />
        <Text type="supporting" color="primary" textWrap="pretty">
          Al apartar recibirás tu enlace de cita con los datos SPEI y el espacio para subir tu comprobante.
        </Text>
      </HStack>
    </SurfaceCard>
  );
}
