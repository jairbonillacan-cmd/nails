BEGIN;

INSERT INTO public.clients (id, full_name, phone_e164) VALUES
  ('eeeeeeee-0000-4000-8000-000000000001', 'Clienta Integridad', '+520000000101');

INSERT INTO public.bookings (
  booking_code, manage_token, service_id, staff_id, client_id,
  start_at, end_at, occupied_start_at, occupied_end_at, occupied_range,
  total_duration_minutes, total_price_cents, status
) VALUES (
  'DBT-BASE', 'dbtest-integrity-base',
  '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000101',
  'eeeeeeee-0000-4000-8000-000000000001',
  '2030-02-01 16:00+00', '2030-02-01 17:00+00', '2030-02-01 16:00+00', '2030-02-01 17:00+00',
  tstzrange('2030-02-01 16:00+00', '2030-02-01 17:00+00', '[)'), 60, 45000, 'confirmed'
);

DO $$
BEGIN
  BEGIN
    INSERT INTO public.bookings (
      booking_code, manage_token, service_id, staff_id, client_id,
      start_at, end_at, occupied_start_at, occupied_end_at, occupied_range,
      total_duration_minutes, total_price_cents, status
    ) VALUES (
      'DBT-OVERLAP', 'dbtest-integrity-overlap',
      '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000101',
      'eeeeeeee-0000-4000-8000-000000000001',
      '2030-02-01 16:30+00', '2030-02-01 17:30+00', '2030-02-01 16:30+00', '2030-02-01 17:30+00',
      tstzrange('2030-02-01 16:30+00', '2030-02-01 17:30+00', '[)'), 60, 45000, 'pending_payment'
    );
    RAISE EXCEPTION 'Se permitió una cita activa encimada para la misma profesional';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
END $$;

INSERT INTO public.bookings (
  booking_code, manage_token, service_id, staff_id, client_id,
  start_at, end_at, occupied_start_at, occupied_end_at, occupied_range,
  total_duration_minutes, total_price_cents, status
) VALUES
  ('DBT-CANCELED', 'dbtest-integrity-canceled',
   '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000101',
   'eeeeeeee-0000-4000-8000-000000000001',
   '2030-02-01 16:30+00', '2030-02-01 17:30+00', '2030-02-01 16:30+00', '2030-02-01 17:30+00',
   tstzrange('2030-02-01 16:30+00', '2030-02-01 17:30+00', '[)'), 60, 45000, 'canceled'),
  ('DBT-ADJACENT', 'dbtest-integrity-adjacent',
   '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000101',
   'eeeeeeee-0000-4000-8000-000000000001',
   '2030-02-01 17:00+00', '2030-02-01 18:00+00', '2030-02-01 17:00+00', '2030-02-01 18:00+00',
   tstzrange('2030-02-01 17:00+00', '2030-02-01 18:00+00', '[)'), 60, 45000, 'confirmed'),
  ('DBT-OTHER-STAFF', 'dbtest-integrity-other-staff',
   '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000102',
   'eeeeeeee-0000-4000-8000-000000000001',
   '2030-02-01 16:00+00', '2030-02-01 17:00+00', '2030-02-01 16:00+00', '2030-02-01 17:00+00',
   tstzrange('2030-02-01 16:00+00', '2030-02-01 17:00+00', '[)'), 60, 45000, 'confirmed');

DO $$
BEGIN
  BEGIN
    UPDATE public.bookings SET status = 'confirmed' WHERE booking_code = 'DBT-CANCELED';
    RAISE EXCEPTION 'Reactivar una cita cancelada encimada debe fallar';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
END $$;

INSERT INTO public.slot_holds (staff_id, service_id, session_token, start_at, end_at, held_range, expires_at)
VALUES (
  '10000000-0000-4000-8000-000000000103', '10000000-0000-4000-8000-000000000301', 'session-a',
  '2030-02-02 16:00+00', '2030-02-02 17:00+00',
  tstzrange('2030-02-02 16:00+00', '2030-02-02 17:00+00', '[)'), '2099-01-01 00:00+00'
);

