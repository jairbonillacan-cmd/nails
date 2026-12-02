BEGIN;

INSERT INTO public.web_vital_samples (metric, value, rating, path)
VALUES ('LCP', 2310, 'good', '/reservar');

DO $$
BEGIN
  BEGIN
    INSERT INTO public.web_vital_samples (metric, value, rating, path)
    VALUES ('FID', 10, 'good', '/');
    RAISE EXCEPTION 'web_vital_samples aceptó una métrica desconocida';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.web_vital_samples (metric, value, rating, path)
    VALUES ('LCP', 10, 'good', 'https://evil.example/');
    RAISE EXCEPTION 'web_vital_samples aceptó una ruta que no empieza con /';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  BEGIN
    INSERT INTO public.web_vital_samples (metric, value, rating, path)
    VALUES ('LCP', -1, 'good', '/');
    RAISE EXCEPTION 'web_vital_samples aceptó un valor negativo';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;

SET LOCAL ROLE anon;

DO $$
DECLARE
  n bigint;
BEGIN
  BEGIN
    SELECT count(*) INTO n FROM public.web_vital_samples;
  EXCEPTION WHEN insufficient_privilege THEN
    n := 0;
  END;
  IF n > 0 THEN
    RAISE EXCEPTION 'anon puede leer web_vital_samples (% filas)', n;
  END IF;

  BEGIN
    INSERT INTO public.web_vital_samples (metric, value, rating, path)
    VALUES ('LCP', 1, 'good', '/');
    RAISE EXCEPTION 'anon puede escribir en web_vital_samples';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;

RESET ROLE;

ROLLBACK;
