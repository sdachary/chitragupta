-- ============================================================================
-- One paid tier, at the decided price
--
-- Owner decision 2026-10-04 was ₹999/month and ₹9,990/year — ten months paid,
-- two free. Owner decision 2026-10-05 was to collapse the three paid tiers to
-- a single one.
--
-- Nothing implemented that price. src/pricing.ts has carried 999/9990 since the
-- decision and is imported by nothing in src/, so it was a file describing a
-- price the product did not charge. Both customer-visible surfaces read the DB:
--
--   public/modules/business/handlers/subscription.js builds its plan cards from
--   subscription_pricing, with a hardcoded fallback array when that read fails,
--   and public/guide.html quoted the same numbers by hand.
--
-- So the product charged ₹499 for the entry plan. Verified against production
-- before this migration:
--
--   tier    | billing_cycle | price
--   --------+---------------+---------
--   FREE    | monthly       |    0.00
--   STARTER | monthly       |  499.00
--   PRO     | monthly       | 1499.00
--
-- Tier keys: FREE stays FREE. It is the trial tier, and it is the key the trial
-- gate in public/modules/utils/subscription.js compares against, so renaming it
-- would touch the one path that decides who is locked out. FREE is an internal
-- key; the UI labels it "Trial". The single paid tier is keyed PAID.
--
-- Paid limits are unlimited (-1), which is what PRO carried. The owner did not
-- specify a member or organisation cap for the paid plan, and "paid has no
-- caps" is the promise already being made for transactions.
-- ============================================================================

\echo '--- 1. let the pricing table hold the new tier ---'

-- subscription_pricing.tier is CHECK (tier IN ('FREE','STARTER','PRO')). The
-- constraint has no name in the dump, so it is dropped by definition rather than
-- by name, then re-added naming what is actually allowed.
ALTER TABLE chitragupta.subscription_pricing
  DROP CONSTRAINT IF EXISTS subscription_pricing_tier_check;
ALTER TABLE chitragupta.subscription_pricing
  DROP CONSTRAINT IF EXISTS subscription_pricing_tier_in_check;

DO $$
DECLARE v_name TEXT;
BEGIN
    SELECT conname INTO v_name
      FROM pg_constraint
     WHERE conrelid = 'chitragupta.subscription_pricing'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%tier%'
     LIMIT 1;

    IF v_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE chitragupta.subscription_pricing DROP CONSTRAINT %I', v_name);
        RAISE NOTICE 'dropped tier check constraint %', v_name;
    ELSE
        RAISE NOTICE 'no tier check constraint found';
    END IF;
END $$;

-- The replacement CHECK is added in step 3, not here: adding it now would be
-- validated against the STARTER and PRO rows this migration has not deleted
-- yet, and fail. Verified — that is the error the first run of this file gave.

\echo '--- 2. the single paid plan ---'

DELETE FROM chitragupta.subscription_pricing WHERE tier IN ('STARTER', 'PRO');
DELETE FROM chitragupta.plan_limits          WHERE tier IN ('STARTER', 'PRO');

-- ₹999 a month. ₹9,990 a year is ten of them, so the annual figure is written
-- as the multiplication rather than as its own literal, which is how the
-- "two months free" claim stays checkable.
INSERT INTO chitragupta.subscription_pricing (tier, billing_cycle, price, currency, features)
VALUES
  ('PAID', 'monthly', 999, 'INR',
   ARRAY['Unlimited transactions','Unlimited members','GST compliance','TDS compliance','CSV import','Reports','API access','Priority support']),
  ('PAID', 'annual', 999 * 10, 'INR',
   ARRAY['Unlimited transactions','Unlimited members','GST compliance','TDS compliance','CSV import','Reports','API access','Priority support','2 months free'])
ON CONFLICT (tier, billing_cycle) DO UPDATE
  SET price = EXCLUDED.price, features = EXCLUDED.features, currency = EXCLUDED.currency;

INSERT INTO chitragupta.plan_limits (tier, max_transactions, max_members, max_organizations, description, features)
VALUES
  ('PAID', -1, -1, -1, 'Paid plan — unlimited transactions, members and organizations',
   '{"reports": true, "csv_import": true, "gst_compliance": true, "tds_compliance": true,
     "api_access": true, "priority_support": true, "white_label": true}'::jsonb)
