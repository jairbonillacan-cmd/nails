'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { List, ListItem } from '@astryxdesign/core/List';
import { Text } from '@astryxdesign/core/Text';
import {
  Calendar,
  CalendarDays,
  Check,
  Package,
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
import type { AdminRole } from '@/lib/types';
import { BookingStatusTag } from '@/components/ui/StatusTag';
import {
  buildQuickSearchBookingHref,
  buildQuickSearchClientHref,
  buildQuickSearchInventoryHref,
  buildQuickSearchResults,
  buildQuickSearchServiceHref,
  buildQuickSearchStaffHref,
  type QuickSearchActionId,
} from './adminSearchIndex';

type QuickSearchResults = ReturnType<typeof buildQuickSearchResults>;

interface QuickSearchResultsListProps {
  results: QuickSearchResults;
  safeActiveIndex: number;
  tz: string;
  currency: 'MXN' | 'USD';
  role: AdminRole;
  copiedBookingLink: boolean;
  onHoverIndex: (index: number) => void;
  onExecute: (href: string, action?: QuickSearchActionId) => void;
}

export function QuickSearchResultsList({
  results,
  safeActiveIndex,
  tz,
  currency,
  role,
  copiedBookingLink,
  onHoverIndex,
  onExecute,
}: QuickSearchResultsListProps) {
  const {
    dateJumps,
    matchedBookings,
    matchedClients,
    matchedServices,
    matchedInventory,
    matchedStaff,
    matchedNav,
  } = results;

  const bookingsOffset = dateJumps.length;
  const clientsOffset = bookingsOffset + matchedBookings.length;
  const servicesOffset = clientsOffset + matchedClients.length;
  const inventoryOffset = servicesOffset + matchedServices.length;
  const staffOffset = inventoryOffset + matchedInventory.length;
  const navOffset = staffOffset + matchedStaff.length;

  return (
    <VStack id="ad-search-results" role="listbox" aria-label="Resultados de búsqueda" gap={3}>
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
              return (
                <ListItem
                  key={jump.id}
                  id={`ad-search-opt-${jump.id}`}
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
                  onMouseEnter={() => onHoverIndex(idx)}
                  onClick={() => onExecute(jump.href)}
                />
              );
            })}
          </List>
        </VStack>
      ) : null}

      {matchedBookings.length > 0 ? (
        <VStack
          className="ad-surface"
          gap={0}
          role="group"
          aria-labelledby="ad-search-grp-bookings"
        >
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
              return (
                <ListItem
                  key={b.id}
                  id={`ad-search-opt-booking-${b.id}`}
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
                  onMouseEnter={() => onHoverIndex(flatIdx)}
                  onClick={() => onExecute(buildQuickSearchBookingHref(b, tz))}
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
              return (
                <ListItem
                  key={c.id}
                  id={`ad-search-opt-client-${c.id}`}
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
                  onMouseEnter={() => onHoverIndex(flatIdx)}
                  onClick={() => onExecute(buildQuickSearchClientHref(c))}
                />
              );
            })}
          </List>
        </VStack>
      ) : null}

      {matchedServices.length > 0 ? (
        <VStack
          className="ad-surface"
          gap={0}
          role="group"
          aria-labelledby="ad-search-grp-services"
        >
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
              return (
                <ListItem
                  key={s.id}
                  id={`ad-search-opt-service-${s.id}`}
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
                      {formatCurrency(s.priceCents, currency)} · {formatDuration(s.durationMinutes)}
                    </Text>
                  }
                  onMouseEnter={() => onHoverIndex(flatIdx)}
                  onClick={() => onExecute(buildQuickSearchServiceHref(s.id, role))}
                />
              );
            })}
          </List>
        </VStack>
      ) : null}

      {matchedInventory.length > 0 ? (
        <VStack
          className="ad-surface"
          gap={0}
          role="group"
          aria-labelledby="ad-search-grp-inventory"
        >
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
              return (
                <ListItem
                  key={item.id}
                  id={`ad-search-opt-inv-${item.id}`}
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
                  onMouseEnter={() => onHoverIndex(flatIdx)}
                  onClick={() => onExecute(buildQuickSearchInventoryHref(item))}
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
              return (
                <ListItem
                  key={member.id}
                  id={`ad-search-opt-staff-${member.id}`}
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
                  onMouseEnter={() => onHoverIndex(flatIdx)}
                  onClick={() => onExecute(buildQuickSearchStaffHref(member))}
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
              const isCopiedBookingAction =
                item.action === 'copy-booking-link' && copiedBookingLink;
              return (
                <ListItem
                  key={item.id}
                  id={`ad-search-opt-nav-${idx}`}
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
                  onMouseEnter={() => onHoverIndex(flatIdx)}
                  onClick={() => onExecute(item.href, item.action)}
                />
              );
            })}
          </List>
        </VStack>
      ) : null}
    </VStack>
  );
}
