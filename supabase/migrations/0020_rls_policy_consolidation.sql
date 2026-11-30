-- ============================================================================
-- Manual SQL Runbook: RLS Policy Consolidation (19 tables / 22 Advisor WARNs)
-- ============================================================================
-- Ejecutar en Supabase SQL Editor (o con `supabase db push` / confirmación de
-- cláusulas destructivas) para unificar las 22 alertas
-- `multiple_permissive_policies` sin modificar el comportamiento de acceso
-- (usando `(SELECT private.current_admin_role())` y
-- `(SELECT private.current_admin_staff_id())`).
-- ============================================================================

-- 1.1 admin_users
DROP POLICY IF EXISTS "admins_read_admin_users" ON public.admin_users;
DROP POLICY IF EXISTS "owner_manage_admin_users" ON public.admin_users;
DROP POLICY IF EXISTS "owner_insert_admin_users" ON public.admin_users;
DROP POLICY IF EXISTS "owner_update_admin_users" ON public.admin_users;
DROP POLICY IF EXISTS "owner_delete_admin_users" ON public.admin_users;

CREATE POLICY "admins_read_admin_users" ON public.admin_users
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "owner_insert_admin_users" ON public.admin_users
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_update_admin_users" ON public.admin_users
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_delete_admin_users" ON public.admin_users
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner');

-- 1.2 booking_addons
DROP POLICY IF EXISTS "admins_manage_booking_addons" ON public.booking_addons;
DROP POLICY IF EXISTS "specialists_read_own_booking_addons" ON public.booking_addons;
DROP POLICY IF EXISTS "booking_addons_select" ON public.booking_addons;
DROP POLICY IF EXISTS "admins_insert_booking_addons" ON public.booking_addons;
DROP POLICY IF EXISTS "admins_update_booking_addons" ON public.booking_addons;
DROP POLICY IF EXISTS "admins_delete_booking_addons" ON public.booking_addons;

CREATE POLICY "booking_addons_select" ON public.booking_addons
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.id = booking_addons.booking_id
          AND b.staff_id = (SELECT private.current_admin_staff_id())
      )
    )
  );

CREATE POLICY "admins_insert_booking_addons" ON public.booking_addons
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_booking_addons" ON public.booking_addons
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_booking_addons" ON public.booking_addons
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.3 booking_payments
DROP POLICY IF EXISTS "admins_manage_booking_payments" ON public.booking_payments;
DROP POLICY IF EXISTS "specialists_read_own_booking_payments" ON public.booking_payments;
DROP POLICY IF EXISTS "booking_payments_select" ON public.booking_payments;
DROP POLICY IF EXISTS "admins_insert_booking_payments" ON public.booking_payments;
DROP POLICY IF EXISTS "admins_update_booking_payments" ON public.booking_payments;
DROP POLICY IF EXISTS "admins_delete_booking_payments" ON public.booking_payments;

CREATE POLICY "booking_payments_select" ON public.booking_payments
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.id = booking_payments.booking_id
          AND b.staff_id = (SELECT private.current_admin_staff_id())
      )
    )
  );

CREATE POLICY "admins_insert_booking_payments" ON public.booking_payments
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_booking_payments" ON public.booking_payments
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_booking_payments" ON public.booking_payments
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.4 cash_register_entries
DROP POLICY IF EXISTS "admins_manage_cash" ON public.cash_register_entries;
DROP POLICY IF EXISTS "specialist_read_own_cash" ON public.cash_register_entries;
DROP POLICY IF EXISTS "cash_register_entries_select" ON public.cash_register_entries;
DROP POLICY IF EXISTS "admins_insert_cash" ON public.cash_register_entries;
DROP POLICY IF EXISTS "admins_update_cash" ON public.cash_register_entries;
DROP POLICY IF EXISTS "admins_delete_cash" ON public.cash_register_entries;

CREATE POLICY "cash_register_entries_select" ON public.cash_register_entries
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );

CREATE POLICY "admins_insert_cash" ON public.cash_register_entries
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_cash" ON public.cash_register_entries
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_cash" ON public.cash_register_entries
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.5 date_overrides
DROP POLICY IF EXISTS "public_read_overrides" ON public.date_overrides;
DROP POLICY IF EXISTS "staff_manage_own_overrides" ON public.date_overrides;
DROP POLICY IF EXISTS "staff_insert_own_overrides" ON public.date_overrides;
DROP POLICY IF EXISTS "staff_update_own_overrides" ON public.date_overrides;
DROP POLICY IF EXISTS "staff_delete_own_overrides" ON public.date_overrides;

