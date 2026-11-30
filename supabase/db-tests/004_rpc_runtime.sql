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

ROLLBACK;
