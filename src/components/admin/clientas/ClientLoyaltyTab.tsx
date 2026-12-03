'use client';

import { useMemo, useState } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Banner } from '@astryxdesign/core/Banner';
import { Switch } from '@astryxdesign/core/Switch';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Selector } from '@astryxdesign/core/Selector';
import { Package, PackageCheck, X } from 'lucide-react';
import { fidelizacionHref } from '@/lib/admin-links';
import { formatCurrency, formatDateShortInTimezone, formatPhoneDisplay } from '@/lib/format';
import type { ClientProfile, ServicePackage } from '@/lib/types';
import {
  ConfirmActionDialog,
  EmptyStateCard,
  FilterPillBar,
  PackageStatusTag,
  SkeletonBlock,
  StatusTag,
  SurfaceCard,
  type FilterPillOption,
} from '@/components/ui';
import type { ClientPackageRow } from './clientasTypes';

function normalizeToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

type PackagePaymentMethod = 'cash' | 'card' | 'transfer';

const PACKAGE_PAYMENT_METHOD_OPTIONS: readonly FilterPillOption<PackagePaymentMethod>[] = [
  { value: 'cash', label: 'Efectivo' },
  { value: 'card', label: 'Tarjeta' },
  { value: 'transfer', label: 'Transferencia' },
];

export interface PackageAssignPaymentOptions {
  recordPayment: boolean;
  paymentMethod?: PackagePaymentMethod;
}

interface ClientLoyaltyTabProps {
  clients: readonly ClientProfile[];
  clientPackages: readonly ClientPackageRow[];
  activeClientPackagesCount: number;
  activeCatalogPackages: readonly ServicePackage[];
  packagesLoading: boolean;
  packagesSupported?: boolean;
  initialClientSearch?: string;
  canManageClients: boolean;
  hideUnsupportedBanner?: boolean;
  showCatalogLink?: boolean;
  tz: string;
  currency: 'MXN' | 'USD';
  assigningPkg: boolean;
  redeemingPkgId: string | null;
  cancelingPkgId: string | null;
  onAssignPackage: (
    targetClientId: string,
    targetPackageId: string,
    notesText: string,
    payment?: PackageAssignPaymentOptions,
  ) => Promise<boolean>;
  onRedeemPackageSession: (pkg: ClientPackageRow) => Promise<void>;
  onCancelPackage: (pkg: ClientPackageRow) => Promise<void>;
}

