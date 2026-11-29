-- ============================================================================
-- Migration 0014: Security Advisor & RLS Hardening
-- ============================================================================
-- 1) Revoca ejecución pública/anon en funciones SECURITY DEFINER expuestas.
-- 2) Agrega políticas RLS explícitas TO authenticated con mínimo privilegio
--    para booking_addons, booking_payments, slot_holds y whatsapp_sessions.
-- ============================================================================

REVOKE ALL ON FUNCTION public.current_admin_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_admin_role() FROM anon;
GRANT EXECUTE ON FUNCTION public.current_admin_role() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.current_admin_staff_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_admin_staff_id() FROM anon;
GRANT EXECUTE ON FUNCTION public.current_admin_staff_id() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.sync_booking_occupied_range() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_booking_occupied_range() TO service_role;

REVOKE ALL ON FUNCTION public.sync_slot_hold_range() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_slot_hold_range() TO service_role;

REVOKE ALL ON FUNCTION public.sync_public_busy_from_booking() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_public_busy_from_booking() TO service_role;

REVOKE ALL ON FUNCTION public.sync_public_busy_from_slot_hold() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_public_busy_from_slot_hold() TO service_role;

ALTER TABLE public.booking_addons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slot_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admins_manage_booking_addons" ON public.booking_addons;
CREATE POLICY "admins_manage_booking_addons" ON public.booking_addons
  FOR ALL
  TO authenticated
  USING ((select public.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((select public.current_admin_role()) IN ('owner', 'admin'));

DROP POLICY IF EXISTS "specialists_read_own_booking_addons" ON public.booking_addons;
CREATE POLICY "specialists_read_own_booking_addons" ON public.booking_addons
  FOR SELECT
  TO authenticated
  USING (
    (select public.current_admin_role()) = 'specialist'
    AND EXISTS (
      SELECT 1
      FROM public.bookings b
      WHERE b.id = booking_addons.booking_id
        AND b.staff_id = (select public.current_admin_staff_id())
    )
  );

DROP POLICY IF EXISTS "admins_manage_booking_payments" ON public.booking_payments;
CREATE POLICY "admins_manage_booking_payments" ON public.booking_payments
  FOR ALL
  TO authenticated
  USING ((select public.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((select public.current_admin_role()) IN ('owner', 'admin'));

DROP POLICY IF EXISTS "specialists_read_own_booking_payments" ON public.booking_payments;
CREATE POLICY "specialists_read_own_booking_payments" ON public.booking_payments
  FOR SELECT
  TO authenticated
  USING (
    (select public.current_admin_role()) = 'specialist'
    AND EXISTS (
      SELECT 1
      FROM public.bookings b
      WHERE b.id = booking_payments.booking_id
        AND b.staff_id = (select public.current_admin_staff_id())
    )
  );

DROP POLICY IF EXISTS "admins_manage_slot_holds" ON public.slot_holds;
CREATE POLICY "admins_manage_slot_holds" ON public.slot_holds
  FOR ALL
  TO authenticated
  USING ((select public.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((select public.current_admin_role()) IN ('owner', 'admin'));

DROP POLICY IF EXISTS "admins_manage_whatsapp_sessions" ON public.whatsapp_sessions;
CREATE POLICY "admins_manage_whatsapp_sessions" ON public.whatsapp_sessions
  FOR ALL
  TO authenticated
  USING ((select public.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((select public.current_admin_role()) IN ('owner', 'admin'));
