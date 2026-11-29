-- ============================================================================
-- Consolidation foundation — 2026-11-29
--
-- Owner decisions this file implements:
--
--   1. Price is ₹999/month and ₹9,999/year, GST-INCLUSIVE. ₹9,999 is not ten
--      times ₹999 — it is ₹9,990 plus ₹9. The old code and the old migration
--      wrote the annual price as `999 * 10`, so a price change that is not a
--      multiple of the monthly one had to break that expression. It is broken
--      here: the annual price is its own literal.
--
--   2. The trial is 14 days from email verification, with a SOFT CAP of 25
--      records a day and 2 members — not a lifetime transaction cap. The
--      lifetime cap is what made a trial feel like a subscription that had
--      already ended. A daily cap is friction that resets, which is what
--      pushes a trial user to pay.
--
--   3. Vayalabs is the seller of record for every subscription invoice, in
--      Odisha (state code 21), and is NOT GST-registered yet. So tax_mode
--      starts at 'none': the invoice is a Bill of Supply with no tax columns.
--      When registration lands, set gstin + state_code and flip tax_mode to
--      'inclusive'. The prices are gross, so the tax is carved back out of
--      them at that point — the customer never pays more than ₹999.
--
-- Nothing here moves a customer-visible number without the verification block
-- at the bottom reading it back.
-- ============================================================================

\echo '--- 1. the price ---'

-- ₹9,999/year. Written as its own literal because it is not 999 * 10 any more.
UPDATE chitragupta.subscription_pricing
   SET price = 9999
 WHERE tier = 'PAID' AND billing_cycle = 'annual';

-- The monthly price is already 999. It is set anyway so this file is the one
-- place a reader looks for both numbers.
UPDATE chitragupta.subscription_pricing
   SET price = 999
 WHERE tier = 'PAID' AND billing_cycle = 'monthly';

\echo '--- 2. the trial cap becomes a daily cap ---'

-- max_transactions meant "per calendar month" and then "per trial window".
-- It now means "per day", so the column is renamed rather than left lying
-- about what it holds.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'chitragupta' AND table_name = 'plan_limits'
                  AND column_name = 'max_transactions')
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'chitragupta' AND table_name = 'plan_limits'
                  AND column_name = 'max_transactions_per_day') THEN
        ALTER TABLE chitragupta.plan_limits
          RENAME COLUMN max_transactions TO max_transactions_per_day;
        RAISE NOTICE 'renamed plan_limits.max_transactions to max_transactions_per_day';
    ELSIF NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'chitragupta' AND table_name = 'plan_limits'
                  AND column_name = 'max_transactions_per_day') THEN
        ALTER TABLE chitragupta.plan_limits
          ADD COLUMN max_transactions_per_day integer NOT NULL DEFAULT -1;
        RAISE NOTICE 'added plan_limits.max_transactions_per_day';
    END IF;
END $$;

-- 25 records a day and 2 members on the trial. The paid tier stays unlimited.
UPDATE chitragupta.plan_limits
   SET max_transactions_per_day = 25,
       max_members = 2,
       description = 'Trial plan — 14 days, 25 records a day, 2 members'
 WHERE tier = 'FREE';

UPDATE chitragupta.plan_limits
   SET max_transactions_per_day = -1,
       max_members = -1
 WHERE tier = 'PAID';

\echo '--- 3. the seller of record ---'

