'use client';

import { useState } from 'react';
import {
  assignClientPackageRequest,
  cancelClientPackageRequest,
  redeemClientPackageSessionRequest,
} from '@/components/admin/clientas/clientasActions';
import type {
  BannerNotice,
  ClientPackageRow,
} from '@/components/admin/clientas/clientasTypes';
import { invalidateAdminDomain } from '@/lib/hooks/useAdminCache';
import type { PackageAssignPaymentOptions } from './fidelizacionMetrics';

interface UseClientPackageActionsOptions {
  onMutated: () => Promise<void>;
  onNotice: (notice: BannerNotice, clientId: string) => void;
}

export function useClientPackageActions({
  onMutated,
  onNotice,
}: UseClientPackageActionsOptions) {
  const [assigningPkg, setAssigningPkg] = useState(false);
  const [redeemingPkgId, setRedeemingPkgId] = useState<string | null>(null);
  const [cancelingPkgId, setCancelingPkgId] = useState<string | null>(null);

  const handleAssignPackage = async (
    targetClientId: string,
    targetPackageId: string,
    notesText: string,
    payment?: PackageAssignPaymentOptions,
  ): Promise<boolean> => {
    if (assigningPkg || !targetClientId || !targetPackageId) return false;
    setAssigningPkg(true);
    try {
      const result = await assignClientPackageRequest(
        targetClientId,
        targetPackageId,
        notesText,
        payment,
      );
      if (result.ok) {
        if (result.recordedCash) {
          invalidateAdminDomain('packages', 'cash');
        } else {
          invalidateAdminDomain('packages');
        }
        await onMutated();
      }
      onNotice(result.notice, targetClientId);
      return result.ok;
    } finally {
      setAssigningPkg(false);
    }
  };

  const handleRedeemPackageSession = async (pkg: ClientPackageRow) => {
    if (redeemingPkgId || cancelingPkgId) return;
    setRedeemingPkgId(pkg.id);
    try {
      const result = await redeemClientPackageSessionRequest(pkg);
      if (result.ok) {
        invalidateAdminDomain('packages');
        await onMutated();
      }
      onNotice(result.notice, pkg.clientId);
    } finally {
      setRedeemingPkgId(null);
    }
  };

  const handleCancelPackage = async (pkg: ClientPackageRow) => {
    if (cancelingPkgId || redeemingPkgId) return;
    setCancelingPkgId(pkg.id);
    try {
      const result = await cancelClientPackageRequest(pkg);
      if (result.ok) {
        invalidateAdminDomain('packages');
        await onMutated();
      }
      onNotice(result.notice, pkg.clientId);
    } finally {
      setCancelingPkgId(null);
    }
  };

  return {
    assigningPkg,
    redeemingPkgId,
    cancelingPkgId,
    handleAssignPackage,
    handleRedeemPackageSession,
    handleCancelPackage,
  };
}
