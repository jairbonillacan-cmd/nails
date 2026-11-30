-- ============================================================================
-- Migration 0017: Public Bootstrap & Availability Context RPCs + Indexes
-- ============================================================================
-- 1) Agrega índices cubrientes/GiST para consultas de intervalos ocupados,
--    bloqueos temporales de slots y ofertas de lista de espera.
-- 2) Crea get_public_bootstrap_bundle() para consolidar landing, /reservar,
--    /links y reseñas públicas en 1 solo subrequest a Postgres.
-- 3) Crea get_availability_context_bundle(...) para consolidar la carga de
--    disponibilidad en 1 solo subrequest a Postgres.
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_public_busy_intervals_occupied_gist
  ON public.public_busy_intervals USING gist (occupied_range);

CREATE INDEX IF NOT EXISTS idx_slot_holds_expires_at
  ON public.slot_holds (expires_at);

CREATE INDEX IF NOT EXISTS idx_waitlist_notified_offer_expires
  ON public.waitlist_entries (priority_offer_expires_at)
  WHERE status = 'notified';

CREATE OR REPLACE FUNCTION public.get_public_bootstrap_bundle()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'settings', (
      SELECT to_jsonb(s)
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
      SELECT to_jsonb(s)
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
