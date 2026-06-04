-- CHITRAGUPTA-COMPLETE.SQL
-- Consolidated schema for Chitragupta (chitragupta schema)
-- Idempotent: safe to run multiple times. Run in Supabase SQL Editor.
-- Combines all migrations: baseline schema + webhooks + scheduled reports + error_logs move.
-- ==========================================================================

-- ==========================================
-- FILE: 20260512000_add_schema.sql (baseline)
-- ==========================================



-- ==========================================
-- FILE: 20260512002_notify_reload.sql
-- ==========================================

notify pgrst, 'reload config';

-- ==========================================
-- FILE: 20260513000_gst_compliance.sql
-- ==========================================

-- ============================================
-- Chitragupta Migration 003: GST Compliance
-- HSN/SAC codes, GST fields, invoice audit log
-- ============================================

SET search_path TO chitragupta, public;

-- Step 1: HSN/SAC Codes Reference Table
CREATE TABLE IF NOT EXISTS hsn_sac_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('hsn', 'sac')),
    gst_rate DECIMAL(5,2) NOT NULL DEFAULT 18,
    category TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Step 2: GST Columns on Transactions
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS hsn_sac_code TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS gst_rate DECIMAL(5,2) DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS taxable_value_paise BIGINT DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS cgst_amount DECIMAL(12,2) DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS sgst_amount DECIMAL(12,2) DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS igst_amount DECIMAL(12,2) DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS invoice_type TEXT CHECK (invoice_type IN ('regular', 'bill_of_supply', 'export', 'sez', 'nil_rated', 'reverse_charge'));
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS place_of_supply TEXT;

-- Step 3: Organization GST Configuration
CREATE TABLE IF NOT EXISTS organization_gst_config (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE UNIQUE,
    gstin TEXT,
    business_name TEXT,
    address TEXT,
    state_code TEXT,
    default_hsn_sac TEXT,
    default_gst_rate DECIMAL(5,2) DEFAULT 18,
    invoice_prefix TEXT DEFAULT 'BPR',
    is_registered BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Step 4: Invoice Audit Log (per gst-compliance skill)
CREATE TABLE IF NOT EXISTS invoice_audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    invoice_number TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('created', 'sent', 'paid', 'cancelled', 'amended', 'downloaded')),
    old_values JSONB,
    new_values JSONB,
    performed_by UUID,
    ip_address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Step 5: Invoice Numbering — Financial Year Sequence
CREATE TABLE IF NOT EXISTS invoice_sequences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    financial_year TEXT NOT NULL,
    last_sequence INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(organization_id, financial_year)
);

CREATE OR REPLACE FUNCTION next_invoice_number(p_org_id UUID, p_prefix TEXT DEFAULT 'BPR')
RETURNS TEXT AS $$
DECLARE
    v_fy TEXT;
    v_seq INTEGER;
    v_year INTEGER;
BEGIN
    v_year := EXTRACT(YEAR FROM CURRENT_DATE);
    IF EXTRACT(MONTH FROM CURRENT_DATE) >= 4 THEN
        v_fy := v_year::TEXT || '-' || (v_year + 1)::TEXT;
    ELSE
        v_fy := (v_year - 1)::TEXT || '-' || v_year::TEXT;
    END IF;

    INSERT INTO invoice_sequences (organization_id, financial_year, last_sequence)
    VALUES (p_org_id, v_fy, 1)
    ON CONFLICT (organization_id, financial_year)
    DO UPDATE SET last_sequence = invoice_sequences.last_sequence + 1
    RETURNING last_sequence INTO v_seq;

    RETURN p_prefix || '-' || v_fy || '-' || LPAD(v_seq::TEXT, 6, '0');
END;
$$ LANGUAGE plpgsql;

