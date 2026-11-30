-- ============================================================================
-- Migration 0015: Advisor Hardening (Security + Performance) & Gift Card Check
-- ============================================================================
-- 1) Agrega restricción CHECK en coupons para garantizar saldo <= valor inicial.
-- 2) Reubica extensión btree_gist del schema public al schema extensions.
-- 3) Reubica current_admin_role() y current_admin_staff_id() al schema private
--    con ALTER FUNCTION ... SET SCHEMA private, agrega auth.uid() IS NOT NULL,
--    endurece políticas con ALTER POLICY ... TO authenticated y envuelve
--    invocaciones en (SELECT private.current_admin_*()).
-- 4) Agrega índices cubrientes a las 34 llaves foráneas sin índice.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Invariante de saldo en tarjetas de regalo
-- ----------------------------------------------------------------------------
ALTER TABLE public.coupons
  ADD CONSTRAINT coupons_gift_card_balance_le_value_chk
  CHECK (
    kind <> 'gift_card'
    OR remaining_balance_cents IS NULL
    OR (remaining_balance_cents >= 0 AND remaining_balance_cents <= discount_value)
  );

-- ----------------------------------------------------------------------------
-- 2. Reubicar extensión btree_gist fuera de public (0014_extension_in_public)
-- ----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS extensions;
GRANT USAGE ON SCHEMA extensions TO postgres, anon, authenticated, service_role;
ALTER EXTENSION btree_gist SET SCHEMA extensions;

-- ----------------------------------------------------------------------------
-- 3. Helpers RLS privados fuera del schema expuesto (0029 + 0003)
-- ----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

ALTER FUNCTION public.current_admin_role() SET SCHEMA private;
ALTER FUNCTION public.current_admin_staff_id() SET SCHEMA private;

CREATE OR REPLACE FUNCTION private.current_admin_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.role
  FROM public.admin_users a
  WHERE (SELECT auth.uid()) IS NOT NULL
    AND a.auth_user_id = (SELECT auth.uid())
    AND a.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_admin_staff_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT a.staff_member_id
  FROM public.admin_users a
  WHERE (SELECT auth.uid()) IS NOT NULL
    AND a.auth_user_id = (SELECT auth.uid())
    AND a.is_active = true
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.current_admin_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_admin_role() TO authenticated, service_role;

REVOKE ALL ON FUNCTION private.current_admin_staff_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_admin_staff_id() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Políticas RLS endurecidas vía ALTER POLICY (sin cláusulas destructivas)
-- ----------------------------------------------------------------------------
ALTER POLICY "admins_read_admin_users" ON public.admin_users
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "owner_manage_admin_users" ON public.admin_users
  TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

ALTER POLICY "owner_read_audit_logs" ON public.audit_logs
  TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner');

ALTER POLICY "admins_manage_booking_addons" ON public.booking_addons
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "specialists_read_own_booking_addons" ON public.booking_addons
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) = 'specialist'
    AND EXISTS (
      SELECT 1
      FROM public.bookings b
      WHERE b.id = booking_addons.booking_id
        AND b.staff_id = (SELECT private.current_admin_staff_id())
    )
  );

ALTER POLICY "admins_manage_booking_payments" ON public.booking_payments
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "specialists_read_own_booking_payments" ON public.booking_payments
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) = 'specialist'
    AND EXISTS (
      SELECT 1
      FROM public.bookings b
      WHERE b.id = booking_payments.booking_id
        AND b.staff_id = (SELECT private.current_admin_staff_id())
    )
  );

ALTER POLICY "admins_read_reviews" ON public.booking_reviews
  TO authenticated
  USING ((SELECT private.current_admin_role()) IS NOT NULL);

ALTER POLICY "staff_read_bookings" ON public.bookings
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );

ALTER POLICY "staff_update_bookings" ON public.bookings
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  )
  WITH CHECK (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );

ALTER POLICY "staff_manage_own_calendar" ON public.calendar_connections
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) = 'owner'
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  )
  WITH CHECK (
    (SELECT private.current_admin_role()) = 'owner'
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );

ALTER POLICY "admins_manage_cash" ON public.cash_register_entries
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "specialist_read_own_cash" ON public.cash_register_entries
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) = 'specialist'
    AND staff_id = (SELECT private.current_admin_staff_id())
  );

ALTER POLICY "admins_manage_clients" ON public.clients
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_read_consents" ON public.consents
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_manage_coupon_redemptions" ON public.coupon_redemptions
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_manage_coupons" ON public.coupons
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

