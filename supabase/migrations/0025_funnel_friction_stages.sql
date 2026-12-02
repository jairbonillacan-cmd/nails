-- ============================================================================
-- Migration 0025: Funnel friction stages
-- ============================================================================
-- Amplía funnel_events con las etapas de la Fase 3.1 del plan de mejora:
-- service_selected y staff_selected (antes de apartar horario) y
-- slot_conflict / hold_expired (fricción en el paso de horario).
-- ============================================================================

DO $$
DECLARE
  v_constraint_name text;
BEGIN
  FOR v_constraint_name IN
    SELECT con.conname
    FROM pg_catalog.pg_constraint con
    JOIN pg_catalog.pg_class rel ON rel.oid = con.conrelid
    JOIN pg_catalog.pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'funnel_events'
      AND con.contype = 'c'
      AND pg_catalog.pg_get_constraintdef(con.oid) LIKE '%event_type%'
  LOOP
    EXECUTE pg_catalog.format(
      'ALTER TABLE public.funnel_events DROP CONSTRAINT IF EXISTS %I',
      v_constraint_name
    );
  END LOOP;
END $$;

ALTER TABLE public.funnel_events
  ADD CONSTRAINT funnel_events_event_type_check CHECK (
    event_type IN (
      'page_view',
      'service_selected',
      'staff_selected',
      'booking_started',
      'slot_held',
      'slot_conflict',
      'hold_expired',
      'details_completed',
      'deposit_submitted',
      'booking_confirmed'
    )
  );
