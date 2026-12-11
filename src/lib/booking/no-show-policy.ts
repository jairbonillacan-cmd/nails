export const DEFAULT_NO_SHOW_DEPOSIT_THRESHOLD = 2;
const FALLBACK_MANDATORY_DEPOSIT_CENTS = 20_000;

export interface NoShowPolicyEvaluation {
  requiresMandatoryDeposit: boolean;
  isFlagged: boolean;
  noShowCount: number;
  threshold: number;
  depositAmountCents: number;
  reason: string | null;
}

export function evaluateClientNoShowPolicy(params: {
  noShowCount: number;
  threshold?: number | null;
  baseDepositAmountCents: number;
}): NoShowPolicyEvaluation {
  const safeNoShows = Number.isFinite(params.noShowCount)
    ? Math.max(0, Math.floor(params.noShowCount))
    : 0;
  const resolvedThreshold =
    params.threshold === null || params.threshold === undefined
      ? DEFAULT_NO_SHOW_DEPOSIT_THRESHOLD
      : Number.isFinite(params.threshold)
        ? Math.max(0, Math.floor(params.threshold))
        : DEFAULT_NO_SHOW_DEPOSIT_THRESHOLD;

  const safeBaseDeposit = Number.isFinite(params.baseDepositAmountCents)
    ? Math.max(0, Math.round(params.baseDepositAmountCents))
    : 0;

  if (resolvedThreshold <= 0) {
    return {
      requiresMandatoryDeposit: false,
      isFlagged: false,
      noShowCount: safeNoShows,
      threshold: 0,
      depositAmountCents: safeBaseDeposit,
      reason: null,
    };
  }

  const triggered = safeNoShows >= resolvedThreshold;
  const depositAmountCents = triggered
    ? safeBaseDeposit > 0
      ? safeBaseDeposit
      : FALLBACK_MANDATORY_DEPOSIT_CENTS
    : safeBaseDeposit;

  return {
    requiresMandatoryDeposit: triggered,
    isFlagged: triggered,
    noShowCount: safeNoShows,
    threshold: resolvedThreshold,
    depositAmountCents,
    reason: triggered
      ? `Esta cuenta registra ${safeNoShows} inasistencia(s) previas (umbral: ${resolvedThreshold}), por lo que requiere anticipo obligatorio para confirmar la cita.`
      : null,
  };
}

export type InitialBookingPaymentMode =
  | 'none'
  | 'manual_transfer'
  | 'mercadopago'
  | 'stripe';

type InitialBookingStatus =
  | 'pending_payment'
  | 'pending_confirmation'
  | 'confirmed';

export interface InitialBookingPolicyResult {
  status: InitialBookingStatus;
  depositAmountCents: number;
  effectiveDepositRequired: boolean;
  noShowPolicy: NoShowPolicyEvaluation;
}

export function resolveInitialBookingPolicy(params: {
  paymentMode: InitialBookingPaymentMode;
  settingsDepositAmountCents?: number | null;
  noShowDepositThreshold?: number | null;
  service: {
    requiresConfirmation: boolean;
    depositRequired: boolean;
    depositAmountCents: number;
  };
  extraServices: ReadonlyArray<{
    requiresConfirmation: boolean;
    depositRequired: boolean;
    depositAmountCents: number;
  }>;
  clientNoShowCount: number;
  hasRedeemedPackage: boolean;
  totalPriceCents?: number | null;
  forceConfirmed?: boolean;
}): InitialBookingPolicyResult {
  const settingsDepositCents = params.settingsDepositAmountCents ?? 0;
  const normalizedTotalCents =
    params.totalPriceCents !== undefined &&
    params.totalPriceCents !== null &&
    Number.isFinite(params.totalPriceCents)
      ? Math.max(0, Math.round(params.totalPriceCents))
      : null;
  const isFullyCovered = normalizedTotalCents === 0;
  const anyRequiresConfirmation =
    params.service.requiresConfirmation ||
    params.extraServices.some((s) => s.requiresConfirmation);
  const anyDepositRequired =
    params.service.depositRequired ||
    params.extraServices.some((s) => s.depositRequired);
  const configuredDepositCents = Math.max(
    params.service.depositAmountCents,
    ...params.extraServices.map((s) => s.depositAmountCents),
    settingsDepositCents,
  );
  const noShowPolicy = evaluateClientNoShowPolicy({
    noShowCount: params.clientNoShowCount,
    threshold: params.noShowDepositThreshold,
    baseDepositAmountCents: configuredDepositCents,
  });
  const baseDepositRequired =
    params.hasRedeemedPackage || isFullyCovered
      ? false
      : anyDepositRequired || noShowPolicy.requiresMandatoryDeposit;
  const rawDepositAmountCents = baseDepositRequired
    ? Math.max(
        anyDepositRequired
          ? Math.max(
              params.service.depositRequired ? params.service.depositAmountCents : 0,
              ...params.extraServices.map((s) =>
                s.depositRequired ? s.depositAmountCents : 0,
              ),
              settingsDepositCents,
            )
          : 0,
        noShowPolicy.requiresMandatoryDeposit ? noShowPolicy.depositAmountCents : 0,
      )
    : 0;
  const depositAmountCents =
    normalizedTotalCents !== null
      ? Math.min(rawDepositAmountCents, normalizedTotalCents)
      : rawDepositAmountCents;
  const effectiveDepositRequired = depositAmountCents > 0;

  const needsOnlinePayment =
    !params.forceConfirmed &&
    !params.hasRedeemedPackage &&
    !isFullyCovered &&
    effectiveDepositRequired &&
    (params.paymentMode === 'mercadopago' || params.paymentMode === 'stripe');
  const needsManualConfirm =
    !params.forceConfirmed &&
    !needsOnlinePayment &&
    (anyRequiresConfirmation ||
      (!params.hasRedeemedPackage &&
        !isFullyCovered &&
        ((effectiveDepositRequired && params.paymentMode === 'manual_transfer') ||
          noShowPolicy.requiresMandatoryDeposit)));

  const status: InitialBookingStatus = needsOnlinePayment
    ? 'pending_payment'
    : needsManualConfirm
      ? 'pending_confirmation'
      : 'confirmed';

  return {
    status,
    depositAmountCents,
    effectiveDepositRequired,
    noShowPolicy,
  };
}
