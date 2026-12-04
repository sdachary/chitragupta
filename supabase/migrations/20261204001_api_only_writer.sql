-- ============================================================================
-- The API is the only writer (KAN-136).
--
-- KAN-125 moved the app's database access behind the API. That was a
-- convention, not a database fact: the grants were still there, and a grant
-- is what the database enforces.
--
-- What was actually open (measured on the live database, 2026-12-04):
--
--   * `authenticated` held INSERT/UPDATE/DELETE/TRUNCATE on 28 of the 73
--     tables in this schema. RLS did not save it - TRUNCATE ignores row-level
--     security, and an UPDATE that passed the policy still wrote:
--       SET LOCAL ROLE authenticated; TRUNCATE chitragupta.audit_logs;   -- ok
--       SET LOCAL ROLE authenticated; UPDATE chitragupta.users ...;       -- ok
--
--   * `anon` held SELECT on three reference tables. That part is deliberate
--     and stays: the plan prices and the HSN/SAC codes are public.
--
--   * `ALTER DEFAULT PRIVILEGES` existed for one role only and revoked
--     nothing, so a table created tomorrow could arrive with browser write
--     grants that nobody chose. The silent hole.
--
-- The rule from now on:
--
--   service_role   the API's database identity, and the only role that
--                  writes. It bypasses RLS, which is why it is the one that
--                  holds the grants.
--   anon           reads exactly three reference tables. Writes nothing.
--   authenticated  nothing at all - not a table, not a sequence, not a
--                  function. The browser never speaks to PostgREST
--                  (lib/supabase/client.ts throws on every query), so this
--                  costs the product nothing.
--
-- RLS is switched on for every table as the second line of defence, and the
-- default privileges of both creating roles (admin, postgres) are set so a
-- new table, sequence or function cannot arrive with a silent grant.
-- ============================================================================

\set ON_ERROR_STOP on

\echo '--- 1. the browser roles lose every write privilege ---'

REVOKE ALL ON ALL TABLES IN SCHEMA chitragupta FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA chitragupta FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA chitragupta FROM PUBLIC, anon, authenticated;

-- The API keeps everything it needs, on every object in the schema.
GRANT ALL ON ALL TABLES IN SCHEMA chitragupta TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA chitragupta TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA chitragupta TO service_role;

-- The public reference data stays readable without an account.
GRANT SELECT ON chitragupta.plan_limits TO anon;
GRANT SELECT ON chitragupta.subscription_pricing TO anon;
GRANT SELECT ON chitragupta.hsn_sac_codes TO anon;

\echo '--- 2. RLS on every table ---'

-- The second line of defence. service_role bypasses RLS (rolbypassrls), so
-- this costs the API nothing; it stops a grant mistake from reaching the
-- data. The three reference tables keep their SELECT policies.
DO $$
DECLARE
  v_table record;
BEGIN
  FOR v_table IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'chitragupta'
       AND c.relkind = 'r'
       AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE chitragupta.%I ENABLE ROW LEVEL SECURITY', v_table.relname);
  END LOOP;
END $$;

\echo '--- 3. new objects get the same decision by default ---'

-- Without this, a table created next week inherits whatever the creating
-- role's defaults say and nobody notices - which is how 28 write grants on
-- `authenticated` came to exist in the first place.

ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta
  GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta
  GRANT ALL ON SEQUENCES TO service_role;
-- The creating role is named because it is the role that may execute what it
-- creates; service_role is the API.
ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta
  GRANT EXECUTE ON FUNCTIONS TO admin, service_role;

-- postgres owns 13 of the tables and has no default privileges at all.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta
  GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta
  GRANT ALL ON SEQUENCES TO service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta
  GRANT EXECUTE ON FUNCTIONS TO postgres, service_role;

-- A new TABLE or SEQUENCE in this schema is now safe by itself: it gets the
-- owner and service_role, and nothing else.
--
-- A new FUNCTION is not, and PostgreSQL is the reason. The built-in default
-- for a function is EXECUTE for PUBLIC, and a schema-scoped default can only
-- ADD to it: `ALTER DEFAULT PRIVILEGES ... IN SCHEMA chitragupta REVOKE
-- EXECUTE ON FUNCTIONS FROM PUBLIC` creates no pg_default_acl row at all
-- (measured on PostgreSQL 16). The default privileges are therefore NOT set
-- globally for these roles: the other schemas on this cluster - public,
-- bepara, udhyam - carry 73 functions that browser roles are meant to call,
-- and a global revoke would silently break the next one added there.
--
-- So a function created in this schema from now on carries its decision in
-- the migration, like the nine that are already here:
--
--   REVOKE ALL ON FUNCTION chitragupta.<name>(<args>) FROM PUBLIC, anon, authenticated;
--   GRANT EXECUTE ON FUNCTION chitragupta.<name>(<args>) TO service_role;
--
-- and scripts/grants-audit.js fails the build if one appears without it.

