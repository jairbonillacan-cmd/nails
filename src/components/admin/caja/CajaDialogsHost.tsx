'use client';

import dynamic from 'next/dynamic';
import type { AdminOverviewPayload } from '@/components/admin/AdminProvider';
import { ConfirmActionDialog } from '@/components/ui';
import { formatCurrency } from '@/lib/format';
import type { FormSubmitResult } from '@/lib/forms/form-submit';
import type { CajaConfig, CashRegisterEntry, StaffMember } from '@/lib/types';
import type { RecordCajaEntryInput, UpdateCajaCashEntryInput } from './cajaActions';
import type { CajaPeriodSummary, CommissionPayoutDraft } from './cajaMetrics';
import type { CommissionStaffRow } from './cajaTypes';

const CashMovementDialog = dynamic(
  () => import('./CashMovementForm').then((mod) => mod.CashMovementDialog),
  { ssr: false },
);

const CommissionPayoutDialog = dynamic(
  () => import('./CommissionPayoutDialog').then((mod) => mod.CommissionPayoutDialog),
  { ssr: false },
);

const CashCloseDialog = dynamic(
  () => import('./CashCloseDialog').then((mod) => mod.CashCloseDialog),
  { ssr: false },
);

const CajaSettingsDialog = dynamic(
  () => import('./CajaSettingsDialog').then((mod) => mod.CajaSettingsDialog),
  { ssr: false },
);

const CommissionRateDialog = dynamic(
  () => import('./CommissionRateDialog').then((mod) => mod.CommissionRateDialog),
  { ssr: false },
);

const ManualCashEditDialog = dynamic(
  () => import('./ManualCashEditDialog').then((mod) => mod.ManualCashEditDialog),
  { ssr: false },
);

const OwnerPinDialog = dynamic(
  () => import('@/components/admin/ajustes/OwnerPinDialog').then((mod) => mod.OwnerPinDialog),
  { ssr: false },
);

export interface CajaDialogsHostProps {
  data: AdminOverviewPayload;
  cajaConfig: CajaConfig;
  tz: string;
  currency: 'MXN' | 'USD';
  activePeriodText: string;
  canManageCaja: boolean;
  movementOpen: boolean;
  quickSaleProductId: string | null;
  closeOpen: boolean;
  settingsOpen: boolean;
  todaySummary: CajaPeriodSummary;
  todayCommissionsByStaff: readonly CommissionStaffRow[];
  uncollectedCount: number;
  uncollectedTotalCents: number;
  pendingDepositsCount: number;
  pendingDepositsTotalCents: number;
  editingCommissionMember: StaffMember | null;
  editingCommissionRow: CommissionStaffRow | null;
  payoutDraft: CommissionPayoutDraft | null;
  editingCashEntry: CashRegisterEntry | null;
  rejectConfirmTarget: { bookingId: string; bookingCode: string } | null;
  rejectingId: string | null;
  deleteCashTarget: CashRegisterEntry | null;
  deletingCashEntryId: string | null;
  csvPinOpen: boolean;
  exportingCsv: boolean;
  csvPinError: string | null;
  onMovementOpenChange: (open: boolean) => void;
  onCloseOpenChange: (open: boolean) => void;
  onSettingsOpenChange: (open: boolean) => void;
  onDismissCommissionEditor: () => void;
  onDismissPayoutDraft: () => void;
  onDismissEditCashEntry: () => void;
  onRequestDeleteCashEntry: (entry: CashRegisterEntry) => void;
  onDismissRejectTarget: () => void;
  onConfirmRejectDeposit: () => void;
  onDismissDeleteCashTarget: () => void;
  onConfirmDeleteCashEntry: () => void;
  onCsvPinOpenChange: (open: boolean) => void;
  onRecordCashEntry: (input: RecordCajaEntryInput) => Promise<FormSubmitResult>;
  onSaveCajaConfig: (next: CajaConfig) => Promise<FormSubmitResult>;
  onSaveCommissionRate: (
    member: StaffMember,
    commissionPercent: number,
  ) => Promise<FormSubmitResult>;
  onUpdateCashEntry: (
    entryId: string,
    input: UpdateCajaCashEntryInput,
  ) => Promise<FormSubmitResult>;
  onExportCsvWithPin: (pin: string) => Promise<void>;
}

