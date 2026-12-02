'use client';

import { Banner } from '@astryxdesign/core/Banner';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { Text } from '@astryxdesign/core/Text';
import type { AnalyticsConsentChoice } from '@/lib/analytics-consent';

export function AnalyticsConsentBanner({
  onChoose,
}: {
  onChoose: (choice: AnalyticsConsentChoice) => void;
}) {
  return (
    <aside className="lk-consent" aria-label="Preferencias de cookies">
      <Banner
        status="info"
        elevation="high"
        collapsible={false}
        title="¿Nos dejas medir tu visita?"
        description={
          <Text type="supporting" color="inherit">
            Usamos Google Analytics y Meta solo si aceptas, para saber qué diseños y
            anuncios funcionan. Tu cita funciona igual con cualquier opción.{' '}
            <Link href="/aviso-de-privacidad#cookies">Más información</Link>
          </Text>
        }
        endContent={
          <HStack gap={2} wrap="wrap">
            <Button
              label="Solo necesarias"
              variant="secondary"
              onClick={() => onChoose('denied')}
            />
            <Button label="Aceptar" variant="secondary" onClick={() => onChoose('granted')} />
          </HStack>
        }
      />
    </aside>
  );
}
