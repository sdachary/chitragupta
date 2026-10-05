-- Trial is 14 days, capped at 100 transactions — whichever comes first.
-- Owner decision 2026-10-04.
--
-- The 100-transaction half already existed: plan_limits caps FREE at 100 and
-- checkOrgLimit enforces it. The 14-day half did not exist anywhere. A FREE
-- organization stayed FREE indefinitely, so "14-day free trial" on the landing
-- page was never actually a trial — nothing ever ended it. The column default
-- plus the check in public/modules/utils/subscription.js is the whole fix.
--
-- Reads and exports are deliberately untouched. The promise on the landing page
-- is that an expired account goes read-only, not deleted, and this only guards
-- the write path that subscriptionLimitCheck sits on.
--
-- NOT APPLIED. Run this yourself after reading it.
--
-- Schema correction, 2026-10-05. This said `public.businesses`. There is no
-- businesses table in public — it exists only as chitragupta.businesses, so the
-- ALTER could never have run and the trial has never expired. Found by asking
-- information_schema where the table actually is, after noticing production
-- had no trial_end column despite the worker reading it in three places.

ALTER TABLE chitragupta.businesses
  ADD COLUMN IF NOT EXISTS trial_end TIMESTAMPTZ
    DEFAULT (NOW() + INTERVAL '14 days');

-- Existing organizations were all created before this column existed, so they
-- would otherwise get NULL — and a NULL trial_end means "never expires", which
-- is the bug being fixed. Backfill from created_at so every current FREE
-- organization gets an honest 14-day window from the day it was created.
--
-- Organizations already on a paid tier are left with NULL: the trial gate only
-- applies to FREE, and NULL keeps a paid account from being expired by accident.
UPDATE chitragupta.businesses
   SET trial_end = created_at + INTERVAL '14 days'
 WHERE trial_end IS NULL
   AND COALESCE(subscription_tier, 'FREE') = 'FREE'
   AND created_at IS NOT NULL;

-- Surfaced in the org payload so the dashboard can show "N days left" without a
-- second query. Safe to re-run.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'chitragupta'
       AND table_name = 'businesses'
       AND column_name = 'trial_end'
  ) THEN
    RAISE EXCEPTION 'trial_end missing — run the ALTER above first';
  END IF;

  -- A trial that is already over is a working trial, but a trial_end in the
  -- future for an organization created weeks ago is the backfill silently
  -- failing. Both halves of the promise have to be load-bearing.
  IF EXISTS (
    SELECT 1 FROM chitragupta.businesses
     WHERE COALESCE(subscription_tier, 'FREE') = 'FREE'
       AND trial_end IS NULL
  ) THEN
    RAISE EXCEPTION 'a FREE organization has NULL trial_end, which means the trial never expires';
  END IF;
END $$;

COMMENT ON COLUMN chitragupta.businesses.trial_end IS
  'End of the free trial. NULL means no trial window (paid tiers). The trial ends at this instant OR at plan_limits.max_transactions for the FREE tier, whichever comes first. Set by the admin subscription handler when a paid tier is applied.';
