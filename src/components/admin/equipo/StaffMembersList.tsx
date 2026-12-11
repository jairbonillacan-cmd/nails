'use client';

import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Avatar } from '@astryxdesign/core/Avatar';
import { Switch } from '@astryxdesign/core/Switch';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { CalendarDays, Check, Clock, Copy, Pencil, Percent, Users } from 'lucide-react';
import { ActionRow, EmptyStateCard, StatusTag } from '@/components/ui';
import { staffAvatar } from '@/components/landing/landingContent';
import { agendaHref, cajaHref, horariosHref } from '@/lib/admin-links';
import { describeWorkerNotificationEmail } from '@/lib/notifications/worker-email';
import type { AdminUser, StaffMember } from '@/lib/types';

function StaffNotificationEmailTag({
  staff,
  adminUsers,
}: {
  staff: StaffMember;
  adminUsers: readonly AdminUser[];
}) {
  const avisos = describeWorkerNotificationEmail(staff, adminUsers);
  if (avisos.email && avisos.source === 'profile') {
    return <StatusTag tone="accent" label="Recibe avisos" />;
  }
  if (avisos.email && avisos.source === 'access') {
    return <StatusTag tone="neutral" label="Avisos a su acceso" />;
  }
  if (!staff.isActive) return null;
  return <StatusTag tone="warning" label="Sin correo de avisos" />;
}

function StaffRowSubtitle({
  staff,
  adminUsers,
}: {
  staff: StaffMember;
  adminUsers: readonly AdminUser[];
}) {
  const avisos = describeWorkerNotificationEmail(staff, adminUsers);
  const roleLine = `${staff.roleTitle.trim() || 'Especialista'}${staff.bio.trim() ? ` · ${staff.bio.trim()}` : ''}`;
  return (
    <>
      <Text type="supporting" color="secondary" textWrap="pretty">
        {roleLine}
      </Text>
      {avisos.email ? (
        <Text type="supporting" color="secondary" className="ad-link-url">
          {avisos.source === 'access'
            ? `Avisos: ${avisos.email} (su correo de acceso)`
            : `Avisos: ${avisos.email}`}
        </Text>
      ) : null}
    </>
  );
}

interface StaffMembersListProps {
  orderedStaff: readonly StaffMember[];
  adminUsers: readonly AdminUser[];
  editingStaffId: string | null;
  highlightedStaffId: string | null;
  copiedSlug: string | null;
  clipboardCopied: boolean;
  busyId: string | null;
  canManageCommissions: boolean;
  onEditStaff: (staff: StaffMember) => void;
  onCopyStaffLink: (slug: string) => void;
  onOpenCommissionDialog: (staffId: string) => void;
  onToggleStaffActive: (staff: StaffMember, active: boolean) => void;
}

export function StaffMembersList({
  orderedStaff,
  adminUsers,
  editingStaffId,
  highlightedStaffId,
  copiedSlug,
  clipboardCopied,
  busyId,
  canManageCommissions,
  onEditStaff,
  onCopyStaffLink,
  onOpenCommissionDialog,
  onToggleStaffActive,
}: StaffMembersListProps) {
  if (orderedStaff.length === 0) {
    return (
      <VStack className="ad-empty" gap={2}>
        <EmptyStateCard
          framed={false}
          isCompact
          icon={<Users size={22} aria-hidden="true" />}
          title="Aún no hay profesionales"
          description="Agrega a tu primera profesional para abrir horarios y recibir citas."
        />
      </VStack>
    );
  }

  return (
    <VStack as="ul" className="ad-row-list" gap={0}>
      {orderedStaff.map((st, idx) => {
        const isEditingThis = editingStaffId === st.id;
        const isCopied = copiedSlug === st.bookingSlug && clipboardCopied;
        const isRowBusy = busyId === st.id;
        return (
          <li
            key={st.id}
            className={isRowBusy ? 'fx-busy' : undefined}
            aria-busy={isRowBusy || undefined}
          >
            <ActionRow
              leading={<Avatar name={st.name} src={staffAvatar(st.avatarUrl, idx)} size="md" />}
              title={
                <HStack gap={1.5} align="center" wrap="wrap">
                  <Text weight="semibold">{st.name}</Text>
                  <StatusTag
                    tone="neutral"
                    label={`${st.commissionPercent}% comisión`}
                    hasTabularNumbers
                  />
                  <StatusTag
                    tone="neutral"
                    label={`${st.serviceIds.length} servicios`}
                    hasTabularNumbers
                  />
                  <StaffNotificationEmailTag staff={st} adminUsers={adminUsers} />
                </HStack>
              }
              subtitle={<StaffRowSubtitle staff={st} adminUsers={adminUsers} />}
              isSelected={isEditingThis || highlightedStaffId === st.id}
              isMuted={!st.isActive}
              onClick={() => onEditStaff(st)}
              actions={
                <HStack gap={1.5} align="center" wrap="wrap">
                  <Button
                    type="button"
                    label={isCopied ? 'Enlace copiado' : 'Copiar enlace'}
                    variant={isCopied ? 'primary' : 'secondary'}
                    size="sm"
                    icon={
                      isCopied ? (
                        <Check size={13} aria-hidden="true" className="fx-pop" />
                      ) : (
                        <Copy size={13} aria-hidden="true" />
                      )
                    }
                    onClick={() => onCopyStaffLink(st.bookingSlug)}
                  />
                  <DropdownMenu
                    alignment="end"
                    placement="below"
                    presentation="adaptive"
                    button={{ label: 'Más', variant: 'ghost', size: 'sm' }}
                    items={[
                      {
                        id: 'edit',
                        label: 'Editar perfil',
                        icon: <Pencil size={15} aria-hidden="true" />,
                        onClick: () => onEditStaff(st),
                      },
                      {
                        id: 'agenda',
                        label: 'Ver su agenda',
                        icon: <CalendarDays size={15} aria-hidden="true" />,
                        href: agendaHref({ staff: st.id }),
                      },
                      {
                        id: 'horarios',
                        label: 'Sus horarios',
                        icon: <Clock size={15} aria-hidden="true" />,
                        href: horariosHref({ staff: st.id }),
                      },
                      {
                        id: 'comisiones',
                        label: 'Sus comisiones',
                        icon: <Percent size={15} aria-hidden="true" />,
                        href: cajaHref({ tab: 'comisiones', staff: st.id }),
                      },
                      ...(canManageCommissions
                        ? [
                            {
                              id: 'commission-rate',
                              label: 'Cambiar % de comisión',
                              description: `Hoy: ${st.commissionPercent}%`,
                              icon: <Percent size={15} aria-hidden="true" />,
                              onClick: () => onOpenCommissionDialog(st.id),
                            },
                          ]
                        : []),
                    ]}
                  />
                  <Switch
                    label={`Activa ${st.name}`}
                    isLabelHidden
                    size="sm"
                    value={st.isActive}
                    isLoading={isRowBusy}
                    isDisabled={Boolean(busyId) && !isRowBusy}
                    onChange={(checked) => onToggleStaffActive(st, checked)}
                  />
                </HStack>
              }
            />
          </li>
        );
      })}
    </VStack>
  );
}
