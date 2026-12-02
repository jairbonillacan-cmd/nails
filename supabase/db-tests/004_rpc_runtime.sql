BEGIN;

DO $$
DECLARE
  first_row record;
  second_row record;
BEGIN
  SELECT * INTO first_row FROM public.increment_whatsapp_usage('2031-01', 10, 7);
  IF first_row.sent_count <> 7 OR first_row.warned_80_at IS NOT NULL THEN
    RAISE EXCEPTION 'increment_whatsapp_usage: primer conteo incorrecto (%)', first_row.sent_count;
  END IF;

  SELECT * INTO second_row FROM public.increment_whatsapp_usage('2031-01', 10, 3);
  IF second_row.sent_count <> 10 THEN
    RAISE EXCEPTION 'increment_whatsapp_usage debe acumular en el mismo mes, quedó en %', second_row.sent_count;
  END IF;
  IF second_row.warned_80_at IS NULL OR second_row.warned_100_at IS NULL THEN
    RAISE EXCEPTION 'increment_whatsapp_usage debe marcar avisos de 80%% y 100%% de la cuota';
  END IF;

  BEGIN
    PERFORM public.increment_whatsapp_usage('enero', 10, 1);
    RAISE EXCEPTION 'increment_whatsapp_usage aceptó un month_key inválido';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END $$;

DO $$
BEGIN
  IF public.purge_expired_slot_holds() < 0 THEN
    RAISE EXCEPTION 'purge_expired_slot_holds debe devolver un conteo';
  END IF;
END $$;

DO $$
DECLARE
  v_pub jsonb;
  v_avail jsonb;
  v_portal_found jsonb;
  v_portal_missing jsonb;
  v_manage_found jsonb;
  v_manage_missing jsonb;
  v_admin_owner jsonb;
  v_admin_spec jsonb;
  v_admin_spec_null jsonb;
  v_range jsonb;
  v_report jsonb;
