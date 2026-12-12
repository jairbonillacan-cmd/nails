-- ============================================================================
-- Migration 0031: Allow 'ops_alert_failed' in audit_logs for production
--                 cron and webhook failure observability.
-- ============================================================================

ALTER TABLE public.audit_logs
  DROP CONSTRAINT IF EXISTS audit_logs_action_check;

ALTER TABLE public.audit_logs
  ADD CONSTRAINT audit_logs_action_check CHECK (
    action IN (
      'booking_canceled',
      'booking_price_override',
      'csv_exported',
      'past_booking_override',
      'deposit_approved',
      'deposit_rejected',
      'booking_rescheduled',
      'loyalty_redeemed',
      'media_retention_warned',
      'media_retention_purged',
      'whatsapp_message_sent',
      'reminder_retried',
      'workflow_updated',
      'admin_login',
      'admin_login_failed',
      'admin_logout',
      'owner_pin_updated',
      'owner_pin_failed',
      'admin_user_updated',
      'client_arco_exported',
      'client_deleted',
      'settings_updated',
      'client_data_reset',
      'ops_alert_failed'
    )
  );
