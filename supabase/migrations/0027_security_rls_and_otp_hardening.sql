REVOKE SELECT ON
  public.salon_settings,
  public.staff_members,
  public.calendar_connections
FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "admins_read_salon_settings" ON public.salon_settings;
DROP POLICY IF EXISTS "admins_read_staff_members" ON public.staff_members;

ALTER POLICY "public_read_services" ON public.services
  TO anon
  USING (is_active = true AND is_private = false);

ALTER POLICY "authenticated_read_services" ON public.services
  TO authenticated
  USING (
    (is_active = true AND is_private = false)
    OR (SELECT private.current_admin_role()) IS NOT NULL
  );

ALTER POLICY "whatsapp_threads_select" ON public.whatsapp_threads
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "whatsapp_messages_select" ON public.whatsapp_messages
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "staff_read_whatsapp_templates" ON public.whatsapp_templates
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

ALTER POLICY "admins_read_reviews" ON public.booking_reviews
  TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );

ALTER POLICY "loyalty_stamps_select" ON public.loyalty_stamps
  TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

DROP POLICY IF EXISTS "staff_update_bookings" ON public.bookings;
DROP POLICY IF EXISTS "admins_insert_booking_addons" ON public.booking_addons;
DROP POLICY IF EXISTS "admins_update_booking_addons" ON public.booking_addons;
DROP POLICY IF EXISTS "admins_delete_booking_addons" ON public.booking_addons;
DROP POLICY IF EXISTS "admins_insert_booking_payments" ON public.booking_payments;
DROP POLICY IF EXISTS "admins_update_booking_payments" ON public.booking_payments;
DROP POLICY IF EXISTS "admins_delete_booking_payments" ON public.booking_payments;
DROP POLICY IF EXISTS "admins_insert_cash" ON public.cash_register_entries;
DROP POLICY IF EXISTS "admins_update_cash" ON public.cash_register_entries;
DROP POLICY IF EXISTS "admins_delete_cash" ON public.cash_register_entries;
DROP POLICY IF EXISTS "admins_manage_clients" ON public.clients;
CREATE POLICY "admins_read_clients" ON public.clients
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));
DROP POLICY IF EXISTS "admins_manage_coupon_redemptions" ON public.coupon_redemptions;
CREATE POLICY "admins_read_coupon_redemptions" ON public.coupon_redemptions
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));
DROP POLICY IF EXISTS "admins_manage_coupons" ON public.coupons;
CREATE POLICY "admins_read_coupons" ON public.coupons
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));
DROP POLICY IF EXISTS "staff_insert_own_overrides" ON public.date_overrides;
DROP POLICY IF EXISTS "staff_update_own_overrides" ON public.date_overrides;
DROP POLICY IF EXISTS "staff_delete_own_overrides" ON public.date_overrides;
DROP POLICY IF EXISTS "admins_insert_gallery" ON public.gallery_items;
DROP POLICY IF EXISTS "admins_update_gallery" ON public.gallery_items;
DROP POLICY IF EXISTS "admins_delete_gallery" ON public.gallery_items;
DROP POLICY IF EXISTS "owner_insert_loyalty_programs" ON public.loyalty_programs;
DROP POLICY IF EXISTS "owner_update_loyalty_programs" ON public.loyalty_programs;
DROP POLICY IF EXISTS "owner_delete_loyalty_programs" ON public.loyalty_programs;
DROP POLICY IF EXISTS "admins_insert_loyalty_stamps" ON public.loyalty_stamps;
DROP POLICY IF EXISTS "admins_update_loyalty_stamps" ON public.loyalty_stamps;
DROP POLICY IF EXISTS "admins_delete_loyalty_stamps" ON public.loyalty_stamps;
DROP POLICY IF EXISTS "owner_insert_workflows" ON public.notification_workflows;
DROP POLICY IF EXISTS "owner_update_workflows" ON public.notification_workflows;
DROP POLICY IF EXISTS "owner_delete_workflows" ON public.notification_workflows;
DROP POLICY IF EXISTS "admins_insert_payment_splits" ON public.payment_splits;
DROP POLICY IF EXISTS "admins_update_payment_splits" ON public.payment_splits;
DROP POLICY IF EXISTS "admins_delete_payment_splits" ON public.payment_splits;
DROP POLICY IF EXISTS "staff_manage_recurring_blocks" ON public.recurring_blocks;
CREATE POLICY "staff_read_recurring_blocks" ON public.recurring_blocks
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND staff_id = (SELECT private.current_admin_staff_id())
    )
  );
