'use client';

import type { ReactNode } from 'react';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import {
  Calendar,
  CalendarDays,
  Check,
  Package,
  Tag,
  UserCheck,
  Users,
  Zap,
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

interface QuickSearchOptionRowProps {
  id: string;
  isActive: boolean;
  label: ReactNode;
  description: ReactNode;
  endContent?: ReactNode;
  onMouseEnter: () => void;
  onClick: () => void;
}

function QuickSearchOptionRow({
  id,
  isActive,
  label,
  description,
  endContent,
  onMouseEnter,
  onClick,
}: QuickSearchOptionRowProps) {
  return (
    <button
      type="button"
      id={id}
      role="option"
      aria-selected={isActive}
      className="ad-search-item ad-search-option-btn"
      data-active={isActive ? 'true' : 'false'}
      onMouseEnter={onMouseEnter}
      onClick={onClick}
    >
      <HStack gap={2} align="center" justify="between" width="100%" style={{ flexWrap: 'nowrap' }}>
        <VStack gap={0.5} align="start" className="rb-grow" style={{ minWidth: 0 }}>
          {label}
          {description}
        </VStack>
        {endContent ? (
          <HStack align="center" style={{ flexShrink: 0 }}>
            {endContent}
          </HStack>
        ) : null}
      </HStack>
    </button>
  );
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
          {dateJumps.map((jump, idx) => (
            <QuickSearchOptionRow
              key={jump.id}
              id={`ad-search-opt-${jump.id}`}
              isActive={safeActiveIndex === idx}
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
          ))}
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
          {matchedBookings.map((b, idx) => {
            const flatIdx = bookingsOffset + idx;
            return (
              <QuickSearchOptionRow
                key={b.id}
                id={`ad-search-opt-booking-${b.id}`}
                isActive={safeActiveIndex === flatIdx}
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
          {matchedClients.map((c, idx) => {
            const flatIdx = clientsOffset + idx;
            return (
              <QuickSearchOptionRow
                key={c.id}
                id={`ad-search-opt-client-${c.id}`}
                isActive={safeActiveIndex === flatIdx}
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
          {matchedServices.map((s, idx) => {
            const flatIdx = servicesOffset + idx;
            return (
              <QuickSearchOptionRow
                key={s.id}
                id={`ad-search-opt-service-${s.id}`}
                isActive={safeActiveIndex === flatIdx}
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
          {matchedInventory.map((item, idx) => {
            const flatIdx = inventoryOffset + idx;
            return (
              <QuickSearchOptionRow
                key={item.id}
                id={`ad-search-opt-inv-${item.id}`}
                isActive={safeActiveIndex === flatIdx}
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
          {matchedStaff.map((member, idx) => {
            const flatIdx = staffOffset + idx;
            return (
              <QuickSearchOptionRow
                key={member.id}
                id={`ad-search-opt-staff-${member.id}`}
                isActive={safeActiveIndex === flatIdx}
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
        </VStack>
      ) : null}

      {matchedNav.length > 0 ? (
        <VStack className="ad-surface" gap={0} role="group" aria-labelledby="ad-search-grp-nav">
          <HStack gap={1.5} align="center" className="ad-section-head">
            <Zap size={14} aria-hidden="true" />
            <Text id="ad-search-grp-nav" type="label" color="secondary" weight="semibold">
              Acciones y secciones
            </Text>
          </HStack>
          {matchedNav.map((item, idx) => {
            const flatIdx = navOffset + idx;
            const isCopiedBookingAction =
              item.action === 'copy-booking-link' && copiedBookingLink;
            return (
              <QuickSearchOptionRow
                key={item.id}
                id={`ad-search-opt-nav-${idx}`}
                isActive={safeActiveIndex === flatIdx}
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
        </VStack>
      ) : null}
    </VStack>
  );
}
