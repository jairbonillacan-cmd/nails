'use client';

import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { agendaHref, parseAgendaParams } from '@/lib/admin-links';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Text } from '@astryxdesign/core/Text';
import { Search } from 'lucide-react';
import { useQuickSearchKeyboardNav } from '@/lib/hooks/useAdminCache';
import { useCopyToClipboard } from '@/lib/hooks/useCopyToClipboard';
import { roleCanAccess } from '@/lib/rbac';
import { EmptyStateCard } from '@/components/ui/EmptyStateCard';
import type { AdminOverviewPayload } from './AdminProvider';
import {
  buildAdminSearchIndex,
  buildQuickSearchResults,
  type QuickSearchActionId,
} from './adminSearchIndex';
import { QuickSearchResultsList } from './QuickSearchResultsList';
import { getBookingCopyUrl } from './shell/adminNavConfig';

interface AdminQuickSearchDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  data: AdminOverviewPayload;
  onToggleTheme?: () => void;
}

export function AdminQuickSearchDialog({
  isOpen,
  onOpenChange,
  data,
  onToggleTheme,
}: AdminQuickSearchDialogProps) {
  const router = useRouter();
  const pathname = usePathname();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [activeIndex, setActiveIndex] = useState(0);
  const copyFeedback = useCopyToClipboard(2000);
  const tz = data.settings.timezone || 'America/Mexico_City';
  const currency = data.settings.currency;
  const role = data.session.user.role;
  const canViewClients = roleCanAccess(role, 'clients');

  const searchIndex = useMemo(() => buildAdminSearchIndex(data), [data]);
  const results = useMemo(
    () => buildQuickSearchResults(data, deferredQuery, searchIndex),
    [data, deferredQuery, searchIndex],
  );
  const { flatOptions } = results;

  const safeActiveIndex =
    flatOptions.length === 0 ? -1 : Math.min(activeIndex, flatOptions.length - 1);
  const activeOption = safeActiveIndex >= 0 ? flatOptions[safeActiveIndex] : undefined;

  const handleClose = useCallback(() => {
    onOpenChange(false);
    setQuery('');
    setActiveIndex(0);
  }, [onOpenChange]);

  const executeSelection = useCallback(
    (href: string, action?: QuickSearchActionId) => {
      if (action === 'copy-booking-link') {
        void copyFeedback.copy(getBookingCopyUrl(data.integration.appUrl));
        return;
      }
      if (action === 'toggle-theme') {
        onToggleTheme?.();
        handleClose();
        return;
      }
      let targetHref = href;
      const newBookingHref = agendaHref({ new: true });
      const blockTimeHref = agendaHref({ block: true });
      if (
        pathname === '/admin/citas' &&
        (href === newBookingHref || href === blockTimeHref) &&
        typeof window !== 'undefined'
      ) {
        const existing = parseAgendaParams(new URLSearchParams(window.location.search));
        targetHref = agendaHref({
          date: existing.date,
          staff: existing.staff,
          view: existing.view,
          status: existing.status,
          q: existing.q,
          panel: existing.panel,
          ...(href === newBookingHref ? { new: true } : { block: true }),
        });
      }
      handleClose();
      router.push(targetHref);
    },
    [copyFeedback, data.integration.appUrl, handleClose, onToggleTheme, pathname, router],
  );

  const handleQueryChange = (nextQuery: string) => {
    setQuery(nextQuery);
    setActiveIndex(0);
  };

  const scrollOptionIntoView = useCallback((optionId: string | undefined) => {
    if (!optionId || typeof document === 'undefined') return;
    document.getElementById(optionId)?.scrollIntoView({ block: 'nearest' });
  }, []);

  const handleMove = useCallback(
    (delta: -1 | 1 | 'first' | 'last') => {
      if (flatOptions.length === 0) return;
      const nextIndex =
        delta === 'first'
          ? 0
          : delta === 'last'
            ? flatOptions.length - 1
            : delta === 1
              ? (safeActiveIndex + 1) % flatOptions.length
              : safeActiveIndex <= 0
                ? flatOptions.length - 1
                : safeActiveIndex - 1;
      setActiveIndex(nextIndex);
      scrollOptionIntoView(flatOptions[nextIndex]?.optionId);
    },
    [flatOptions, safeActiveIndex, scrollOptionIntoView],
  );

  const handleSelectActive = useCallback(() => {
    if (activeOption) {
      executeSelection(activeOption.href, activeOption.action);
    }
  }, [activeOption, executeSelection]);

  useQuickSearchKeyboardNav({
    isOpen,
    itemCount: flatOptions.length,
    inputRef,
    onMove: handleMove,
    onSelectActive: handleSelectActive,
    onClose: handleClose,
  });

  const hasResults = flatOptions.length > 0;

  return (
    <Dialog
      isOpen={isOpen}
      onOpenChange={(open) => {
        onOpenChange(open);
        if (!open) {
          setQuery('');
          setActiveIndex(0);
        }
      }}
      width="min(44rem, 92vw)"
      maxHeight="min(86dvh, calc(100dvh - 2rem))"
      padding={5}
    >
      <Layout
        header={
          <DialogHeader
            title={role === 'specialist' ? 'Buscar en tu agenda' : 'Buscar en tu salón'}
            subtitle={
              role === 'specialist'
                ? 'Escribe una clienta, cita, servicio, acción rápida o fecha como «mañana» o «15 dic»'
                : 'Escribe un nombre, teléfono, insumo, acción rápida o fecha como «mañana» o «15 dic»'
            }
            hasDivider
            onOpenChange={onOpenChange}
          />
        }
        content={
          <LayoutContent>
            <VStack gap={4}>
              <TextInput
                ref={inputRef}
                label="Buscar en el panel"
                isLabelHidden
                placeholder={
                  canViewClients
                    ? 'Clienta, insumo, servicio, folio, fecha (mañana) o acción rápida…'
                    : 'Cita, servicio, folio, fecha (mañana) o sección…'
                }
                value={query}
                onChange={handleQueryChange}
                role="combobox"
                aria-expanded={hasResults}
                aria-controls="ad-search-results"
                aria-autocomplete="list"
                aria-activedescendant={activeOption?.optionId}
                startIcon={<Search size={16} aria-hidden="true" />}
                hasClear
                hasAutoFocus
              />

              {!hasResults ? (
                <VStack role="status">
                  <EmptyStateCard
                    framed={false}
                    isCompact
                    title="Sin coincidencias"
                    description={
                      canViewClients
                        ? `No encontramos resultados para «${query}». Prueba con una clienta, insumo, servicio, fecha (ejemplo: viernes o 15 dic) o sección.`
                        : `No encontramos resultados para «${query}». Prueba con una cita, servicio, fecha (ejemplo: viernes o 15 dic) o sección.`
                    }
                  />
                </VStack>
              ) : (
                <QuickSearchResultsList
                  results={results}
                  safeActiveIndex={safeActiveIndex}
                  tz={tz}
                  currency={currency}
                  role={role}
                  copiedBookingLink={copyFeedback.copied}
                  onHoverIndex={setActiveIndex}
                  onExecute={executeSelection}
                />
              )}
            </VStack>
          </LayoutContent>
        }
        footer={
          <LayoutFooter hasDivider>
            <HStack justify="between" align="center" gap={2} wrap="wrap">
              <HStack gap={2} align="center" wrap="wrap">
                <HStack gap={1} align="center">
                  <kbd className="ad-kbd">↑ ↓</kbd>
                  <Text type="supporting" color="secondary">
                    mover
                  </Text>
                </HStack>
                <HStack gap={1} align="center">
                  <kbd className="ad-kbd">Enter</kbd>
                  <Text type="supporting" color="secondary">
                    ejecutar
                  </Text>
                </HStack>
                <HStack gap={1} align="center">
                  <kbd className="ad-kbd">N</kbd>
                  <Text type="supporting" color="secondary">
                    nueva cita
                  </Text>
                </HStack>
                <HStack gap={1} align="center">
                  <kbd className="ad-kbd">G A</kbd>
                  <Text type="supporting" color="secondary">
                    agenda
                  </Text>
                </HStack>
                {pathname === '/admin/citas' ? (
                  <>
                    <HStack gap={1} align="center">
                      <kbd className="ad-kbd">T</kbd>
                      <Text type="supporting" color="secondary">
                        hoy
                      </Text>
                    </HStack>
                    <HStack gap={1} align="center">
                      <kbd className="ad-kbd">B</kbd>
                      <Text type="supporting" color="secondary">
                        bloquear
                      </Text>
                    </HStack>
                    <HStack gap={1} align="center">
                      <kbd className="ad-kbd">1-3</kbd>
                      <Text type="supporting" color="secondary">
                        vista
                      </Text>
                    </HStack>
                    <HStack gap={1} align="center">
                      <kbd className="ad-kbd">← →</kbd>
                      <Text type="supporting" color="secondary">
                        fecha
                      </Text>
                    </HStack>
                  </>
                ) : null}
              </HStack>
              <HStack gap={1.5} align="center">
                <kbd className="ad-kbd">Esc</kbd>
                <Text type="supporting" color="secondary">
                  salir
                </Text>
              </HStack>
            </HStack>
          </LayoutFooter>
        }
      />
    </Dialog>
  );
}