DROP POLICY IF EXISTS "owner_insert_settings" ON public.salon_settings;
DROP POLICY IF EXISTS "owner_update_settings" ON public.salon_settings;
DROP POLICY IF EXISTS "owner_delete_settings" ON public.salon_settings;
DROP POLICY IF EXISTS "owner_insert_admin_users" ON public.admin_users;
DROP POLICY IF EXISTS "owner_update_admin_users" ON public.admin_users;
DROP POLICY IF EXISTS "owner_delete_admin_users" ON public.admin_users;
DROP POLICY IF EXISTS "admins_insert_scheduled_notifications" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "admins_update_scheduled_notifications" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "admins_delete_scheduled_notifications" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "admins_insert_addons" ON public.service_addons;
DROP POLICY IF EXISTS "admins_update_addons" ON public.service_addons;
DROP POLICY IF EXISTS "admins_delete_addons" ON public.service_addons;
DROP POLICY IF EXISTS "admins_insert_services" ON public.services;
DROP POLICY IF EXISTS "admins_update_services" ON public.services;
DROP POLICY IF EXISTS "admins_delete_services" ON public.services;
DROP POLICY IF EXISTS "admins_insert_staff_members" ON public.staff_members;
DROP POLICY IF EXISTS "admins_update_staff_members" ON public.staff_members;
DROP POLICY IF EXISTS "admins_delete_staff_members" ON public.staff_members;
DROP POLICY IF EXISTS "admins_insert_whatsapp_messages" ON public.whatsapp_messages;
DROP POLICY IF EXISTS "admins_update_whatsapp_messages" ON public.whatsapp_messages;
DROP POLICY IF EXISTS "admins_delete_whatsapp_messages" ON public.whatsapp_messages;
DROP POLICY IF EXISTS "owner_insert_whatsapp_templates" ON public.whatsapp_templates;
DROP POLICY IF EXISTS "owner_update_whatsapp_templates" ON public.whatsapp_templates;
DROP POLICY IF EXISTS "owner_delete_whatsapp_templates" ON public.whatsapp_templates;
DROP POLICY IF EXISTS "admins_insert_whatsapp_threads" ON public.whatsapp_threads;
DROP POLICY IF EXISTS "admins_update_whatsapp_threads" ON public.whatsapp_threads;
DROP POLICY IF EXISTS "admins_delete_whatsapp_threads" ON public.whatsapp_threads;
DROP POLICY IF EXISTS "staff_manage_own_calendar" ON public.calendar_connections;
DROP POLICY IF EXISTS "staff_read_own_calendar" ON public.calendar_connections;
DROP POLICY IF EXISTS "admins_manage_slot_holds" ON public.slot_holds;
DROP POLICY IF EXISTS "admins_manage_waitlist" ON public.waitlist_entries;
CREATE POLICY "admins_read_waitlist" ON public.waitlist_entries
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

REVOKE INSERT, UPDATE, DELETE ON
  public.admin_users,
  public.booking_addons,
  public.booking_payments,
  public.booking_reviews,
  public.bookings,
  public.calendar_connections,
  public.cash_register_entries,
  public.client_packages,
  public.clients,
  public.coupon_redemptions,
  public.coupons,
  public.date_overrides,
  public.gallery_items,
  public.inventory_items,
  public.inventory_movements,
  public.loyalty_programs,
  public.loyalty_stamps,
  public.notification_workflows,
  public.payment_splits,
  public.recurring_blocks,
  public.salon_settings,
  public.scheduled_notifications,
  public.service_addons,
  public.service_categories,
  public.service_packages,
  public.services,
  public.slot_holds,
  public.staff_members,
  public.waitlist_entries,
  public.whatsapp_messages,
  public.whatsapp_templates,
  public.whatsapp_threads
FROM authenticated;