ON CONFLICT (tier) DO UPDATE
  SET max_transactions = EXCLUDED.max_transactions,
      max_members = EXCLUDED.max_members,
      max_organizations = EXCLUDED.max_organizations,
      description = EXCLUDED.description,
      features = EXCLUDED.features;

\echo '--- 3. nobody is left pointing at a tier that no longer exists ---'

-- All five production organizations are on FREE today, so this updates nothing.
-- It is here so that applying this to a database with a paying customer moves
-- them rather than leaving checkOrgLimit falling back to the FREE limits —
-- plans.get(tier) || plans.get('FREE') would silently cap them at 100
-- transactions a month after they had paid.
UPDATE chitragupta.businesses
   SET subscription_tier = 'PAID',
       updated_at = now()
 WHERE subscription_tier IN ('STARTER', 'PRO');

-- subscription_events is a historical record and is deliberately not rewritten:
-- from_tier/to_tier are free TEXT and an audit trail of what someone actually
-- was on is worth more than a tidy column.

-- Now that nothing holds a retired tier, the replacement constraint can be
-- validated. Production's original CHECK is not present in the current dump —
-- which is why the dynamic drop above reports finding nothing — so this is the
-- constraint doing real work rather than replacing an identical one.
ALTER TABLE chitragupta.subscription_pricing
  ADD CONSTRAINT subscription_pricing_tier_check
  CHECK (tier IN ('FREE', 'PAID'));

\echo '--- verification ---'

DO $$
DECLARE v_stale INT; v_price NUMERIC; v_free_trial INT;
BEGIN
    -- Any surviving reference to a retired tier, anywhere it is read.
    SELECT count(*) INTO v_stale FROM (
        SELECT tier FROM chitragupta.subscription_pricing WHERE tier NOT IN ('FREE','PAID')
        UNION ALL
        SELECT tier FROM chitragupta.plan_limits WHERE tier NOT IN ('FREE','PAID')
        UNION ALL
        SELECT subscription_tier FROM chitragupta.businesses
         WHERE subscription_tier IS NOT NULL AND subscription_tier NOT IN ('FREE','PAID')
    ) s;

    SELECT price INTO v_price FROM chitragupta.subscription_pricing
     WHERE tier = 'PAID' AND billing_cycle = 'monthly';

    -- The trial tier has to keep its 100-transaction cap, or collapsing the paid
    -- tiers would have removed the only thing bounding a trial.
    SELECT max_transactions INTO v_free_trial FROM chitragupta.plan_limits WHERE tier = 'FREE';

    RAISE NOTICE 'stale tier refs=%  paid monthly=%  free max_transactions=%',
                 v_stale, v_price, v_free_trial;

    IF v_stale > 0 THEN RAISE EXCEPTION '% rows still reference a retired tier', v_stale; END IF;
    IF v_price <> 999 THEN RAISE EXCEPTION 'paid monthly price is % not 999', v_price; END IF;

    -- Ten months paid, two free: the annual price is exactly ten monthly ones.
    IF NOT EXISTS (SELECT 1 FROM chitragupta.subscription_pricing
                    WHERE tier = 'PAID' AND billing_cycle = 'annual' AND price = 999 * 10) THEN
        RAISE EXCEPTION 'annual paid price is not ten monthly payments';
    END IF;

    -- An unlimited paid plan is the point of collapsing the tiers.
    IF NOT EXISTS (SELECT 1 FROM chitragupta.plan_limits
                    WHERE tier = 'PAID' AND max_transactions = -1 AND max_members = -1) THEN
        RAISE EXCEPTION 'the paid tier is not unlimited';
    END IF;

    IF v_free_trial <> 100 THEN
        RAISE EXCEPTION 'the trial cap is % not 100 — the trial would not end on transactions', v_free_trial;
    END IF;

    -- Exactly two priced plans and one free. If this ever says otherwise the
    -- guide table and this migration have drifted apart again.
    IF (SELECT count(*) FROM chitragupta.subscription_pricing) <> 4 THEN
        RAISE EXCEPTION 'expected 4 pricing rows (2 tiers x 2 cycles), found %',
          (SELECT count(*) FROM chitragupta.subscription_pricing);
    END IF;
END $$;

\echo '--- done ---'