export function ClientLoyaltyTab({
  clients,
  clientPackages,
  activeClientPackagesCount,
  activeCatalogPackages,
  packagesLoading,
  packagesSupported = true,
  initialClientSearch = '',
  canManageClients,
  hideUnsupportedBanner = false,
  showCatalogLink = true,
  tz,
  currency,
  assigningPkg,
  redeemingPkgId,
  cancelingPkgId,
  onAssignPackage,
  onRedeemPackageSession,
  onCancelPackage,
}: ClientLoyaltyTabProps) {
  const effectiveCanManagePackages = canManageClients && packagesSupported;
  const [assignClientId, setAssignClientId] = useState('');
  const [assignPackageId, setAssignPackageId] = useState('');
  const [assignNotes, setAssignNotes] = useState('');
  const [recordPayment, setRecordPayment] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<PackagePaymentMethod>('cash');
  const [confirmCancelPkg, setConfirmCancelPkg] = useState<ClientPackageRow | null>(null);

  const sortedClients = useMemo(
    () => clients.toSorted((a, b) => a.fullName.localeCompare(b.fullName, 'es')),
    [clients],
  );
  const matchedInitialClientId = useMemo(() => {
    const clean = normalizeToken(initialClientSearch);
    if (!clean) return '';
    return (
      sortedClients.find((client) =>
        normalizeToken(
          `${client.fullName} ${client.phoneE164} ${formatPhoneDisplay(client.phoneE164)} ${client.instagramHandle ?? ''}`,
        ).includes(clean),
      )?.id ?? ''
    );
  }, [initialClientSearch, sortedClients]);

  const effectiveAssignClientId = sortedClients.some((c) => c.id === assignClientId)
    ? assignClientId
    : matchedInitialClientId || (sortedClients[0]?.id ?? '');
  const effectiveAssignPackageId = assignPackageId || activeCatalogPackages[0]?.id || '';
  const selectedAssignClient =
    sortedClients.find((c) => c.id === effectiveAssignClientId) ?? null;
  const selectedAssignPackage =
    activeCatalogPackages.find((p) => p.id === effectiveAssignPackageId) ?? null;

  if (hideUnsupportedBanner && !packagesSupported) {
    return null;
  }

  return (
    <VStack gap={5}>
      <VStack className="ad-split" gap={0}>
        <SurfaceCard
          title="Paquetes asignados a clientas"
          subtitle="Sesiones usadas y disponibles de cada clienta."
          count={activeClientPackagesCount}
        >
          {!packagesSupported ? (
            <VStack padding={4}>
              <Banner
                status="info"
                collapsible={false}
                title="Paquetes de sesiones aún no activados"
                description="Pide a soporte activar los paquetes de sesiones en tu salón. Mientras tanto tus tarjetas de sellos, cupones y campañas siguen funcionando con normalidad."
              />
            </VStack>
          ) : packagesLoading && clientPackages.length === 0 ? (
            <VStack padding={4} gap={2} role="status" aria-busy="true">
              <SkeletonBlock width="100%" height="4.5rem" radius={2} index={0} />
              <SkeletonBlock width="100%" height="4.5rem" radius={2} index={1} />
            </VStack>
          ) : clientPackages.length === 0 ? (
            <VStack padding={4}>
              <EmptyStateCard
                framed={false}
                isCompact
                title="Sin paquetes asignados todavía"
                description={
                  activeCatalogPackages.length === 0
                    ? showCatalogLink
                      ? 'Primero crea un paquete en Fidelización → Paquetes para poder asignarlo aquí.'
                      : 'Primero crea un paquete en el catálogo de arriba para poder asignarlo aquí.'
                    : 'Asigna un paquete prepagado a una clienta desde el panel derecho.'
                }
                actions={
                  activeCatalogPackages.length === 0 && showCatalogLink ? (
                    <Button
                      label="Crear paquetes en Fidelización"
                      variant="secondary"
                      size="sm"
                      href={fidelizacionHref({ tab: 'paquetes' })}
                    />
                  ) : undefined
                }
              />
            </VStack>
          ) : (
            <VStack padding={4} gap={3}>
              {clientPackages.map((pkg) => {
                const totalPips = Math.min(12, Math.max(1, pkg.totalSessions));
                const usedPips = Math.min(totalPips, pkg.usedSessions);
                const canRedeem =
                  effectiveCanManagePackages &&
                  pkg.status === 'active' &&
                  !pkg.isExpired &&
                  pkg.remainingSessions > 0;
                return (
                  <Card key={pkg.id} padding={3} width="100%"><VStack gap={2}>
                    <HStack justify="between" align="start" wrap="wrap" gap={2}>
                      <VStack gap={0.5} className="rb-grow">
                        <HStack gap={2} align="center" wrap="wrap">
                          <Package size={15} aria-hidden="true" />
                          <Text weight="semibold">{pkg.clientName}</Text>
                          <StatusTag
                            tone={pkg.status === 'active' && !pkg.isExpired ? 'accent' : 'neutral'}
                            hasTabularNumbers
                            label={`${pkg.remainingSessions}/${pkg.totalSessions} disponibles`}
                          />
                        </HStack>
                        <Text type="supporting" color="secondary" hasTabularNumbers>
                          {pkg.packageName} · {pkg.serviceName}
                          {pkg.expiresAt
                            ? ` · Vence ${formatDateShortInTimezone(pkg.expiresAt, tz)}`
                            : ''}
                        </Text>
                        {pkg.notes ? (
                          <Text type="supporting" color="secondary">
                            {pkg.notes}
                          </Text>
                        ) : null}
                      </VStack>

                      <HStack gap={1.5} align="center" wrap="wrap" className="ad-cl-row-actions">
                        <PackageStatusTag status={pkg.status} isExpired={pkg.isExpired} />
                        {effectiveCanManagePackages && pkg.status === 'active' && !pkg.isExpired ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="ad-cl-touch-btn"
                            icon={<X size={14} aria-hidden="true" />}
                            label="Cancelar"
                            isDisabled={redeemingPkgId === pkg.id || cancelingPkgId === pkg.id}
                            onClick={() => setConfirmCancelPkg(pkg)}
                          />
                        ) : null}
                        {canRedeem ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className="ad-cl-touch-btn"
                            icon={<PackageCheck size={14} aria-hidden="true" />}
                            label="Usar 1 sesión"
                            isLoading={redeemingPkgId === pkg.id}
                            isDisabled={redeemingPkgId === pkg.id || cancelingPkgId === pkg.id}
                            onClick={() => void onRedeemPackageSession(pkg)}
                          />
                        ) : null}
                      </HStack>
                    </HStack>

                    <ul
                      className="ad-pkg-pips"
                      aria-label={`${pkg.usedSessions} de ${pkg.totalSessions} sesiones usadas`}
                    >
                      {Array.from({ length: totalPips }, (_, idx) => (
                        <li
                          key={idx}
                          className="ad-pkg-pip"
                          data-used={idx < usedPips ? 'true' : 'false'}
                        />
                      ))}
                    </ul>
                  </VStack></Card>
                );
              })}
            </VStack>
          )}
        </SurfaceCard>

        {effectiveCanManagePackages ? (
          <SurfaceCard
            title="Asignar paquete a clienta"
            subtitle="Filtra por nombre o teléfono y asigna el paquete prepagado en segundos."
            headingLevel={3}
            padded
          >
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await onAssignPackage(
                  effectiveAssignClientId,
                  effectiveAssignPackageId,
                  assignNotes,
                  {
                    recordPayment,
                    ...(recordPayment ? { paymentMethod } : {}),
                  },
                );
                if (ok) {
                  setAssignNotes('');
                }
              }}
            >
              <VStack gap={3}>
                <Selector
                  label="Clienta"
                  value={effectiveAssignClientId}
                  onChange={(v) => v && setAssignClientId(v)}
                  hasSearch={sortedClients.length > 5}
                  searchPlaceholder="Buscar por nombre o WhatsApp..."
                  emptySearchText="Sin clientas con ese filtro"
                  description={
                    selectedAssignClient
                      ? `WhatsApp: ${formatPhoneDisplay(selectedAssignClient.phoneE164)}`
                      : undefined
                  }
                  options={sortedClients.map((c) => ({
                    value: c.id,
                    label: c.fullName,
                    description: formatPhoneDisplay(c.phoneE164),
                  }))}
                />
                <Selector
                  label="Paquete de sesiones"
                  value={effectiveAssignPackageId}
                  onChange={(v) => v && setAssignPackageId(v)}
                  description={
                    selectedAssignPackage
                      ? `${selectedAssignPackage.totalSessions} sesiones · ${formatCurrency(selectedAssignPackage.priceCents, currency)}${selectedAssignPackage.validDays ? ` · Vigencia ${selectedAssignPackage.validDays} días` : ' · Sin vencimiento'}`
                      : undefined
                  }
                  options={activeCatalogPackages.map((p) => ({
                    value: p.id,
                    label: p.name,
                    description: `${p.totalSessions} sesiones · ${formatCurrency(p.priceCents, currency)}`,
                  }))}
                />
                <Switch
                  label="Registrar cobro en Caja"
                  value={recordPayment}
                  onChange={setRecordPayment}
                />
                {recordPayment ? (
                  <FilterPillBar
                    ariaLabel="Método de pago"
                    mode="segmented"
                    size="sm"
                    value={paymentMethod}
                    options={PACKAGE_PAYMENT_METHOD_OPTIONS}
                    onChange={setPaymentMethod}
                  />
                ) : null}
                <TextInput
                  label="Nota (opcional)"
                  placeholder="Ejemplo: pagado al finalizar cita o regalo"
                  value={assignNotes}
                  onChange={setAssignNotes}
                  isOptional
                />
                <Button
                  type="submit"
                  label="Asignar paquete"
                  variant="primary"
                  width="100%"
                  className="ad-cl-touch-btn"
                  icon={<Package size={14} aria-hidden="true" />}
                  isLoading={assigningPkg}
                  isDisabled={
                    assigningPkg || !effectiveAssignClientId || !effectiveAssignPackageId
                  }
                />
                {!effectiveAssignPackageId || !effectiveAssignClientId ? (
                  <Text type="supporting" color="secondary" role="status">
                    {!effectiveAssignPackageId
                      ? 'Primero crea o activa un paquete en el catálogo de arriba.'
                      : 'Elige una clienta de la lista para poder asignarle el paquete.'}
                  </Text>
                ) : null}
              </VStack>
            </form>
          </SurfaceCard>
        ) : null}
      </VStack>

      {confirmCancelPkg ? (
        <ConfirmActionDialog
          isOpen
          onOpenChange={(open) => {
            if (!open && !cancelingPkgId) setConfirmCancelPkg(null);
          }}
          title={`¿Cancelar paquete "${confirmCancelPkg.packageName}"?`}
          description={`Se cancelará el paquete de ${confirmCancelPkg.clientName} y sus ${confirmCancelPkg.remainingSessions} sesiones pendientes quedarán sin efecto.`}
          confirmLabel="Sí, cancelar paquete"
          cancelLabel="Volver"
          variant="destructive"
          isLoading={cancelingPkgId === confirmCancelPkg.id}
          onConfirm={async () => {
            await onCancelPackage(confirmCancelPkg);
            setConfirmCancelPkg(null);
          }}
        />
      ) : null}
    </VStack>
  );
}
