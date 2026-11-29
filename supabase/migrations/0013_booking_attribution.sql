-- ==============================================================================
-- Nails — Migración 0013: Atribución de origen de citas (UTM sin cookies ni PII)
-- Permite medir qué enlaces (/links, Reels, códigos QR del salón, retoque +21 d,
-- Google Maps) generan reservas e ingresos en /admin/reportes.
-- ==============================================================================

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS utm_source text,
  ADD COLUMN IF NOT EXISTS utm_medium text,
  ADD COLUMN IF NOT EXISTS utm_campaign text;
