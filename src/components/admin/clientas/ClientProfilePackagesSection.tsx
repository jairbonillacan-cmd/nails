'use client';

import { useState } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { VStack } from '@astryxdesign/core/VStack';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Selector } from '@astryxdesign/core/Selector';
import { Switch } from '@astryxdesign/core/Switch';
import { Package, PackageCheck, X } from 'lucide-react';
import { formatCurrency } from '@/lib/format';
import type { ServicePackage } from '@/lib/types';
import {
  FilterPillBar,
  PackageStatusTag,
  StatusTag,
  SurfaceCard,
  type FilterPillOption,
} from '@/components/ui';
import { InlineConfirm } from '@/components/ui/InlineConfirm';
import type { PackageAssignPaymentOptions } from '@/components/admin/fidelizacion/fidelizacionMetrics';
import type { ClientPackageRow } from './clientasTypes';

type PackagePaymentMethod = NonNullable<PackageAssignPaymentOptions['paymentMethod']>;

const PAYMENT_METHOD_OPTIONS: readonly FilterPillOption<PackagePaymentMethod>[] = [
  { value: 'cash', label: 'Efectivo' },
  { value: 'card', label: 'Tarjeta' },
  { value: 'transfer', label: 'Transferencia' },
];

interface ClientProfilePackagesSectionProps {
  clientId: string;
  currency?: 'MXN' | 'USD';
  canManageClients: boolean;
  clientPackages: readonly ClientPackageRow[];
  activeCatalogPackages: readonly ServicePackage[];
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

export function ClientProfilePackagesSection({
  clientId,
  currency = 'MXN',
  canManageClients,
  clientPackages,
  activeCatalogPackages,
  assigningPkg,
  redeemingPkgId,
  cancelingPkgId,
  onAssignPackage,
  onRedeemPackageSession,
  onCancelPackage,
}: ClientProfilePackagesSectionProps) {
  const [fichaPackageId, setFichaPackageId] = useState('');
  const [recordPayment, setRecordPayment] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<PackagePaymentMethod>('cash');
  const [confirmCancelPkg, setConfirmCancelPkg] = useState<ClientPackageRow | null>(null);
  const effectiveFichaPackageId = fichaPackageId || activeCatalogPackages[0]?.id || '';
  const selectedFichaPkg =
    activeCatalogPackages.find((p) => p.id === effectiveFichaPackageId) ?? null;

  if (clientPackages.length === 0 && !(canManageClients && activeCatalogPackages.length > 0)) {
    return null;
  }

  return (
    <SurfaceCard
      title="Paquetes de sesiones"
      headingLevel={3}
      icon={<Package size={15} aria-hidden="true" />}
      count={clientPackages.length}
      padded
    >
      <VStack gap={2}>
        {clientPackages.map((pkg) => {
          const totalPips = Math.min(12, Math.max(1, pkg.totalSessions));
          const usedPips = Math.min(totalPips, pkg.usedSessions);
          const isActivePkg = pkg.status === 'active' && !pkg.isExpired;
          const canRedeem = canManageClients && isActivePkg && pkg.remainingSessions > 0;
          const isBusy = redeemingPkgId === pkg.id || cancelingPkgId === pkg.id;
          return (
            <Card key={pkg.id} padding={3} width="100%"><VStack gap={1.5}>
              <HStack justify="between" align="center" wrap="wrap" gap={2}>
                <HStack gap={2} align="center" wrap="wrap">
                  <Text weight="semibold" size="sm">
                    {pkg.packageName}
                  </Text>
                  <PackageStatusTag status={pkg.status} isExpired={pkg.isExpired} />
                </HStack>
                <StatusTag
                  tone={isActivePkg ? 'accent' : 'neutral'}
                  hasTabularNumbers
                  label={`${pkg.remainingSessions}/${pkg.totalSessions} disponibles`}
                />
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
              {confirmCancelPkg?.id === pkg.id ? (
                <InlineConfirm
                  title={`¿Cancelar paquete "${pkg.packageName}"?`}
                  description={`Quedarán sin efecto las ${pkg.remainingSessions} sesiones disponibles de este paquete.`}
                  confirmLabel="Sí, cancelar paquete"
                  cancelLabel="Volver"
                  isLoading={cancelingPkgId === pkg.id}
                  onCancel={() => setConfirmCancelPkg(null)}
                  onConfirm={() => {
                    void onCancelPackage(pkg).then(() => setConfirmCancelPkg(null));
                  }}
                />
              ) : canManageClients && isActivePkg ? (
                <HStack justify="end" gap={1.5} wrap="wrap">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon={<X size={13} aria-hidden="true" />}
                    label="Cancelar paquete"
                    isDisabled={isBusy}
                    onClick={() => setConfirmCancelPkg(pkg)}
                  />
                  {canRedeem ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      icon={<PackageCheck size={13} aria-hidden="true" />}
                      label="Usar 1 sesión"
                      isLoading={redeemingPkgId === pkg.id}
                      isDisabled={isBusy}
                      onClick={() => void onRedeemPackageSession(pkg)}
                    />
                  ) : null}
                </HStack>
              ) : null}
            </VStack></Card>
          );
        })}

        {canManageClients && activeCatalogPackages.length > 0 ? (
          <VStack gap={1.5}>
            <HStack gap={2} align="end" wrap="wrap">
              <VStack className="rb-grow" style={{ minWidth: 0 }}>
                <Selector
                  label="Asignar paquete"
                  size="sm"
                  width="100%"
                  value={effectiveFichaPackageId}
                  onChange={(v) => v && setFichaPackageId(v)}
                  options={activeCatalogPackages.map((p) => ({
                    value: p.id,
                    label: p.name,
                    description: `${p.totalSessions} sesiones · ${formatCurrency(p.priceCents, currency)}`,
                  }))}
                />
              </VStack>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                label="Asignar"
                isLoading={assigningPkg}
                isDisabled={assigningPkg || !effectiveFichaPackageId}
                onClick={() =>
                  void onAssignPackage(clientId, effectiveFichaPackageId, '', {
                    recordPayment,
                    ...(recordPayment ? { paymentMethod } : {}),
                  })
                }
              />
            </HStack>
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
                options={PAYMENT_METHOD_OPTIONS}
                onChange={setPaymentMethod}
              />
            ) : null}
            {selectedFichaPkg ? (
              <Text type="supporting" color="secondary" hasTabularNumbers>
                {selectedFichaPkg.totalSessions} sesiones ·{' '}
                {formatCurrency(selectedFichaPkg.priceCents, currency)}
                {selectedFichaPkg.validDays
                  ? ` · Vigencia ${selectedFichaPkg.validDays} días`
                  : ' · Sin vencimiento'}
              </Text>
            ) : null}
          </VStack>
        ) : null}
      </VStack>

    </SurfaceCard>
  );
}
