-- Partnership commission, referral and payout tables (KAN-116..122).
--
-- Every table is workspace-scoped like the rest of chitragupta: the tenant key
-- is workspace_id, and the RLS policies below check membership through
-- chitragupta.workspace_members.
--
-- Money is stored twice on purpose: `amount` (rupees) for SQL and reports,
-- `amount_paise` (integer) for the arithmetic. The commission a partner earns
-- has to re-add to the payout exactly, and a float rupee loses a paisa on the
-- way through.

SET search_path TO chitragupta, public;

-- 1. Commission rules ---------------------------------------------------
-- partner_id NULL = the workspace default rule. A partner-specific rule beats
-- the default; the most recently effective rule wins among equals.
CREATE TABLE IF NOT EXISTS chitragupta.commission_rules (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  partner_id     uuid REFERENCES chitragupta.workspace_members(id) ON DELETE CASCADE,
  name           text NOT NULL,
  commission_type text NOT NULL DEFAULT 'percentage',
  rate           numeric(7,4) NOT NULL DEFAULT 0,
  fixed_amount   numeric(12,2) NOT NULL DEFAULT 0,
  basis          text NOT NULL DEFAULT 'sale_value',
  min_amount     numeric(12,2),
  max_amount     numeric(12,2),
  effective_from date,
  effective_to   date,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT commission_rules_type_check CHECK (commission_type IN ('percentage','fixed')),
  CONSTRAINT commission_rules_basis_check CHECK (basis IN ('sale_value','gold_value','net_profit')),
  CONSTRAINT commission_rules_rate_check CHECK (rate >= 0 AND rate <= 100),
  CONSTRAINT commission_rules_window_check CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);
CREATE INDEX IF NOT EXISTS idx_commission_rules_workspace ON chitragupta.commission_rules(workspace_id);
CREATE INDEX IF NOT EXISTS idx_commission_rules_partner ON chitragupta.commission_rules(workspace_id, partner_id);