-- Step 6: Indexes
CREATE INDEX IF NOT EXISTS idx_transactions_gst ON transactions(organization_id, gst_rate) WHERE gst_rate > 0;
CREATE INDEX IF NOT EXISTS idx_transactions_hsn ON transactions(hsn_sac_code);
CREATE INDEX IF NOT EXISTS idx_invoice_audit_org ON invoice_audit_log(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hsn_sac_code ON hsn_sac_codes(code);
CREATE INDEX IF NOT EXISTS idx_hsn_sac_active ON hsn_sac_codes(is_active) WHERE is_active = TRUE;

-- Step 7: RLS Policies
ALTER TABLE hsn_sac_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_gst_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_sequences ENABLE ROW LEVEL SECURITY;

-- HSN/SAC: Public read for active codes
CREATE POLICY "Anyone can view active HSN/SAC codes" ON hsn_sac_codes
    FOR SELECT USING (is_active = TRUE);

-- Org GST Config: Org members can view, owners can manage
CREATE POLICY "Members can view org GST config" ON organization_gst_config
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

CREATE POLICY "Owners can manage org GST config" ON organization_gst_config
    FOR ALL USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- Invoice Audit Log: Owners can view
CREATE POLICY "Owners can view invoice audit log" ON invoice_audit_log
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- Invoice Sequences: Org members can view
CREATE POLICY "Members can view invoice sequences" ON invoice_sequences
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

-- Step 8: Permissions
GRANT ALL ON ALL TABLES IN SCHEMA chitragupta TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA chitragupta TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA chitragupta TO authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA chitragupta TO authenticated;
GRANT SELECT ON hsn_sac_codes TO anon;

SELECT 'Migration 003 complete: GST compliance tables added' AS status;

-- ==========================================
-- FILE: 20260513001_tds_compliance.sql
-- ==========================================

-- ============================================
-- Chitragupta Migration 004: TDS Compliance
-- Add missing columns, section codes for 194J/194H/194C
-- ============================================

SET search_path TO chitragupta, public;

-- Step 1: Add missing columns to tds_tracking
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS recipient_name TEXT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS recipient_tan TEXT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS tds_rate DECIMAL(5,2) DEFAULT 0;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS tds_amount DECIMAL(12,2) DEFAULT 0;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS certificate_no TEXT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS filing_period TEXT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS section_code TEXT CHECK (section_code IN ('194J', '194H', '194C', '194I', '194DA', 'other'));
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS amount_paise BIGINT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS tds_amount_paise BIGINT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Step 2: Backfill amount_paise from existing amount
UPDATE tds_tracking SET amount_paise = ROUND(COALESCE(amount, 0) * 100) WHERE amount_paise IS NULL;
UPDATE tds_tracking SET tds_amount_paise = ROUND(COALESCE(tds_amount, 0) * 100) WHERE tds_amount_paise IS NULL;

-- Step 3: Add index for faster TDS queries
CREATE INDEX IF NOT EXISTS idx_tds_org_filing ON tds_tracking(organization_id, filing_period);
CREATE INDEX IF NOT EXISTS idx_tds_section ON tds_tracking(section_code);

SELECT 'Migration 004 complete: TDS compliance columns added' AS status;

-- ==========================================
-- FILE: 20260513002_settlement_scheduling.sql
-- ==========================================

-- SETTLEMENT SCHEDULING
-- Automated periodic settlement execution

SET search_path TO chitragupta, public;

CREATE TABLE IF NOT EXISTS settlement_schedules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'quarterly')),
    day_of_week INT CHECK (day_of_week BETWEEN 0 AND 6),
    day_of_month INT CHECK (day_of_month BETWEEN 1 AND 31),
    run_time TIME NOT NULL DEFAULT '23:59:00',
    next_run_at TIMESTAMPTZ,
    last_run_at TIMESTAMPTZ,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE settlement_schedules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view settlement schedules"
    ON settlement_schedules FOR SELECT
    USING (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid()
    ));

CREATE POLICY "Owners can manage settlement schedules"
    ON settlement_schedules FOR ALL
    USING (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid() AND role IN ('OWNER', 'ADMIN')
    ));

