-- ============================================================================
-- Migration 0029: Admin Security Audit Actions, RLS/Grant Hardening,
--                 RPC Secret Scrubbing & Targeted Performance Indexes
-- ============================================================================

-- 1. Expand audit_logs_action_check with security lifecycle events
ALTER TABLE public.audit_logs
  DROP CONSTRAINT IF EXISTS audit_logs_action_check;

ALTER TABLE public.audit_logs
  ADD CONSTRAINT audit_logs_action_check CHECK (
    action IN (
      'booking_canceled',
      'booking_price_override',
      'csv_exported',
      'past_booking_override',
      'deposit_approved',
      'deposit_rejected',
      'booking_rescheduled',
      'loyalty_redeemed',
      'media_retention_warned',
      'media_retention_purged',
      'whatsapp_message_sent',
      'reminder_retried',
      'workflow_updated',
      'admin_login',
      'admin_login_failed',
      'admin_logout',
      'owner_pin_updated',
      'owner_pin_failed',
      'admin_user_updated',
      'client_arco_exported',
      'client_deleted',
      'settings_updated',
      'client_data_reset'
    )
  );

-- 2. Tighten RLS policies & revoke direct DML grants for authenticated role
REVOKE INSERT, UPDATE, DELETE ON
  public.media_assets,
  public.whatsapp_sessions,
  public.web_vital_samples
FROM authenticated;

DROP POLICY IF EXISTS "admins_manage_media_assets" ON public.media_assets;
CREATE POLICY "admins_read_media_assets" ON public.media_assets
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

DROP POLICY IF EXISTS "admins_manage_whatsapp_sessions" ON public.whatsapp_sessions;
CREATE POLICY "admins_read_whatsapp_sessions" ON public.whatsapp_sessions
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

DROP POLICY IF EXISTS "admins_manage_inventory" ON public.inventory_items;
CREATE POLICY "admins_read_inventory" ON public.inventory_items
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

DROP POLICY IF EXISTS "admins_manage_inventory_moves" ON public.inventory_movements;
CREATE POLICY "admins_read_inventory_moves" ON public.inventory_movements
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

DROP POLICY IF EXISTS "admins_insert_service_packages" ON public.service_packages;
DROP POLICY IF EXISTS "admins_update_service_packages" ON public.service_packages;

DROP POLICY IF EXISTS "admins_insert_client_packages" ON public.client_packages;
DROP POLICY IF EXISTS "admins_update_client_packages" ON public.client_packages;

DROP POLICY IF EXISTS "public_read_overrides" ON public.date_overrides;
CREATE POLICY "staff_read_date_overrides" ON public.date_overrides
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );

