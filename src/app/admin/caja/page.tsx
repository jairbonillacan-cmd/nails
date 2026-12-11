'use client';

import './caja.css';
import { useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { shallowReplaceUrl } from '@/lib/hooks/useShallowUrlSync';
import { VStack } from '@astryxdesign/core/VStack';
import { Button } from '@astryxdesign/core/Button';
import { IconButton } from '@astryxdesign/core/IconButton';
import { TabList, Tab } from '@astryxdesign/core/TabList';
import { Banner } from '@astryxdesign/core/Banner';
import { Calculator, Download, Plus, SlidersHorizontal } from 'lucide-react';
import { useAdminData } from '@/components/admin/AdminProvider';
import { CajaSummaryTab } from '@/components/admin/caja/CajaSummaryTab';
import { CajaDailyCloseBanner } from '@/components/admin/caja/CajaDailyCloseBanner';
import {
  approveCajaDeposit,
  deleteCajaCashEntry,
  exportCajaCsv,
  recordCajaCashEntry,
  rejectCajaDeposit,
  saveCajaConfig,
  updateCajaCashEntry,
  updateCajaStaffCommission,
  type RecordCajaEntryInput,
  type UpdateCajaCashEntryInput,
} from '@/components/admin/caja/cajaActions';
import {
  buildCommissionPayoutDraft,
  type CajaMethodFilter,
  type CajaPeriod,
  type CommissionPayoutDraft,
} from '@/components/admin/caja/cajaMetrics';
import { useCajaData } from '@/components/admin/caja/useCajaData';
import {
  resolveLegacyCajaFidelizacionHref,
  type CommissionStaffRow,
} from '@/components/admin/caja/cajaTypes';
import {
  MetricGrid,
  PageHeader,
  PageSkeleton,
  SkeletonBlock,
} from '@/components/ui';
import { CajaDialogsHost } from '@/components/admin/caja/CajaDialogsHost';
import { cajaHref, parseCajaParams, type CajaLinkParams } from '@/lib/admin-links';
import { formatCurrency } from '@/lib/format';
import { useExternalSync } from '@/lib/hooks/useExternalSync';
import { roleCanAccess } from '@/lib/rbac';
import type { CajaConfig, CashRegisterEntry, StaffMember } from '@/lib/types';
import { FORM_SUBMIT_OK, formSubmitError, type FormSubmitResult } from '@/lib/forms/form-submit';

type ActiveCajaTab = 'summary' | 'deposits' | 'commissions';

function cajaTabToParam(tab: ActiveCajaTab): CajaLinkParams['tab'] {
  if (tab === 'deposits') return 'anticipos';
  if (tab === 'commissions') return 'comisiones';
  return undefined;
}

function CajaTabFallback() {
  return (
    <VStack gap={3} role="status" aria-live="polite" aria-label="Cargando sección de caja">
      <SkeletonBlock width="100%" height="5rem" radius={3} index={0} />
      <SkeletonBlock width="100%" height="10rem" radius={3} index={1} />
    </VStack>
  );
}

const CajaDepositsTab = dynamic(
  () => import('@/components/admin/caja/CajaDepositsTab').then((mod) => mod.CajaDepositsTab),
  { ssr: false, loading: CajaTabFallback },
);

const CajaCommissionsTab = dynamic(
  () =>
    import('@/components/admin/caja/CajaCommissionsTab').then((mod) => mod.CajaCommissionsTab),
  { ssr: false, loading: CajaTabFallback },
);

export default function AdminCashPage() {
  const { data: providerData, refresh } = useAdminData();
  const router = useRouter();
  const searchParams = useSearchParams();
  const parsedParams = parseCajaParams(searchParams);
  const legacyFidelizacionHref = resolveLegacyCajaFidelizacionHref(parsedParams);

  useExternalSync(
    legacyFidelizacionHref ? `caja-legacy-redirect|${legacyFidelizacionHref}` : 'caja-redirect-idle',
    async (signal) => {
      if (signal.aborted || !legacyFidelizacionHref) return;
      router.replace(legacyFidelizacionHref, { scroll: false });
    },
  );

  const {
    data,
    cashDomainError,
    revalidateCashDomain,
    cajaConfig,
    activeTab,
    setActiveTab,
    highlightUncollected,
    setHighlightUncollected,
    cajaPeriod,
    setCajaPeriod,
    customRange,
    setCustomRange,
    activeCustom,
    activePeriodText,
    methodFilter,
    toggleMethodFilter,
    searchQuery,
    setSearchQuery,
    resetSalesFilters,
    pendingDeposits,
    uncollectedBookings,
    pendingDepositsTotalCents,
    uncollectedTotalCents,
    kpiItems,
    periodSummary,
    todaySummary,
    filteredCashEntries,
    filteredSplitDetails,
    bookingLookup,
    splitSummaryByMethod,
    commissionsByStaff,
    todayCommissionsByStaff,
  } = useCajaData(providerData, parsedParams);

  const urlQuickSaleId = parsedParams.quickSaleProductId ?? null;
  const urlStaffId = parsedParams.staff ?? null;
  const urlAction = parsedParams.action ?? null;
  const [lastUrlQuickSaleId, setLastUrlQuickSaleId] = useState<string | null>(urlQuickSaleId);
  const [quickSaleProductId, setQuickSaleProductId] = useState<string | null>(urlQuickSaleId);
  const [lastUrlStaffId, setLastUrlStaffId] = useState<string | null>(urlStaffId);
  const [lastUrlAction, setLastUrlAction] = useState<string | null>(urlAction);
  const [focusedCommissionStaffId, setFocusedCommissionStaffId] = useState<string | null>(
    urlStaffId,
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectConfirmTarget, setRejectConfirmTarget] = useState<{
    bookingId: string;
    bookingCode: string;
  } | null>(null);
  const rejectResolveRef = useRef<((ok: boolean) => void) | null>(null);
  const [editingCashEntry, setEditingCashEntry] = useState<CashRegisterEntry | null>(null);
  const [deleteCashTarget, setDeleteCashTarget] = useState<CashRegisterEntry | null>(null);
  const [deletingCashEntryId, setDeletingCashEntryId] = useState<string | null>(null);
  const [editingCommissionStaffId, setEditingCommissionStaffId] = useState<string | null>(null);
  const [payoutDraft, setPayoutDraft] = useState<CommissionPayoutDraft | null>(null);
  const [movementOpen, setMovementOpen] = useState(
    () => Boolean(urlQuickSaleId) || urlAction === 'movement',
  );
  const [closeOpen, setCloseOpen] = useState(() => urlAction === 'close');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [csvPinOpen, setCsvPinOpen] = useState(false);
  const [csvPinError, setCsvPinError] = useState<string | null>(null);

  if (urlQuickSaleId !== lastUrlQuickSaleId) {
    setLastUrlQuickSaleId(urlQuickSaleId);
    if (urlQuickSaleId) {
      setQuickSaleProductId(urlQuickSaleId);
      setMovementOpen(true);
    }
  }

  if (urlStaffId !== lastUrlStaffId) {
    setLastUrlStaffId(urlStaffId);
    setFocusedCommissionStaffId(urlStaffId);
  }

  if (urlAction !== lastUrlAction) {
    setLastUrlAction(urlAction);
    if (urlAction === 'movement') {
      setMovementOpen(true);
    } else if (urlAction === 'close') {
      setCloseOpen(true);
    }
  }

  useExternalSync(
    !legacyFidelizacionHref && providerData && urlAction
      ? `caja-action|${urlAction}`
      : 'caja-action-idle',
    async (signal) => {
      if (signal.aborted || legacyFidelizacionHref || !providerData || !urlAction) return;
      const { action: _removed, ...rest } = parsedParams;
      shallowReplaceUrl(cajaHref(rest));
    },
  );

  if (legacyFidelizacionHref) {
    return <PageSkeleton kpiCount={4} withSplit ariaLabel="Redirigiendo a Fidelización" />;
  }

  if (!data) {
    return <PageSkeleton kpiCount={4} withSplit ariaLabel="Cargando caja" />;
  }

  const tz = data.settings.timezone || 'America/Mexico_City';
  const currency = data.settings.currency;
  const defaultDepositLabel = formatCurrency(data.settings.depositAmountCents ?? 20000, currency);
  const isSpecialistView = data.session.user.role === 'specialist';
  const canManageCaja = data.session.user.role === 'owner' || data.session.user.role === 'admin';
  const canViewClients = roleCanAccess(data.session.user.role, 'clients');
  const canOpenWhatsApp = roleCanAccess(data.session.user.role, 'whatsapp');
  const canViewTeam = roleCanAccess(data.session.user.role, 'team');

  const syncCajaUrl = (patch: Partial<CajaLinkParams>) => {
    const next: CajaLinkParams = {
      ...parsedParams,
      ...patch,
    };
    shallowReplaceUrl(cajaHref(next));
  };

  const handleSelectTab = (nextTab: ActiveCajaTab) => {
    setActiveTab(nextTab);
    if (nextTab !== 'summary') setHighlightUncollected(false);
    syncCajaUrl({
      tab: cajaTabToParam(nextTab),
      sub: undefined,
    });
  };

  const handleChangePeriod = (nextPeriod: CajaPeriod) => {
    setCajaPeriod(nextPeriod);
    syncCajaUrl({
      period: nextPeriod === cajaConfig.defaultPeriod ? undefined : nextPeriod,
      ...(nextPeriod !== 'custom' ? { from: undefined, to: undefined } : {}),
    });
  };

  const handleChangeCustomRange = (nextRange: { fromKey: string; toKey: string }) => {
    setCustomRange(nextRange);
    syncCajaUrl({
      period: 'custom',
      from: nextRange.fromKey || undefined,
      to: nextRange.toKey || undefined,
    });
  };

  const handleToggleMethodFilter = (nextMethod: CajaMethodFilter) => {
    const resolved = methodFilter === nextMethod ? 'all' : nextMethod;
    toggleMethodFilter(nextMethod);
    syncCajaUrl({ method: resolved === 'all' ? undefined : resolved });
  };

  const handleChangeSearchQuery = (nextQuery: string) => {
    setSearchQuery(nextQuery);
    syncCajaUrl({ q: nextQuery.trim() || undefined });
  };

  const handleResetFilters = () => {
    resetSalesFilters();
    syncCajaUrl({
      period: undefined,
      from: undefined,
      to: undefined,
      method: undefined,
      q: undefined,
    });
  };

  const clearQuickSaleUrlParam = () => {
    setQuickSaleProductId(null);
    if (parsedParams.quickSaleProductId) {
      const { quickSaleProductId: _removed, ...rest } = parsedParams;
      shallowReplaceUrl(cajaHref(rest));
    }
  };

  const handleMovementOpenChange = (open: boolean) => {
    setMovementOpen(open);
    if (!open) {
      clearQuickSaleUrlParam();
    }
  };

  const hasActiveOwnerPin = Boolean(data.settings.ownerPinEnabled && data.settings.hasOwnerPin);
  const hasActiveFilters =
    cajaPeriod !== cajaConfig.defaultPeriod ||
    methodFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const editingCommissionMember = editingCommissionStaffId
    ? (data.staff.find((member) => member.id === editingCommissionStaffId) ?? null)
    : null;
  const editingCommissionRow = editingCommissionStaffId
    ? (commissionsByStaff.find((row) => row.id === editingCommissionStaffId) ?? null)
    : null;

  const settlePendingReject = (ok: boolean) => {
    const resolve = rejectResolveRef.current;
    rejectResolveRef.current = null;
    resolve?.(ok);
  };

  const handleApproveDeposit = async (bookingId: string, bookingCode: string): Promise<boolean> => {
    if (approvingId === bookingId) return false;
    setApprovingId(bookingId);
    setErrorMsg(null);
    setMsg(null);
    try {
      const result = await approveCajaDeposit(data, bookingId, bookingCode);
      if (!result.ok) {
        setErrorMsg(result.error ?? 'No se pudo confirmar el anticipo.');
        return false;
      }
      setMsg(result.message ?? null);
      void refresh();
      return true;
    } finally {
      setApprovingId(null);
    }
  };

  const handleRejectDeposit = (bookingId: string, bookingCode: string): Promise<boolean> => {
    settlePendingReject(false);
    setRejectConfirmTarget({ bookingId, bookingCode });
    return new Promise<boolean>((resolve) => {
      rejectResolveRef.current = resolve;
    });
  };

  const handleRejectDepositDirect = async (
    bookingId: string,
    bookingCode: string,
    reason?: string,
  ): Promise<boolean> => {
    if (rejectingId === bookingId) return false;
    setRejectingId(bookingId);
    setErrorMsg(null);
    setMsg(null);
    try {
      const result = await rejectCajaDeposit(data, bookingId, bookingCode, reason);
      if (!result.ok) {
        setErrorMsg(result.error ?? 'No se pudo rechazar el comprobante.');
        return false;
      }
      setMsg(result.message ?? null);
      void refresh();
      return true;
    } finally {
      setRejectingId(null);
    }
  };

  const handleConfirmRejectDeposit = async () => {
    if (!rejectConfirmTarget || rejectingId) return;
    const { bookingId, bookingCode } = rejectConfirmTarget;
    const ok = await handleRejectDepositDirect(bookingId, bookingCode);
    setRejectConfirmTarget(null);
    settlePendingReject(ok);
  };

  const handleRecordCashEntry = async (input: RecordCajaEntryInput): Promise<FormSubmitResult> => {
    setMsg(null);
    const result = await recordCajaCashEntry(input);
    if (!result.ok) {
      return formSubmitError(result.error ?? 'No se pudo guardar el movimiento.');
    }
    setErrorMsg(null);
    setMsg(result.message ?? null);
    clearQuickSaleUrlParam();
    await refresh();
    return FORM_SUBMIT_OK;
  };

  const handleUpdateCashEntry = async (
    entryId: string,
    input: UpdateCajaCashEntryInput,
  ): Promise<FormSubmitResult> => {
    setMsg(null);
    const result = await updateCajaCashEntry(entryId, input);
    if (!result.ok) {
      return formSubmitError(result.error ?? 'No se pudo actualizar el movimiento.');
    }
    setErrorMsg(null);
    setMsg(result.message ?? null);
    await refresh();
    return FORM_SUBMIT_OK;
  };

  const handleConfirmDeleteCashEntry = async () => {
    if (!deleteCashTarget || deletingCashEntryId) return;
    const target = deleteCashTarget;
    setDeletingCashEntryId(target.id);
    setErrorMsg(null);
    setMsg(null);
    try {
      const result = await deleteCajaCashEntry(target.id);
      if (!result.ok) {
        setErrorMsg(result.error ?? 'No se pudo eliminar el movimiento.');
        setDeleteCashTarget(null);
        return;
      }
      setDeleteCashTarget(null);
      setMsg(result.message ?? null);
      await refresh();
    } finally {
      setDeletingCashEntryId(null);
    }
  };

  const handleSaveCommissionRate = async (
    staffMember: StaffMember,
    nextPercent: number,
  ): Promise<FormSubmitResult> => {
    setMsg(null);
    const result = await updateCajaStaffCommission(staffMember, nextPercent);
    if (!result.ok) {
      return formSubmitError(result.error ?? 'No se pudo actualizar la comisión.');
    }
    setErrorMsg(null);
    setMsg(result.message ?? null);
    await refresh();
    return FORM_SUBMIT_OK;
  };

  const handleSaveCajaConfig = async (next: CajaConfig): Promise<FormSubmitResult> => {
    setMsg(null);
    const result = await saveCajaConfig(next);
    if (!result.ok) return formSubmitError(result.error);
    setErrorMsg(null);
    setMsg(result.message);
    await refresh();
    return FORM_SUBMIT_OK;
  };

  const handleOpenCommissionEditor = (row: CommissionStaffRow) => {
    if (!canManageCaja) return;
    setEditingCommissionStaffId(row.id);
  };

  const handleOpenPayoutDraft = (row: CommissionStaffRow) => {
    if (!canManageCaja || row.totalPayout <= 0) return;
    setPayoutDraft(buildCommissionPayoutDraft(row, cajaPeriod, activeCustom, data.serverTodayKey));
  };

  const handleExportCsv = async (ownerPin?: string) => {
    if (exportingCsv) return;
    if (!ownerPin && hasActiveOwnerPin) {
      setCsvPinError(null);
      setCsvPinOpen(true);
      return;
    }
    setExportingCsv(true);
    setErrorMsg(null);
    setCsvPinError(null);
    try {
      const result = await exportCajaCsv(ownerPin);
      if (result.status === 'pin_required') {
        setCsvPinOpen(true);
        setCsvPinError(result.error);
        return;
      }
      if (result.status === 'error') {
        setErrorMsg(result.error);
        return;
      }
      setCsvPinOpen(false);
      setMsg('Archivo descargado correctamente.');
    } finally {
      setExportingCsv(false);
    }
  };

  return (
    <VStack gap={5} className="ad-page">
      <PageHeader
        title="Caja"
        className="ad-caja-head"
        actions={
          canManageCaja ? (
            <>
              <Button
                type="button"
                label="Registrar movimiento"
                variant="primary"
                size="sm"
                className="ad-caja-touch-btn ad-caja-primary-action"
                icon={<Plus size={15} aria-hidden="true" />}
                onClick={() => setMovementOpen(true)}
              />
              <Button
                type="button"
                label="Corte de caja"
                variant="secondary"
                size="sm"
                className="ad-caja-touch-btn ad-caja-secondary-action"
                icon={<Calculator size={15} aria-hidden="true" />}
                onClick={() => setCloseOpen(true)}
              />
              <IconButton
                type="button"
                label="Personalizar caja"
                tooltip="Personalizar caja"
                variant="ghost"
                size="md"
                icon={<SlidersHorizontal size={16} aria-hidden="true" />}
                onClick={() => setSettingsOpen(true)}
              />
              <IconButton
                type="button"
                label="Descargar para Excel"
                tooltip="Descargar para Excel"
                variant="ghost"
                size="md"
                icon={<Download size={16} aria-hidden="true" />}
                isLoading={exportingCsv}
                isDisabled={exportingCsv}
                onClick={() => void handleExportCsv()}
              />
            </>
          ) : undefined
        }
      />

      {cashDomainError ? (
        <Banner
          collapsible={false}
          status="error"
          role="alert"
          title="No pudimos actualizar los movimientos de caja"
          description={cashDomainError}
          endContent={
            <Button
              type="button"
              label="Reintentar"
              variant="secondary"
              size="sm"
              onClick={() => void revalidateCashDomain()}
            />
          }
        />
      ) : null}

      {msg ? (
        <Banner status="success" role="status" title={msg} isDismissable onDismiss={() => setMsg(null)} />
      ) : null}

      {errorMsg ? (
        <Banner
          status="error"
          role="alert"
          title={errorMsg}
          isDismissable
          onDismiss={() => setErrorMsg(null)}
        />
      ) : null}

      <MetricGrid ariaLabel="Resumen de caja" cols={4} items={kpiItems} />

      {canManageCaja && cajaPeriod === 'today' && todaySummary.collectedCents > 0 ? (
        <CajaDailyCloseBanner
          collectedCents={todaySummary.collectedCents}
          uncollectedCount={uncollectedBookings.length}
          currency={currency}
          onOpenClose={() => setCloseOpen(true)}
        />
      ) : null}

      <TabList
        role="tablist"
        aria-label="Secciones de caja"
        value={activeTab}
        onChange={(v) => {
          if (v === 'summary' || v === 'deposits' || v === 'commissions') {
            handleSelectTab(v);
          }
        }}
        hasDivider
      >
        <Tab
          value="summary"
          panelId="caja-panel-summary"
          label={uncollectedBookings.length > 0 ? `Resumen (${uncollectedBookings.length})` : 'Resumen'}
        />
        <Tab
          value="deposits"
          panelId="caja-panel-deposits"
          label={pendingDeposits.length > 0 ? `Anticipos (${pendingDeposits.length})` : 'Anticipos'}
        />
        <Tab value="commissions" panelId="caja-panel-commissions" label="Comisiones" />
      </TabList>

      <VStack id={`caja-panel-${activeTab}`} role="tabpanel" gap={0}>
        {activeTab === 'summary' ? (
          <CajaSummaryTab
            filteredCashEntries={filteredCashEntries}
            periodSummary={periodSummary}
            periodLabel={activePeriodText}
            uncollectedBookings={uncollectedBookings}
            splitDetails={filteredSplitDetails}
            bookingLookup={bookingLookup}
            cajaPeriod={cajaPeriod}
            customRange={customRange}
            methodFilter={methodFilter}
            searchQuery={searchQuery}
            hasActiveFilters={hasActiveFilters}
            tz={tz}
            currency={currency}
            canRecordCash={canManageCaja}
            canViewClients={canViewClients}
            canOpenWhatsApp={canOpenWhatsApp}
            deletingEntryId={deletingCashEntryId}
            highlightUncollected={highlightUncollected}
            onChangePeriod={handleChangePeriod}
            onChangeCustomRange={handleChangeCustomRange}
            onToggleMethodFilter={handleToggleMethodFilter}
            onChangeSearchQuery={handleChangeSearchQuery}
            onResetFilters={handleResetFilters}
            onEditCashEntry={setEditingCashEntry}
            onRequestDeleteCashEntry={setDeleteCashTarget}
          />
        ) : activeTab === 'deposits' ? (
          <CajaDepositsTab
            pendingDeposits={pendingDeposits}
            defaultDepositLabel={defaultDepositLabel}
            tz={tz}
            currency={currency}
            canViewClients={canViewClients}
            canOpenWhatsApp={canOpenWhatsApp}
            approvingId={approvingId}
            rejectingId={rejectingId}
            onApproveDeposit={handleApproveDeposit}
            onRejectDeposit={handleRejectDeposit}
            onRejectDepositDirect={handleRejectDepositDirect}
          />
        ) : (
          <CajaCommissionsTab
            commissionsByStaff={commissionsByStaff}
            splitSummaryByMethod={splitSummaryByMethod}
            currency={currency}
            commissionPeriod={cajaPeriod}
            periodLabel={activePeriodText}
            canManageCommissions={canManageCaja}
            canViewTeam={canViewTeam}
            isSpecialistView={isSpecialistView}
            focusedStaffId={focusedCommissionStaffId}
            onClearStaffFocus={() => {
              setFocusedCommissionStaffId(null);
              if (parsedParams.staff) {
                const { staff: _removed, ...rest } = parsedParams;
                shallowReplaceUrl(cajaHref(rest));
              }
            }}
            onChangeCommissionPeriod={handleChangePeriod}
            onEditCommissionRate={handleOpenCommissionEditor}
            onRegisterPayout={handleOpenPayoutDraft}
          />
        )}
      </VStack>

      <CajaDialogsHost
        data={data}
        cajaConfig={cajaConfig}
        tz={tz}
        currency={currency}
        activePeriodText={activePeriodText}
        canManageCaja={canManageCaja}
        movementOpen={movementOpen}
        quickSaleProductId={quickSaleProductId}
        closeOpen={closeOpen}
        settingsOpen={settingsOpen}
        todaySummary={todaySummary}
        todayCommissionsByStaff={todayCommissionsByStaff}
        uncollectedCount={uncollectedBookings.length}
        uncollectedTotalCents={uncollectedTotalCents}
        pendingDepositsCount={pendingDeposits.length}
        pendingDepositsTotalCents={pendingDepositsTotalCents}
        editingCommissionMember={editingCommissionMember}
        editingCommissionRow={editingCommissionRow}
        payoutDraft={payoutDraft}
        editingCashEntry={editingCashEntry}
        rejectConfirmTarget={rejectConfirmTarget}
        rejectingId={rejectingId}
        deleteCashTarget={deleteCashTarget}
        deletingCashEntryId={deletingCashEntryId}
        csvPinOpen={csvPinOpen}
        exportingCsv={exportingCsv}
        csvPinError={csvPinError}
        onMovementOpenChange={handleMovementOpenChange}
        onCloseOpenChange={setCloseOpen}
        onSettingsOpenChange={setSettingsOpen}
        onDismissCommissionEditor={() => setEditingCommissionStaffId(null)}
        onDismissPayoutDraft={() => setPayoutDraft(null)}
        onDismissEditCashEntry={() => setEditingCashEntry(null)}
        onRequestDeleteCashEntry={setDeleteCashTarget}
        onDismissRejectTarget={() => {
          setRejectConfirmTarget(null);
          settlePendingReject(false);
        }}
        onConfirmRejectDeposit={() => void handleConfirmRejectDeposit()}
        onDismissDeleteCashTarget={() => setDeleteCashTarget(null)}
        onConfirmDeleteCashEntry={() => void handleConfirmDeleteCashEntry()}
        onCsvPinOpenChange={(open) => {
          setCsvPinOpen(open);
          if (!open) setCsvPinError(null);
        }}
        onRecordCashEntry={handleRecordCashEntry}
        onSaveCajaConfig={handleSaveCajaConfig}
        onSaveCommissionRate={handleSaveCommissionRate}
        onUpdateCashEntry={handleUpdateCashEntry}
        onExportCsvWithPin={handleExportCsv}
      />
    </VStack>
  );
}