DROP POLICY IF EXISTS "admins_read_overrides" ON public.date_overrides;
DROP POLICY IF EXISTS "public_read_overrides" ON public.date_overrides;
CREATE POLICY "public_read_overrides" ON public.date_overrides
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IS NOT NULL);

ALTER POLICY "staff_manage_own_overrides" ON public.date_overrides
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  )
  WITH CHECK (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );

ALTER POLICY "admins_read_funnel_events" ON public.funnel_events
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "public_read_gallery" ON public.gallery_items
  TO anon, authenticated
  USING (true);

ALTER POLICY "admins_manage_gallery" ON public.gallery_items
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_manage_inventory" ON public.inventory_items
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_manage_inventory_moves" ON public.inventory_movements
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "public_read_active_loyalty_programs" ON public.loyalty_programs
  TO anon, authenticated
  USING (is_active = true);

ALTER POLICY "owner_manage_loyalty_programs" ON public.loyalty_programs
  TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

ALTER POLICY "admins_manage_loyalty_stamps" ON public.loyalty_stamps
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "specialists_read_loyalty_stamps" ON public.loyalty_stamps
  TO authenticated
  USING ((SELECT private.current_admin_role()) = 'specialist');

ALTER POLICY "admins_manage_media_assets" ON public.media_assets
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_manage_workflows" ON public.notification_workflows
  TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

ALTER POLICY "admins_read_notification_workflows" ON public.notification_workflows
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_read_outbox_events" ON public.outbox_events
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_manage_payment_splits" ON public.payment_splits
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "specialists_read_own_payment_splits" ON public.payment_splits
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) = 'specialist'
    AND EXISTS (
      SELECT 1
      FROM public.bookings b
      WHERE b.id = payment_splits.booking_id
        AND b.staff_id = (SELECT private.current_admin_staff_id())
    )
  );

ALTER POLICY "admins_manage_recurring_blocks" ON public.recurring_blocks
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "specialists_manage_own_recurring_blocks" ON public.recurring_blocks
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) = 'specialist'
    AND staff_id = (SELECT private.current_admin_staff_id())
  )
  WITH CHECK (
    (SELECT private.current_admin_role()) = 'specialist'
    AND staff_id = (SELECT private.current_admin_staff_id())
  );

ALTER POLICY "admins_read_salon_settings" ON public.salon_settings
  TO authenticated
  USING ((SELECT private.current_admin_role()) IS NOT NULL);

ALTER POLICY "owner_manage_settings" ON public.salon_settings
  TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

ALTER POLICY "admins_manage_scheduled_notifications" ON public.scheduled_notifications
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "specialists_read_own_scheduled_notifications" ON public.scheduled_notifications
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) = 'specialist'
    AND booking_id IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.bookings b
      WHERE b.id = scheduled_notifications.booking_id
        AND b.staff_id = (SELECT private.current_admin_staff_id())
    )
  );

ALTER POLICY "public_read_addons" ON public.service_addons
  TO anon
  USING (is_active = true);

ALTER POLICY "admins_manage_addons" ON public.service_addons
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "authenticated_read_addons" ON public.service_addons
  FOR SELECT TO authenticated
  USING (
    is_active = true
    OR (SELECT private.current_admin_role()) IS NOT NULL
  );

ALTER POLICY "public_read_services" ON public.services
  TO anon
  USING (is_active = true);

ALTER POLICY "admins_manage_catalog" ON public.services
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "authenticated_read_services" ON public.services
  FOR SELECT TO authenticated
  USING (
    is_active = true
    OR (SELECT private.current_admin_role()) IS NOT NULL
  );

ALTER POLICY "admins_manage_slot_holds" ON public.slot_holds
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_read_staff_members" ON public.staff_members
  TO authenticated
  USING ((SELECT private.current_admin_role()) IS NOT NULL);

ALTER POLICY "admins_manage_staff" ON public.staff_members
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_manage_waitlist" ON public.waitlist_entries
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "owner_read_webhook_events" ON public.webhook_events
  TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner');

ALTER POLICY "admins_manage_whatsapp_messages" ON public.whatsapp_messages
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "specialists_read_own_whatsapp_messages" ON public.whatsapp_messages
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) = 'specialist'
    AND (
      EXISTS (
        SELECT 1
        FROM public.whatsapp_threads t
        WHERE t.id = whatsapp_messages.thread_id
          AND t.assigned_staff_id = (SELECT private.current_admin_staff_id())
      )
      OR (
        client_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.bookings b
          WHERE b.client_id = whatsapp_messages.client_id
            AND b.staff_id = (SELECT private.current_admin_staff_id())
        )
      )
    )
  );