\echo '--- verification ---'

DO $$
DECLARE
  v_anon oid := (SELECT oid FROM pg_roles WHERE rolname = 'anon');
  v_auth oid := (SELECT oid FROM pg_roles WHERE rolname = 'authenticated');
  v_svc  oid := (SELECT oid FROM pg_roles WHERE rolname = 'service_role');
  v_bad integer;
  v_missing integer;
  v_rls_off integer;
  v_default integer;
  v_role text;
  v_type "char";
BEGIN
  -- 1. Neither browser role may write anything in this schema.
  SELECT count(*) INTO v_bad
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault(c.relkind, c.relowner))) a
   WHERE n.nspname = 'chitragupta'
     AND c.relkind IN ('r', 'S')
     AND a.grantee IN (v_anon, v_auth)
     AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER');
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'browser roles still hold write privileges on % object(s)', v_bad;
  END IF;

  -- 2. `authenticated` holds nothing at all: no table, no sequence, no
  --    function. The browser has no business in this schema.
  SELECT count(*) INTO v_bad
    FROM (
      SELECT a.grantee
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault(c.relkind, c.relowner))) a
       WHERE n.nspname = 'chitragupta' AND c.relkind IN ('r', 'S')
      UNION ALL
      SELECT a.grantee
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
       WHERE n.nspname = 'chitragupta'
    ) x
   WHERE x.grantee = v_auth;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'authenticated still holds % privilege/privileges in schema chitragupta', v_bad;
  END IF;

  -- 3. `anon` reads exactly the three reference tables, and nothing else.
  SELECT count(*) INTO v_bad
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault(c.relkind, c.relowner))) a
   WHERE n.nspname = 'chitragupta'
     AND c.relkind = 'r'
     AND a.grantee = v_anon
     AND NOT (a.privilege_type = 'SELECT'
              AND c.relname IN ('plan_limits', 'subscription_pricing', 'hsn_sac_codes'));
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'anon holds % unexpected privilege/privileges', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault(c.relkind, c.relowner))) a
   WHERE n.nspname = 'chitragupta'
     AND c.relkind = 'r'
     AND a.grantee = v_anon
     AND a.privilege_type = 'SELECT'
     AND c.relname NOT IN ('plan_limits', 'subscription_pricing', 'hsn_sac_codes');
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'anon can read % table(s) it should not', v_bad;
  END IF;

  -- 4. service_role can write every table. It is the API.
  SELECT count(*) INTO v_missing
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'chitragupta'
     AND c.relkind = 'r'
     AND NOT EXISTS (
       SELECT 1
         FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
        WHERE a.grantee = v_svc
          AND a.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE'));
  IF v_missing > 0 THEN
    RAISE EXCEPTION 'service_role cannot write % table(s)', v_missing;
  END IF;

  -- 5. Every table has RLS on.
  SELECT count(*) INTO v_rls_off
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'chitragupta'
     AND c.relkind = 'r'
     AND NOT c.relrowsecurity;
  IF v_rls_off > 0 THEN
    RAISE EXCEPTION '% table(s) still have row-level security off', v_rls_off;
  END IF;

  -- 6. Both creating roles carry the default decision, for tables,
  --    sequences and functions.
  FOREACH v_role IN ARRAY ARRAY['admin', 'postgres'] LOOP
    FOREACH v_type IN ARRAY ARRAY['r', 'S', 'f'] LOOP
      SELECT count(*) INTO v_default
        FROM pg_default_acl d
       WHERE d.defaclrole = (SELECT oid FROM pg_roles WHERE rolname = v_role)
         AND d.defaclnamespace = 'chitragupta'::regnamespace
         AND d.defaclobjtype = v_type;
      IF v_default = 0 THEN
        RAISE EXCEPTION 'no default privileges for role % on % objects in schema chitragupta', v_role, v_type;
      END IF;
    END LOOP;
  END LOOP;

  -- 7. No default privileges hand anything to a browser role.
  SELECT count(*) INTO v_bad
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
   WHERE d.defaclnamespace = 'chitragupta'::regnamespace
     AND a.grantee IN (0, v_anon, v_auth);
  IF v_bad > 0 THEN
    RAISE EXCEPTION '% default privilege/privileges go to a browser role', v_bad;
  END IF;

  RAISE NOTICE 'service_role is the only writer; anon reads 3 reference tables; RLS on every table';
END $$;

NOTIFY pgrst, 'reload schema';
