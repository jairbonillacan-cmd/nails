-- ============================================================================
-- Migration 0030: Drop strictly redundant indexes flagged by Performance
--                 Advisor, add targeted partial index for SPEI rescue cron,
--                 and canonicalize legacy /landing/sets/ gallery URLs.
-- ============================================================================

-- 1. Drop 4 strictly redundant indexes covered by composite/unique indexes
DROP INDEX IF EXISTS public.idx_cash_register_entries_staff_id;
DROP INDEX IF EXISTS public.idx_funnel_events_created_at_desc;
DROP INDEX IF EXISTS public.idx_waitlist_notified_expiry;
DROP INDEX IF EXISTS public.idx_coupon_redemptions_coupon_status;

-- 2. Partial index for 15-minute unpaid SPEI rescue & auto-expiration cron
CREATE INDEX IF NOT EXISTS idx_bookings_unpaid_web_rescue
  ON public.bookings (created_at)
  WHERE source = 'web'
    AND status IN ('pending_payment', 'pending_confirmation')
    AND deposit_amount_cents > 0
    AND payment_proof_url IS NULL
    AND package_redemption_id IS NULL;

-- 3. Canonicalize legacy /landing/sets/ URLs in gallery_items to /landing/fotos-v2/
UPDATE public.gallery_items
  SET image_url = replace(image_url, '/landing/sets/', '/landing/fotos-v2/')
  WHERE image_url LIKE '/landing/sets/%';