CREATE POLICY "public_read_overrides" ON public.date_overrides
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IS NOT NULL);

CREATE POLICY "staff_insert_own_overrides" ON public.date_overrides
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );

CREATE POLICY "staff_update_own_overrides" ON public.date_overrides
  FOR UPDATE TO authenticated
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

CREATE POLICY "staff_delete_own_overrides" ON public.date_overrides
  FOR DELETE TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );

-- 1.6 gallery_items (mantiene SELECT único en anon + authenticated)
DROP POLICY IF EXISTS "admins_manage_gallery" ON public.gallery_items;
DROP POLICY IF EXISTS "admins_insert_gallery" ON public.gallery_items;
DROP POLICY IF EXISTS "admins_update_gallery" ON public.gallery_items;
DROP POLICY IF EXISTS "admins_delete_gallery" ON public.gallery_items;

CREATE POLICY "admins_insert_gallery" ON public.gallery_items
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_gallery" ON public.gallery_items
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_gallery" ON public.gallery_items
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.7 loyalty_programs
DROP POLICY IF EXISTS "public_read_active_loyalty_programs" ON public.loyalty_programs;
DROP POLICY IF EXISTS "owner_manage_loyalty_programs" ON public.loyalty_programs;
DROP POLICY IF EXISTS "anon_read_active_loyalty_programs" ON public.loyalty_programs;
DROP POLICY IF EXISTS "authenticated_read_loyalty_programs" ON public.loyalty_programs;
DROP POLICY IF EXISTS "owner_insert_loyalty_programs" ON public.loyalty_programs;
DROP POLICY IF EXISTS "owner_update_loyalty_programs" ON public.loyalty_programs;
DROP POLICY IF EXISTS "owner_delete_loyalty_programs" ON public.loyalty_programs;

CREATE POLICY "anon_read_active_loyalty_programs" ON public.loyalty_programs
  FOR SELECT TO anon
  USING (is_active = true);

CREATE POLICY "authenticated_read_loyalty_programs" ON public.loyalty_programs
  FOR SELECT TO authenticated
  USING (is_active = true OR (SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_insert_loyalty_programs" ON public.loyalty_programs
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_update_loyalty_programs" ON public.loyalty_programs
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_delete_loyalty_programs" ON public.loyalty_programs
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner');

-- 1.8 loyalty_stamps
DROP POLICY IF EXISTS "admins_manage_loyalty_stamps" ON public.loyalty_stamps;
DROP POLICY IF EXISTS "specialists_read_loyalty_stamps" ON public.loyalty_stamps;
DROP POLICY IF EXISTS "loyalty_stamps_select" ON public.loyalty_stamps;
DROP POLICY IF EXISTS "admins_insert_loyalty_stamps" ON public.loyalty_stamps;
DROP POLICY IF EXISTS "admins_update_loyalty_stamps" ON public.loyalty_stamps;
DROP POLICY IF EXISTS "admins_delete_loyalty_stamps" ON public.loyalty_stamps;

CREATE POLICY "loyalty_stamps_select" ON public.loyalty_stamps
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin', 'specialist'));

CREATE POLICY "admins_insert_loyalty_stamps" ON public.loyalty_stamps
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_loyalty_stamps" ON public.loyalty_stamps
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_loyalty_stamps" ON public.loyalty_stamps
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.9 notification_workflows
DROP POLICY IF EXISTS "admins_read_notification_workflows" ON public.notification_workflows;
DROP POLICY IF EXISTS "admins_manage_workflows" ON public.notification_workflows;
DROP POLICY IF EXISTS "owner_insert_workflows" ON public.notification_workflows;
DROP POLICY IF EXISTS "owner_update_workflows" ON public.notification_workflows;
DROP POLICY IF EXISTS "owner_delete_workflows" ON public.notification_workflows;

CREATE POLICY "admins_read_notification_workflows" ON public.notification_workflows
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "owner_insert_workflows" ON public.notification_workflows
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_update_workflows" ON public.notification_workflows
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_delete_workflows" ON public.notification_workflows
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner');

-- 1.10 payment_splits
DROP POLICY IF EXISTS "admins_manage_payment_splits" ON public.payment_splits;
DROP POLICY IF EXISTS "specialists_read_own_payment_splits" ON public.payment_splits;
DROP POLICY IF EXISTS "payment_splits_select" ON public.payment_splits;
DROP POLICY IF EXISTS "admins_insert_payment_splits" ON public.payment_splits;
DROP POLICY IF EXISTS "admins_update_payment_splits" ON public.payment_splits;
DROP POLICY IF EXISTS "admins_delete_payment_splits" ON public.payment_splits;

CREATE POLICY "payment_splits_select" ON public.payment_splits
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.id = payment_splits.booking_id
          AND b.staff_id = (SELECT private.current_admin_staff_id())
      )
    )
  );