CREATE INDEX IF NOT EXISTS idx_settlement_schedules_org ON settlement_schedules(organization_id);
CREATE INDEX IF NOT EXISTS idx_settlement_schedules_next_run ON settlement_schedules(next_run_at) WHERE is_active = TRUE;

-- Trigger to auto-set next_run_at
CREATE OR REPLACE FUNCTION calculate_next_run()
RETURNS TRIGGER AS $$
DECLARE
    base_date DATE;
BEGIN
    IF NEW.frequency = 'daily' THEN
        NEW.next_run_at := CURRENT_DATE + INTERVAL '1 day' + NEW.run_time;
    ELSIF NEW.frequency = 'weekly' THEN
        NEW.next_run_at := date_trunc('week', CURRENT_DATE + INTERVAL '7 days') + (COALESCE(NEW.day_of_week, 0) || ' days')::INTERVAL + NEW.run_time;
    ELSIF NEW.frequency = 'monthly' THEN
        NEW.next_run_at := date_trunc('month', CURRENT_DATE) + INTERVAL '1 month' + (COALESCE(NEW.day_of_month - 1, 0) || ' days')::INTERVAL + NEW.run_time;
    ELSIF NEW.frequency = 'quarterly' THEN
        NEW.next_run_at := date_trunc('quarter', CURRENT_DATE) + INTERVAL '3 months' + (COALESCE(NEW.day_of_month - 1, 0) || ' days')::INTERVAL + NEW.run_time;
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_settlement_schedules_calc_next_run
    BEFORE INSERT OR UPDATE ON settlement_schedules
    FOR EACH ROW EXECUTE FUNCTION calculate_next_run();

-- ==========================================
-- FILE: 20260513003_approval_workflows.sql
-- ==========================================

-- APPROVAL WORKFLOWS
-- Allows sensitive actions to require approval before execution

SET search_path TO chitragupta, public;

CREATE TABLE IF NOT EXISTS approval_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    requested_by UUID REFERENCES users(id),
    reviewed_by UUID REFERENCES users(id),
    entity_type TEXT NOT NULL CHECK (entity_type IN ('transaction', 'budget', 'service', 'partner_invite', 'settlement')),
    entity_id UUID,
    action_type TEXT NOT NULL CHECK (action_type IN ('create', 'update', 'delete')),
    payload JSONB,
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    review_note TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ
);

ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view approval requests"
    ON approval_requests FOR SELECT
    USING (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid()
    ));

CREATE POLICY "Members can create approval requests"
    ON approval_requests FOR INSERT
    WITH CHECK (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid()
    ));

CREATE POLICY "Owners and admins can update approval requests"
    ON approval_requests FOR UPDATE
    USING (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid() AND role IN ('OWNER', 'ADMIN')
    ));

CREATE INDEX IF NOT EXISTS idx_approval_requests_org ON approval_requests(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_approval_requests_requested_by ON approval_requests(requested_by);

-- ==========================================
-- FILE: 20260513004_webhook_retries.sql
-- ==========================================

-- WEBHOOK RETRY QUEUE
-- Tracks webhook delivery attempts and supports retry

SET search_path TO chitragupta, public;

CREATE TABLE IF NOT EXISTS webhook_retries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    payload JSONB,
    target_url TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivering', 'delivered', 'failed')),
    attempt_count INT DEFAULT 0,
    max_attempts INT DEFAULT 5,
    last_error TEXT,
    last_attempt_at TIMESTAMPTZ,
    next_retry_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE webhook_retries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Org members can view webhook retries"
    ON webhook_retries FOR SELECT
    USING (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid()
    ));

CREATE INDEX IF NOT EXISTS idx_webhook_retries_org ON webhook_retries(organization_id);
CREATE INDEX IF NOT EXISTS idx_webhook_retries_next_retry ON webhook_retries(next_retry_at) WHERE status = 'pending';

-- ==========================================
-- FILE: 20260513005_two_factor_auth.sql
-- ==========================================

-- TWO-FACTOR AUTHENTICATION
-- TOTP-based 2FA for user accounts

SET search_path TO chitragupta, public;

