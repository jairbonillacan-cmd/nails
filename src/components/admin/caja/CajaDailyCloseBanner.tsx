'use client';

import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Calculator } from 'lucide-react';
import { formatCurrency } from '@/lib/format';

interface CajaDailyCloseBannerProps {
  collectedCents: number;
  uncollectedCount: number;
  currency: 'MXN' | 'USD';
  onOpenClose: () => void;
}

export function CajaDailyCloseBanner({
  collectedCents,
  uncollectedCount,
  currency,
  onOpenClose,
}: CajaDailyCloseBannerProps) {
  return (
    <Banner
      status="info"
      role="status"
      title={`Caja del día en curso · ${formatCurrency(collectedCents, currency)} cobrados hoy`}
      description={
        uncollectedCount > 0
          ? `Tienes ${uncollectedCount} ${uncollectedCount === 1 ? 'cita sin cobrar' : 'citas sin cobrar'} antes de cerrar tu corte.`
          : 'Cuando termines tus citas de hoy, registra el corte en un clic.'
      }
      endContent={
        <Button
          type="button"
          label="Corte de hoy"
          variant="secondary"
          size="sm"
          icon={<Calculator size={14} aria-hidden="true" />}
          onClick={onOpenClose}
        />
      }
    />
  );
}