-- One row, one seller. The unique index on a constant is what makes it a
-- singleton: a second row would fail the insert rather than quietly make
-- every invoice pick an arbitrary seller.
CREATE TABLE IF NOT EXISTS chitragupta.seller_config (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name     text NOT NULL DEFAULT 'Vayalabs',
  gstin          text,
  state_code     text NOT NULL DEFAULT '21',
  tax_mode       text NOT NULL DEFAULT 'none',
  sac_code       text NOT NULL DEFAULT '998314',
  invoice_prefix text NOT NULL DEFAULT 'VAY',
  address        text,
  email          text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT seller_config_tax_mode_check CHECK (tax_mode IN ('none', 'inclusive')),
  CONSTRAINT seller_config_state_code_check CHECK (state_code ~ '^\d{2}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS seller_config_singleton
  ON chitragupta.seller_config ((true));

-- Vayalabs, Odisha, unregistered. The full registered address and the GSTIN
-- are filled in at registration, together with the tax_mode flip.
INSERT INTO chitragupta.seller_config
  (legal_name, gstin, state_code, tax_mode, sac_code, invoice_prefix, address, email)
SELECT 'Vayalabs', NULL, '21', 'none', '998314', 'VAY', 'Odisha, India', NULL
 WHERE NOT EXISTS (SELECT 1 FROM chitragupta.seller_config);

-- The baseline migration granted the schema's tables and sequences once, at
-- the time it ran. Anything created after that needs its own grant, or
-- PostgREST reads it as "permission denied" rather than as an empty table.
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.seller_config TO service_role, authenticated;

ALTER TABLE chitragupta.seller_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Seller config is readable" ON chitragupta.seller_config;
CREATE POLICY "Seller config is readable"
  ON chitragupta.seller_config FOR SELECT
  TO authenticated, service_role
  USING (true);

\echo '--- 4. the wipe guard ---'

-- scripts/reset-tenants.sql runs twice — once in December, once at the end of
-- the test period. It refuses to run once real customers have onboarded, and
-- this is the flag it reads. A boolean primary key pinned to true makes the
-- table a singleton: there is exactly one answer to "are there real users".
CREATE TABLE IF NOT EXISTS chitragupta.wipe_guard (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  real_users boolean NOT NULL DEFAULT false,
  note       text,
  wiped_at   timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO chitragupta.wipe_guard (id, real_users, note)
VALUES (true, false, 'test environment — safe to wipe')
ON CONFLICT (id) DO NOTHING;

\echo '--- 5. the invoice ---'

-- The invoice travels on the payment request: it is the receipt for that
-- payment, and it is issued at the moment the payment is approved. A separate
-- table would be a second thing to keep in step with this one.
ALTER TABLE chitragupta.payment_requests
  ADD COLUMN IF NOT EXISTS invoice_number   text,
  ADD COLUMN IF NOT EXISTS invoice_type     text,
  ADD COLUMN IF NOT EXISTS tax_mode         text,
  ADD COLUMN IF NOT EXISTS taxable_amount   numeric(12,2),
  ADD COLUMN IF NOT EXISTS cgst_amount      numeric(12,2),
  ADD COLUMN IF NOT EXISTS sgst_amount      numeric(12,2),
  ADD COLUMN IF NOT EXISTS igst_amount      numeric(12,2),
  ADD COLUMN IF NOT EXISTS total_tax        numeric(12,2),
  ADD COLUMN IF NOT EXISTS place_of_supply  text,
  ADD COLUMN IF NOT EXISTS buyer_gstin      text,
  ADD COLUMN IF NOT EXISTS invoice_issued_at timestamptz;

ALTER TABLE chitragupta.payment_requests
  DROP CONSTRAINT IF EXISTS payment_requests_invoice_type_check;
ALTER TABLE chitragupta.payment_requests
  ADD CONSTRAINT payment_requests_invoice_type_check
  CHECK (invoice_type IS NULL OR invoice_type IN ('bill_of_supply', 'tax_invoice'));

-- Sequential, gapless-looking, and allocated by the database so two approvals
-- in the same second cannot land on the same number.
CREATE SEQUENCE IF NOT EXISTS chitragupta.seller_invoice_seq;

-- nextval needs USAGE on the sequence, and the sequence was created after the
-- baseline's blanket grant, so it needs its own.
GRANT USAGE, SELECT ON SEQUENCE chitragupta.seller_invoice_seq TO service_role, authenticated;

CREATE OR REPLACE FUNCTION chitragupta.next_seller_invoice_number()
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  v_year integer := EXTRACT(YEAR FROM now())::integer;
  v_month integer := EXTRACT(MONTH FROM now())::integer;
  v_fy text;
BEGIN
  -- The Indian financial year starts in April.
  IF v_month >= 4 THEN
    v_fy := v_year::text || '-' || lpad(((v_year + 1) % 100)::text, 2, '0');
  ELSE
    v_fy := (v_year - 1)::text || '-' || lpad((v_year % 100)::text, 2, '0');
  END IF;

  RETURN 'VAY/' || v_fy || '/' || lpad(nextval('chitragupta.seller_invoice_seq')::text, 6, '0');
END $$;

\echo '--- verification ---'

DO $$
DECLARE
  v_monthly numeric;
  v_annual  numeric;
  v_free_day integer;
  v_free_members integer;
  v_paid_day integer;
  v_seller_rows integer;
  v_seller_mode text;
  v_seller_state text;
  v_seller_gstin text;
  v_invoice_fn integer;
BEGIN
  SELECT price INTO v_monthly FROM chitragupta.subscription_pricing
   WHERE tier = 'PAID' AND billing_cycle = 'monthly';
  SELECT price INTO v_annual FROM chitragupta.subscription_pricing
   WHERE tier = 'PAID' AND billing_cycle = 'annual';

  SELECT max_transactions_per_day, max_members INTO v_free_day, v_free_members
    FROM chitragupta.plan_limits WHERE tier = 'FREE';
  SELECT max_transactions_per_day INTO v_paid_day
    FROM chitragupta.plan_limits WHERE tier = 'PAID';

  SELECT count(*), min(tax_mode), min(state_code), min(gstin)
    INTO v_seller_rows, v_seller_mode, v_seller_state, v_seller_gstin
    FROM chitragupta.seller_config;

  SELECT count(*) INTO v_invoice_fn
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'chitragupta' AND p.proname = 'next_seller_invoice_number';

  RAISE NOTICE 'monthly=% annual=% free=%/day free_members=% paid=% seller_rows=% mode=% state=% gstin=% invoice_fn=%',
               v_monthly, v_annual, v_free_day, v_free_members, v_paid_day,
               v_seller_rows, v_seller_mode, v_seller_state, v_seller_gstin, v_invoice_fn;

  IF v_monthly <> 999 THEN RAISE EXCEPTION 'monthly price is % not 999', v_monthly; END IF;
  IF v_annual <> 9999 THEN RAISE EXCEPTION 'annual price is % not 9999', v_annual; END IF;

  IF v_free_day <> 25 THEN RAISE EXCEPTION 'trial daily cap is % not 25', v_free_day; END IF;
  IF v_free_members <> 2 THEN RAISE EXCEPTION 'trial member cap is % not 2', v_free_members; END IF;
  IF v_paid_day <> -1 THEN RAISE EXCEPTION 'the paid tier is capped at % records a day', v_paid_day; END IF;

  IF v_seller_rows <> 1 THEN RAISE EXCEPTION 'seller_config holds % rows, expected exactly 1', v_seller_rows; END IF;
  -- Unregistered means no GSTIN and a Bill of Supply. A GSTIN with tax_mode
  -- 'none' would be a registered seller issuing the wrong document.
  IF v_seller_mode <> 'none' THEN RAISE EXCEPTION 'seller tax_mode is % not none', v_seller_mode; END IF;
  IF v_seller_gstin IS NOT NULL THEN RAISE EXCEPTION 'seller GSTIN is set while tax_mode is none'; END IF;
  IF v_seller_state <> '21' THEN RAISE EXCEPTION 'seller state_code is % not 21 (Odisha)', v_seller_state; END IF;

  IF v_invoice_fn <> 1 THEN RAISE EXCEPTION 'next_seller_invoice_number is missing'; END IF;
END $$;

-- PostgREST caches its view of the schema. Without this the renamed column
-- and the new table are invisible to the API until the next reload, and the
-- daily-cap read would come back empty.
NOTIFY pgrst, 'reload schema';

\echo '--- done ---'