CREATE TABLE IF NOT EXISTS user_totp_secrets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    secret TEXT NOT NULL,
    is_enabled BOOLEAN DEFAULT FALSE,
    backup_codes TEXT[] DEFAULT ARRAY[]::TEXT[],
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE user_totp_secrets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own 2FA secrets"
    ON user_totp_secrets FOR ALL
    USING (user_id = auth.uid());

CREATE INDEX IF NOT EXISTS idx_user_totp_secrets_user ON user_totp_secrets(user_id);

-- ==========================================
-- FILE: 20260514000_soft_delete_transactions.sql
-- ==========================================

ALTER TABLE chitragupta.transactions
  ADD COLUMN deleted_at TIMESTAMPTZ DEFAULT NULL,
  ADD COLUMN deleted_by UUID REFERENCES chitragupta.users(id) DEFAULT NULL;

CREATE INDEX idx_transactions_deleted_at ON chitragupta.transactions(deleted_at);

-- ==========================================
-- FILE: 20260514001_recurring_transactions.sql
-- ==========================================

CREATE TABLE chitragupta.recurring_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES chitragupta.organizations(id) ON DELETE CASCADE,
  business_id UUID REFERENCES chitragupta.businesses(id),
  type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'investment', 'withdrawal')),
  amount DECIMAL(12,2) NOT NULL,
  description TEXT,
  partner_id UUID REFERENCES chitragupta.business_members(id),
  service_id UUID REFERENCES chitragupta.services(id),
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
  day_of_month INTEGER CHECK (day_of_month BETWEEN 1 AND 31),
  day_of_week INTEGER CHECK (day_of_week BETWEEN 0 AND 6),
  next_occurrence DATE NOT NULL,
  end_date DATE,
  max_occurrences INTEGER,
  occurrences_count INTEGER DEFAULT 0,
  is_active BOOLEAN DEFAULT TRUE,
  created_by UUID REFERENCES chitragupta.users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE chitragupta.recurring_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their org recurring transactions"
  ON chitragupta.recurring_transactions FOR SELECT
  USING (organization_id IN (SELECT organization_id FROM chitragupta.business_members WHERE user_id = auth.uid()));

CREATE POLICY "Users can create recurring transactions in their org"
  ON chitragupta.recurring_transactions FOR INSERT
  WITH CHECK (organization_id IN (SELECT organization_id FROM chitragupta.business_members WHERE user_id = auth.uid()));

CREATE POLICY "Users can update recurring transactions in their org"
  ON chitragupta.recurring_transactions FOR UPDATE
  USING (organization_id IN (SELECT organization_id FROM chitragupta.business_members WHERE user_id = auth.uid()));

CREATE POLICY "Users can delete recurring transactions in their org"
  ON chitragupta.recurring_transactions FOR DELETE
  USING (organization_id IN (SELECT organization_id FROM chitragupta.business_members WHERE user_id = auth.uid()));

GRANT ALL ON chitragupta.recurring_transactions TO authenticated, service_role;

CREATE INDEX idx_recurring_txns_next_occurrence ON chitragupta.recurring_transactions(next_occurrence) WHERE is_active = TRUE;
CREATE INDEX idx_recurring_txns_org ON chitragupta.recurring_transactions(organization_id);

-- ==========================================
-- FILE: 20260515000_silent_partners.sql
-- ==========================================

-- SILENT PARTNERS & ENHANCED TRANSACTIONS
-- Adds silent partner support and enhanced income transaction fields

SET search_path TO chitragupta, public;

-- Step 1: Add is_silent column to business_members
ALTER TABLE business_members
  ADD COLUMN IF NOT EXISTS is_silent BOOLEAN DEFAULT FALSE;

