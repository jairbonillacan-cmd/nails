'use client';

import { useMemo, useState } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Grid } from '@astryxdesign/core/Grid';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { ExternalLink } from 'lucide-react';
import {
  CopyableField,
  FilterPillBar,
  StatusTag,
} from '@/components/ui';
import { resolvePublicOrigin } from '@/components/admin/shell/adminNavConfig';
import { useIsNarrowScreen } from '@/lib/hooks/useIsNarrowScreen';
import type { Service, StaffMember } from '@/lib/types';

type DisplayStyle = 'inline' | 'floating' | 'popup';

interface EmbedCodeDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  appUrl: string;
  salonName: string;
  accentColor: string;
  services: Service[];
  staff: StaffMember[];
}

const EMBED_MODE_OPTIONS = [
  { value: 'inline' as const, label: 'En tu web' },
  { value: 'floating' as const, label: 'Botón flotante' },
  { value: 'popup' as const, label: 'Ventana' },
];

const MODE_COPY: Record<DisplayStyle, string> = {
  inline: 'Tu agenda aparece abierta directamente dentro de la página.',
  floating: 'Un botón fijo en la esquina inferior abre la agenda al tocarlo.',
  popup: 'Un botón en tu contenido abre tu agenda en una ventana limpia.',
};

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function sanitizeAccentColor(value: string): string {
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(trimmed) ? trimmed : 'currentColor';
}

function buildWebsiteCode(params: {
  mode: DisplayStyle;
  bookingUrl: string;
  salonName: string;
  buttonLabel: string;
  accentColor: string;
}): string {
  const safeUrl = escapeHtmlAttr(params.bookingUrl);
  const safeSalon = escapeHtmlAttr(params.salonName);
  const safeLabel = escapeHtmlAttr(params.buttonLabel.trim() || 'Agendar cita');
  const safeAccent = sanitizeAccentColor(params.accentColor);
  const frameTag = ['<', 'iframe'].join('');
  const frameClose = ['</', 'iframe>'].join('');

  if (params.mode === 'inline') {
    return `${frameTag} src="${safeUrl}" title="Reservar en ${safeSalon}" loading="lazy" style="width:100%;min-height:46rem;border:0;border-radius:1rem;overflow:hidden;" allow="clipboard-write">${frameClose}`;
  }

  const isFloating = params.mode === 'floating';
  const btnId = isFloating ? 'laikona-float-btn' : 'laikona-popup-trigger';
  const dlgId = isFloating ? 'laikona-float-modal' : 'laikona-popup-dialog';
  const btnStyle = isFloating
    ? `position:fixed;right:1.25rem;bottom:1.25rem;z-index:9999;padding:0.75rem 1.25rem;border:0;border-radius:99rem;background:${safeAccent};color:white;font:600 0.9375rem/1.2 system-ui,sans-serif;cursor:pointer;box-shadow:0 0.75rem 1.75rem rgba(0,0,0,0.22);`
    : `display:inline-flex;align-items:center;gap:0.5rem;padding:0.75rem 1.35rem;border:0;border-radius:99rem;background:${safeAccent};color:white;font:600 0.9375rem/1.2 system-ui,sans-serif;cursor:pointer;`;

  const closeBtnId = isFloating ? 'laikona-float-close' : 'laikona-popup-close';
  return [
    `<button type="button" id="${btnId}" aria-haspopup="dialog" style="${btnStyle}">${safeLabel}</button>`,
    `<dialog id="${dlgId}" closedby="any" style="width:min(100%,46rem);height:min(90dvh,48rem);padding:0;border:0;border-radius:1rem;overflow:hidden;">`,
    `  <section style="display:flex;flex-direction:column;width:100%;height:100%;background:white;color:black;">`,
    `    <header style="display:flex;align-items:center;justify-content:space-between;padding:0.375rem 0.5rem 0.375rem 1rem;border-bottom:0.0625rem solid rgba(0,0,0,0.12);font:600 0.875rem/1.2 system-ui,sans-serif;">`,
    `      <strong>Reservar en ${safeSalon}</strong>`,
    `      <button type="button" id="${closeBtnId}" aria-label="Cerrar" style="width:2.75rem;height:2.75rem;border:0;border-radius:99rem;background:transparent;color:inherit;font-size:1.25rem;line-height:1;cursor:pointer;">&times;</button>`,
    `    </header>`,
    `    ${frameTag} src="${safeUrl}" title="Reservar en ${safeSalon}" style="flex:1 1 auto;width:100%;height:100%;border:0;">${frameClose}`,
    `  </section>`,
    `</dialog>`,
    `<script>(function(){var b=document.getElementById('${btnId}'),d=document.getElementById('${dlgId}'),c=document.getElementById('${closeBtnId}');if(!b||!d)return;b.addEventListener('click',function(){d.showModal();});if(c){c.addEventListener('click',function(){d.close();});}d.addEventListener('click',function(e){if(e.target===d)d.close();});})();</script>`,
  ].join('\n');
}

