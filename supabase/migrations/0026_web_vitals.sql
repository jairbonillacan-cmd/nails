-- ============================================================================
-- Migration 0026: Web Vitals de visitantes reales (Fase 2.6)
-- ============================================================================
-- Guarda una muestra por métrica (LCP, INP, CLS, FCP, TTFB) enviada por el
-- navegador. Sin cookies, sin sesión y sin datos personales: solo la ruta
-- normalizada. Solo el servidor (service_role) escribe; owner/admin leen.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.web_vital_samples (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  metric text NOT NULL CHECK (metric IN ('LCP', 'INP', 'CLS', 'FCP', 'TTFB')),
  value integer NOT NULL CHECK (value >= 0 AND value <= 600000),
  rating text NOT NULL CHECK (rating IN ('good', 'needs-improvement', 'poor')),
  path text NOT NULL CHECK (char_length(path) BETWEEN 1 AND 200 AND left(path, 1) = '/'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_web_vital_samples_created_at_desc
  ON public.web_vital_samples (created_at DESC);

ALTER TABLE public.web_vital_samples ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.web_vital_samples FROM anon;

DROP POLICY IF EXISTS "admins_read_web_vital_samples" ON public.web_vital_samples;
CREATE POLICY "admins_read_web_vital_samples" ON public.web_vital_samples
  FOR SELECT TO authenticated
  USING ((SELECT private.current_admin_role()) IN ('owner', 'admin'));
