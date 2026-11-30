'use client';

import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { agendaHref, parseAgendaParams } from '@/lib/admin-links';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent, LayoutFooter } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { TextInput } from '@astryxdesign/core/TextInput';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import {
  Calendar,
  CalendarDays,
  Check,
  Package,
  Search,
  Sparkles,
  Tag,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  formatCurrency,
  formatDateShortInTimezone,
  formatDuration,
  formatPhoneDisplay,
  formatTimeInTimezone,
  formatUnitCount,
} from '@/lib/format';
import { useQuickSearchKeyboardNav } from '@/lib/hooks/useAdminCache';
import { useCopyToClipboard } from '@/lib/hooks/useCopyToClipboard';
import { roleCanAccess } from '@/lib/rbac';
import { EmptyStateCard } from '@/components/ui/EmptyStateCard';
import { BookingStatusTag } from '@/components/ui/StatusTag';
import type { AdminOverviewPayload } from './AdminProvider';
import {
  buildQuickSearchBookingHref,
  buildQuickSearchClientHref,
  buildQuickSearchInventoryHref,
  buildQuickSearchResults,
  buildQuickSearchServiceHref,
  buildQuickSearchStaffHref,
  type QuickSearchActionId,
} from './adminSearchIndex';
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

  const {
    dateJumps,
    matchedBookings,
    matchedClients,
    matchedServices,
    matchedInventory,
    matchedStaff,
    matchedNav,
    flatOptions,
  } = useMemo(() => buildQuickSearchResults(data, deferredQuery), [data, deferredQuery]);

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
  const bookingsOffset = dateJumps.length;
  const clientsOffset = bookingsOffset + matchedBookings.length;
  const servicesOffset = clientsOffset + matchedClients.length;
  const inventoryOffset = servicesOffset + matchedServices.length;
  const staffOffset = inventoryOffset + matchedInventory.length;
  const navOffset = staffOffset + matchedStaff.length;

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
      width="min(35rem, 94vw)"
      maxHeight="min(86dvh, calc(100dvh - 2rem))"
      padding={5}
    >
      <Layout
        header={
          <DialogHeader
            title="Buscar en tu salón"
            subtitle="Escribe un nombre, teléfono, insumo, acción rápida o fecha como «mañana» o «15 dic»."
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
                <VStack
                  id="ad-search-results"
                  role="listbox"
                  aria-label="Resultados de búsqueda"
                  gap={3}
                >
                  {dateJumps.length > 0 ? (
                    <VStack className="ad-surface" gap={0} role="group" aria-labelledby="ad-search-grp-dates">
                      <HStack gap={1.5} align="center" justify="between" className="ad-section-head">
                        <HStack gap={1.5} align="center">
                          <Calendar size={14} aria-hidden="true" />
                          <Text id="ad-search-grp-dates" type="label" color="secondary" weight="semibold">
                            Ir a fecha en Agenda
                          </Text>
                        </HStack>
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {dateJumps.length}
                        </Text>
                      </HStack>
                      <List hasDividers density="compact" role="presentation">
                        {dateJumps.map((jump, idx) => {
                          const isActive = safeActiveIndex === idx;
                          const optionId = `ad-search-opt-${jump.id}`;
                          return (
                            <ListItem
                              key={jump.id}
                              id={optionId}
                              role="option"
                              aria-selected={isActive}
                              isSelected={isActive}
                              className="ad-search-item"
                              data-active={isActive ? 'true' : 'false'}
                              label={
                                <Text weight="medium" maxLines={2}>
                                  {jump.label}
                                </Text>
                              }
                              description={
                                <Text type="supporting" color="secondary" hasTabularNumbers>
                                  {jump.description}
                                </Text>
                              }
                              onMouseEnter={() => setActiveIndex(idx)}
                              onClick={() => executeSelection(jump.href)}
                            />
                          );
                        })}
                      </List>
                    </VStack>
                  ) : null}

                  {matchedBookings.length > 0 ? (
                    <VStack className="ad-surface" gap={0} role="group" aria-labelledby="ad-search-grp-bookings">
                      <HStack gap={1.5} align="center" justify="between" className="ad-section-head">
                        <HStack gap={1.5} align="center">
                          <CalendarDays size={14} aria-hidden="true" />
                          <Text id="ad-search-grp-bookings" type="label" color="secondary" weight="semibold">
                            Citas
                          </Text>
                        </HStack>
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {matchedBookings.length}
                        </Text>
                      </HStack>
                      <List hasDividers density="compact" role="presentation">
                        {matchedBookings.map((b, idx) => {
                          const flatIdx = bookingsOffset + idx;
                          const isActive = safeActiveIndex === flatIdx;
                          const optionId = `ad-search-opt-booking-${b.id}`;
                          return (
                            <ListItem
                              key={b.id}
                              id={optionId}
                              role="option"
                              aria-selected={isActive}
                              isSelected={isActive}
                              className="ad-search-item"
                              data-active={isActive ? 'true' : 'false'}
                              label={
                                <Text weight="medium" maxLines={2}>
                                  {b.client.fullName} — {b.service.name}
                                </Text>
                              }
                              description={
                                <Text type="supporting" color="secondary" hasTabularNumbers>
                                  {b.bookingCode} · {formatDateShortInTimezone(b.startAt, tz)} ·{' '}
                                  {formatTimeInTimezone(b.startAt, tz)} · {b.staff.name}
                                </Text>
                              }
                              endContent={
                                <BookingStatusTag
                                  status={b.status}
                                  hasPaymentProof={Boolean(b.paymentProofUrl)}
                                />
                              }
                              onMouseEnter={() => setActiveIndex(flatIdx)}
                              onClick={() =>
                                executeSelection(buildQuickSearchBookingHref(b, tz))
                              }
                            />
                          );
                        })}
                      </List>
                    </VStack>
                  ) : null}

                  {matchedClients.length > 0 ? (
                    <VStack className="ad-surface" gap={0} role="group" aria-labelledby="ad-search-grp-clients">
                      <HStack gap={1.5} align="center" justify="between" className="ad-section-head">
                        <HStack gap={1.5} align="center">
                          <Users size={14} aria-hidden="true" />
                          <Text id="ad-search-grp-clients" type="label" color="secondary" weight="semibold">
                            Clientas
                          </Text>
                        </HStack>
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {matchedClients.length}
                        </Text>
                      </HStack>
                      <List hasDividers density="compact" role="presentation">
                        {matchedClients.map((c, idx) => {
                          const flatIdx = clientsOffset + idx;
                          const isActive = safeActiveIndex === flatIdx;
                          const optionId = `ad-search-opt-client-${c.id}`;
                          return (
                            <ListItem
                              key={c.id}
                              id={optionId}
                              role="option"
                              aria-selected={isActive}
                              isSelected={isActive}
                              className="ad-search-item"
                              data-active={isActive ? 'true' : 'false'}
                              label={
                                <Text weight="medium" maxLines={2}>
                                  {c.fullName}
                                </Text>
                              }
                              description={
                                <Text type="supporting" color="secondary" hasTabularNumbers>
                                  {formatPhoneDisplay(c.phoneE164)}
                                  {c.instagramHandle ? ` · ${c.instagramHandle}` : ''}
                                </Text>
                              }
                              onMouseEnter={() => setActiveIndex(flatIdx)}
                              onClick={() =>
                                executeSelection(buildQuickSearchClientHref(c))
                              }
                            />
                          );
                        })}
                      </List>
                    </VStack>
                  ) : null}

                  {matchedServices.length > 0 ? (
                    <VStack className="ad-surface" gap={0} role="group" aria-labelledby="ad-search-grp-services">
                      <HStack gap={1.5} align="center" justify="between" className="ad-section-head">
                        <HStack gap={1.5} align="center">
                          <Tag size={14} aria-hidden="true" />
                          <Text id="ad-search-grp-services" type="label" color="secondary" weight="semibold">
                            Servicios
                          </Text>
                        </HStack>
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {matchedServices.length}
                        </Text>
                      </HStack>
                      <List hasDividers density="compact" role="presentation">
                        {matchedServices.map((s, idx) => {
                          const flatIdx = servicesOffset + idx;
                          const isActive = safeActiveIndex === flatIdx;
                          const optionId = `ad-search-opt-service-${s.id}`;
                          return (
                            <ListItem
                              key={s.id}
                              id={optionId}
                              role="option"
                              aria-selected={isActive}
                              isSelected={isActive}
                              className="ad-search-item"
                              data-active={isActive ? 'true' : 'false'}
                              label={
                                <Text weight="medium" maxLines={2}>
                                  {s.name}
                                </Text>
                              }
                              description={
                                <Text type="supporting" color="secondary" hasTabularNumbers>
                                  {formatCurrency(s.priceCents, currency)} ·{' '}
                                  {formatDuration(s.durationMinutes)}
                                </Text>
                              }
                              onMouseEnter={() => setActiveIndex(flatIdx)}
                              onClick={() =>
                                executeSelection(buildQuickSearchServiceHref(s.id, role))
                              }
                            />
                          );
                        })}
                      </List>
                    </VStack>
                  ) : null}

                  {matchedInventory.length > 0 ? (
                    <VStack className="ad-surface" gap={0} role="group" aria-labelledby="ad-search-grp-inventory">
                      <HStack gap={1.5} align="center" justify="between" className="ad-section-head">
                        <HStack gap={1.5} align="center">
                          <Package size={14} aria-hidden="true" />
                          <Text id="ad-search-grp-inventory" type="label" color="secondary" weight="semibold">
                            Inventario
                          </Text>
                        </HStack>
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {matchedInventory.length}
                        </Text>
                      </HStack>
                      <List hasDividers density="compact" role="presentation">
                        {matchedInventory.map((item, idx) => {
                          const flatIdx = inventoryOffset + idx;
                          const isActive = safeActiveIndex === flatIdx;
                          const optionId = `ad-search-opt-inv-${item.id}`;
                          return (
                            <ListItem
                              key={item.id}
                              id={optionId}
                              role="option"
                              aria-selected={isActive}
                              isSelected={isActive}
                              className="ad-search-item"
                              data-active={isActive ? 'true' : 'false'}
                              label={
                                <Text weight="medium" maxLines={2}>
                                  {item.name}
                                </Text>
                              }
                              description={
                                <Text type="supporting" color="secondary" hasTabularNumbers>
                                  {formatUnitCount(item.stockQuantity, item.unit)} · SKU {item.sku || '—'}
                                </Text>
                              }
                              onMouseEnter={() => setActiveIndex(flatIdx)}
                              onClick={() =>
                                executeSelection(buildQuickSearchInventoryHref(item))
                              }
                            />
                          );
                        })}
                      </List>
                    </VStack>
                  ) : null}

                  {matchedStaff.length > 0 ? (
                    <VStack className="ad-surface" gap={0} role="group" aria-labelledby="ad-search-grp-staff">
                      <HStack gap={1.5} align="center" justify="between" className="ad-section-head">
                        <HStack gap={1.5} align="center">
                          <UserCheck size={14} aria-hidden="true" />
                          <Text id="ad-search-grp-staff" type="label" color="secondary" weight="semibold">
                            Profesionales
                          </Text>
                        </HStack>
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {matchedStaff.length}
                        </Text>
                      </HStack>
                      <List hasDividers density="compact" role="presentation">
                        {matchedStaff.map((member, idx) => {
                          const flatIdx = staffOffset + idx;
                          const isActive = safeActiveIndex === flatIdx;
                          const optionId = `ad-search-opt-staff-${member.id}`;
                          return (
                            <ListItem
                              key={member.id}
                              id={optionId}
                              role="option"
                              aria-selected={isActive}
                              isSelected={isActive}
                              className="ad-search-item"
                              data-active={isActive ? 'true' : 'false'}
                              label={
                                <Text weight="medium" maxLines={2}>
                                  {member.name}
                                </Text>
                              }
                              description={
                                <Text type="supporting" color="secondary">
                                  Ver su agenda · {member.roleTitle}
                                </Text>
                              }
                              onMouseEnter={() => setActiveIndex(flatIdx)}
                              onClick={() =>
                                executeSelection(buildQuickSearchStaffHref(member))
                              }
                            />
                          );
                        })}
                      </List>
                    </VStack>
                  ) : null}

                  {matchedNav.length > 0 ? (
                    <VStack className="ad-surface" gap={0} role="group" aria-labelledby="ad-search-grp-nav">
                      <HStack gap={1.5} align="center" className="ad-section-head">
                        <Sparkles size={14} aria-hidden="true" />
                        <Text id="ad-search-grp-nav" type="label" color="secondary" weight="semibold">
                          Acciones y secciones
                        </Text>
                      </HStack>
                      <List hasDividers density="compact" role="presentation">
                        {matchedNav.map((item, idx) => {
                          const flatIdx = navOffset + idx;
                          const isActive = safeActiveIndex === flatIdx;
                          const optionId = `ad-search-opt-nav-${idx}`;
                          const isCopiedBookingAction =
                            item.action === 'copy-booking-link' && copyFeedback.copied;
                          return (
                            <ListItem
                              key={item.id}
                              id={optionId}
                              role="option"
                              aria-selected={isActive}
                              isSelected={isActive}
                              className="ad-search-item"
                              data-active={isActive ? 'true' : 'false'}
                              label={
                                <Text weight="medium" maxLines={2}>
                                  {item.label}
                                </Text>
                              }
                              description={
                                <Text type="supporting" color="secondary">
                                  {item.description}
                                </Text>
                              }
                              endContent={
                                isCopiedBookingAction ? (
                                  <HStack gap={1} align="center">
                                    <Check size={14} aria-hidden="true" />
                                    <Text type="supporting" weight="semibold" color="accent">
                                      Copiado
                                    </Text>
                                  </HStack>
                                ) : undefined
                              }
                              onMouseEnter={() => setActiveIndex(flatIdx)}
                              onClick={() => executeSelection(item.href, item.action)}
                            />
                          );
                        })}
                      </List>
                    </VStack>
                  ) : null}
                </VStack>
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