BEGIN
  UPDATE public.salon_settings
  SET owner_pin_hash = 'scrypt-hash-secret',
      owner_pin_enabled = true,
      no_show_deposit_threshold = 3
  WHERE id = 'default';

  INSERT INTO public.clients (id, full_name, phone_e164)
  VALUES ('eeeeeeee-0000-4000-8000-000000000011', 'Clienta RPC Runtime', '+522229990011');

  INSERT INTO public.bookings (
    id, booking_code, manage_token, service_id, staff_id, client_id,
    start_at, end_at, occupied_start_at, occupied_end_at, occupied_range,
    total_duration_minutes, total_price_cents, status
  ) VALUES
    (
      'ffffffff-0000-4000-8000-000000000011',
      'RPC-OLD1',
      'rpc-runtime-token-old-001',
      '10000000-0000-4000-8000-000000000301',
      '10000000-0000-4000-8000-000000000101',
      'eeeeeeee-0000-4000-8000-000000000011',
      '2026-06-10 16:00+00', '2026-06-10 17:00+00',
      '2026-06-10 16:00+00', '2026-06-10 17:00+00',
      tstzrange('2026-06-10 16:00+00', '2026-06-10 17:00+00', '[)'),
      60, 45000, 'completed'
    ),
    (
      'ffffffff-0000-4000-8000-000000000012',
      'RPC-NEW1',
      'rpc-runtime-token-new-002',
      '10000000-0000-4000-8000-000000000301',
      '10000000-0000-4000-8000-000000000101',
      'eeeeeeee-0000-4000-8000-000000000011',
      '2030-03-10 16:00+00', '2030-03-10 17:00+00',
      '2030-03-10 16:00+00', '2030-03-10 17:00+00',
      tstzrange('2030-03-10 16:00+00', '2030-03-10 17:00+00', '[)'),
      60, 45000, 'confirmed'
    );

  INSERT INTO public.booking_reviews (id, booking_id, client_id, staff_id, rating, comment)
  VALUES (
    'ffffffff-0000-4000-8000-000000000021',
    'ffffffff-0000-4000-8000-000000000011',
    'eeeeeeee-0000-4000-8000-000000000011',
    NULL,
    5,
    'Reseña asociada por cita'
  );

  INSERT INTO public.clients (id, full_name, phone_e164)
  VALUES ('eeeeeeee-0000-4000-8000-000000000012', 'Clienta Solo Paquete', '+522229990012');

  INSERT INTO public.client_packages (
    id, client_id, package_id, package_name, service_id, total_sessions
  ) VALUES (
    'ffffffff-0000-4000-8000-000000000031',
    'eeeeeeee-0000-4000-8000-000000000012',
    '10000000-0000-4000-8000-000000001401',
    'Paquete 4 sesiones Rubber',
    '10000000-0000-4000-8000-000000000301',
    4
  );

  DECLARE
    v_constraint text;
  BEGIN
    DELETE FROM public.clients WHERE id = 'eeeeeeee-0000-4000-8000-000000000012';
    RAISE EXCEPTION 'Borrar clienta con client_packages debe fallar por FK RESTRICT';
  EXCEPTION WHEN restrict_violation OR foreign_key_violation THEN
    GET STACKED DIAGNOSTICS v_constraint = CONSTRAINT_NAME;
    IF v_constraint <> 'client_packages_client_id_fkey' THEN
      RAISE EXCEPTION 'Constraint inesperado al borrar clienta con paquete: %', v_constraint;
    END IF;
  END;

  v_pub := public.get_public_bootstrap_bundle();
  IF (v_pub->'settings' ? 'owner_pin_hash') THEN
    RAISE EXCEPTION 'get_public_bootstrap_bundle no debe exponer owner_pin_hash';
  END IF;
  IF jsonb_typeof(v_pub->'schedules') IS DISTINCT FROM 'array'
     OR jsonb_typeof(v_pub->'rules') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'get_public_bootstrap_bundle debe incluir schedules y rules para el horario público';
  END IF;

  v_avail := public.get_availability_context_bundle(
    '10000000-0000-4000-8000-000000000301',
    ARRAY[]::uuid[],
    now(),
    '2030-03-01 00:00+00'::timestamptz,
    '2030-03-31 23:59+00'::timestamptz
  );
  IF (v_avail->'settings' ? 'owner_pin_hash') THEN
    RAISE EXCEPTION 'get_availability_context_bundle no debe exponer owner_pin_hash';
  END IF;

  v_portal_found := public.get_client_portal_bundle(ARRAY['+522229990011', '+5212229990011']);
  v_portal_missing := public.get_client_portal_bundle(ARRAY['+520000000000']);
  IF coalesce((v_portal_found->>'found')::boolean, false) IS NOT TRUE
     OR coalesce((v_portal_missing->>'found')::boolean, true) IS NOT FALSE
     OR NOT (v_portal_found ? 'touch_up_days') THEN
    RAISE EXCEPTION 'get_client_portal_bundle devolvió payload inesperado';
  END IF;

  v_manage_found := public.get_manage_booking_bundle('rpc-runtime-token-new-002');
  v_manage_missing := public.get_manage_booking_bundle('token-inexistente');
  IF coalesce((v_manage_found->>'found')::boolean, false) IS NOT TRUE
     OR coalesce((v_manage_missing->>'found')::boolean, true) IS NOT FALSE
     OR (v_manage_found->'settings' ? 'owner_pin_hash') THEN
    RAISE EXCEPTION 'get_manage_booking_bundle devolvió payload inesperado';
  END IF;

  v_admin_owner := public.get_admin_overview_bundle(
    'owner', NULL, '2026-01-01 00:00+00'::timestamptz, '2026-01-01 00:00+00'::timestamptz, '2026-11'
  );
  v_admin_spec := public.get_admin_overview_bundle(
    'specialist', '10000000-0000-4000-8000-000000000101', '2026-01-01 00:00+00'::timestamptz, '2026-01-01 00:00+00'::timestamptz, '2026-11'
  );
  v_admin_spec_null := public.get_admin_overview_bundle(
    'specialist', NULL, '2026-01-01 00:00+00'::timestamptz, '2026-01-01 00:00+00'::timestamptz, '2026-11'
  );
  IF jsonb_array_length(v_admin_owner->'services') < 1
     OR jsonb_array_length(v_admin_spec->'reviews') < 1
     OR (v_admin_spec_null->'settings' ? 'owner_pin_hash') THEN
    RAISE EXCEPTION 'get_admin_overview_bundle falló comprobación owner/specialist';
  END IF;

  v_range := public.get_admin_bookings_range_bundle(
    'owner', NULL, NULL, '2030-03-01', '2030-03-31', true
  );
  IF NOT (v_range ? 'staff_services') OR jsonb_array_length(v_range->'bookings') < 1 THEN
    RAISE EXCEPTION 'get_admin_bookings_range_bundle debe devolver bookings y staff_services';
  END IF;

  v_report := public.get_executive_report_bundle(
    '10000000-0000-4000-8000-000000000101',
    '2030-03-01 00:00+00'::timestamptz,
    '2030-03-31 23:59+00'::timestamptz,
    '2030-01-01 00:00+00'::timestamptz
  );
  IF jsonb_array_length(v_report->'bookings') < 2 THEN
    RAISE EXCEPTION 'get_executive_report_bundle debe conservar historial previo para retención (% citas)', jsonb_array_length(v_report->'bookings');
  END IF;
END $$;

ROLLBACK;
