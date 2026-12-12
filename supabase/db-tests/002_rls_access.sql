BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'owner.dbtest@example.test'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'paty.dbtest@example.test'),
  ('aaaaaaaa-0000-4000-8000-000000000003', 'outsider.dbtest@example.test');

INSERT INTO public.admin_users (id, auth_user_id, email, full_name, role, staff_member_id) VALUES
  ('bbbbbbbb-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
   'owner.dbtest@example.test', 'Owner DB Test', 'owner', '10000000-0000-4000-8000-000000000101'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000002',
   'paty.dbtest@example.test', 'Paty DB Test', 'specialist', '10000000-0000-4000-8000-000000000102');

INSERT INTO public.clients (id, full_name, phone_e164) VALUES
  ('cccccccc-0000-4000-8000-000000000001', 'Clienta Karla', '+520000000001'),
  ('cccccccc-0000-4000-8000-000000000002', 'Clienta Paty', '+520000000002');

INSERT INTO public.bookings (
  id, booking_code, manage_token, service_id, staff_id, client_id,
  start_at, end_at, occupied_start_at, occupied_end_at, occupied_range,
  total_duration_minutes, total_price_cents, status
) VALUES
  ('dddddddd-0000-4000-8000-000000000001', 'DBT-KARLA', 'dbtest-token-karla',
   '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000101',
   'cccccccc-0000-4000-8000-000000000001',
   '2030-01-10 16:00+00', '2030-01-10 17:00+00', '2030-01-10 16:00+00', '2030-01-10 17:15+00',
   tstzrange('2030-01-10 16:00+00', '2030-01-10 17:15+00', '[)'), 60, 45000, 'confirmed'),
  ('dddddddd-0000-4000-8000-000000000002', 'DBT-PATY', 'dbtest-token-paty',
   '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000102',
   'cccccccc-0000-4000-8000-000000000002',
   '2030-01-10 16:00+00', '2030-01-10 17:00+00', '2030-01-10 16:00+00', '2030-01-10 17:15+00',
   tstzrange('2030-01-10 16:00+00', '2030-01-10 17:15+00', '[)'), 60, 45000, 'confirmed');

INSERT INTO public.date_overrides (staff_id, override_date, reason)
VALUES ('10000000-0000-4000-8000-000000000101', '2030-01-11', 'Motivo privado');

INSERT INTO public.services (id, name, slug, duration_minutes, price_cents, is_active, is_private)
VALUES ('10000000-0000-4000-8000-000000000399', 'Servicio VIP Secreto', 'vip-secreto-dbtest', 60, 99000, true, true);

INSERT INTO public.whatsapp_threads (id, phone_e164, client_id, assigned_staff_id)
VALUES ('eeeeeeee-0000-4000-8000-000000000001', '+520000000002', 'cccccccc-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000102');

INSERT INTO public.whatsapp_messages (thread_id, phone_e164, client_id, direction, sender_kind, body_text, delivery_status)
VALUES ('eeeeeeee-0000-4000-8000-000000000001', '+520000000002', 'cccccccc-0000-4000-8000-000000000002', 'inbound', 'client', 'Mensaje confidencial', 'received');

SET LOCAL ROLE anon;

DO $$
DECLARE
  public_tables text[] := ARRAY[
    'availability_rules', 'availability_schedules', 'gallery_items', 'loyalty_programs',
    'public_busy_intervals', 'service_addons', 'service_categories', 'service_packages',
    'services', 'staff_services'
  ];
  t text;
  n bigint;
  leaks text[] := ARRAY[]::text[];
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
    WHERE ns.nspname = 'public' AND c.relkind = 'r' ORDER BY c.relname
  LOOP
    BEGIN
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
    EXCEPTION WHEN insufficient_privilege THEN
      n := 0;
    END;
    IF n > 0 AND NOT (t = ANY (public_tables)) THEN
      leaks := leaks || format('%s=%s', t, n);
    END IF;
  END LOOP;
  IF cardinality(leaks) > 0 THEN
    RAISE EXCEPTION 'anon puede leer filas de tablas privadas: %', array_to_string(leaks, ', ');
  END IF;
  IF (SELECT count(*) FROM public.services) = 0 THEN
    RAISE EXCEPTION 'anon debe poder leer el catálogo público de servicios';
  END IF;
  IF EXISTS (SELECT 1 FROM public.services WHERE slug = 'vip-secreto-dbtest') THEN
    RAISE EXCEPTION 'anon no debe poder leer servicios con is_private = true';
  END IF;
END $$;

DO $$
BEGIN
  BEGIN
    INSERT INTO public.clients (full_name, phone_e164) VALUES ('Intrusa', '+520000000099');
    RAISE EXCEPTION 'anon no debe poder insertar en clients';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.services SET price_cents = 0;
    IF FOUND THEN
      RAISE EXCEPTION 'anon no debe poder modificar precios de services';
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-0000-4000-8000-000000000003","role":"authenticated"}', true);

