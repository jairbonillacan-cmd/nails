BEGIN;

DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(c.relname, ', ' ORDER BY c.relname) INTO offenders
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity;
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'Tablas públicas sin RLS: %', offenders;
  END IF;
END $$;

DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(n.nspname || '.' || p.proname, ', ' ORDER BY p.proname) INTO offenders
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('public', 'private')
    AND p.prosecdef
    AND NOT EXISTS (
      SELECT 1 FROM unnest(coalesce(p.proconfig, ARRAY[]::text[])) cfg
      WHERE cfg LIKE 'search_path=%'
    );
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'Funciones SECURITY DEFINER sin search_path fijo: %', offenders;
  END IF;
END $$;

DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(DISTINCT p.proname || ' (' || r.rolname || ')', ', ') INTO offenders
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rolname)
  WHERE n.nspname = 'public'
    AND p.prosecdef
    AND has_function_privilege(r.rolname, p.oid, 'EXECUTE');
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'Funciones SECURITY DEFINER invocables por roles cliente vía /rest/v1/rpc: %', offenders;
  END IF;
END $$;

DO $$
DECLARE
  offenders text;
BEGIN
  SELECT string_agg(DISTINCT p.proname, ', ') INTO offenders
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private'
    AND has_function_privilege('anon', p.oid, 'EXECUTE');
  IF offenders IS NOT NULL THEN
    RAISE EXCEPTION 'Funciones private.* invocables por anon: %', offenders;
  END IF;
  IF has_schema_privilege('anon', 'private', 'USAGE') THEN
    RAISE EXCEPTION 'anon no debe tener USAGE sobre el esquema private';
  END IF;
END $$;

DO $$
BEGIN
  IF has_column_privilege('authenticated', 'public.salon_settings', 'owner_pin_hash', 'SELECT')
     OR has_column_privilege('anon', 'public.salon_settings', 'owner_pin_hash', 'SELECT') THEN
    RAISE EXCEPTION 'salon_settings.owner_pin_hash no debe ser legible por anon/authenticated';
  END IF;
  IF has_column_privilege('authenticated', 'public.staff_members', 'commission_percent', 'SELECT')
     OR has_column_privilege('authenticated', 'public.staff_members', 'notification_email', 'SELECT') THEN
    RAISE EXCEPTION 'commission_percent y notification_email no deben ser legibles por authenticated vía PostgREST';
  END IF;
  IF has_column_privilege('authenticated', 'public.calendar_connections', 'access_token_encrypted', 'SELECT')
     OR has_column_privilege('authenticated', 'public.calendar_connections', 'refresh_token_encrypted', 'SELECT') THEN
    RAISE EXCEPTION 'Tokens OAuth de calendar_connections no deben ser legibles por authenticated';
  END IF;
  IF has_table_privilege('authenticated', 'public.bookings', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.cash_register_entries', 'INSERT')
     OR has_table_privilege('authenticated', 'public.clients', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.client_otp_challenges', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated no debe tener DML directo en tablas operativas ni lectura en client_otp_challenges';
  END IF;
END $$;

DO $$
DECLARE
  missing text;
BEGIN
  SELECT string_agg(expected.name, ', ') INTO missing
  FROM (VALUES
    ('bookings', 'no_overlapping_active_bookings'),
    ('slot_holds', 'no_overlapping_slot_holds')
  ) AS expected(tbl, name)
  WHERE NOT EXISTS (
    SELECT 1 FROM pg_constraint k
    JOIN pg_class c ON c.oid = k.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = expected.tbl
      AND k.conname = expected.name AND k.contype = 'x'
  );
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Faltan restricciones EXCLUDE anti-colisión: %', missing;
  END IF;
END $$;

DO $$
DECLARE
  dupes text;
BEGIN
  SELECT string_agg(format('%s/%s/%s', tablename, cmd, role), ', ') INTO dupes
  FROM (
    SELECT tablename, cmd, role
    FROM (
      SELECT tablename, cmd, unnest(roles) AS role
      FROM pg_policies
      WHERE schemaname = 'public' AND permissive = 'PERMISSIVE'
    ) x
    GROUP BY tablename, cmd, role
    HAVING count(*) > 1
  ) d;
  IF dupes IS NOT NULL THEN
    RAISE EXCEPTION 'Políticas permisivas duplicadas (tabla/cmd/rol): %', dupes;
  END IF;
END $$;

DO $$
BEGIN
  INSERT INTO public.funnel_events (session_id, event_type)
  VALUES
    ('fnl-db-test', 'service_selected'),
    ('fnl-db-test', 'staff_selected'),
    ('fnl-db-test', 'slot_conflict'),
    ('fnl-db-test', 'hold_expired');
  BEGIN
    INSERT INTO public.funnel_events (session_id, event_type)
    VALUES ('fnl-db-test', 'not_a_stage');
    RAISE EXCEPTION 'funnel_events aceptó una etapa desconocida';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

DO $$
DECLARE
  redundant text;
  has_rescue_idx boolean;
  legacy_gallery int;
BEGIN
  SELECT string_agg(indexname, ', ') INTO redundant
  FROM pg_indexes
  WHERE schemaname = 'public'
    AND indexname IN (
      'idx_cash_register_entries_staff_id',
      'idx_funnel_events_created_at_desc',
      'idx_waitlist_notified_expiry',
      'idx_coupon_redemptions_coupon_status'
    );
  IF redundant IS NOT NULL THEN
    RAISE EXCEPTION 'Índices redundantes aún presentes tras 0030: %', redundant;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public' AND indexname = 'idx_bookings_unpaid_web_rescue'
  ) INTO has_rescue_idx;
  IF NOT has_rescue_idx THEN
    RAISE EXCEPTION 'Falta índice parcial idx_bookings_unpaid_web_rescue';
  END IF;

  SELECT count(*) INTO legacy_gallery
  FROM public.gallery_items
  WHERE image_url LIKE '/landing/sets/%';
  IF legacy_gallery > 0 THEN
    RAISE EXCEPTION 'Quedan % filas en gallery_items con ruta legacy /landing/sets/', legacy_gallery;
  END IF;
END $$;

DO $$
BEGIN
  INSERT INTO public.audit_logs (
    actor_id,
    actor_email,
    actor_role,
    action,
    entity_type,
    entity_id,
    metadata
  ) VALUES (
    'system-ops',
    'ops@laikona.internal',
    'owner',
    'ops_alert_failed',
    'ops_alert',
    'cron:reminders',
    '{"httpStatus":500}'::jsonb
  );
END $$;

ROLLBACK;