-- 2. Commission ledger --------------------------------------------------
-- One row per earning: a sale, a referral conversion or a manual adjustment.
-- status: pending -> approved -> paid (void cancels).
CREATE TABLE IF NOT EXISTS chitragupta.commission_entries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id     uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  partner_id       uuid REFERENCES chitragupta.workspace_members(id) ON DELETE CASCADE,
  rule_id          uuid REFERENCES chitragupta.commission_rules(id) ON DELETE SET NULL,
  source_type      text NOT NULL DEFAULT 'sale',
  source_id        uuid,
  base_amount      numeric(12,2) NOT NULL DEFAULT 0,
  base_amount_paise bigint NOT NULL DEFAULT 0,
  rate             numeric(7,4),
  amount           numeric(12,2) NOT NULL DEFAULT 0,
  amount_paise     bigint NOT NULL DEFAULT 0,
  status           text NOT NULL DEFAULT 'pending',
  period_start     date,
  period_end       date,
  payout_id        uuid,
  notes            text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  approved_at      timestamptz,
  paid_at          timestamptz,
  CONSTRAINT commission_entries_source_check CHECK (source_type IN ('sale','referral','adjustment')),
  CONSTRAINT commission_entries_status_check CHECK (status IN ('pending','approved','paid','void'))
);
CREATE INDEX IF NOT EXISTS idx_commission_entries_workspace ON chitragupta.commission_entries(workspace_id);
CREATE INDEX IF NOT EXISTS idx_commission_entries_partner ON chitragupta.commission_entries(workspace_id, partner_id);
CREATE INDEX IF NOT EXISTS idx_commission_entries_status ON chitragupta.commission_entries(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_commission_entries_source ON chitragupta.commission_entries(workspace_id, source_type, source_id);

-- 3. Referrals ----------------------------------------------------------
-- A referral code belongs to one partner. attribution_window_days is how long
-- after a click a sale still counts (7 / 15 / 30 days).
CREATE TABLE IF NOT EXISTS chitragupta.referrals (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id           uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  partner_id             uuid REFERENCES chitragupta.workspace_members(id) ON DELETE CASCADE,
  code                   text NOT NULL,
  referrer_name          text NOT NULL,
  referrer_phone         text,
  attribution_window_days integer NOT NULL DEFAULT 30,
  commission_type        text NOT NULL DEFAULT 'percentage',
  rate                   numeric(7,4) NOT NULL DEFAULT 0,
  fixed_amount           numeric(12,2) NOT NULL DEFAULT 0,
  status                 text NOT NULL DEFAULT 'active',
  total_referred         integer NOT NULL DEFAULT 0,
  total_earned           numeric(12,2) NOT NULL DEFAULT 0,
  last_clicked_at        timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referrals_type_check CHECK (commission_type IN ('percentage','fixed')),
  CONSTRAINT referrals_status_check CHECK (status IN ('active','paused','expired')),
  CONSTRAINT referrals_window_check CHECK (attribution_window_days IN (7, 15, 30))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_referrals_workspace_code ON chitragupta.referrals(workspace_id, lower(code));
CREATE INDEX IF NOT EXISTS idx_referrals_workspace ON chitragupta.referrals(workspace_id);

-- 4. Payouts ------------------------------------------------------------
-- One payout = one partner, one period. TDS 194H is deducted here, so the net
-- figure is what actually leaves the bank.
CREATE TABLE IF NOT EXISTS chitragupta.payouts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  partner_id        uuid NOT NULL REFERENCES chitragupta.workspace_members(id) ON DELETE CASCADE,
  period_start      date NOT NULL,
  period_end        date NOT NULL,
  gross_amount      numeric(12,2) NOT NULL DEFAULT 0,
  gross_amount_paise bigint NOT NULL DEFAULT 0,
  tds_amount        numeric(12,2) NOT NULL DEFAULT 0,
  tds_amount_paise  bigint NOT NULL DEFAULT 0,
  net_amount        numeric(12,2) NOT NULL DEFAULT 0,
  net_amount_paise  bigint NOT NULL DEFAULT 0,
  status            text NOT NULL DEFAULT 'pending',
  method            text,
  reference         text,
  notes             text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  paid_at           timestamptz,
  CONSTRAINT payouts_status_check CHECK (status IN ('pending','processing','completed','failed'))
);
CREATE INDEX IF NOT EXISTS idx_payouts_workspace ON chitragupta.payouts(workspace_id);
CREATE INDEX IF NOT EXISTS idx_payouts_partner ON chitragupta.payouts(workspace_id, partner_id);

-- 5. Partner profile ----------------------------------------------------
-- Partner payout details live on the member row: a partner is already a
-- workspace_members row, so a separate profile table would only duplicate it.
ALTER TABLE chitragupta.workspace_members
  ADD COLUMN IF NOT EXISTS bank_account_name text,
  ADD COLUMN IF NOT EXISTS bank_account_number text,
  ADD COLUMN IF NOT EXISTS bank_ifsc text,
  ADD COLUMN IF NOT EXISTS upi_id text,
  ADD COLUMN IF NOT EXISTS default_commission_rate numeric(7,4);

-- 6. Making charge + weight on products ---------------------------------
-- The folded products table has no weight and no making-charge columns. A
-- jewellery item's weight is what its price is built from (KAN-118) and the
-- making charge is configured per item (KAN-120).
ALTER TABLE chitragupta.products
  ADD COLUMN IF NOT EXISTS weight_grams numeric(10,3);

ALTER TABLE chitragupta.products
  ADD COLUMN IF NOT EXISTS making_charge_mode text DEFAULT 'percentage',
  ADD COLUMN IF NOT EXISTS making_charge_value numeric(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS making_charge_percent numeric(7,4) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS making_charge_discount_percent numeric(7,4) DEFAULT 0;
ALTER TABLE chitragupta.products
  DROP CONSTRAINT IF EXISTS products_making_charge_mode_check;
ALTER TABLE chitragupta.products
  ADD CONSTRAINT products_making_charge_mode_check CHECK (making_charge_mode IN ('per_gram','per_item','percentage'));

-- 7. Grants + RLS -------------------------------------------------------
-- The browser never reads these tables directly: the worker API owns them and
-- checks the session and the workspace membership on every call. So they are
-- service-role only, with RLS on and no permissive policy for anon or
-- authenticated — a mistaken query can never return another workspace's
-- commissions.
--
-- (This database is plain Postgres: there is no `auth` schema, so an
-- auth.uid() policy cannot be written here. The workspace check lives in the
-- API layer, which is where the session is validated anyway.)
GRANT SELECT, INSERT, UPDATE, DELETE ON
  chitragupta.commission_rules,
  chitragupta.commission_entries,
  chitragupta.referrals,
  chitragupta.payouts
TO service_role;

ALTER TABLE chitragupta.commission_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE chitragupta.commission_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE chitragupta.referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE chitragupta.payouts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Block direct access to commission rules" ON chitragupta.commission_rules;
CREATE POLICY "Block direct access to commission rules"
  ON chitragupta.commission_rules FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "Block direct access to commission entries" ON chitragupta.commission_entries;
CREATE POLICY "Block direct access to commission entries"
  ON chitragupta.commission_entries FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "Block direct access to referrals" ON chitragupta.referrals;
CREATE POLICY "Block direct access to referrals"
  ON chitragupta.referrals FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "Block direct access to payouts" ON chitragupta.payouts;
CREATE POLICY "Block direct access to payouts"
  ON chitragupta.payouts FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);