DO $$
BEGIN
  IF (SELECT count(*) FROM public.bookings) <> 0 THEN
    RAISE EXCEPTION 'Usuario autenticado sin admin_users no debe ver citas';
  END IF;
  IF (SELECT count(*) FROM public.clients) <> 0 THEN
    RAISE EXCEPTION 'Usuario autenticado sin admin_users no debe ver clientas';
  END IF;
  IF (SELECT count(*) FROM public.admin_users) <> 0 THEN
    RAISE EXCEPTION 'Usuario autenticado sin admin_users no debe ver admin_users';
  END IF;
  IF (SELECT count(*) FROM public.date_overrides) <> 0 THEN
    RAISE EXCEPTION 'Usuario autenticado sin admin_users no debe ver date_overrides';
  END IF;
END $$;

RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-0000-4000-8000-000000000002","role":"authenticated"}', true);

DO $$
DECLARE
  touched integer;
BEGIN
  IF (SELECT count(*) FROM public.bookings) <> 1 THEN
    RAISE EXCEPTION 'Especialista debe ver solo su cita, ve %', (SELECT count(*) FROM public.bookings);
  END IF;
  IF EXISTS (SELECT 1 FROM public.bookings WHERE staff_id <> '10000000-0000-4000-8000-000000000102') THEN
    RAISE EXCEPTION 'Especialista ve citas de otra profesional';
  END IF;
  IF (SELECT count(*) FROM public.whatsapp_threads) <> 0
     OR (SELECT count(*) FROM public.whatsapp_messages) <> 0 THEN
    RAISE EXCEPTION 'Especialista no debe leer hilos ni mensajes de WhatsApp vía PostgREST';
  END IF;
  IF (SELECT count(*) FROM public.date_overrides) <> 0 THEN
    RAISE EXCEPTION 'Especialista no debe leer excepciones de agenda de otra profesional';
  END IF;
  BEGIN
    INSERT INTO public.media_assets (storage_path, folder, content_type, size_bytes)
    VALUES ('proofs/evil.png', 'proofs', 'image/png', 100);
    RAISE EXCEPTION 'authenticated no debe poder insertar directamente en media_assets';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.whatsapp_sessions (phone_e164, step)
    VALUES ('+520000000099', 'idle');
    RAISE EXCEPTION 'authenticated no debe poder insertar directamente en whatsapp_sessions';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.bookings SET internal_notes = 'hack'
    WHERE id = 'dddddddd-0000-4000-8000-000000000002';
    RAISE EXCEPTION 'Especialista no debe poder actualizar bookings directamente vía PostgREST';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.bookings SET internal_notes = 'hack'
    WHERE id = 'dddddddd-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'Especialista no debe poder modificar cita de otra profesional';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM owner_pin_hash FROM public.salon_settings LIMIT 1;
    RAISE EXCEPTION 'Especialista no debe poder leer salon_settings.owner_pin_hash';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    UPDATE public.admin_users SET role = 'owner'
    WHERE id = 'bbbbbbbb-0000-4000-8000-000000000002';
    GET DIAGNOSTICS touched = ROW_COUNT;
    IF touched <> 0 THEN
      RAISE EXCEPTION 'Especialista pudo escalar su propio rol';
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-0000-4000-8000-000000000001","role":"authenticated"}', true);

DO $$
BEGIN
  IF (SELECT count(*) FROM public.bookings) <> 2 THEN
    RAISE EXCEPTION 'Dueña debe ver todas las citas, ve %', (SELECT count(*) FROM public.bookings);
  END IF;
  IF (SELECT count(*) FROM public.admin_users) <> 2 THEN
    RAISE EXCEPTION 'Dueña debe ver todo el equipo administrativo';
  END IF;
  IF (SELECT count(*) FROM public.date_overrides) <> 1 THEN
    RAISE EXCEPTION 'Dueña debe ver las excepciones de agenda';
  END IF;
  BEGIN
    PERFORM owner_pin_hash FROM public.salon_settings LIMIT 1;
    RAISE EXCEPTION 'owner_pin_hash no debe ser legible por authenticated vía PostgREST';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

RESET ROLE;

DO $$
DECLARE
  v_res jsonb;
  v_now timestamptz := now();
BEGIN
  PERFORM public.upsert_client_otp_challenge(
    '+522229990001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    repeat('b', 64),
    v_now + interval '5 minutes'
  );
  v_res := public.verify_client_otp_challenge(
    '+522229990001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    repeat('c', 64),
    5,
    v_now
  );
  IF (v_res->>'ok')::boolean IS NOT FALSE OR (v_res->>'reason') <> 'invalid_code' OR (v_res->>'attemptsRemaining')::int <> 4 THEN
    RAISE EXCEPTION 'OTP intento fallido devolvió resultado inesperado: %', v_res;
  END IF;
  v_res := public.verify_client_otp_challenge(
    '+522229990001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    repeat('b', 64),
    5,
    v_now
  );
  IF (v_res->>'ok')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'OTP válido falló inesperadamente: %', v_res;
  END IF;
  v_res := public.verify_client_otp_challenge(
    '+522229990001',
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    repeat('b', 64),
    5,
    v_now
  );
  IF (v_res->>'ok')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'OTP ya consumido permitió replay: %', v_res;
  END IF;
END $$;

ROLLBACK;
