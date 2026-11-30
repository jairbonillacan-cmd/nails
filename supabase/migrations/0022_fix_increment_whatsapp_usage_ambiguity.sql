-- ============================================================================
-- Migration 0022: increment_whatsapp_usage sin referencias ambiguas
-- ============================================================================
-- RETURNS TABLE (month_key, ...) declara variables OUT con el mismo nombre que
-- las columnas de whatsapp_monthly_usage; ON CONFLICT (month_key) fallaba con
-- 42702 "column reference month_key is ambiguous" en cada llamada, por lo que
-- la cuota mensual de WhatsApp nunca se contabilizaba. Detectado por
-- supabase db lint (plpgsql_check); cubierto por supabase/db-tests/004_rpc_runtime.sql.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.increment_whatsapp_usage(
  p_month_key text,
  p_quota_limit integer DEFAULT 500,
  p_increment integer DEFAULT 1
)
RETURNS TABLE (
  month_key text,
  sent_count integer,
  quota_limit integer,
  warned_80_at timestamptz,
  warned_100_at timestamptz,
  updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_quota integer;
  v_inc integer;
  v_now timestamptz;
BEGIN
  IF p_month_key IS NULL OR p_month_key !~ '^\d{4}-\d{2}$' THEN
    RAISE EXCEPTION 'INVALID_MONTH_KEY' USING ERRCODE = '22023';
  END IF;

  v_quota := GREATEST(1, COALESCE(p_quota_limit, 500));
  v_inc := GREATEST(0, COALESCE(p_increment, 1));
  v_now := pg_catalog.now();

  INSERT INTO public.whatsapp_monthly_usage (
    month_key,
    sent_count,
    quota_limit,
    warned_80_at,
    warned_100_at,
    updated_at
  )
  VALUES (
    p_month_key,
    v_inc,
    v_quota,
    CASE WHEN v_inc * 100 >= v_quota * 80 THEN v_now ELSE NULL END,
    CASE WHEN v_inc >= v_quota THEN v_now ELSE NULL END,
    v_now
  )
  ON CONFLICT (month_key) DO UPDATE SET
    sent_count = public.whatsapp_monthly_usage.sent_count + v_inc,
    quota_limit = v_quota,
    warned_80_at = COALESCE(
      public.whatsapp_monthly_usage.warned_80_at,
      CASE
        WHEN (public.whatsapp_monthly_usage.sent_count + v_inc) * 100 >= v_quota * 80
          THEN v_now
        ELSE NULL
      END
    ),
    warned_100_at = COALESCE(
      public.whatsapp_monthly_usage.warned_100_at,
      CASE
        WHEN (public.whatsapp_monthly_usage.sent_count + v_inc) >= v_quota
          THEN v_now
        ELSE NULL
      END
    ),
    updated_at = v_now;

  RETURN QUERY
  SELECT
    u.month_key,
    u.sent_count,
    u.quota_limit,
    u.warned_80_at,
    u.warned_100_at,
    u.updated_at
  FROM public.whatsapp_monthly_usage u
  WHERE u.month_key = p_month_key;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_whatsapp_usage(text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_whatsapp_usage(text, integer, integer)
  TO service_role;