ALTER POLICY "admins_read_whatsapp_monthly_usage" ON public.whatsapp_monthly_usage
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_manage_whatsapp_sessions" ON public.whatsapp_sessions
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "owner_manage_whatsapp_templates" ON public.whatsapp_templates
  TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

ALTER POLICY "staff_read_whatsapp_templates" ON public.whatsapp_templates
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('admin', 'specialist'));

ALTER POLICY "admins_manage_whatsapp_threads" ON public.whatsapp_threads
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "specialists_read_own_whatsapp_threads" ON public.whatsapp_threads
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) = 'specialist'
    AND (
      assigned_staff_id = (SELECT private.current_admin_staff_id())
      OR (
        client_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.bookings b
          WHERE b.client_id = whatsapp_threads.client_id
            AND b.staff_id = (SELECT private.current_admin_staff_id())
        )
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 5. Índices cubrientes para llaves foráneas (0001_unindexed_foreign_keys)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_admin_users_invited_by ON public.admin_users(invited_by);
CREATE INDEX IF NOT EXISTS idx_admin_users_staff_member_id ON public.admin_users(staff_member_id);
CREATE INDEX IF NOT EXISTS idx_availability_rules_schedule_id ON public.availability_rules(schedule_id);
CREATE INDEX IF NOT EXISTS idx_availability_schedules_staff_id ON public.availability_schedules(staff_id);
CREATE INDEX IF NOT EXISTS idx_booking_addons_addon_id ON public.booking_addons(addon_id);
CREATE INDEX IF NOT EXISTS idx_booking_addons_booking_id ON public.booking_addons(booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_payments_booking_id ON public.booking_payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_reviews_client_id ON public.booking_reviews(client_id);
CREATE INDEX IF NOT EXISTS idx_booking_reviews_staff_id ON public.booking_reviews(staff_id);
CREATE INDEX IF NOT EXISTS idx_bookings_rescheduled_from_id ON public.bookings(rescheduled_from_id);
CREATE INDEX IF NOT EXISTS idx_bookings_service_id ON public.bookings(service_id);
CREATE INDEX IF NOT EXISTS idx_cash_register_entries_booking_id ON public.cash_register_entries(booking_id);
CREATE INDEX IF NOT EXISTS idx_cash_register_entries_staff_id ON public.cash_register_entries(staff_id);
CREATE INDEX IF NOT EXISTS idx_consents_booking_id ON public.consents(booking_id);
CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_client_id ON public.coupon_redemptions(client_id);
CREATE INDEX IF NOT EXISTS idx_date_overrides_redirect_staff_id ON public.date_overrides(redirect_staff_id);
CREATE INDEX IF NOT EXISTS idx_gallery_items_service_id ON public.gallery_items(service_id);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_booking_id ON public.inventory_movements(booking_id);
CREATE INDEX IF NOT EXISTS idx_inventory_movements_item_id ON public.inventory_movements(item_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_programs_reward_service_id ON public.loyalty_programs(reward_service_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_stamps_booking_id ON public.loyalty_stamps(booking_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_stamps_program_id ON public.loyalty_stamps(program_id);
CREATE INDEX IF NOT EXISTS idx_media_assets_client_id ON public.media_assets(client_id);
CREATE INDEX IF NOT EXISTS idx_payment_splits_tip_staff_id ON public.payment_splits(tip_staff_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_notifications_booking_id ON public.scheduled_notifications(booking_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_notifications_workflow_id ON public.scheduled_notifications(workflow_id);
CREATE INDEX IF NOT EXISTS idx_services_category_id ON public.services(category_id);
CREATE INDEX IF NOT EXISTS idx_slot_holds_service_id ON public.slot_holds(service_id);
CREATE INDEX IF NOT EXISTS idx_staff_services_service_id ON public.staff_services(service_id);
CREATE INDEX IF NOT EXISTS idx_waitlist_entries_preferred_staff_id ON public.waitlist_entries(preferred_staff_id);
CREATE INDEX IF NOT EXISTS idx_waitlist_entries_priority_offer_staff_id ON public.waitlist_entries(priority_offer_staff_id);
CREATE INDEX IF NOT EXISTS idx_waitlist_entries_service_id ON public.waitlist_entries(service_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_client_id ON public.whatsapp_messages(client_id);
CREATE INDEX IF NOT EXISTS idx_whatsapp_threads_assigned_staff_id ON public.whatsapp_threads(assigned_staff_id);
