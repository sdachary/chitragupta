SET search_path TO chitragupta, public;

-- Move error_logs table from public schema to chitragupta schema
-- This ensures captureException (which uses SUPABASE_SCHEMA=chitragupta) can actually log errors
ALTER TABLE public.error_logs SET SCHEMA chitragupta;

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