export function EmbedCodeDialog({
  isOpen,
  onOpenChange,
  appUrl,
  salonName,
  accentColor,
  services,
  staff,
}: EmbedCodeDialogProps) {
  const [mode, setMode] = useState<DisplayStyle>('inline');
  const [serviceSlug, setServiceSlug] = useState('all');
  const [staffSlug, setStaffSlug] = useState('all');
  const [buttonLabel, setButtonLabel] = useState('Agendar cita');
  const isNarrow = useIsNarrowScreen();

  const publicServices = useMemo(
    () =>
      services
        .filter((s) => s.isActive && !s.isPrivate)
        .toSorted((a, b) => a.displayOrder - b.displayOrder),
    [services],
  );
  const activeStaff = useMemo(
    () =>
      staff
        .filter((s) => s.isActive)
        .toSorted((a, b) => a.displayOrder - b.displayOrder),
    [staff],
  );

  const baseOrigin = resolvePublicOrigin(appUrl);

  const compactBookingPath = useMemo(() => {
    const pathBase =
      serviceSlug !== 'all' ? `/reservar/${encodeURIComponent(serviceSlug)}` : '/reservar';
    const qs = new URLSearchParams({ embed: '1' });
    if (staffSlug !== 'all') qs.set('staff', staffSlug);
    return `${pathBase}?${qs.toString()}`;
  }, [serviceSlug, staffSlug]);

  const compactBookingUrl = baseOrigin ? `${baseOrigin}${compactBookingPath}` : compactBookingPath;
  const websiteCode = useMemo(
    () =>
      buildWebsiteCode({
        mode,
        bookingUrl: compactBookingUrl,
        salonName,
        buttonLabel,
        accentColor,
      }),
    [mode, compactBookingUrl, salonName, buttonLabel, accentColor],
  );

  const selectedService = publicServices.find((s) => s.slug === serviceSlug) ?? null;
  const selectedStaff = activeStaff.find((s) => s.bookingSlug === staffSlug) ?? null;

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      width="min(56rem, 94vw)"
      maxHeight="min(90dvh, calc(100dvh - 2rem))"
      padding={5}
    >
      <Layout
        header={
          <DialogHeader
            title="Incrustar agenda en otra web"
            subtitle="Solo si tienes un sitio externo; para redes usa tu enlace directo y QR"
            hasDivider
            onOpenChange={onOpenChange}
          />
        }
        content={
          <LayoutContent>
            <Grid columns={{ minWidth: 260, max: 2 }} gap={5}>
              <VStack gap={3}>
                {isNarrow ? (
                  <Selector
                    label="Cómo mostrar tu agenda"
                    size="sm"
                    value={mode}
                    onChange={(val) => {
                      if (val === 'inline' || val === 'floating' || val === 'popup') {
                        setMode(val);
                      }
                    }}
                    options={EMBED_MODE_OPTIONS}
                  />
                ) : (
                  <VStack gap={1.5}>
                    <Text type="supporting" weight="semibold" color="secondary">
                      Formato
                    </Text>
                    <FilterPillBar
                      ariaLabel="Cómo mostrar tu agenda"
                      mode="segmented"
                      layout="fill"
                      value={mode}
                      options={EMBED_MODE_OPTIONS}
                      onChange={setMode}
                    />
                  </VStack>
                )}

                <Selector
                  label="Servicio inicial (opcional)"
                  size="sm"
                  value={serviceSlug}
                  onChange={(val) => setServiceSlug(val || 'all')}
                  options={[
                    { value: 'all', label: 'Todos los servicios' },
                    ...publicServices.map((srv) => ({ value: srv.slug, label: srv.name })),
                  ]}
                />

                <Selector
                  label="Profesional (opcional)"
                  size="sm"
                  value={staffSlug}
                  onChange={(val) => setStaffSlug(val || 'all')}
                  options={[
                    { value: 'all', label: 'Todo el equipo' },
                    ...activeStaff.map((st) => ({ value: st.bookingSlug, label: st.name })),
                  ]}
                />

                {mode !== 'inline' ? (
                  <TextInput
                    label="Texto del botón"
                    size="sm"
                    value={buttonLabel}
                    placeholder="Agendar cita"
                    onChange={setButtonLabel}
                  />
                ) : null}
              </VStack>

              <VStack gap={3}>
                <VStack className="ad-subpanel" gap={1.5}>
                  <HStack justify="between" align="center" gap={2}>
                    <Text type="supporting" weight="semibold">
                      {salonName}
                    </Text>
                    <StatusTag label="Vista compacta" tone="success" showDot />
                  </HStack>
                  <Text type="supporting" color="secondary">
                    {MODE_COPY[mode]}
                  </Text>
                  <Text type="supporting" color="secondary">
                    {selectedService ? `Servicio: ${selectedService.name}` : 'Todos los servicios'} ·{' '}
                    {selectedStaff ? `Profesional: ${selectedStaff.name}` : 'Todo el equipo'}
                  </Text>
                </VStack>

                <CopyableField
                  label="Código HTML para tu web"
                  value={websiteCode}
                  copyLabel="Copiar código"
                  copiedLabel="Código copiado"
                  feedbackMessage="Código copiado. Pégalo en tu sitio externo."
                  layout="stacked"
                  monospace
                />
              </VStack>
            </Grid>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider>
            <HStack justify="between" align="center" gap={2} wrap="wrap">
              <Button
                label="Probar vista compacta"
                variant="ghost"
                size="sm"
                icon={<ExternalLink size={14} aria-hidden="true" />}
                href={compactBookingPath}
                target="_blank"
                rel="noopener noreferrer"
              />
              <Button
                type="button"
                label="Listo"
                variant="secondary"
                size="sm"
                onClick={() => onOpenChange(false)}
              />
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