CREATE TABLE IF NOT EXISTS public.client_otp_challenges (
  phone_e164 text PRIMARY KEY,
  salt text NOT NULL,
  digest_hex text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_client_otp_challenges_expires_at
  ON public.client_otp_challenges (expires_at);

ALTER TABLE public.client_otp_challenges ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.client_otp_challenges FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.client_otp_challenges TO service_role;

CREATE OR REPLACE FUNCTION public.upsert_client_otp_challenge(
  p_phone_e164 text,
  p_salt text,
  p_digest_hex text,
  p_expires_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.client_otp_challenges
  WHERE expires_at <= now() - interval '1 hour';

  INSERT INTO public.client_otp_challenges (
    phone_e164,
    salt,
    digest_hex,
    failed_attempts,
    expires_at,
    consumed_at,
    created_at,
    updated_at
  )
  VALUES (
    p_phone_e164,
    p_salt,
    p_digest_hex,
    0,
    p_expires_at,
    NULL,
    now(),
    now()
  )
  ON CONFLICT (phone_e164) DO UPDATE
  SET
    salt = EXCLUDED.salt,
    digest_hex = EXCLUDED.digest_hex,
    failed_attempts = 0,
    expires_at = EXCLUDED.expires_at,
    consumed_at = NULL,
    updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_client_otp_challenge(
  p_phone_e164 text,
  p_salt text,
  p_candidate_digest_hex text,
  p_max_attempts integer DEFAULT 5,
  p_now timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.client_otp_challenges%ROWTYPE;
  v_next_failed integer;
BEGIN
  SELECT *
  INTO v_row
  FROM public.client_otp_challenges
  WHERE phone_e164 = p_phone_e164
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found', 'attemptsRemaining', 0);
  END IF;

  IF v_row.consumed_at IS NOT NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found', 'attemptsRemaining', 0);
  END IF;

  IF v_row.expires_at <= p_now THEN
    UPDATE public.client_otp_challenges
    SET consumed_at = p_now, updated_at = p_now
    WHERE phone_e164 = p_phone_e164;
    RETURN jsonb_build_object('ok', false, 'reason', 'expired', 'attemptsRemaining', 0);
  END IF;

  IF p_salt IS NOT NULL AND length(p_salt) > 0 AND v_row.salt <> p_salt THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_found', 'attemptsRemaining', 0);
  END IF;

  IF v_row.failed_attempts >= p_max_attempts THEN
    UPDATE public.client_otp_challenges
    SET consumed_at = p_now, updated_at = p_now
    WHERE phone_e164 = p_phone_e164;
    RETURN jsonb_build_object('ok', false, 'reason', 'max_attempts', 'attemptsRemaining', 0);
  END IF;

  IF p_candidate_digest_hex IS NULL OR length(p_candidate_digest_hex) = 0 OR v_row.digest_hex <> p_candidate_digest_hex THEN
    v_next_failed := v_row.failed_attempts + 1;
    IF v_next_failed >= p_max_attempts THEN
      UPDATE public.client_otp_challenges
      SET failed_attempts = v_next_failed, consumed_at = p_now, updated_at = p_now
      WHERE phone_e164 = p_phone_e164;
      RETURN jsonb_build_object('ok', false, 'reason', 'max_attempts', 'attemptsRemaining', 0);
    END IF;
    UPDATE public.client_otp_challenges
    SET failed_attempts = v_next_failed, updated_at = p_now
    WHERE phone_e164 = p_phone_e164;
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'invalid_code',
      'attemptsRemaining', GREATEST(0, p_max_attempts - v_next_failed)
    );
  END IF;

  UPDATE public.client_otp_challenges
  SET consumed_at = p_now, updated_at = p_now
  WHERE phone_e164 = p_phone_e164;

  RETURN jsonb_build_object('ok', true, 'reason', 'verified', 'attemptsRemaining', 0);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_client_otp_challenge(text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_client_otp_challenge(text, text, text, timestamptz) TO service_role;

REVOKE ALL ON FUNCTION public.verify_client_otp_challenge(text, text, text, integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_client_otp_challenge(text, text, text, integer, timestamptz) TO service_role;