export function CajaDialogsHost({
  data,
  cajaConfig,
  tz,
  currency,
  activePeriodText,
  canManageCaja,
  movementOpen,
  quickSaleProductId,
  closeOpen,
  settingsOpen,
  todaySummary,
  todayCommissionsByStaff,
  uncollectedCount,
  uncollectedTotalCents,
  pendingDepositsCount,
  pendingDepositsTotalCents,
  editingCommissionMember,
  editingCommissionRow,
  payoutDraft,
  editingCashEntry,
  rejectConfirmTarget,
  rejectingId,
  deleteCashTarget,
  deletingCashEntryId,
  csvPinOpen,
  exportingCsv,
  csvPinError,
  onMovementOpenChange,
  onCloseOpenChange,
  onSettingsOpenChange,
  onDismissCommissionEditor,
  onDismissPayoutDraft,
  onDismissEditCashEntry,
  onRequestDeleteCashEntry,
  onDismissRejectTarget,
  onConfirmRejectDeposit,
  onDismissDeleteCashTarget,
  onConfirmDeleteCashEntry,
  onCsvPinOpenChange,
  onRecordCashEntry,
  onSaveCajaConfig,
  onSaveCommissionRate,
  onUpdateCashEntry,
  onExportCsvWithPin,
}: CajaDialogsHostProps) {
  return (
    <>
      {canManageCaja && movementOpen ? (
        <CashMovementDialog
          key={quickSaleProductId ?? 'manual'}
          isOpen
          onOpenChange={onMovementOpenChange}
          inventory={data.inventory}
          staff={data.staff}
          currency={currency}
          expenseCategories={cajaConfig.expenseCategories}
          retailCommissionPercent={cajaConfig.retailCommissionPercent}
          recentEntries={data.cashEntries}
          initialProductId={quickSaleProductId}
          onRecordCashEntry={onRecordCashEntry}
        />
      ) : null}

      {canManageCaja && closeOpen ? (
        <CashCloseDialog
          onOpenChange={onCloseOpenChange}
          salonName={data.settings.name}
          cashEntries={data.cashEntries}
          todayKey={data.serverTodayKey}
          tz={tz}
          currency={currency}
          config={cajaConfig}
          todaySummary={todaySummary}
          todayStaffRows={todayCommissionsByStaff}
          uncollectedCount={uncollectedCount}
          uncollectedTotalCents={uncollectedTotalCents}
          pendingDepositsCount={pendingDepositsCount}
          pendingDepositsTotalCents={pendingDepositsTotalCents}
          canRecordAdjustment={canManageCaja}
          onRecordCashEntry={onRecordCashEntry}
        />
      ) : null}

      {canManageCaja && settingsOpen ? (
        <CajaSettingsDialog
          config={cajaConfig}
          currency={currency}
          onOpenChange={onSettingsOpenChange}
          onSave={onSaveCajaConfig}
        />
      ) : null}

      {canManageCaja && editingCommissionMember ? (
        <CommissionRateDialog
          staffMember={editingCommissionMember}
          staffRow={editingCommissionRow}
          retailCommissionPercent={cajaConfig.retailCommissionPercent}
          periodLabel={activePeriodText}
          currency={currency}
          onOpenChange={(open) => {
            if (!open) onDismissCommissionEditor();
          }}
          onSaveCommission={onSaveCommissionRate}
        />
      ) : null}

      {canManageCaja && payoutDraft ? (
        <CommissionPayoutDialog
          draft={payoutDraft}
          currency={currency}
          onOpenChange={(open) => {
            if (!open) onDismissPayoutDraft();
          }}
          onRecordCashEntry={onRecordCashEntry}
        />
      ) : null}

      {canManageCaja && editingCashEntry ? (
        <ManualCashEditDialog
          entry={editingCashEntry}
          staff={data.staff}
          currency={currency}
          tz={tz}
          expenseCategories={cajaConfig.expenseCategories}
          onOpenChange={(open) => {
            if (!open) onDismissEditCashEntry();
          }}
          onRequestDelete={(entry) => {
            onDismissEditCashEntry();
            onRequestDeleteCashEntry(entry);
          }}
          onUpdateEntry={onUpdateCashEntry}
        />
      ) : null}

      {rejectConfirmTarget ? (
        <ConfirmActionDialog
          isOpen={Boolean(rejectConfirmTarget)}
          onOpenChange={(open) => {
            if (!open && !rejectingId) {
              onDismissRejectTarget();
            }
          }}
          title="¿Rechazar este comprobante?"
          description={`Le avisaremos a la clienta de la cita ${rejectConfirmTarget.bookingCode} que no pudimos validar el recibo para que suba uno nuevo. Su horario seguirá apartado mientras tanto.`}
          confirmLabel="Sí, rechazar"
          cancelLabel="Volver"
          variant="destructive"
          isLoading={rejectingId === rejectConfirmTarget.bookingId}
          onConfirm={onConfirmRejectDeposit}
        />
      ) : null}

      {deleteCashTarget ? (
        <ConfirmActionDialog
          isOpen={Boolean(deleteCashTarget)}
          onOpenChange={(open) => {
            if (!open && !deletingCashEntryId) {
              onDismissDeleteCashTarget();
            }
          }}
          title="¿Eliminar este movimiento?"
          description={`Se eliminará "${deleteCashTarget.description}" (${formatCurrency(Math.abs(deleteCashTarget.amountCents), currency)}) del historial y del corte de caja. No se puede deshacer.`}
          confirmLabel="Sí, eliminar"
          cancelLabel="Cancelar"
          variant="destructive"
          isLoading={deletingCashEntryId === deleteCashTarget.id}
          onConfirm={onConfirmDeleteCashEntry}
        />
      ) : null}

      {csvPinOpen ? (
        <OwnerPinDialog
          isOpen={csvPinOpen}
          onOpenChange={onCsvPinOpenChange}
          title="Autorizar descarga para Excel"
          description="Para descargar el archivo de caja necesitas ingresar el PIN de dueña."
          actionLabel="Autorizar y descargar"
          isSubmitting={exportingCsv}
          error={csvPinError}
          onConfirm={onExportCsvWithPin}
        />
      ) : null}
    </>
  );
}
