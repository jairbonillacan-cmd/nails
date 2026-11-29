-- ============================================================================
-- Migration 0016: Operational Upgrades, Session Packages, Web Push & Overview RPC
-- ============================================================================
-- 1) Agrega expiración automática de citas sin anticipo en salon_settings y
--    campos spei_tracking_key, result_photo_url y package_redemption_id en bookings.
-- 2) Habilita tablas service_packages y client_packages en Postgres con RLS,
--    índices cubrientes y catálogo inicial LAIKONA.
-- 3) Crea tabla push_subscriptions con RLS e índice cubriente para Web Push PWA.
-- 4) Crea función RPC get_admin_overview_bundle para consolidar /api/admin/overview
--    en un solo subrequest con ventana temporal explícita.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Columnas operativas en salon_settings y bookings
-- ----------------------------------------------------------------------------
ALTER TABLE public.salon_settings
  ADD COLUMN IF NOT EXISTS unpaid_deposit_expire_minutes integer NOT NULL DEFAULT 120
    CHECK (
      unpaid_deposit_expire_minutes = 0
      OR (unpaid_deposit_expire_minutes >= 15 AND unpaid_deposit_expire_minutes <= 2880)
    );

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS spei_tracking_key text,
  ADD COLUMN IF NOT EXISTS result_photo_url text,
  ADD COLUMN IF NOT EXISTS package_redemption_id uuid;

-- ----------------------------------------------------------------------------
-- 2. Paquetes de sesiones prepagadas (service_packages y client_packages)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  service_id uuid NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  total_sessions integer NOT NULL CHECK (total_sessions >= 1 AND total_sessions <= 100),
  price_cents integer NOT NULL CHECK (price_cents >= 0),
  valid_days integer CHECK (valid_days IS NULL OR (valid_days >= 1 AND valid_days <= 1095)),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_service_packages_service_id
  ON public.service_packages(service_id);

ALTER TABLE public.service_packages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "anon_read_active_service_packages" ON public.service_packages
  FOR SELECT TO anon
  USING (is_active = true);

CREATE POLICY "authenticated_read_service_packages" ON public.service_packages
  FOR SELECT TO authenticated
  USING (
    is_active = true
    OR (SELECT private.current_admin_role()) IS NOT NULL
  );

CREATE POLICY "admins_insert_service_packages" ON public.service_packages
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_service_packages" ON public.service_packages
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE TABLE IF NOT EXISTS public.client_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  package_id uuid NOT NULL REFERENCES public.service_packages(id) ON DELETE RESTRICT,
  package_name text NOT NULL,
  service_id uuid NOT NULL REFERENCES public.services(id) ON DELETE RESTRICT,
  total_sessions integer NOT NULL CHECK (total_sessions >= 1 AND total_sessions <= 100),
  used_sessions integer NOT NULL DEFAULT 0 CHECK (used_sessions >= 0 AND used_sessions <= total_sessions),
  purchased_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'exhausted', 'expired', 'canceled')),
  notes text NOT NULL DEFAULT '',
  redeemed_booking_ids text[] NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_client_packages_client_id
  ON public.client_packages(client_id);
CREATE INDEX IF NOT EXISTS idx_client_packages_package_id
  ON public.client_packages(package_id);
CREATE INDEX IF NOT EXISTS idx_client_packages_service_id
  ON public.client_packages(service_id);

ALTER TABLE public.client_packages ENABLE ROW LEVEL SECURITY;

CREATE POLICY "staff_read_client_packages" ON public.client_packages
  FOR SELECT TO authenticated
  USING (
    (SELECT private.current_admin_role()) IN ('owner', 'admin')
    OR (
      (SELECT private.current_admin_role()) = 'specialist'
      AND EXISTS (
        SELECT 1
        FROM public.bookings b
        WHERE b.client_id = client_packages.client_id
          AND b.staff_id = (SELECT private.current_admin_staff_id())
      )
    )
  );

CREATE POLICY "admins_insert_client_packages" ON public.client_packages
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

CREATE POLICY "admins_update_client_packages" ON public.client_packages
  FOR UPDATE TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'))
  WITH CHECK ((SELECT private.current_admin_role()) IN ('owner', 'admin'));

INSERT INTO public.service_packages (
  id,
  name,
  description,
  service_id,
  total_sessions,
  price_cents,
  valid_days,
  is_active
)
SELECT
  v.id,
  v.name,
  v.description,
  v.service_id,
  v.total_sessions,
  v.price_cents,
  v.valid_days,
  true
FROM (
  VALUES
    (
      '10000000-0000-4000-8000-000000001401'::uuid,
      'Paquete 4 sesiones Rubber',
      '4 citas de Rubber sobre uña natural con ahorro preferencial y vigencia de 6 meses.',
      '10000000-0000-4000-8000-000000000301'::uuid,
      4,
      120000,
      180
    ),
    (
      '10000000-0000-4000-8000-000000001402'::uuid,
      'Paquete 5 sesiones Gel Manos',
      '5 aplicaciones de Gel Semipermanente en manos con prioridad de agenda.',
      '10000000-0000-4000-8000-000000000305'::uuid,
      5,
      65000,
      180
    )
) AS v(id, name, description, service_id, total_sessions, price_cents, valid_days)
WHERE EXISTS (SELECT 1 FROM public.services s WHERE s.id = v.service_id)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.client_packages (
  id,
  client_id,
  package_id,
  package_name,
  service_id,
  total_sessions,
  used_sessions,
  purchased_at,
  expires_at,
  status,
  notes,
  redeemed_booking_ids
)
SELECT
  '20000000-0000-4000-8000-000000001501'::uuid,
  c.id,
  '10000000-0000-4000-8000-000000001401'::uuid,
  'Paquete 4 sesiones Rubber',
  '10000000-0000-4000-8000-000000000301'::uuid,
  4,
  1,
  now() - interval '12 days',
  now() + interval '168 days',
  'active',
  'Paquete demo activo para probar canje en línea.',
  ARRAY['demo-pkg-1']::text[]
FROM public.clients c
WHERE c.phone_e164 IN ('+522223410101', '+522224123987')
  AND EXISTS (
    SELECT 1 FROM public.service_packages sp
    WHERE sp.id = '10000000-0000-4000-8000-000000001401'::uuid
  )
ORDER BY c.created_at
LIMIT 1
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 3. Suscripciones Web Push PWA (push_subscriptions)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_email text NOT NULL,
  admin_role text NOT NULL CHECK (admin_role IN ('owner', 'admin', 'specialist')),
  staff_member_id uuid REFERENCES public.staff_members(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_notified_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_staff_member_id
  ON public.push_subscriptions(staff_member_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "owner_read_push_subscriptions" ON public.push_subscriptions
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) = 'owner');

-- ----------------------------------------------------------------------------
-- 4. RPC único para cargar /api/admin/overview en un subrequest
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
      'settings', (SELECT to_jsonb(s) FROM public.salon_settings s WHERE s.id = 'default' LIMIT 1),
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
      WHERE v_is_admin OR rv.staff_id = p_staff_id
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
      WHERE (v_is_admin OR ce.staff_id = p_staff_id)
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
