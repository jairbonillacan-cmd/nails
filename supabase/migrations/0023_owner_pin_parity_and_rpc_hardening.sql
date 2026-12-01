-- ============================================================================
-- Migration 0023: Owner PIN Parity, Package FK Guard & RPC Hardening
-- ============================================================================
-- 1) Persiste owner_pin_hash, owner_pin_enabled y no_show_deposit_threshold
--    en public.salon_settings (paridad completa con src/lib/repositories/db.ts).
-- 2) Cambia client_packages.client_id FK a ON DELETE RESTRICT para impedir
--    borrado en cascada de paquetes prepagados al eliminar clientas.
-- 3) Retira owner_pin_hash de los RPCs públicos, expone touch_up_days en el
--    portal de clientas, alinea el scope de specialist en overview/reportes
--    e incluye staff_services en get_admin_bookings_range_bundle.
-- ============================================================================

ALTER TABLE public.salon_settings
  ADD COLUMN IF NOT EXISTS owner_pin_hash text,
  ADD COLUMN IF NOT EXISTS owner_pin_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS no_show_deposit_threshold integer NOT NULL DEFAULT 2
    CHECK (no_show_deposit_threshold BETWEEN 0 AND 20);

ALTER TABLE public.client_packages
  DROP CONSTRAINT IF EXISTS client_packages_client_id_fkey;

ALTER TABLE public.client_packages
  ADD CONSTRAINT client_packages_client_id_fkey
    FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION public.get_public_bootstrap_bundle()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'settings', (
      SELECT to_jsonb(s) - 'owner_pin_hash'
      FROM public.salon_settings s
      WHERE s.id = 'default'
      LIMIT 1
    ),
    'categories', COALESCE((
      SELECT jsonb_agg(to_jsonb(c) ORDER BY c.display_order)
      FROM public.service_categories c
    ), '[]'::jsonb),
    'services', COALESCE((
      SELECT jsonb_agg(to_jsonb(srv) ORDER BY srv.display_order)
      FROM public.services srv
      WHERE srv.is_active = true
    ), '[]'::jsonb),
    'addons', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) ORDER BY a.display_order)
      FROM public.service_addons a
      WHERE a.is_active = true
    ), '[]'::jsonb),
    'staff', COALESCE((
      SELECT jsonb_agg(to_jsonb(st) ORDER BY st.display_order)
      FROM public.staff_members st
      WHERE st.is_active = true
    ), '[]'::jsonb),
    'staff_services', COALESCE((
      SELECT jsonb_agg(to_jsonb(ss))
      FROM public.staff_services ss
    ), '[]'::jsonb),
    'gallery', COALESCE((
      SELECT jsonb_agg(to_jsonb(g) ORDER BY g.display_order)
      FROM public.gallery_items g
    ), '[]'::jsonb),
    'reviews_summary', (
      SELECT jsonb_build_object(
        'count', COUNT(*)::integer,
        'average', CASE
          WHEN COUNT(*) > 0 THEN ROUND(AVG(rv.rating)::numeric, 1)::double precision
          ELSE 5.0
        END
      )
      FROM public.booking_reviews rv
    ),
    'completed_reviews', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'review', to_jsonb(rv),
          'service_id', b.service_id,
          'extra_service_ids', COALESCE(to_jsonb(b.extra_service_ids), '[]'::jsonb),
          'client_full_name', cl.full_name
        )
        ORDER BY rv.created_at DESC
      )
      FROM public.booking_reviews rv
      INNER JOIN public.bookings b
        ON b.id = rv.booking_id
        AND b.status = 'completed'
      LEFT JOIN public.clients cl
        ON cl.id = COALESCE(rv.client_id, b.client_id)
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_bootstrap_bundle()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_bootstrap_bundle()
  TO service_role;

