-- ============================================================================
-- Migration 0028: Atomic RPCs (Coupon Per-Client Guard, Slot Holds, Inventory)
--                 + Bundle Completeness + Hot-Path Performance Indexes
-- ============================================================================
-- 1) create_booking_atomic: previene carrera TOCTOU de doble uso de cupones
--    por la misma clienta bajo lock FOR UPDATE sobre coupons (BUG-08).
-- 2) upsert_slot_hold_atomic + índice único por session_token: verifica choque
--    contra citas activas y otros apartados antes de reemplazar el apartado
--    previo de la sesión (BUG-09).
-- 3) adjust_inventory_item_atomic: descuento/ajuste atómico con FOR UPDATE y
--    registro en inventory_movements incluyendo booking_id (BUG-01, BUG-11).
-- 4) get_admin_bookings_range_bundle: incluye reseñas de las citas (BUG-14).
-- 5) get_executive_report_bundle: incluye extra_service_ids y pagos/caja de
--    citas del periodo aunque el anticipo haya sido previo al lookback (BUG-14).
-- 6) get_admin_overview_bundle: acota payment_splits y waitlist_entries (PERF-07).
-- 7) Índices faltantes en columnas de ordenación/búsqueda frecuentes (PERF-07).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. create_booking_atomic: guardia atómica contra reutilización de cupón
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_booking_atomic(
  p_booking_code text,
  p_manage_token text,
  p_idempotency_key text,
  p_service_id uuid,
  p_staff_id uuid,
  p_client_id uuid,
  p_start_at timestamptz,
  p_end_at timestamptz,
  p_occupied_start_at timestamptz,
  p_occupied_end_at timestamptz,
  p_total_duration_minutes integer,
  p_subtotal_cents integer,
  p_discount_cents integer,
  p_total_price_cents integer,
  p_deposit_amount_cents integer,
  p_coupon_code text,
  p_coupon_id uuid,
  p_status text,
  p_source text,
  p_client_notes text,
  p_inspo_photo_url text,
  p_payment_proof_url text,
  p_hold_id uuid,
  p_session_token text,
  p_addons jsonb DEFAULT '[]'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_existing_id uuid;
  v_booking_id uuid;
  v_occupied_range tstzrange;
  v_hold_match_id uuid;
  v_other_hold_id uuid;
  v_coupon public.coupons%ROWTYPE;
  v_addon jsonb;
BEGIN
  IF p_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_existing_id
    FROM public.bookings
    WHERE idempotency_key = p_idempotency_key
    LIMIT 1;
    IF v_existing_id IS NOT NULL THEN
      RETURN v_existing_id;
    END IF;
  END IF;

  DELETE FROM public.slot_holds
  WHERE staff_id = p_staff_id AND expires_at <= pg_catalog.now();

  v_occupied_range := pg_catalog.tstzrange(p_occupied_start_at, p_occupied_end_at, '[)');

  IF p_hold_id IS NOT NULL THEN
    SELECT id INTO v_hold_match_id
    FROM public.slot_holds
    WHERE id = p_hold_id
      AND staff_id = p_staff_id
      AND p_session_token IS NOT NULL
      AND session_token = p_session_token
      AND expires_at > pg_catalog.now()
      AND held_range @> v_occupied_range
    FOR UPDATE;

    IF v_hold_match_id IS NULL THEN
      RAISE EXCEPTION 'HOLD_OWNERSHIP_MISMATCH' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  SELECT id INTO v_other_hold_id
  FROM public.slot_holds
  WHERE staff_id = p_staff_id
    AND expires_at > pg_catalog.now()
    AND held_range && v_occupied_range
    AND (p_session_token IS NULL OR session_token <> p_session_token)
  LIMIT 1;

  IF v_other_hold_id IS NOT NULL THEN
    RAISE EXCEPTION 'SLOT_HELD_BY_OTHER_SESSION' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.bookings (
    booking_code,
    manage_token,
    idempotency_key,
    service_id,
    staff_id,
    client_id,
    start_at,
    end_at,
    occupied_start_at,
    occupied_end_at,
    occupied_range,
    total_duration_minutes,
    subtotal_cents,
    discount_cents,
    total_price_cents,
    deposit_amount_cents,
    coupon_code,
    status,
    source,
    client_notes,
    inspo_photo_url,
    payment_proof_url
  )
  VALUES (
    p_booking_code,
    p_manage_token,
    p_idempotency_key,
    p_service_id,
    p_staff_id,
    p_client_id,
    p_start_at,
    p_end_at,
    p_occupied_start_at,
    p_occupied_end_at,
    v_occupied_range,
    p_total_duration_minutes,
    p_subtotal_cents,
    p_discount_cents,
    p_total_price_cents,
    p_deposit_amount_cents,
    p_coupon_code,
    p_status,
    p_source,
    COALESCE(p_client_notes, ''),
    p_inspo_photo_url,
    p_payment_proof_url
  )
  RETURNING id INTO v_booking_id;

  IF p_addons IS NOT NULL AND pg_catalog.jsonb_typeof(p_addons) = 'array' THEN
    FOR v_addon IN SELECT * FROM pg_catalog.jsonb_array_elements(p_addons)
    LOOP
      INSERT INTO public.booking_addons (
        booking_id,
        addon_id,
        name_snapshot,
        extra_minutes,
        extra_price_cents
      )
      VALUES (
        v_booking_id,
        NULLIF(v_addon->>'addon_id', '')::uuid,
        COALESCE(v_addon->>'name_snapshot', ''),
        COALESCE((v_addon->>'extra_minutes')::integer, 0),
        COALESCE((v_addon->>'extra_price_cents')::integer, 0)
      );
    END LOOP;
  END IF;

  IF p_hold_id IS NOT NULL THEN
    DELETE FROM public.slot_holds WHERE id = p_hold_id;
  ELSIF p_session_token IS NOT NULL THEN
    DELETE FROM public.slot_holds
    WHERE staff_id = p_staff_id AND session_token = p_session_token;
  END IF;

  IF p_coupon_id IS NOT NULL AND p_discount_cents > 0 THEN
    SELECT * INTO v_coupon
    FROM public.coupons
    WHERE id = p_coupon_id AND is_active = true
    FOR UPDATE;

    IF v_coupon.id IS NULL THEN
      RAISE EXCEPTION 'COUPON_UNAVAILABLE' USING ERRCODE = 'P0001';
    END IF;

    IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at <= pg_catalog.now() THEN
      RAISE EXCEPTION 'COUPON_EXPIRED' USING ERRCODE = 'P0001';
    END IF;

    IF p_subtotal_cents < v_coupon.min_subtotal_cents THEN
      RAISE EXCEPTION 'COUPON_MIN_SUBTOTAL' USING ERRCODE = 'P0001';
    END IF;

    IF v_coupon.max_uses IS NOT NULL AND v_coupon.used_count >= v_coupon.max_uses THEN
      RAISE EXCEPTION 'COUPON_EXHAUSTED' USING ERRCODE = 'P0001';
    END IF;

    IF v_coupon.kind = 'coupon' THEN
      IF EXISTS (
        SELECT 1
        FROM public.coupon_redemptions cr
        WHERE cr.coupon_id = v_coupon.id
          AND cr.client_id = p_client_id
          AND cr.status = 'active'
      ) THEN
        RAISE EXCEPTION 'COUPON_ALREADY_USED' USING ERRCODE = 'P0001';
      END IF;
    END IF;

    IF v_coupon.kind = 'gift_card' AND COALESCE(v_coupon.remaining_balance_cents, v_coupon.discount_value) < p_discount_cents THEN
      RAISE EXCEPTION 'GIFT_CARD_INSUFFICIENT_BALANCE' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.coupon_redemptions (
      coupon_id,
      booking_id,
      client_id,
      amount_cents,
      status
    )
    VALUES (
      v_coupon.id,
      v_booking_id,
      p_client_id,
      p_discount_cents,
      'active'
    );

    UPDATE public.coupons
    SET
      used_count = used_count + 1,
      remaining_balance_cents = CASE
        WHEN kind = 'gift_card'
          THEN GREATEST(0, COALESCE(remaining_balance_cents, discount_value) - p_discount_cents)
        ELSE remaining_balance_cents
      END
    WHERE id = v_coupon.id;
  END IF;

  INSERT INTO public.outbox_events (
    event_type,
    payload,
    status,
    available_at
  )
  VALUES (
    'booking_created',
    pg_catalog.jsonb_build_object(
      'bookingId', v_booking_id,
      'staffId', p_staff_id,
      'startAt', p_start_at,
      'status', p_status,
      'source', p_source
    ),
    'pending',
    pg_catalog.now()
  );

  RETURN v_booking_id;
END;
$$;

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

-- ----------------------------------------------------------------------------
-- 2. slot_holds: índice único por sesión + RPC upsert_slot_hold_atomic
-- ----------------------------------------------------------------------------
DELETE FROM public.slot_holds sh
USING (
  SELECT id
  FROM (
    SELECT
      id,
      ROW_NUMBER() OVER (PARTITION BY session_token ORDER BY created_at DESC, id DESC) AS rn
    FROM public.slot_holds
  ) ranked
  WHERE ranked.rn > 1
) dupes
WHERE sh.id = dupes.id;

DROP INDEX IF EXISTS public.idx_slot_holds_session_token;
CREATE UNIQUE INDEX IF NOT EXISTS idx_slot_holds_session_token_uidx
  ON public.slot_holds (session_token);

CREATE OR REPLACE FUNCTION public.upsert_slot_hold_atomic(
  p_staff_id uuid,
  p_service_id uuid,
  p_session_token text,
  p_start_at timestamptz,
  p_end_at timestamptz,
  p_expires_at timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_held_range tstzrange;
  v_hold public.slot_holds%ROWTYPE;
BEGIN
  IF p_start_at >= p_end_at THEN
    RAISE EXCEPTION 'INVALID_HOLD_RANGE' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('slot_hold:' || p_staff_id::text)
  );

  DELETE FROM public.slot_holds
  WHERE expires_at <= pg_catalog.now()
    AND (staff_id = p_staff_id OR session_token = p_session_token);

  v_held_range := pg_catalog.tstzrange(p_start_at, p_end_at, '[)');

  IF EXISTS (
    SELECT 1
    FROM public.bookings b
    WHERE b.staff_id = p_staff_id
      AND b.status IN ('pending_payment', 'pending_confirmation', 'confirmed')
      AND b.occupied_range && v_held_range
  ) THEN
    RAISE EXCEPTION 'SLOT_UNAVAILABLE' USING ERRCODE = '23P01';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.slot_holds sh
    WHERE sh.staff_id = p_staff_id
      AND sh.expires_at > pg_catalog.now()
      AND sh.held_range && v_held_range
      AND sh.session_token <> p_session_token
  ) THEN
    RAISE EXCEPTION 'SLOT_HELD_BY_OTHER_SESSION' USING ERRCODE = '23P01';
  END IF;

  DELETE FROM public.slot_holds
  WHERE session_token = p_session_token;

  INSERT INTO public.slot_holds (
    staff_id,
    service_id,
    session_token,
    start_at,
    end_at,
    held_range,
    expires_at
  )
  VALUES (
    p_staff_id,
    p_service_id,
    p_session_token,
    p_start_at,
    p_end_at,
    v_held_range,
    p_expires_at
  )
  RETURNING * INTO v_hold;

  RETURN to_jsonb(v_hold);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_slot_hold_atomic(uuid, uuid, text, timestamptz, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_slot_hold_atomic(uuid, uuid, text, timestamptz, timestamptz, timestamptz)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 3. adjust_inventory_item_atomic: actualización sin pérdida bajo concurrencia
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.adjust_inventory_item_atomic(
  p_item_id uuid,
  p_delta numeric,
  p_reason text DEFAULT 'adjustment',
  p_notes text DEFAULT '',
  p_booking_id uuid DEFAULT NULL,
  p_created_by text DEFAULT 'Admin'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_item public.inventory_items%ROWTYPE;
  v_updated public.inventory_items%ROWTYPE;
  v_delta numeric(10,2) := ROUND(COALESCE(p_delta, 0)::numeric, 2);
  v_next_stock numeric(10,2);
  v_reason text := COALESCE(NULLIF(BTRIM(p_reason), ''), 'adjustment');
BEGIN
  SELECT * INTO v_item
  FROM public.inventory_items
  WHERE id = p_item_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ITEM_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  v_next_stock := GREATEST(0, ROUND((v_item.stock_quantity + v_delta)::numeric, 2));

  UPDATE public.inventory_items
  SET
    stock_quantity = v_next_stock,
    updated_at = pg_catalog.now()
  WHERE id = p_item_id
  RETURNING * INTO v_updated;

  INSERT INTO public.inventory_movements (
    item_id,
    delta,
    reason,
    notes,
    booking_id,
    created_by
  )
  VALUES (
    p_item_id,
    v_delta,
    v_reason,
    COALESCE(p_notes, ''),
    p_booking_id,
    COALESCE(NULLIF(BTRIM(p_created_by), ''), 'Admin')
  );

  RETURN to_jsonb(v_updated);
END;
$$;

REVOKE ALL ON FUNCTION public.adjust_inventory_item_atomic(uuid, numeric, text, text, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_inventory_item_atomic(uuid, numeric, text, text, uuid, text)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 4. get_admin_overview_bundle: acota payment_splits y waitlist_entries
-- ----------------------------------------------------------------------------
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
      'settings', (SELECT to_jsonb(s) - 'owner_pin_hash' FROM public.salon_settings s WHERE s.id = 'default' LIMIT 1),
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
    'settings', (SELECT to_jsonb(s) FROM public.salon_settings s WHERE s.id = 'default' LIMIT 1),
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
      SELECT jsonb_agg(to_jsonb(cc))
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

-- ----------------------------------------------------------------------------
-- 5. get_admin_bookings_range_bundle: incluye booking_reviews
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_admin_bookings_range_bundle(
  p_role text,
  p_staff_member_id uuid,
  p_filter_staff_id uuid,
  p_from_date text,
  p_to_date text,
  p_include_payments boolean
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_timezone text;
  v_default_commission numeric;
  v_effective_staff_id uuid;
  v_from_key text := NULLIF(BTRIM(COALESCE(p_from_date, '')), '');
  v_to_key text := NULLIF(BTRIM(COALESCE(p_to_date, '')), '');
  v_coarse_from timestamptz;
  v_coarse_to timestamptz;
  v_bookings jsonb;
  v_booking_ids uuid[];
  v_client_ids uuid[];
BEGIN
  SELECT
    COALESCE(NULLIF(s.timezone, ''), 'America/Mexico_City'),
    COALESCE(s.default_commission_percent, 35)
  INTO v_timezone, v_default_commission
  FROM public.salon_settings s
  WHERE s.id = 'default'
  LIMIT 1;

  IF v_timezone IS NULL THEN
    v_timezone := 'America/Mexico_City';
  END IF;
  IF v_default_commission IS NULL THEN
    v_default_commission := 35;
  END IF;

  IF p_role = 'specialist' AND p_staff_member_id IS NULL THEN
    RETURN jsonb_build_object(
      'timezone', v_timezone,
      'default_commission_percent', v_default_commission,
      'bookings', '[]'::jsonb,
      'services', '[]'::jsonb,
      'staff', '[]'::jsonb,
      'staff_services', '[]'::jsonb,
      'clients', '[]'::jsonb,
      'booking_addons', '[]'::jsonb,
      'reviews', '[]'::jsonb,
      'payment_splits', '[]'::jsonb,
      'cash_entries', '[]'::jsonb
    );
  END IF;

  v_effective_staff_id := CASE
    WHEN p_role = 'specialist' THEN p_staff_member_id
    ELSE p_filter_staff_id
  END;

  v_coarse_from := CASE
    WHEN v_from_key IS NOT NULL AND v_from_key ~ '^\d{4}-\d{2}-\d{2}$'
      THEN ((v_from_key::date - 1)::timestamp AT TIME ZONE 'UTC')
    ELSE NULL
  END;
  v_coarse_to := CASE
    WHEN v_to_key IS NOT NULL AND v_to_key ~ '^\d{4}-\d{2}-\d{2}$'
      THEN ((v_to_key::date + 2)::timestamp AT TIME ZONE 'UTC')
    ELSE NULL
  END;

  SELECT
    COALESCE(jsonb_agg(to_jsonb(b) ORDER BY b.start_at ASC), '[]'::jsonb),
    COALESCE(array_agg(b.id), ARRAY[]::uuid[]),
    COALESCE(array_agg(DISTINCT b.client_id), ARRAY[]::uuid[])
  INTO v_bookings, v_booking_ids, v_client_ids
  FROM public.bookings b
  WHERE (v_effective_staff_id IS NULL OR b.staff_id = v_effective_staff_id)
    AND (v_coarse_from IS NULL OR b.start_at >= v_coarse_from)
    AND (v_coarse_to IS NULL OR b.start_at <= v_coarse_to)
    AND (v_from_key IS NULL OR to_char(b.start_at AT TIME ZONE v_timezone, 'YYYY-MM-DD') >= v_from_key)
    AND (v_to_key IS NULL OR to_char(b.start_at AT TIME ZONE v_timezone, 'YYYY-MM-DD') <= v_to_key);

  IF COALESCE(array_length(v_booking_ids, 1), 0) = 0 THEN
    RETURN jsonb_build_object(
      'timezone', v_timezone,
      'default_commission_percent', v_default_commission,
      'bookings', '[]'::jsonb,
      'services', '[]'::jsonb,
      'staff', '[]'::jsonb,
      'staff_services', '[]'::jsonb,
      'clients', '[]'::jsonb,
      'booking_addons', '[]'::jsonb,
      'reviews', '[]'::jsonb,
      'payment_splits', '[]'::jsonb,
      'cash_entries', '[]'::jsonb
    );
  END IF;

  RETURN jsonb_build_object(
    'timezone', v_timezone,
    'default_commission_percent', v_default_commission,
    'bookings', v_bookings,
    'services', COALESCE((
      SELECT jsonb_agg(to_jsonb(srv))
      FROM public.services srv
    ), '[]'::jsonb),
    'staff', COALESCE((
      SELECT jsonb_agg(to_jsonb(st))
      FROM public.staff_members st
      WHERE v_effective_staff_id IS NULL OR st.id = v_effective_staff_id
    ), '[]'::jsonb),
    'staff_services', COALESCE((
      SELECT jsonb_agg(to_jsonb(ss))
      FROM public.staff_services ss
      WHERE v_effective_staff_id IS NULL OR ss.staff_id = v_effective_staff_id
    ), '[]'::jsonb),
    'clients', COALESCE((
      SELECT jsonb_agg(to_jsonb(cl))
      FROM public.clients cl
      WHERE cl.id = ANY(v_client_ids)
    ), '[]'::jsonb),
    'booking_addons', COALESCE((
      SELECT jsonb_agg(to_jsonb(ba))
      FROM public.booking_addons ba
      WHERE ba.booking_id = ANY(v_booking_ids)
    ), '[]'::jsonb),
    'reviews', COALESCE((
      SELECT jsonb_agg(to_jsonb(rv))
      FROM public.booking_reviews rv
      WHERE rv.booking_id = ANY(v_booking_ids)
    ), '[]'::jsonb),
    'payment_splits', CASE
      WHEN COALESCE(p_include_payments, false) THEN COALESCE((
        SELECT jsonb_agg(to_jsonb(ps))
        FROM public.payment_splits ps
        WHERE ps.booking_id = ANY(v_booking_ids)
      ), '[]'::jsonb)
      ELSE '[]'::jsonb
    END,
    'cash_entries', CASE
      WHEN COALESCE(p_include_payments, false) THEN COALESCE((
        SELECT jsonb_agg(to_jsonb(ce))
        FROM public.cash_register_entries ce
        WHERE ce.booking_id = ANY(v_booking_ids)
      ), '[]'::jsonb)
      ELSE '[]'::jsonb
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_bookings_range_bundle(text, uuid, uuid, text, text, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_admin_bookings_range_bundle(text, uuid, uuid, text, text, boolean)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 6. get_executive_report_bundle: extra_service_ids y anticipos sin recorte
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_executive_report_bundle(
  p_scope_staff_id uuid,
  p_buffered_from timestamptz,
  p_buffered_to timestamptz,
  p_deposit_lookback_from timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_bookings jsonb;
  v_booking_ids uuid[];
  v_period_booking_ids uuid[];
BEGIN
  SELECT
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'booking_code', b.booking_code,
        'service_id', b.service_id,
        'extra_service_ids', COALESCE(to_jsonb(b.extra_service_ids), '[]'::jsonb),
        'staff_id', b.staff_id,
        'client_id', b.client_id,
        'start_at', b.start_at,
        'end_at', b.end_at,
        'occupied_start_at', b.occupied_start_at,
        'occupied_end_at', b.occupied_end_at,
        'total_duration_minutes', b.total_duration_minutes,
        'subtotal_cents', b.subtotal_cents,
        'discount_cents', b.discount_cents,
        'total_price_cents', b.total_price_cents,
        'deposit_amount_cents', b.deposit_amount_cents,
        'status', b.status,
        'source', b.source,
        'utm_source', b.utm_source,
        'utm_medium', b.utm_medium,
        'utm_campaign', b.utm_campaign,
        'cancellation_reason', b.cancellation_reason,
        'created_at', b.created_at,
        'updated_at', b.updated_at
      )
      ORDER BY b.start_at ASC
    ), '[]'::jsonb),
    COALESCE(array_agg(b.id), ARRAY[]::uuid[]),
    COALESCE(
      array_agg(b.id) FILTER (
        WHERE p_buffered_from IS NULL OR b.start_at >= p_buffered_from
      ),
      ARRAY[]::uuid[]
    )
  INTO v_bookings, v_booking_ids, v_period_booking_ids
  FROM public.bookings b
  WHERE (p_scope_staff_id IS NULL OR b.staff_id = p_scope_staff_id)
    AND (p_buffered_to IS NULL OR b.start_at <= p_buffered_to);

  RETURN jsonb_build_object(
    'settings', COALESCE((
      SELECT jsonb_build_object(
        'timezone', COALESCE(NULLIF(s.timezone, ''), 'America/Mexico_City'),
        'currency', CASE WHEN s.currency = 'USD' THEN 'USD' ELSE 'MXN' END
      )
      FROM public.salon_settings s
      WHERE s.id = 'default'
      LIMIT 1
    ), jsonb_build_object('timezone', 'America/Mexico_City', 'currency', 'MXN')),
    'bookings', v_bookings,
    'services', COALESCE((
      SELECT jsonb_agg(to_jsonb(srv))
      FROM public.services srv
    ), '[]'::jsonb),
    'staff', COALESCE((
      SELECT jsonb_agg(to_jsonb(st))
      FROM public.staff_members st
      WHERE p_scope_staff_id IS NULL OR st.id = p_scope_staff_id
    ), '[]'::jsonb),
    'schedules', COALESCE((
      SELECT jsonb_agg(to_jsonb(sc))
      FROM public.availability_schedules sc
      WHERE p_scope_staff_id IS NULL OR sc.staff_id = p_scope_staff_id
    ), '[]'::jsonb),
    'rules', COALESCE((
      SELECT jsonb_agg(to_jsonb(rl))
      FROM public.availability_rules rl
      WHERE p_scope_staff_id IS NULL
         OR EXISTS (
           SELECT 1 FROM public.availability_schedules sc
           WHERE sc.id = rl.schedule_id AND sc.staff_id = p_scope_staff_id
         )
    ), '[]'::jsonb),
    'reviews', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', rv.id,
          'booking_id', rv.booking_id,
          'client_id', rv.client_id,
          'staff_id', rv.staff_id,
          'rating', rv.rating,
          'comment', rv.comment,
          'clicked_google_review', rv.clicked_google_review,
          'created_at', rv.created_at
        )
      )
      FROM public.booking_reviews rv
      WHERE (p_buffered_from IS NULL OR rv.created_at >= p_buffered_from)
        AND (p_buffered_to IS NULL OR rv.created_at <= p_buffered_to)
        AND (
          p_scope_staff_id IS NULL
          OR rv.staff_id = p_scope_staff_id
          OR (rv.staff_id IS NULL AND rv.booking_id = ANY(v_booking_ids))
        )
    ), '[]'::jsonb),
    'payment_splits', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', ps.id,
          'booking_id', ps.booking_id,
          'method', ps.method,
          'amount_cents', ps.amount_cents,
          'tip_cents', ps.tip_cents,
          'tip_staff_id', ps.tip_staff_id,
          'reference', ps.reference,
          'created_at', ps.created_at
        )
      )
      FROM public.payment_splits ps
      WHERE (
        (
          (p_deposit_lookback_from IS NULL OR ps.created_at >= p_deposit_lookback_from)
          AND (p_buffered_to IS NULL OR ps.created_at <= p_buffered_to)
        )
        OR ps.booking_id = ANY(v_period_booking_ids)
      )
        AND (p_scope_staff_id IS NULL OR ps.booking_id = ANY(v_booking_ids))
    ), '[]'::jsonb),
    'cash_entries', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', ce.id,
          'booking_id', ce.booking_id,
          'staff_id', ce.staff_id,
          'entry_type', ce.entry_type,
          'description', ce.description,
          'amount_cents', ce.amount_cents,
          'tip_cents', ce.tip_cents,
          'commission_cents', ce.commission_cents,
          'payment_method', ce.payment_method,
          'occurred_at', ce.occurred_at,
          'recorded_by', ce.recorded_by,
          'created_at', ce.created_at
        )
      )
      FROM public.cash_register_entries ce
      WHERE (
        (
          (p_deposit_lookback_from IS NULL OR ce.occurred_at >= p_deposit_lookback_from)
          AND (p_buffered_to IS NULL OR ce.occurred_at <= p_buffered_to)
        )
        OR (ce.booking_id IS NOT NULL AND ce.booking_id = ANY(v_period_booking_ids))
      )
        AND (
          p_scope_staff_id IS NULL
          OR ce.staff_id = p_scope_staff_id
          OR (ce.booking_id IS NOT NULL AND ce.booking_id = ANY(v_booking_ids))
        )
    ), '[]'::jsonb),
    'funnel_events', CASE
      WHEN p_scope_staff_id IS NOT NULL THEN '[]'::jsonb
      ELSE COALESCE((
        SELECT jsonb_agg(sub.row_json)
        FROM (
          SELECT jsonb_build_object(
            'id', fe.id,
            'session_id', fe.session_id,
            'event_type', fe.event_type,
            'service_slug', fe.service_slug,
            'staff_slug', fe.staff_slug,
            'created_at', fe.created_at
          ) AS row_json
          FROM public.funnel_events fe
          WHERE (p_buffered_from IS NULL OR fe.created_at >= p_buffered_from)
            AND (p_buffered_to IS NULL OR fe.created_at <= p_buffered_to)
          ORDER BY fe.created_at DESC
          LIMIT 5000
        ) sub
      ), '[]'::jsonb)
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_executive_report_bundle(uuid, timestamptz, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_executive_report_bundle(uuid, timestamptz, timestamptz, timestamptz)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 7. Índices de rendimiento en rutas calientes (PERF-07)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_bookings_start_at_desc
  ON public.bookings (start_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_created_desc
  ON public.audit_logs (entity_type, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_scheduled_notifications_created_desc
  ON public.scheduled_notifications (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_splits_created_at_desc
  ON public.payment_splits (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_booking_reviews_created_desc
  ON public.booking_reviews (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_inventory_movements_created_desc
  ON public.inventory_movements (created_at DESC);