CREATE POLICY "admins_insert_payment_splits" ON public.payment_splits
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_payment_splits" ON public.payment_splits
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_payment_splits" ON public.payment_splits
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.11 recurring_blocks
DROP POLICY IF EXISTS "admins_manage_recurring_blocks" ON public.recurring_blocks;
DROP POLICY IF EXISTS "specialists_manage_own_recurring_blocks" ON public.recurring_blocks;
DROP POLICY IF EXISTS "staff_manage_recurring_blocks" ON public.recurring_blocks;

CREATE POLICY "staff_manage_recurring_blocks" ON public.recurring_blocks
  FOR ALL TO authenticated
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

-- 1.12 salon_settings
DROP POLICY IF EXISTS "admins_read_salon_settings" ON public.salon_settings;
DROP POLICY IF EXISTS "owner_manage_settings" ON public.salon_settings;
DROP POLICY IF EXISTS "owner_insert_settings" ON public.salon_settings;
DROP POLICY IF EXISTS "owner_update_settings" ON public.salon_settings;
DROP POLICY IF EXISTS "owner_delete_settings" ON public.salon_settings;

CREATE POLICY "admins_read_salon_settings" ON public.salon_settings
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IS NOT NULL);

CREATE POLICY "owner_insert_settings" ON public.salon_settings
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_update_settings" ON public.salon_settings
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_delete_settings" ON public.salon_settings
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner');

-- 1.13 scheduled_notifications
DROP POLICY IF EXISTS "admins_manage_scheduled_notifications" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "specialists_read_own_scheduled_notifications" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "scheduled_notifications_select" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "admins_insert_scheduled_notifications" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "admins_update_scheduled_notifications" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "admins_delete_scheduled_notifications" ON public.scheduled_notifications;

CREATE POLICY "scheduled_notifications_select" ON public.scheduled_notifications
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND booking_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.bookings b
        WHERE b.id = scheduled_notifications.booking_id
          AND b.staff_id = (SELECT private.current_admin_staff_id())
      )
    )
  );

CREATE POLICY "admins_insert_scheduled_notifications" ON public.scheduled_notifications
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_scheduled_notifications" ON public.scheduled_notifications
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_scheduled_notifications" ON public.scheduled_notifications
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.14 service_addons (mantiene public_read_addons y authenticated_read_addons)
DROP POLICY IF EXISTS "admins_manage_addons" ON public.service_addons;
DROP POLICY IF EXISTS "admins_insert_addons" ON public.service_addons;
DROP POLICY IF EXISTS "admins_update_addons" ON public.service_addons;
DROP POLICY IF EXISTS "admins_delete_addons" ON public.service_addons;

CREATE POLICY "admins_insert_addons" ON public.service_addons
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_addons" ON public.service_addons
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_addons" ON public.service_addons
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.15 services (mantiene public_read_services y authenticated_read_services)
DROP POLICY IF EXISTS "admins_manage_catalog" ON public.services;
DROP POLICY IF EXISTS "admins_insert_services" ON public.services;
DROP POLICY IF EXISTS "admins_update_services" ON public.services;
DROP POLICY IF EXISTS "admins_delete_services" ON public.services;