CREATE OR REPLACE FUNCTION public.get_availability_context_bundle(
  p_service_id uuid,
  p_extra_service_ids uuid[],
  p_now timestamptz,
  p_busy_from timestamptz,
  p_busy_to timestamptz
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_extra_ids uuid[] := COALESCE(p_extra_service_ids, ARRAY[]::uuid[]);
  v_offer_service_ids uuid[];
  v_waitlist_offers jsonb;
BEGIN
  SELECT
    COALESCE(jsonb_agg(to_jsonb(we)), '[]'::jsonb),
    COALESCE(array_agg(DISTINCT we.service_id), ARRAY[]::uuid[])
  INTO v_waitlist_offers, v_offer_service_ids
  FROM public.waitlist_entries we
  WHERE we.status = 'notified'
    AND we.priority_offer_expires_at > p_now;

  RETURN jsonb_build_object(
    'settings', (
      SELECT to_jsonb(s) - 'owner_pin_hash'
      FROM public.salon_settings s
      WHERE s.id = 'default'
      LIMIT 1
    ),
    'service', (
      SELECT to_jsonb(srv)
      FROM public.services srv
      WHERE srv.id = p_service_id
      LIMIT 1
    ),
    'extra_services', CASE
      WHEN COALESCE(array_length(v_extra_ids, 1), 0) = 0 THEN '[]'::jsonb
      ELSE COALESCE((
        SELECT jsonb_agg(to_jsonb(es))
        FROM public.services es
        WHERE es.id = ANY(v_extra_ids)
          AND es.is_active = true
      ), '[]'::jsonb)
    END,
    'addons', COALESCE((
      SELECT jsonb_agg(to_jsonb(a))
      FROM public.service_addons a
      WHERE a.is_active = true
    ), '[]'::jsonb),
    'staff', COALESCE((
      SELECT jsonb_agg(to_jsonb(st))
      FROM public.staff_members st
      WHERE st.is_active = true
    ), '[]'::jsonb),
    'staff_services', COALESCE((
      SELECT jsonb_agg(to_jsonb(ss))
      FROM public.staff_services ss
    ), '[]'::jsonb),
    'schedules', COALESCE((
      SELECT jsonb_agg(to_jsonb(sc))
      FROM public.availability_schedules sc
    ), '[]'::jsonb),
    'rules', COALESCE((
      SELECT jsonb_agg(to_jsonb(rl))
      FROM public.availability_rules rl
    ), '[]'::jsonb),
    'public_overrides', COALESCE((
      SELECT jsonb_agg(to_jsonb(ov))
      FROM public.public_busy_overrides ov
    ), '[]'::jsonb),
    'recurring_blocks', COALESCE((
      SELECT jsonb_agg(to_jsonb(rb))
      FROM public.recurring_blocks rb
      WHERE rb.is_active = true
    ), '[]'::jsonb),
    'busy_intervals', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'source_kind', pbi.source_kind,
          'source_id', pbi.source_id,
          'staff_id', pbi.staff_id,
          'occupied_range', pbi.occupied_range::text,
          'updated_at', pbi.updated_at
        )
      )
      FROM public.public_busy_intervals pbi
      WHERE p_busy_from IS NULL
         OR p_busy_to IS NULL
         OR pbi.occupied_range && tstzrange(p_busy_from, p_busy_to, '[]')
    ), '[]'::jsonb),
    'slot_holds', COALESCE((
      SELECT jsonb_agg(to_jsonb(sh))
      FROM public.slot_holds sh
      WHERE sh.expires_at > p_now
    ), '[]'::jsonb),
    'calendar_connections', COALESCE((
      SELECT jsonb_agg(
        to_jsonb(cc) || jsonb_build_object(
          'access_token_encrypted', '',
          'refresh_token_encrypted', ''
        )
      )
      FROM public.calendar_connections cc
      WHERE cc.is_connected = true
    ), '[]'::jsonb),
    'waitlist_offers', v_waitlist_offers,
    'offer_services', CASE
      WHEN COALESCE(array_length(v_offer_service_ids, 1), 0) = 0 THEN '[]'::jsonb
      ELSE COALESCE((
        SELECT jsonb_agg(to_jsonb(osrv))
        FROM public.services osrv
        WHERE osrv.id = ANY(v_offer_service_ids)
      ), '[]'::jsonb)
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_availability_context_bundle(uuid, uuid[], timestamptz, timestamptz, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_availability_context_bundle(uuid, uuid[], timestamptz, timestamptz, timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.get_manage_booking_bundle(
  p_token text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking public.bookings%ROWTYPE;
  v_program public.loyalty_programs%ROWTYPE;
BEGIN
  SELECT b.*
  INTO v_booking
  FROM public.bookings b
  WHERE b.manage_token = p_token
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT lp.*
  INTO v_program
  FROM public.loyalty_programs lp
  WHERE lp.is_active = true
  LIMIT 1;

  RETURN jsonb_build_object(
    'found', true,
    'booking', to_jsonb(v_booking),
    'booking_addons', COALESCE((
      SELECT jsonb_agg(to_jsonb(ba))
      FROM public.booking_addons ba
      WHERE ba.booking_id = v_booking.id
    ), '[]'::jsonb),
    'service', (
      SELECT to_jsonb(srv)
      FROM public.services srv
      WHERE srv.id = v_booking.service_id
      LIMIT 1
    ),
    'extra_services', CASE
      WHEN COALESCE(array_length(v_booking.extra_service_ids, 1), 0) = 0 THEN '[]'::jsonb
      ELSE COALESCE((
        SELECT jsonb_agg(to_jsonb(esrv))
        FROM public.services esrv
        WHERE esrv.id = ANY(v_booking.extra_service_ids)
      ), '[]'::jsonb)
    END,
    'staff', (
      SELECT to_jsonb(st)
      FROM public.staff_members st
      WHERE st.id = v_booking.staff_id
      LIMIT 1
    ),
    'staff_services', COALESCE((
      SELECT jsonb_agg(to_jsonb(ss))
      FROM public.staff_services ss
      WHERE ss.staff_id = v_booking.staff_id
    ), '[]'::jsonb),
    'client', (
      SELECT to_jsonb(cl)
      FROM public.clients cl
      WHERE cl.id = v_booking.client_id
      LIMIT 1
    ),
    'review', (
      SELECT to_jsonb(rv)
      FROM public.booking_reviews rv
      WHERE rv.booking_id = v_booking.id
      LIMIT 1
    ),
    'settings', (
      SELECT to_jsonb(s) - 'owner_pin_hash'
      FROM public.salon_settings s
      WHERE s.id = 'default'
      LIMIT 1
    ),
    'loyalty_program', CASE
      WHEN v_program.id IS NOT NULL THEN to_jsonb(v_program)
      ELSE NULL
    END,
    'loyalty_stamps', CASE
      WHEN v_program.id IS NULL THEN '[]'::jsonb
      ELSE COALESCE((
        SELECT jsonb_agg(to_jsonb(ls))
        FROM public.loyalty_stamps ls
        WHERE ls.client_id = v_booking.client_id
      ), '[]'::jsonb)
    END,
    'reward_service_name', CASE
      WHEN v_program.id IS NOT NULL AND v_program.reward_service_id IS NOT NULL THEN (
        SELECT rs.name
        FROM public.services rs
        WHERE rs.id = v_program.reward_service_id
        LIMIT 1
      )
      ELSE NULL
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_manage_booking_bundle(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_manage_booking_bundle(text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.get_client_portal_bundle(
  p_phone_variants text[]
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_variants text[] := COALESCE(p_phone_variants, ARRAY[]::text[]);
  v_client public.clients%ROWTYPE;
  v_bookings jsonb;
  v_booking_ids uuid[];
  v_program public.loyalty_programs%ROWTYPE;
BEGIN
  IF COALESCE(array_length(v_variants, 1), 0) = 0 THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT c.*
  INTO v_client
  FROM public.clients c
  WHERE c.phone_e164 = ANY(v_variants)
  ORDER BY (c.phone_e164 = v_variants[1]) DESC, c.created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT
    COALESCE(jsonb_agg(to_jsonb(b) ORDER BY b.start_at DESC), '[]'::jsonb),
    COALESCE(array_agg(b.id), ARRAY[]::uuid[])
  INTO v_bookings, v_booking_ids
  FROM public.bookings b
  WHERE b.client_id = v_client.id;

  SELECT lp.*
  INTO v_program
  FROM public.loyalty_programs lp
  WHERE lp.is_active = true
  LIMIT 1;

  RETURN jsonb_build_object(
    'found', true,
    'client', to_jsonb(v_client),
    'timezone', COALESCE((
      SELECT NULLIF(s.timezone, '')
      FROM public.salon_settings s
      WHERE s.id = 'default'
      LIMIT 1
    ), 'America/Mexico_City'),
    'touch_up_days', (
      SELECT CASE
        WHEN (s.landing_content->>'touchUpDays') ~ '^\d+$'
          THEN (s.landing_content->>'touchUpDays')::integer
        ELSE NULL
      END
      FROM public.salon_settings s
      WHERE s.id = 'default'
      LIMIT 1
    ),
    'bookings', v_bookings,
    'booking_addons', CASE
      WHEN COALESCE(array_length(v_booking_ids, 1), 0) = 0 THEN '[]'::jsonb
      ELSE COALESCE((
        SELECT jsonb_agg(to_jsonb(ba))
        FROM public.booking_addons ba
        WHERE ba.booking_id = ANY(v_booking_ids)
      ), '[]'::jsonb)
    END,
    'services', COALESCE((
      SELECT jsonb_agg(to_jsonb(srv))
      FROM public.services srv
    ), '[]'::jsonb),
    'staff', COALESCE((
      SELECT jsonb_agg(to_jsonb(st))
      FROM public.staff_members st
    ), '[]'::jsonb),
    'client_packages', COALESCE((
      SELECT jsonb_agg(to_jsonb(cp) ORDER BY cp.purchased_at DESC)
      FROM public.client_packages cp
      WHERE cp.client_id = v_client.id
    ), '[]'::jsonb),
    'loyalty_program', CASE
      WHEN v_program.id IS NOT NULL THEN to_jsonb(v_program)
      ELSE NULL
    END,
    'loyalty_stamps', CASE
      WHEN v_program.id IS NULL THEN '[]'::jsonb
      ELSE COALESCE((
        SELECT jsonb_agg(to_jsonb(ls))
        FROM public.loyalty_stamps ls
        WHERE ls.client_id = v_client.id
      ), '[]'::jsonb)
    END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_client_portal_bundle(text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_client_portal_bundle(text[])
  TO service_role;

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
      WHEN v_is_admin THEN COALESCE((SELECT jsonb_agg(to_jsonb(wl)) FROM public.waitlist_entries wl), '[]'::jsonb)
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
      WHERE v_is_admin OR ps.booking_id = ANY(v_booking_ids)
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
BEGIN
  SELECT
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', b.id,
        'booking_code', b.booking_code,
        'service_id', b.service_id,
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
    COALESCE(array_agg(b.id), ARRAY[]::uuid[])
  INTO v_bookings, v_booking_ids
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
      WHERE (p_deposit_lookback_from IS NULL OR ps.created_at >= p_deposit_lookback_from)
        AND (p_buffered_to IS NULL OR ps.created_at <= p_buffered_to)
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
      WHERE (p_deposit_lookback_from IS NULL OR ce.occurred_at >= p_deposit_lookback_from)
        AND (p_buffered_to IS NULL OR ce.occurred_at <= p_buffered_to)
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