DO $$
BEGIN
  BEGIN
    INSERT INTO public.slot_holds (staff_id, service_id, session_token, start_at, end_at, held_range, expires_at)
    VALUES (
      '10000000-0000-4000-8000-000000000103', '10000000-0000-4000-8000-000000000301', 'session-b',
      '2030-02-02 16:30+00', '2030-02-02 17:30+00',
      tstzrange('2030-02-02 16:30+00', '2030-02-02 17:30+00', '[)'), '2099-01-01 00:00+00'
    );
    RAISE EXCEPTION 'Se permitieron dos apartados encimados para la misma profesional';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
END $$;

DO $$
DECLARE
  first_id uuid;
  replay_id uuid;
BEGIN
  first_id := public.create_booking_atomic(
    'DBT-RPC-1', 'dbtest-rpc-1', 'dbtest-idem-1',
    '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000102',
    'eeeeeeee-0000-4000-8000-000000000001',
    '2030-02-03 16:00+00', '2030-02-03 17:00+00', '2030-02-03 16:00+00', '2030-02-03 17:00+00',
    60, 45000, 0, 45000, 20000, NULL, NULL, 'pending_payment', 'web', '', NULL, NULL,
    NULL, NULL, '[]'::jsonb
  );
  replay_id := public.create_booking_atomic(
    'DBT-RPC-1B', 'dbtest-rpc-1b', 'dbtest-idem-1',
    '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000102',
    'eeeeeeee-0000-4000-8000-000000000001',
    '2030-02-03 16:00+00', '2030-02-03 17:00+00', '2030-02-03 16:00+00', '2030-02-03 17:00+00',
    60, 45000, 0, 45000, 20000, NULL, NULL, 'pending_payment', 'web', '', NULL, NULL,
    NULL, NULL, '[]'::jsonb
  );
  IF first_id IS NULL OR first_id <> replay_id THEN
    RAISE EXCEPTION 'create_booking_atomic no es idempotente con la misma Idempotency-Key';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.outbox_events
    WHERE event_type = 'booking_created' AND payload->>'bookingId' = first_id::text
  ) THEN
    RAISE EXCEPTION 'create_booking_atomic debe encolar booking_created en outbox_events';
  END IF;

  BEGIN
    PERFORM public.create_booking_atomic(
      'DBT-RPC-2', 'dbtest-rpc-2', 'dbtest-idem-2',
      '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000102',
      'eeeeeeee-0000-4000-8000-000000000001',
      '2030-02-03 16:30+00', '2030-02-03 17:30+00', '2030-02-03 16:30+00', '2030-02-03 17:30+00',
      60, 45000, 0, 45000, 20000, NULL, NULL, 'pending_payment', 'web', '', NULL, NULL,
      NULL, NULL, '[]'::jsonb
    );
    RAISE EXCEPTION 'create_booking_atomic permitió una cita encimada';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;

  BEGIN
    PERFORM public.create_booking_atomic(
      'DBT-RPC-3', 'dbtest-rpc-3', 'dbtest-idem-3',
      '10000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000103',
      'eeeeeeee-0000-4000-8000-000000000001',
      '2030-02-02 16:00+00', '2030-02-02 17:00+00', '2030-02-02 16:00+00', '2030-02-02 17:00+00',
      60, 45000, 0, 45000, 20000, NULL, NULL, 'pending_payment', 'web', '', NULL, NULL,
      NULL, 'session-b', '[]'::jsonb
    );
    RAISE EXCEPTION 'create_booking_atomic ignoró el apartado vigente de otra sesión';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'SLOT_HELD_BY_OTHER_SESSION' THEN
      RAISE;
    END IF;
  END;
END $$;

ROLLBACK;
