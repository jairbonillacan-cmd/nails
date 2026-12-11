import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseEnabled } from './supabase-client';

const DbOtpVerifyResponseSchema = z.object({
  ok: z.boolean(),
  reason: z.enum(['verified', 'invalid_code', 'not_found', 'expired', 'max_attempts']),
  attemptsRemaining: z.number().int().nonnegative(),
});

export async function persistSupabaseOtpChallenge(params: {
  phoneE164: string;
  salt: string;
  digestHex: string;
  expiresAtMs: number;
}): Promise<void> {
  if (!isSupabaseEnabled()) return;
  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.rpc('upsert_client_otp_challenge', {
    p_phone_e164: params.phoneE164,
    p_salt: params.salt,
    p_digest_hex: params.digestHex,
    p_expires_at: new Date(params.expiresAtMs).toISOString(),
  });
  if (error) {
    throw new Error(`No se pudo registrar el código OTP: ${error.message}`);
  }
}

export async function verifySupabaseOtpChallenge(params: {
  phoneE164: string;
  salt: string;
  candidateDigestHex: string;
  nowMs?: number;
}): Promise<
  | { ok: true }
  | {
      ok: false;
      reason: 'invalid_code' | 'not_found' | 'expired' | 'max_attempts';
      attemptsRemaining: number;
    }
> {
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase.rpc('verify_client_otp_challenge', {
    p_phone_e164: params.phoneE164,
    p_salt: params.salt,
    p_candidate_digest_hex: params.candidateDigestHex,
    p_max_attempts: 5,
    p_now: new Date(params.nowMs ?? Date.now()).toISOString(),
  });
  if (error) {
    throw new Error(`No se pudo verificar el código OTP: ${error.message}`);
  }
  const parsed = DbOtpVerifyResponseSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, reason: 'not_found', attemptsRemaining: 0 };
  }
  if (parsed.data.ok) {
    return { ok: true };
  }
  return {
    ok: false,
    reason: parsed.data.reason === 'verified' ? 'not_found' : parsed.data.reason,
    attemptsRemaining: parsed.data.attemptsRemaining,
  };
}
