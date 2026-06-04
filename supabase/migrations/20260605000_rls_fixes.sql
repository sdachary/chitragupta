-- Fix RLS gaps identified by Supabase linter:
--   1. subscription_pricing — RLS disabled (public pricing data)
--   2. webhook_endpoints — RLS disabled + has 'secret' column exposed
--   3. webhook_deliveries — RLS disabled

-- 1. subscription_pricing: public read-only (pricing is intentionally public)
ALTER TABLE chitragupta.subscription_pricing ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Anyone can view subscription pricing"
  ON chitragupta.subscription_pricing
  FOR SELECT
  USING (true);

-- 2. webhook_endpoints: org-scoped access, exclude secret from anonymous
ALTER TABLE chitragupta.webhook_endpoints ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Org members can view webhook endpoints"
  ON chitragupta.webhook_endpoints
  FOR SELECT
  USING (
    organization_id IN (
      SELECT organization_id FROM chitragupta.business_members WHERE user_id = auth.uid()
    )
  );

CREATE POLICY "Org admins can manage webhook endpoints"
  ON chitragupta.webhook_endpoints
  FOR ALL
  USING (
    organization_id IN (
      SELECT organization_id FROM chitragupta.business_members
      WHERE user_id = auth.uid() AND role IN ('OWNER', 'ADMIN')
    )
  )
  WITH CHECK (
    organization_id IN (
      SELECT organization_id FROM chitragupta.business_members
      WHERE user_id = auth.uid() AND role IN ('OWNER', 'ADMIN')
    )
  );

-- 3. webhook_deliveries: org-scoped via webhook_endpoints join
ALTER TABLE chitragupta.webhook_deliveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Org members can view webhook deliveries"
  ON chitragupta.webhook_deliveries
  FOR SELECT
  USING (
    webhook_id IN (
      SELECT we.id FROM chitragupta.webhook_endpoints we
      WHERE we.organization_id IN (
        SELECT organization_id FROM chitragupta.business_members
        WHERE user_id = auth.uid()
      )
    )
  );
