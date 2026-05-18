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