-- 3. Scrub owner_pin_hash & OAuth tokens inside get_admin_overview_bundle
CREATE OR REPLACE FUNCTION public.get_admin_overview_bundle(
  p_role text,
  p_staff_id uuid,
  p_bookings_since timestamptz,
  p_cash_since timestamptz,
  p_month_key text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_is_admin boolean := p_role IN ('owner', 'admin');
  v_is_owner boolean := p_role = 'owner';
  v_bookings jsonb;
  v_booking_ids uuid[];
  v_client_ids uuid[];
BEGIN
  IF p_role = 'specialist' AND p_staff_id IS NULL THEN
    RETURN jsonb_build_object(
      'settings', (
        SELECT (to_jsonb(s) - 'owner_pin_hash')
          || jsonb_build_object(
            'has_owner_pin',
            (s.owner_pin_hash IS NOT NULL AND length(btrim(s.owner_pin_hash)) > 0)
          )
        FROM public.salon_settings s
        WHERE s.id = 'default'
        LIMIT 1
      ),
      'staff', '[]'::jsonb,
      'staff_services', '[]'::jsonb,
      'categories', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.display_order) FROM public.service_categories c), '[]'::jsonb),
      'services', COALESCE((SELECT jsonb_agg(to_jsonb(srv) ORDER BY srv.display_order) FROM public.services srv), '[]'::jsonb),
      'addons', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.display_order) FROM public.service_addons a), '[]'::jsonb),
      'gallery', COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.display_order) FROM public.gallery_items g), '[]'::jsonb),
      'schedules', '[]'::jsonb,
      'rules', '[]'::jsonb,
      'date_overrides', '[]'::jsonb,
      'recurring_blocks', '[]'::jsonb,
      'calendar_connections', '[]'::jsonb,
      'bookings', '[]'::jsonb,
      'booking_addons', '[]'::jsonb,
      'clients', '[]'::jsonb,
      'reviews', '[]'::jsonb,
      'notifications', '[]'::jsonb,
      'waitlist', '[]'::jsonb,
      'coupons', '[]'::jsonb,
      'workflows', '[]'::jsonb,
      'admin_users', '[]'::jsonb,
      'inventory', '[]'::jsonb,
      'inventory_movements', '[]'::jsonb,
      'cash_entries', '[]'::jsonb,
      'payment_splits', '[]'::jsonb,
      'loyalty_programs', COALESCE((SELECT jsonb_agg(to_jsonb(lp)) FROM public.loyalty_programs lp), '[]'::jsonb),
      'loyalty_stamps', '[]'::jsonb,
      'audit_logs', '[]'::jsonb,
      'whatsapp_usage', (SELECT to_jsonb(wu) FROM public.whatsapp_monthly_usage wu WHERE wu.month_key = p_month_key LIMIT 1),
      'whatsapp_templates', '[]'::jsonb,
      'whatsapp_threads', '[]'::jsonb
    );
  END IF;

  SELECT
    COALESCE(jsonb_agg(to_jsonb(b) ORDER BY b.start_at), '[]'::jsonb),
    COALESCE(array_agg(b.id), ARRAY[]::uuid[]),
    COALESCE(array_agg(DISTINCT b.client_id), ARRAY[]::uuid[])
  INTO v_bookings, v_booking_ids, v_client_ids
  FROM public.bookings b
  WHERE (
    v_is_admin
    OR (p_role = 'specialist' AND b.staff_id = p_staff_id)
  )
  AND (
    b.start_at >= p_bookings_since
    OR b.status IN ('pending_payment', 'pending_confirmation', 'confirmed')
  );

  RETURN jsonb_build_object(
    'settings', (
      SELECT (to_jsonb(s) - 'owner_pin_hash')
        || jsonb_build_object(
          'has_owner_pin',
          (s.owner_pin_hash IS NOT NULL AND length(btrim(s.owner_pin_hash)) > 0)
        )
      FROM public.salon_settings s
      WHERE s.id = 'default'
      LIMIT 1
    ),
    'staff', COALESCE((
      SELECT jsonb_agg(to_jsonb(st) ORDER BY st.display_order)
      FROM public.staff_members st
      WHERE v_is_admin OR st.id = p_staff_id
    ), '[]'::jsonb),
    'staff_services', COALESCE((
      SELECT jsonb_agg(to_jsonb(ss))
      FROM public.staff_services ss
      WHERE v_is_admin OR ss.staff_id = p_staff_id
    ), '[]'::jsonb),
    'categories', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.display_order) FROM public.service_categories c), '[]'::jsonb),
    'services', COALESCE((SELECT jsonb_agg(to_jsonb(srv) ORDER BY srv.display_order) FROM public.services srv), '[]'::jsonb),
    'addons', COALESCE((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.display_order) FROM public.service_addons a), '[]'::jsonb),
    'gallery', COALESCE((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.display_order) FROM public.gallery_items g), '[]'::jsonb),
    'schedules', COALESCE((
      SELECT jsonb_agg(to_jsonb(sc))
      FROM public.availability_schedules sc
      WHERE v_is_admin OR sc.staff_id = p_staff_id
    ), '[]'::jsonb),
    'rules', COALESCE((
      SELECT jsonb_agg(to_jsonb(rl))
      FROM public.availability_rules rl
      WHERE v_is_admin OR EXISTS (
        SELECT 1 FROM public.availability_schedules sc
        WHERE sc.id = rl.schedule_id AND sc.staff_id = p_staff_id
      )
    ), '[]'::jsonb),
    'date_overrides', COALESCE((
      SELECT jsonb_agg(to_jsonb(ov))
      FROM public.date_overrides ov
      WHERE v_is_admin OR ov.staff_id = p_staff_id
    ), '[]'::jsonb),
    'recurring_blocks', COALESCE((
      SELECT jsonb_agg(to_jsonb(rb))
      FROM public.recurring_blocks rb
      WHERE v_is_admin OR rb.staff_id = p_staff_id
    ), '[]'::jsonb),
    'calendar_connections', COALESCE((
      SELECT jsonb_agg(
        to_jsonb(cc) - 'access_token_encrypted' - 'refresh_token_encrypted'
      )
      FROM public.calendar_connections cc
      WHERE v_is_admin OR cc.staff_id = p_staff_id
    ), '[]'::jsonb),
    'bookings', v_bookings,
    'booking_addons', COALESCE((
      SELECT jsonb_agg(to_jsonb(ba))
      FROM public.booking_addons ba
      WHERE ba.booking_id = ANY(v_booking_ids)
    ), '[]'::jsonb),
    'clients', COALESCE((
      SELECT jsonb_agg(to_jsonb(cl))
      FROM public.clients cl
      WHERE v_is_admin OR cl.id = ANY(v_client_ids)
    ), '[]'::jsonb),
    'reviews', COALESCE((
      SELECT jsonb_agg(to_jsonb(rv))
      FROM public.booking_reviews rv
      WHERE v_is_admin
        OR rv.staff_id = p_staff_id
        OR (rv.staff_id IS NULL AND rv.booking_id = ANY(v_booking_ids))
    ), '[]'::jsonb),
    'notifications', COALESCE((
      SELECT jsonb_agg(sub.row_json)
      FROM (
        SELECT to_jsonb(sn) AS row_json
        FROM public.scheduled_notifications sn
        WHERE v_is_admin OR sn.booking_id = ANY(v_booking_ids)
        ORDER BY sn.created_at DESC
        LIMIT 60
      ) sub
    ), '[]'::jsonb),
    'waitlist', CASE
      WHEN v_is_admin THEN COALESCE((
        SELECT jsonb_agg(to_jsonb(wl))
        FROM public.waitlist_entries wl
        WHERE wl.status IN ('waiting', 'notified')
           OR wl.created_at >= p_cash_since
      ), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'coupons', CASE
      WHEN v_is_admin THEN COALESCE((SELECT jsonb_agg(to_jsonb(cp)) FROM public.coupons cp), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'workflows', CASE
      WHEN v_is_admin THEN COALESCE((SELECT jsonb_agg(to_jsonb(wf)) FROM public.notification_workflows wf), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'admin_users', CASE
      WHEN v_is_admin THEN COALESCE((SELECT jsonb_agg(to_jsonb(au)) FROM public.admin_users au), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'inventory', CASE
      WHEN v_is_admin THEN COALESCE((SELECT jsonb_agg(to_jsonb(iv)) FROM public.inventory_items iv), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'inventory_movements', CASE
      WHEN v_is_admin THEN COALESCE((
        SELECT jsonb_agg(sub.row_json)
        FROM (
          SELECT to_jsonb(im) AS row_json
          FROM public.inventory_movements im
          ORDER BY im.created_at DESC
          LIMIT 30
        ) sub
      ), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'cash_entries', COALESCE((
      SELECT jsonb_agg(to_jsonb(ce))
      FROM public.cash_register_entries ce
      WHERE (v_is_admin OR ce.staff_id = p_staff_id OR ce.booking_id = ANY(v_booking_ids))
        AND (ce.occurred_at >= p_cash_since OR ce.booking_id = ANY(v_booking_ids))
    ), '[]'::jsonb),
    'payment_splits', COALESCE((
      SELECT jsonb_agg(to_jsonb(ps))
      FROM public.payment_splits ps
      WHERE (v_is_admin OR ps.booking_id = ANY(v_booking_ids))
        AND (ps.created_at >= p_cash_since OR ps.booking_id = ANY(v_booking_ids))
    ), '[]'::jsonb),
    'loyalty_programs', COALESCE((SELECT jsonb_agg(to_jsonb(lp)) FROM public.loyalty_programs lp), '[]'::jsonb),
    'loyalty_stamps', COALESCE((
      SELECT jsonb_agg(to_jsonb(ls))
      FROM public.loyalty_stamps ls
      WHERE v_is_admin OR ls.client_id = ANY(v_client_ids)
    ), '[]'::jsonb),
    'audit_logs', CASE
      WHEN v_is_owner THEN COALESCE((
        SELECT jsonb_agg(sub.row_json)
        FROM (
          SELECT to_jsonb(al) AS row_json
          FROM public.audit_logs al
          ORDER BY al.created_at DESC
          LIMIT 40
        ) sub
      ), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'whatsapp_usage', (SELECT to_jsonb(wu) FROM public.whatsapp_monthly_usage wu WHERE wu.month_key = p_month_key LIMIT 1),
    'whatsapp_templates', CASE
      WHEN v_is_admin THEN COALESCE((SELECT jsonb_agg(to_jsonb(wt)) FROM public.whatsapp_templates wt), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'whatsapp_threads', CASE
      WHEN v_is_admin THEN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', wth.id,
          'client_id', wth.client_id,
          'phone_e164', wth.phone_e164,
          'unread_count', wth.unread_count,
          'has_failed_messages', wth.has_failed_messages,
          'last_inbound_at', wth.last_inbound_at,
          'assigned_staff_id', wth.assigned_staff_id
        ))
        FROM public.whatsapp_threads wth
        WHERE wth.is_archived = false
      ), '[]'::jsonb)
      ELSE '[]'::jsonb
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_overview_bundle(text, uuid, timestamptz, timestamptz, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_overview_bundle(text, uuid, timestamptz, timestamptz, text)
  TO service_role;

-- 4. Targeted indexes & removal of strictly redundant single-column indexes
CREATE INDEX IF NOT EXISTS idx_cash_register_entries_staff_occurred_desc
  ON public.cash_register_entries (staff_id, occurred_at DESC);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_admin_email
  ON public.push_subscriptions (admin_email);

CREATE INDEX IF NOT EXISTS idx_coupon_redemptions_active_coupon_client
  ON public.coupon_redemptions (coupon_id, client_id)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created_desc
  ON public.audit_logs (actor_id, created_at DESC);

DROP INDEX IF EXISTS public.idx_bookings_client;
DROP INDEX IF EXISTS public.idx_client_packages_client_id;
