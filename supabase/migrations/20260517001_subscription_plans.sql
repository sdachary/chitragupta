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
