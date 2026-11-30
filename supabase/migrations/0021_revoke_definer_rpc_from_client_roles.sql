-- ============================================================================
-- Migration 0021: Revocar EXECUTE de funciones SECURITY DEFINER a anon/authenticated
-- ============================================================================
-- Supabase otorga EXECUTE directamente a anon y authenticated por privilegios
-- por defecto; `REVOKE ... FROM PUBLIC` no los retira. Estas tres funciones
-- quedaban invocables vía /rest/v1/rpc con la clave anon pública, saltándose
-- la validación del servidor (precios, consentimiento, cupones y cuota).
-- La app solo las invoca con service_role.
-- Verificado por supabase/db-tests/001_schema_guards.sql.
-- ============================================================================

REVOKE ALL ON FUNCTION public.create_booking_atomic(
  text, text, text, uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, timestamptz,
  integer, integer, integer, integer, integer, text, uuid, text, text, text, text, text,
  uuid, text, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_booking_atomic(
  text, text, text, uuid, uuid, uuid, timestamptz, timestamptz, timestamptz, timestamptz,
  integer, integer, integer, integer, integer, text, uuid, text, text, text, text, text,
  uuid, text, jsonb
) TO service_role;

REVOKE ALL ON FUNCTION public.increment_whatsapp_usage(text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_whatsapp_usage(text, integer, integer)
  TO service_role;

REVOKE ALL ON FUNCTION public.purge_expired_slot_holds()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_slot_holds()
  TO service_role;
