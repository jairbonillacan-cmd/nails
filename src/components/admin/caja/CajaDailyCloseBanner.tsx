'use client';

import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { Calculator } from 'lucide-react';

interface CajaDailyCloseBannerProps {
  uncollectedCount: number;
  onOpenClose: () => void;
}

export function CajaDailyCloseBanner({
  uncollectedCount,
  onOpenClose,
}: CajaDailyCloseBannerProps) {
  return (
    <Banner
      status="info"
      role="status"
      title="Corte de hoy pendiente"
      description={
        uncollectedCount > 0
          ? 'Revisa las citas por cobrar antes de registrar el corte diario'
          : 'Al terminar tus citas de hoy, registra el corte en un clic'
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
