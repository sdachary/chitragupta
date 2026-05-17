-- Error tracking table (replaces Sentry for Phase 1)
-- Stores captured exceptions from the Worker for debugging & monitoring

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

-- Indexes for querying
CREATE INDEX IF NOT EXISTS idx_error_logs_created_at ON error_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_error_logs_environment ON error_logs(environment);
CREATE INDEX IF NOT EXISTS idx_error_logs_org_id ON error_logs(org_id);
CREATE INDEX IF NOT EXISTS idx_error_logs_name ON error_logs(name);

-- Row-level security: only service_role can insert/select
ALTER TABLE error_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Service role can insert error_logs"
  ON error_logs FOR INSERT
  TO service_role
  WITH CHECK (true);

CREATE POLICY "Service role can select error_logs"
  ON error_logs FOR SELECT
  TO service_role
  USING (true);

-- Auto-cleanup: delete logs older than 90 days
CREATE INDEX IF NOT EXISTS idx_error_logs_cleanup ON error_logs(created_at) WHERE created_at < NOW() - INTERVAL '90 days';
