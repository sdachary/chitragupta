-- ============================================================================
-- Lock the anon role down.
--
-- The anon key is public. It ships inside the frontend bundle, so it is in
-- every visitor's hands. It held ALL privileges on every table in this
-- schema — SELECT, INSERT, UPDATE, DELETE, TRUNCATE — which meant anyone
-- could read live tenant rows and write into them through PostgREST without
-- signing in.
--
-- Nothing needs it:
--   * the Worker talks to the database with the service role
--     (getSupabaseAdmin), which bypasses RLS and keeps full access;
--   * the frontend never calls PostgREST directly — it goes through the
--     Worker with a Better-Auth session;
--   * the only anon client in the code is a fallback for a missing service
--     key, which is a misconfiguration that should fail loudly.
--
-- What stays public is the reference data a visitor can read without an
-- account: the plans, their prices, and the HSN/SAC codes.
--
-- RLS is still off (deferred), so this is a GRANT-level lock, not a
-- row-level one. The authenticated role keeps its table grants for the day
-- the policies arrive.
-- ============================================================================

\set ON_ERROR_STOP on

\echo '--- 1. tables and sequences ---'

REVOKE ALL ON ALL TABLES IN SCHEMA chitragupta FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA chitragupta FROM anon;

GRANT SELECT ON chitragupta.plan_limits TO anon;
GRANT SELECT ON chitragupta.subscription_pricing TO anon;
GRANT SELECT ON chitragupta.hsn_sac_codes TO anon;

\echo '--- 2. functions ---'

-- Invoice numbers are allocated by the database. anon has no business
-- burning them, and a caller can pass its own prefix to next_invoice_number.
REVOKE EXECUTE ON FUNCTION chitragupta.next_invoice_number(uuid, text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION chitragupta.next_seller_invoice_number() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION chitragupta.calculate_ownership_percentage(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION chitragupta.next_invoice_number(uuid, text) TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.next_seller_invoice_number() TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.calculate_ownership_percentage(uuid) TO service_role, authenticated;

\echo '--- verification ---'

DO $$
DECLARE
  v_leaks integer;
  v_public_reads integer;
BEGIN
  -- Any table the anon role can read must be one of the three reference
  -- tables. Anything else is a leak.
  SELECT count(*) INTO v_leaks
    FROM information_schema.role_table_grants g
    JOIN information_schema.tables t
      ON t.table_schema = g.table_schema AND t.table_name = g.table_name
   WHERE g.table_schema = 'chitragupta'
     AND g.grantee = 'anon'
     AND t.table_type = 'BASE TABLE'
     AND g.table_name NOT IN ('plan_limits', 'subscription_pricing', 'hsn_sac_codes');

  IF v_leaks > 0 THEN
    RAISE EXCEPTION 'anon still holds privileges on % tenant table(s)', v_leaks;
  END IF;

  SELECT count(*) INTO v_public_reads
    FROM information_schema.role_table_grants
   WHERE table_schema = 'chitragupta'
     AND grantee = 'anon'
     AND table_name IN ('plan_limits', 'subscription_pricing', 'hsn_sac_codes')
     AND privilege_type = 'SELECT';

  IF v_public_reads <> 3 THEN
    RAISE EXCEPTION 'anon can read % of the 3 reference tables, expected 3', v_public_reads;
  END IF;

  RAISE NOTICE 'anon holds no tenant table privileges; 3 reference tables readable';
END $$;

\echo '--- done ---'
