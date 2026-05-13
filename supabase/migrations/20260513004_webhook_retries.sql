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
