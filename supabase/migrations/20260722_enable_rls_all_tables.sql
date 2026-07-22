-- Enable RLS on all tables + clean up public schema
-- Run in Supabase SQL Editor with service_role or superuser

SET search_path TO chitragupta, public;

-- ================================
-- Enable RLS on every chitragupta schema table (idempotent)
-- ================================
DO $$ DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'chitragupta' AND tablename NOT IN ('schema_migrations')
  LOOP
    EXECUTE format('ALTER TABLE chitragupta.%I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;

-- ================================
-- Same for any remaining public schema tables (move them)
-- ================================
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'error_logs') THEN
    ALTER TABLE public.error_logs SET SCHEMA chitragupta;
  END IF;
END $$;

-- ================================
-- Revoke anon permissions on public schema tables
-- ================================
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;