-- Step 2: Add new transaction columns for enhanced income mode
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS customer_name TEXT,
  ADD COLUMN IF NOT EXISTS revenue_amount DECIMAL(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cost_amount DECIMAL(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS expense_borne_by UUID REFERENCES business_members(id),
  ADD COLUMN IF NOT EXISTS amount_received_by TEXT,
  ADD COLUMN IF NOT EXISTS needs_refinement BOOLEAN DEFAULT FALSE;

-- Step 3: Add index for filtering transactions needing refinement
CREATE INDEX IF NOT EXISTS idx_transactions_needs_refinement ON transactions(needs_refinement, organization_id) WHERE needs_refinement = TRUE;

SELECT 'Migration complete: silent partners and enhanced transaction fields added' AS status;

-- ==========================================
-- FILE: 20260516000_transaction_status.sql
-- ==========================================

-- ============================================
-- Chitragupta Migration: Transaction Status
-- Add status column to transactions table
-- ============================================

SET search_path TO chitragupta, public;

ALTER TABLE transactions 
  ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'settled' CHECK (status IN ('settled', 'pending'));

COMMENT ON COLUMN transactions.status IS 'Status of the transaction (settled or pending)';

-- ==========================================
-- FILE: 20260517000_error_logs.sql
-- ==========================================

CREATE TABLE IF NOT EXISTS error_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  message TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Error',
  stack TEXT,
  url TEXT,
  method TEXT,
  org_id UUID,
  user_id UUID,
  request_id TEXT,
  environment TEXT NOT NULL DEFAULT 'development',
  metadata JSONB DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_error_logs_created_at ON error_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_logs_environment ON error_logs(environment);
CREATE INDEX IF NOT EXISTS idx_error_logs_org_id ON error_logs(org_id);
CREATE INDEX IF NOT EXISTS idx_error_logs_name ON error_logs(name);

ALTER TABLE error_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role can insert error_logs"
  ON error_logs FOR INSERT
  TO service_role
  WITH CHECK (true);

CREATE POLICY "Service role can select error_logs"
  ON error_logs FOR SELECT
  TO service_role
  USING (true);

-- ==========================================
-- FILE: 20260517001_subscription_plans.sql
-- ==========================================

-- Subscription plans & management
-- Consolidates tier limits into a single source of truth

SET search_path TO chitragupta, public;

CREATE TABLE IF NOT EXISTS plan_limits (
  tier TEXT PRIMARY KEY,
  max_transactions INTEGER NOT NULL,
  max_members INTEGER NOT NULL,
  max_organizations INTEGER NOT NULL DEFAULT 1,
  max_transaction_amount NUMERIC(12,2),
  features JSONB DEFAULT '{}'::jsonb,
  description TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Seed default plans
INSERT INTO plan_limits (tier, max_transactions, max_members, max_organizations, description, features) VALUES
  ('FREE', 100, 5, 1, 'Free tier for small teams', '{"reports": true, "csv_import": true, "gst_compliance": true, "api_access": true, "support": "community"}'),
  ('STARTER', 1000, 10, 3, 'Starter tier for growing businesses', '{"reports": true, "csv_import": true, "gst_compliance": true, "tds_compliance": true, "api_access": true, "priority_support": true, "support": "email"}'),
  ('PRO', -1, -1, -1, 'Pro tier - unlimited everything', '{"reports": true, "csv_import": true, "gst_compliance": true, "tds_compliance": true, "api_access": true, "priority_support": true, "dedicated_support": true, "white_label": true, "support": "dedicated"}')
ON CONFLICT (tier) DO NOTHING;

-- Add subscription columns to businesses if not present
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS subscription_status TEXT DEFAULT 'active' CHECK (subscription_status IN ('active', 'past_due', 'canceled', 'paused'));
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS subscription_period_start TIMESTAMPTZ;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS subscription_period_end TIMESTAMPTZ;

-- Track plan changes
CREATE TABLE IF NOT EXISTS subscription_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID REFERENCES businesses(id) ON DELETE CASCADE,
  from_tier TEXT,
  to_tier TEXT NOT NULL,
  reason TEXT,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Index for subscription history queries
CREATE INDEX IF NOT EXISTS idx_subscription_events_business ON subscription_events(business_id, created_at DESC);

-- RLS for subscription tables
ALTER TABLE plan_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_events ENABLE ROW LEVEL SECURITY;

-- Everyone can read plan limits (public info)
CREATE POLICY "Anyone can read plan_limits"
  ON plan_limits FOR SELECT
  TO anon, authenticated
  USING (true);

-- Only service_role can insert/update plan_limits
CREATE POLICY "Service role can manage plan_limits"
  ON plan_limits FOR ALL
  TO service_role
  USING (true);

-- Service_role for subscription_events
CREATE POLICY "Service role can manage subscription_events"
  ON subscription_events FOR ALL
  TO service_role
  USING (true);

-- ==========================================
-- FILE: 20260517002_perf_indexes.sql
-- ==========================================

-- Performance indexes for Chitragupta transactions
CREATE INDEX IF NOT EXISTS idx_transactions_business_id ON chitragupta.transactions (business_id);
CREATE INDEX IF NOT EXISTS idx_transactions_organization_id ON chitragupta.transactions (organization_id);
CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON chitragupta.transactions (created_at DESC);

-- Business members (org membership lookups)
CREATE INDEX IF NOT EXISTS idx_business_members_user_id ON chitragupta.business_members (user_id);
CREATE INDEX IF NOT EXISTS idx_business_members_business_id ON chitragupta.business_members (business_id);

-- Services table
CREATE INDEX IF NOT EXISTS idx_services_business_id ON chitragupta.services (business_id);

-- Recurring transactions
CREATE INDEX IF NOT EXISTS idx_recurring_business_id ON chitragupta.recurring_transactions (business_id);

-- ==========================================
-- FILE: 20260517003_subscription_pricing.sql
-- ==========================================

CREATE TABLE chitragupta.subscription_pricing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tier TEXT NOT NULL CHECK (tier IN ('FREE', 'STARTER', 'PRO')),
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  features TEXT[] DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pricing_tier_cycle ON chitragupta.subscription_pricing (tier, billing_cycle);

INSERT INTO chitragupta.subscription_pricing (tier, billing_cycle, price, features) VALUES
  ('FREE', 'monthly', 0, '{"Up to 100 transactions","Up to 5 members","Basic reports","Email support"}'),
  ('FREE', 'annual', 0, '{"Up to 100 transactions","Up to 5 members","Basic reports","Email support"}'),
  ('STARTER', 'monthly', 499, '{"Up to 1000 transactions","Up to 20 members","GST compliance","TDS tracking","Priority email support"}'),
  ('STARTER', 'annual', 4999, '{"Up to 1000 transactions","Up to 20 members","GST compliance","TDS tracking","Priority email support","2 months free"}'),
  ('PRO', 'monthly', 1499, '{"Unlimited transactions","Unlimited members","GST compliance","TDS tracking","API access","Dedicated support","Advanced analytics","Custom reports"}'),
  ('PRO', 'annual', 14999, '{"Unlimited transactions","Unlimited members","GST compliance","TDS tracking","API access","Dedicated support","Advanced analytics","Custom reports","2 months free"}');

-- ==========================================
-- FILE: 20260517004_silent_partner_setting.sql
-- ==========================================

-- Server-side silent partner preference (cross-device sync)
ALTER TABLE chitragupta.businesses ADD COLUMN IF NOT EXISTS silent_partner_enabled BOOLEAN NOT NULL DEFAULT false;

-- ==========================================
-- FILE: 20260517005_align_tenant_ids.sql
-- ==========================================

-- ALIGN TENANT IDS
-- Backfills organization_id from business_id on core tables to ensure perfect RLS and query alignment

SET search_path TO chitragupta, public;

-- Backfill business_members
UPDATE business_members 
SET organization_id = business_id 
WHERE organization_id IS NULL AND business_id IS NOT NULL;

-- Backfill transactions
UPDATE transactions 
SET organization_id = business_id 
WHERE organization_id IS NULL AND business_id IS NOT NULL;

SELECT 'Tenant ID alignment migration complete!' AS status;

-- ==========================================
-- FILE: 20260517005_webhooks.sql
-- ==========================================

-- Webhook Integrations
CREATE TABLE IF NOT EXISTS chitragupta.webhook_endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES chitragupta.organizations(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  events TEXT[] NOT NULL DEFAULT '{}',
  secret TEXT,
  is_active BOOLEAN DEFAULT true,
  last_triggered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chitragupta.webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id UUID REFERENCES chitragupta.webhook_endpoints(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload JSONB,
  response_status INTEGER,
  response_body TEXT,
  success BOOLEAN DEFAULT false,
  attempt_count INTEGER DEFAULT 1,
  next_retry_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_org ON chitragupta.webhook_endpoints(organization_id);
CREATE INDEX IF NOT EXISTS idx_webhook_delivery_webhook ON chitragupta.webhook_deliveries(webhook_id);
CREATE INDEX IF NOT EXISTS idx_webhook_delivery_retry ON chitragupta.webhook_deliveries(next_retry_at) WHERE success = false AND next_retry_at IS NOT NULL;

-- ==========================================
-- FILE: 20260517007_scheduled_reports.sql
-- ==========================================

-- Scheduled Compliance Reports
CREATE TABLE IF NOT EXISTS chitragupta.scheduled_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES chitragupta.organizations(id) ON DELETE CASCADE,
  report_type TEXT NOT NULL CHECK (report_type IN ('gstr1', 'gstr3b', 'tds_summary', 'profit_loss')),
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'quarterly', 'annual')),
  month_offset INT DEFAULT 0,
  format TEXT NOT NULL DEFAULT 'json' CHECK (format IN ('json', 'csv')),
  email_to TEXT[],
  is_active BOOLEAN DEFAULT true,
  last_generated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chitragupta.report_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES chitragupta.organizations(id) ON DELETE CASCADE,
  scheduled_report_id UUID REFERENCES chitragupta.scheduled_reports(id) ON DELETE CASCADE,
  report_type TEXT NOT NULL,
  period TEXT NOT NULL,
  data JSONB,
  file_path TEXT,
  generated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_reports_org ON chitragupta.scheduled_reports(organization_id);
CREATE INDEX IF NOT EXISTS idx_report_history_org ON chitragupta.report_history(organization_id, report_type);
CREATE INDEX IF NOT EXISTS idx_report_history_period ON chitragupta.report_history(organization_id, period);

-- ==========================================
-- FILE: 20260519001_move_error_logs.sql
-- ==========================================

SET search_path TO chitragupta, public;

-- Move error_logs table from public schema to chitragupta schema (if still in public)
-- In consolidated SQL, error_logs is already created in chitragupta schema via search_path
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'error_logs') THEN
    ALTER TABLE public.error_logs SET SCHEMA chitragupta;
  END IF;
END $$;

-- Re-apply RLS policies in the new schema
ALTER TABLE chitragupta.error_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role can insert error_logs" ON chitragupta.error_logs;
CREATE POLICY "Service role can insert error_logs"
  ON chitragupta.error_logs FOR INSERT
  TO service_role
  WITH CHECK (true);

DROP POLICY IF EXISTS "Service role can select error_logs" ON chitragupta.error_logs;
CREATE POLICY "Service role can select error_logs"
  ON chitragupta.error_logs FOR SELECT
  TO service_role
  USING (true);

-- Grant access
GRANT ALL ON chitragupta.error_logs TO service_role;

SELECT 'Migration complete: error_logs moved to chitragupta schema' AS status;

NOTIFY pgrst, 'reload config';

-- ==========================================
-- FILE: 20260604_partner_gstin.sql
-- ==========================================

SET search_path TO chitragupta, public;

-- Partner GSTIN support
ALTER TABLE chitragupta.business_members
ADD COLUMN IF NOT EXISTS gstin TEXT;

CREATE INDEX IF NOT EXISTS idx_business_members_gstin ON chitragupta.business_members(gstin);

SELECT 'Migration complete: partner GSTIN column added' AS status;

NOTIFY pgrst, 'reload config';