CREATE POLICY "admins_insert_services" ON public.services
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_services" ON public.services
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_services" ON public.services
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.16 staff_members (mantiene admins_read_staff_members)
DROP POLICY IF EXISTS "admins_manage_staff" ON public.staff_members;
DROP POLICY IF EXISTS "admins_insert_staff_members" ON public.staff_members;
DROP POLICY IF EXISTS "admins_update_staff_members" ON public.staff_members;
DROP POLICY IF EXISTS "admins_delete_staff_members" ON public.staff_members;

CREATE POLICY "admins_insert_staff_members" ON public.staff_members
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_staff_members" ON public.staff_members
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_staff_members" ON public.staff_members
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.17 whatsapp_messages
DROP POLICY IF EXISTS "admins_manage_whatsapp_messages" ON public.whatsapp_messages;
DROP POLICY IF EXISTS "specialists_read_own_whatsapp_messages" ON public.whatsapp_messages;
DROP POLICY IF EXISTS "whatsapp_messages_select" ON public.whatsapp_messages;
DROP POLICY IF EXISTS "admins_insert_whatsapp_messages" ON public.whatsapp_messages;
DROP POLICY IF EXISTS "admins_update_whatsapp_messages" ON public.whatsapp_messages;
DROP POLICY IF EXISTS "admins_delete_whatsapp_messages" ON public.whatsapp_messages;

CREATE POLICY "whatsapp_messages_select" ON public.whatsapp_messages
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND (
        EXISTS (
          SELECT 1 FROM public.whatsapp_threads wt
          WHERE wt.id = whatsapp_messages.thread_id
            AND wt.assigned_staff_id = (SELECT private.current_admin_staff_id())
        )
        OR (
          whatsapp_messages.client_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.bookings b
            WHERE b.client_id = whatsapp_messages.client_id
              AND b.staff_id = (SELECT private.current_admin_staff_id())
          )
        )
      )
    )
  );

CREATE POLICY "admins_insert_whatsapp_messages" ON public.whatsapp_messages
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_whatsapp_messages" ON public.whatsapp_messages
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_whatsapp_messages" ON public.whatsapp_messages
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

-- 1.18 whatsapp_templates
DROP POLICY IF EXISTS "staff_read_whatsapp_templates" ON public.whatsapp_templates;
DROP POLICY IF EXISTS "owner_manage_whatsapp_templates" ON public.whatsapp_templates;
DROP POLICY IF EXISTS "owner_insert_whatsapp_templates" ON public.whatsapp_templates;
DROP POLICY IF EXISTS "owner_update_whatsapp_templates" ON public.whatsapp_templates;
DROP POLICY IF EXISTS "owner_delete_whatsapp_templates" ON public.whatsapp_templates;

CREATE POLICY "staff_read_whatsapp_templates" ON public.whatsapp_templates
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin', 'specialist'));

CREATE POLICY "owner_insert_whatsapp_templates" ON public.whatsapp_templates
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_update_whatsapp_templates" ON public.whatsapp_templates
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner')
  WITH CHECK ((SELECT private.current_admin_role()) = 'owner');

CREATE POLICY "owner_delete_whatsapp_templates" ON public.whatsapp_templates
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner');

-- 1.19 whatsapp_threads
DROP POLICY IF EXISTS "admins_manage_whatsapp_threads" ON public.whatsapp_threads;
DROP POLICY IF EXISTS "specialists_read_own_whatsapp_threads" ON public.whatsapp_threads;
DROP POLICY IF EXISTS "whatsapp_threads_select" ON public.whatsapp_threads;
DROP POLICY IF EXISTS "admins_insert_whatsapp_threads" ON public.whatsapp_threads;
DROP POLICY IF EXISTS "admins_update_whatsapp_threads" ON public.whatsapp_threads;
DROP POLICY IF EXISTS "admins_delete_whatsapp_threads" ON public.whatsapp_threads;

CREATE POLICY "whatsapp_threads_select" ON public.whatsapp_threads
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND (
        assigned_staff_id = (SELECT private.current_admin_staff_id())
        OR (
          client_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.bookings b
            WHERE b.client_id = whatsapp_threads.client_id
              AND b.staff_id = (SELECT private.current_admin_staff_id())
          )
        )
      )
    )
  );

CREATE POLICY "admins_insert_whatsapp_threads" ON public.whatsapp_threads
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_whatsapp_threads" ON public.whatsapp_threads
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_delete_whatsapp_threads" ON public.whatsapp_threads
  FOR DELETE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));
