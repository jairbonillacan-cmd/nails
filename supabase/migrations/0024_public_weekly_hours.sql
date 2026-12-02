-- ============================================================================
-- Migration 0024: Public Weekly Hours from Horarios
-- ============================================================================
-- get_public_bootstrap_bundle() incluye los horarios por defecto de cada
-- profesional activa ('schedules' y 'rules') para que la página pública
-- muestre turnos y horario del salón calculados desde /admin/disponibilidad
-- en lugar de textos escritos a mano.
-- ============================================================================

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
    'schedules', COALESCE((
      SELECT jsonb_agg(to_jsonb(sch))
      FROM public.availability_schedules sch
      INNER JOIN public.staff_members st
        ON st.id = sch.staff_id
        AND st.is_active = true
      WHERE sch.is_default = true
    ), '[]'::jsonb),
    'rules', COALESCE((
      SELECT jsonb_agg(to_jsonb(r))
      FROM public.availability_rules r
      INNER JOIN public.availability_schedules sch
        ON sch.id = r.schedule_id
        AND sch.is_default = true
      INNER JOIN public.staff_members st
        ON st.id = sch.staff_id
        AND st.is_active = true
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
