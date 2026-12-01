-- ============================================================================
-- Migration 0019: Correo individual de avisos de citas para cada trabajadora
-- ============================================================================
-- Permite configurar un correo electrónico por profesional en /admin/equipo
-- para recibir alertas automáticas cuando se agenda, confirma, sube comprobante,
-- reagenda o cancela una cita asignada a ella.
-- ============================================================================

ALTER TABLE public.staff_members
  ADD COLUMN IF NOT EXISTS notification_email text;
