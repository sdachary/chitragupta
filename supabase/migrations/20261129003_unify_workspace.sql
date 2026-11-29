-- ============================================================================
-- One tenant, one name — 2026-11-29
--
-- Phase 2, step 2 (docs/PHASE2.md). This file makes the chitragupta schema
-- speak one tenant noun.
--
-- What it found on the live database:
--
--   * `businesses` (6 rows) is the live tenant table. `organizations` has ZERO
--     rows and no foreign keys point at it — but `organization_id` is
--     populated in ten tables, and every one of those values is a
--     `businesses.id`. The code had been writing business ids into a column
--     named for a table that was never populated. `transactions` is split down
--     the middle: 43 rows carry `organization_id`, 18 carry `business_id`,
--     none carry both.
--
--   * So there is no data migration here. There is one id space wearing two
--     names, and this file gives it one name: `workspace_id`.
--
--   * `organizations` duplicates live configuration — it carries its own
--     `plan_limit_transactions` and `plan_limit_members` next to the
--     `plan_limits` table that Phase 1 set to 25 records a day and 2 members.
--     It is dead weight and it goes.
--
-- What it does:
--
--   1. `businesses` -> `workspaces`, `business_members` -> `workspace_members`,
--      `organization_invites` -> `workspace_invites`, `organization_gst_config`
--      -> `workspace_gst_config`.
--   2. Every TENANT table gets `workspace_id`, backfilled with
--      coalesce(business_id, organization_id).
--   3. `business_id` and `organization_id` are dropped everywhere, and the
--      21 foreign keys that pointed at `businesses` are recreated on
--      `workspace_id` with the same delete rules.
--   4. `organizations` is dropped.
--   5. `workspaces` gains `vertical` and `capabilities` — the per-workspace
--      feature flags the product is built on.
--   6. The functions that spoke the old nouns speak the new one:
--      `calculate_ownership_percentage(p_workspace_id)`,
--      `next_invoice_number(p_workspace_id, p_prefix)`.
--   7. anon loses EXECUTE on four functions. The Phase 1 lockdown revoked it
--      from PUBLIC but left explicit anon grants behind, so an anonymous
--      visitor could still call `next_invoice_number` and burn invoice
--      sequences with a prefix of their choosing.
--
-- `workspace_id` goes on tenant tables only. `users`, `consent_records`,
-- `deletion_requests`, `error_logs`, `grievances`, `pii_audit_log` and
-- `user_totp_secrets` stay user-scoped — a user can belong to several
-- workspaces, so a consent record belongs to the person, not to a tenant.
-- `plan_limits`, `subscription_pricing`, `seller_config`, `hsn_sac_codes`,
-- `consent_versions` and `wipe_guard` stay global.
--
-- The verification block at the bottom reads every one of those back.
-- ============================================================================

\set ON_ERROR_STOP on

\echo '--- 1. the tenant tables get their new names ---'

ALTER TABLE chitragupta.businesses RENAME TO workspaces;
ALTER TABLE chitragupta.business_members RENAME TO workspace_members;
ALTER TABLE chitragupta.organization_invites RENAME TO workspace_invites;
ALTER TABLE chitragupta.organization_gst_config RENAME TO workspace_gst_config;

-- The policies ride along with the tables, but their names still say the old
-- noun. Renaming a policy is cosmetic; leaving it would be a lie in
-- pg_policies.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_policies
                WHERE schemaname = 'chitragupta' AND tablename = 'workspaces'
                  AND policyname = 'Block all access to businesses') THEN
        ALTER POLICY "Block all access to businesses" ON chitragupta.workspaces
          RENAME TO "Block all access to workspaces";
    END IF;
END $$;

\echo '--- 2. every tenant table gets workspace_id ---'

-- Tables that only ever had `organization_id`. The value in it is a
-- business id, so it moves across unchanged.
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'approval_requests', 'audit_logs', 'budget_alerts', 'budgets',
        'invoice_audit_log', 'invoice_sequences', 'invoices',
        'workspace_gst_config', 'service_gst_config', 'settlement_schedules',
        'tds_tracking', 'webhook_endpoints', 'webhook_retries'
    ] LOOP
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'chitragupta' AND table_name = t
                          AND column_name = 'workspace_id') THEN
            EXECUTE format('ALTER TABLE chitragupta.%I ADD COLUMN workspace_id uuid', t);
        END IF;
    END LOOP;
END $$;

-- Tables that had BOTH. `business_id` wins where it is set; `organization_id`
-- fills the rows that never got one (the 43 of 61 transactions).
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'workspace_members', 'workspace_invites', 'recurring_transactions',
        'services', 'transactions'
    ] LOOP
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_schema = 'chitragupta' AND table_name = t
                          AND column_name = 'workspace_id') THEN
            EXECUTE format('ALTER TABLE chitragupta.%I ADD COLUMN workspace_id uuid', t);
        END IF;
    END LOOP;
END $$;

-- Backfill before anything is dropped. coalesce, in that order: business_id
-- is the populated one, organization_id is the legacy half.
UPDATE chitragupta.transactions
   SET workspace_id = COALESCE(business_id, organization_id)
 WHERE workspace_id IS NULL;

UPDATE chitragupta.workspace_members SET workspace_id = COALESCE(business_id, organization_id) WHERE workspace_id IS NULL;
UPDATE chitragupta.workspace_invites  SET workspace_id = COALESCE(business_id, organization_id) WHERE workspace_id IS NULL;
UPDATE chitragupta.recurring_transactions SET workspace_id = COALESCE(business_id, organization_id) WHERE workspace_id IS NULL;
UPDATE chitragupta.services           SET workspace_id = COALESCE(business_id, organization_id) WHERE workspace_id IS NULL;

UPDATE chitragupta.approval_requests   SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.audit_logs          SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.budget_alerts       SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.budgets             SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.invoice_audit_log   SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.invoice_sequences   SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.invoices            SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.workspace_gst_config SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.service_gst_config  SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.settlement_schedules SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.tds_tracking        SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.webhook_endpoints   SET workspace_id = organization_id WHERE workspace_id IS NULL;
UPDATE chitragupta.webhook_retries     SET workspace_id = organization_id WHERE workspace_id IS NULL;

\echo '--- 3. the two old columns go ---'

-- The two tables that only ever had business_id: rename it, so the column
-- keeps its indexes and its comments.
ALTER TABLE chitragupta.payment_requests    RENAME COLUMN business_id TO workspace_id;
ALTER TABLE chitragupta.subscription_events RENAME COLUMN business_id TO workspace_id;

-- Renaming a column keeps its foreign key, so these two arrive with the
-- constraint already attached to workspace_id — under the old name.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'payment_requests_business_id_fkey'
                  AND conrelid = 'chitragupta.payment_requests'::regclass) THEN
        ALTER TABLE chitragupta.payment_requests
          RENAME CONSTRAINT payment_requests_business_id_fkey
          TO payment_requests_workspace_id_fkey;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'subscription_events_business_id_fkey'
                  AND conrelid = 'chitragupta.subscription_events'::regclass) THEN
        ALTER TABLE chitragupta.subscription_events
          RENAME CONSTRAINT subscription_events_business_id_fkey
          TO subscription_events_workspace_id_fkey;
    END IF;
END $$;

-- The unique constraints on (organization_id, ...) have to move onto
-- workspace_id BEFORE the column goes, or the uniqueness is lost with it.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'service_gst_config_organization_id_service_id_key'
                  AND conrelid = 'chitragupta.service_gst_config'::regclass) THEN
        ALTER TABLE chitragupta.service_gst_config
          DROP CONSTRAINT service_gst_config_organization_id_service_id_key;
        ALTER TABLE chitragupta.service_gst_config
          ADD CONSTRAINT service_gst_config_workspace_id_service_id_key
          UNIQUE (workspace_id, service_id);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'organization_gst_config_organization_id_key'
                  AND conrelid = 'chitragupta.workspace_gst_config'::regclass) THEN
        ALTER TABLE chitragupta.workspace_gst_config
          DROP CONSTRAINT organization_gst_config_organization_id_key;
        ALTER TABLE chitragupta.workspace_gst_config
          ADD CONSTRAINT workspace_gst_config_workspace_id_key UNIQUE (workspace_id);
    END IF;

    IF EXISTS (SELECT 1 FROM pg_constraint
                WHERE conname = 'invoice_sequences_organization_id_financial_year_key'
                  AND conrelid = 'chitragupta.invoice_sequences'::regclass) THEN
        ALTER TABLE chitragupta.invoice_sequences
          DROP CONSTRAINT invoice_sequences_organization_id_financial_year_key;
        ALTER TABLE chitragupta.invoice_sequences
          ADD CONSTRAINT invoice_sequences_workspace_id_financial_year_key
          UNIQUE (workspace_id, financial_year);
    END IF;
END $$;

-- business_id, on the tables that also carried organization_id.
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'workspace_members', 'workspace_invites', 'recurring_transactions',
        'services', 'transactions'
    ] LOOP
        IF EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'chitragupta' AND table_name = t
                      AND column_name = 'business_id') THEN
            EXECUTE format('ALTER TABLE chitragupta.%I DROP COLUMN business_id', t);
        END IF;
    END LOOP;
END $$;

-- organization_id, everywhere it survived.
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'approval_requests', 'audit_logs', 'budget_alerts', 'budgets',
        'invoice_audit_log', 'invoice_sequences', 'invoices',
        'workspace_gst_config', 'service_gst_config', 'settlement_schedules',
        'tds_tracking', 'transactions', 'webhook_endpoints', 'webhook_retries',
        'workspace_members', 'workspace_invites', 'recurring_transactions',
        'services', 'workspaces', 'users'
    ] LOOP
        IF EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'chitragupta' AND table_name = t
                      AND column_name = 'organization_id') THEN
            EXECUTE format('ALTER TABLE chitragupta.%I DROP COLUMN organization_id', t);
        END IF;
    END LOOP;
END $$;

\echo '--- 4. the foreign keys move onto workspace_id ---'

-- Dropping the columns dropped their foreign keys with them. They are
-- recreated here on workspace_id, with the delete rules they had:
--   CASCADE     — approval_requests, audit_logs, budget_alerts, budgets,
--                 invoice_audit_log, invoice_sequences, invoices,
--                 workspace_gst_config, workspace_invites,
--                 service_gst_config, settlement_schedules,
--                 tds_tracking, webhook_endpoints, webhook_retries
--   NO ACTION   — workspace_members, recurring_transactions, services,
--                 transactions
-- recurring_transactions had one of each (business_id NO ACTION,
-- organization_id CASCADE); the stricter one wins.
-- payment_requests and subscription_events are not here: their column was
-- renamed rather than dropped, so their foreign key came along with it.
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'approval_requests', 'audit_logs', 'budget_alerts', 'budgets',
        'invoice_audit_log', 'invoice_sequences', 'invoices',
        'workspace_gst_config', 'workspace_invites',
        'service_gst_config', 'settlement_schedules',
        'tds_tracking', 'webhook_endpoints', 'webhook_retries'
    ] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_constraint
                        WHERE conname = t || '_workspace_id_fkey') THEN
            EXECUTE format(
                'ALTER TABLE chitragupta.%I ADD CONSTRAINT %I FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE',
                t, t || '_workspace_id_fkey');
        END IF;
    END LOOP;

    FOREACH t IN ARRAY ARRAY[
        'workspace_members', 'recurring_transactions', 'services', 'transactions'
    ] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_constraint
                        WHERE conname = t || '_workspace_id_fkey') THEN
            EXECUTE format(
                'ALTER TABLE chitragupta.%I ADD CONSTRAINT %I FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE NO ACTION',
                t, t || '_workspace_id_fkey');
        END IF;
    END LOOP;
END $$;

\echo '--- 5. organizations goes ---'

-- Zero rows, no foreign keys, and its plan-limit columns duplicate the
-- `plan_limits` table that Phase 1 set to 25/day and 2 members.
DROP TABLE IF EXISTS chitragupta.organizations;

\echo '--- 6. the vertical and the capabilities ---'

-- `vertical` picks the preset; `capabilities` holds the effective set for
-- this workspace. Presets themselves live in code
-- (public/modules/business/capabilities.js) — a table would only add a seed
-- to drift.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'chitragupta' AND table_name = 'workspaces'
                      AND column_name = 'vertical') THEN
        ALTER TABLE chitragupta.workspaces
          ADD COLUMN vertical text NOT NULL DEFAULT 'general';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'chitragupta' AND table_name = 'workspaces'
                      AND column_name = 'capabilities') THEN
        ALTER TABLE chitragupta.workspaces
          ADD COLUMN capabilities jsonb NOT NULL DEFAULT '{}'::jsonb;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'workspaces_vertical_check'
                      AND conrelid = 'chitragupta.workspaces'::regclass) THEN
        ALTER TABLE chitragupta.workspaces
          ADD CONSTRAINT workspaces_vertical_check
          CHECK (vertical IN ('general', 'jewellery'));
    END IF;
END $$;

-- Every existing workspace starts on the general preset.
UPDATE chitragupta.workspaces SET capabilities = '{}'::jsonb WHERE capabilities IS NULL;

\echo '--- 7. the functions speak workspace ---'

-- A parameter cannot be renamed with CREATE OR REPLACE, so the function is
-- dropped and recreated. Dropping it takes its grants with it; they are put
-- back in step 8.
DROP FUNCTION IF EXISTS chitragupta.calculate_ownership_percentage(uuid);

CREATE FUNCTION chitragupta.calculate_ownership_percentage(p_workspace_id uuid)
 RETURNS TABLE(member_id uuid, calculated_percentage numeric)
 LANGUAGE plpgsql
 SET search_path TO 'chitragupta', 'public'
AS $function$
BEGIN
  RETURN QUERY
  WITH member_nets AS (
    SELECT
      bm.id,
      COALESCE(SUM(CASE
        WHEN t.type = 'investment' THEN COALESCE(t.amount_paise, ROUND(t.amount * 100))
        WHEN t.type = 'withdrawal' THEN -COALESCE(t.amount_paise, ROUND(t.amount * 100))
        ELSE 0
      END), 0)::BIGINT as net_paise
    FROM workspace_members bm
    LEFT JOIN transactions t ON t.partner_id = bm.id
    WHERE bm.workspace_id = p_workspace_id
    GROUP BY bm.id
  ),
  totals AS (
    SELECT SUM(CASE WHEN net_paise > 0 THEN net_paise ELSE 0 END) as total_positive
    FROM member_nets
  )
  SELECT
    mn.id,
    CASE
      WHEN t.total_positive > 0 AND mn.net_paise > 0
        THEN ROUND((mn.net_paise::DECIMAL / t.total_positive) * 100, 2)
      WHEN t.total_positive <= 0
        THEN ROUND(100.0 / (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = p_workspace_id), 2)
      ELSE 0
    END
  FROM member_nets mn
  CROSS JOIN totals t;
END;
$function$;

-- The invoice number is allocated against the workspace, and the sequence row
-- now lives in invoice_sequences.workspace_id.
DROP FUNCTION IF EXISTS chitragupta.next_invoice_number(uuid, text);

CREATE FUNCTION chitragupta.next_invoice_number(p_workspace_id uuid, p_prefix text DEFAULT 'BPR'::text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'chitragupta', 'public'
AS $function$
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

    INSERT INTO invoice_sequences (workspace_id, financial_year, last_sequence)
    VALUES (p_workspace_id, v_fy, 1)
    ON CONFLICT (workspace_id, financial_year)
    DO UPDATE SET last_sequence = invoice_sequences.last_sequence + 1
    RETURNING last_sequence INTO v_seq;

    RETURN p_prefix || '-' || v_fy || '-' || LPAD(v_seq::TEXT, 6, '0');
END;
$function$;

-- The trigger that would call it is not attached to anything, but the
-- function is left speaking the new column rather than a dropped one.
-- It gets a search_path like its neighbours: without one it resolves
-- `workspace_members` and `transactions` against the CALLER's search_path,
-- which only works because PostgREST happens to expose chitragupta.
CREATE OR REPLACE FUNCTION chitragupta.trigger_ownership_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'chitragupta', 'public'
AS $function$
BEGIN
  PERFORM calculate_ownership_percentage(NEW.workspace_id);
  RETURN NEW;
END;
$function$;

\echo '--- 8. the grants ---'

-- The Phase 1 lockdown revoked EXECUTE from PUBLIC but left explicit anon
-- grants on four functions. anon is the public key: it ships in the frontend
-- bundle. An anonymous caller could allocate invoice numbers — with a prefix
-- of their choosing — and run the ownership calculation over any workspace.
REVOKE ALL ON FUNCTION chitragupta.calculate_ownership_percentage(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.next_invoice_number(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.calculate_next_run() FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.trigger_ownership_update() FROM PUBLIC;

REVOKE ALL ON FUNCTION chitragupta.calculate_ownership_percentage(uuid) FROM anon;
REVOKE ALL ON FUNCTION chitragupta.next_invoice_number(uuid, text) FROM anon;
REVOKE ALL ON FUNCTION chitragupta.calculate_next_run() FROM anon;
REVOKE ALL ON FUNCTION chitragupta.trigger_ownership_update() FROM anon;

GRANT EXECUTE ON FUNCTION chitragupta.calculate_ownership_percentage(uuid) TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.next_invoice_number(uuid, text) TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.calculate_next_run() TO service_role, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.trigger_ownership_update() TO service_role, authenticated;

\echo '--- 9. the indexes stop saying the old noun ---'

DO $$
DECLARE
    rec record;
    new_name text;
BEGIN
    FOR rec IN
        SELECT indexname FROM pg_indexes
         WHERE schemaname = 'chitragupta'
           AND (indexname LIKE '%business%' OR indexname LIKE '%organization%')
    LOOP
        new_name := replace(replace(rec.indexname, 'business', 'workspace'), 'organization', 'workspace');
        IF new_name <> rec.indexname
           AND NOT EXISTS (SELECT 1 FROM pg_indexes
                            WHERE schemaname = 'chitragupta' AND indexname = new_name) THEN
            EXECUTE format('ALTER INDEX chitragupta.%I RENAME TO %I', rec.indexname, new_name);
        END IF;
    END LOOP;
END $$;

-- ============================================================================
-- Verification
-- ============================================================================
DO $$
DECLARE
    v_workspaces       int;
    v_members          int;
    v_biz_id_left      int;
    v_org_id_left      int;
    v_org_table        int;
    v_txn_orphan       int;
    v_txn_total        int;
    v_member_orphan    int;
    v_rpc_workspace    int;
    v_rpc_business     int;
    v_invoice_workspace int;
    v_anon_exec        int;
    v_vertical_ok      int;
    v_capabilities_ok  int;
    v_no_workspace_col int;
    v_fk_count         int;
BEGIN
    SELECT count(*) INTO v_workspaces FROM chitragupta.workspaces;
    SELECT count(*) INTO v_members FROM chitragupta.workspace_members;

    -- no old columns anywhere in the schema
    SELECT count(*) INTO v_biz_id_left FROM information_schema.columns
     WHERE table_schema = 'chitragupta' AND column_name = 'business_id';
    SELECT count(*) INTO v_org_id_left FROM information_schema.columns
     WHERE table_schema = 'chitragupta' AND column_name = 'organization_id';

    -- no organizations table
    SELECT count(*) INTO v_org_table FROM information_schema.tables
     WHERE table_schema = 'chitragupta' AND table_name = 'organizations';

    -- every tenant row points at a workspace that exists
    SELECT count(*) INTO v_txn_total FROM chitragupta.transactions;
    SELECT count(*) INTO v_txn_orphan FROM chitragupta.transactions t
     WHERE t.workspace_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM chitragupta.workspaces w WHERE w.id = t.workspace_id);

    SELECT count(*) INTO v_member_orphan FROM chitragupta.workspace_members m
     WHERE m.workspace_id IS NULL
        OR NOT EXISTS (SELECT 1 FROM chitragupta.workspaces w WHERE w.id = m.workspace_id);

    -- the functions
    SELECT count(*) INTO v_rpc_workspace FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'chitragupta' AND p.proname = 'calculate_ownership_percentage'
       AND pg_get_function_arguments(p.oid) LIKE '%p_workspace_id%';
    SELECT count(*) INTO v_rpc_business FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'chitragupta' AND p.proname = 'calculate_ownership_percentage'
       AND pg_get_function_arguments(p.oid) LIKE '%p_business_id%';
    SELECT count(*) INTO v_invoice_workspace FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'chitragupta' AND p.proname = 'next_invoice_number'
       AND pg_get_function_arguments(p.oid) LIKE '%p_workspace_id%';

    -- anon must not be able to execute anything in this schema
    SELECT count(*) INTO v_anon_exec
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'chitragupta'
       AND EXISTS (SELECT 1 FROM unnest(p.proacl) acl
                    WHERE acl::text LIKE 'anon=X%');

    -- every workspace row has a vertical and a capabilities object
    SELECT count(*) INTO v_vertical_ok FROM chitragupta.workspaces
     WHERE vertical IN ('general', 'jewellery');
    SELECT count(*) INTO v_capabilities_ok FROM chitragupta.workspaces
     WHERE capabilities IS NOT NULL AND jsonb_typeof(capabilities) = 'object';

    -- the tables that must NOT have a tenant key
    SELECT count(*) INTO v_no_workspace_col FROM information_schema.columns
     WHERE table_schema = 'chitragupta' AND column_name = 'workspace_id'
       AND table_name IN ('users', 'consent_records', 'deletion_requests', 'error_logs',
                          'grievances', 'pii_audit_log', 'user_totp_secrets',
                          'plan_limits', 'subscription_pricing', 'seller_config',
                          'hsn_sac_codes', 'consent_versions', 'wipe_guard');

    -- 20 foreign keys now point at workspaces
    SELECT count(*) INTO v_fk_count FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_namespace n ON n.oid = src.relnamespace
     WHERE n.nspname = 'chitragupta' AND con.contype = 'f'
       AND con.confrelid = 'chitragupta.workspaces'::regclass;

    RAISE NOTICE 'workspaces=% members=% txns=% orphaned_txns=% orphaned_members=% business_id_left=% organization_id_left=% organizations_table=% fks_to_workspaces=% rpc_workspace=% rpc_business=% invoice_workspace=% anon_execute=% vertical_ok=% capabilities_ok=% workspace_id_on_user_scoped=%',
                 v_workspaces, v_members, v_txn_total, v_txn_orphan, v_member_orphan,
                 v_biz_id_left, v_org_id_left, v_org_table, v_fk_count, v_rpc_workspace,
                 v_rpc_business, v_invoice_workspace, v_anon_exec,
                 v_vertical_ok, v_capabilities_ok, v_no_workspace_col;

    IF v_biz_id_left <> 0 THEN RAISE EXCEPTION 'business_id survives on % columns', v_biz_id_left; END IF;
    IF v_org_id_left <> 0 THEN RAISE EXCEPTION 'organization_id survives on % columns', v_org_id_left; END IF;
    IF v_org_table <> 0 THEN RAISE EXCEPTION 'the organizations table is still there'; END IF;
    IF v_txn_orphan <> 0 THEN RAISE EXCEPTION '% transactions do not point at a workspace', v_txn_orphan; END IF;
    IF v_member_orphan <> 0 THEN RAISE EXCEPTION '% workspace members do not point at a workspace', v_member_orphan; END IF;
    IF v_fk_count <> 20 THEN RAISE EXCEPTION '% foreign keys point at workspaces, expected 20', v_fk_count; END IF;
    IF v_rpc_workspace <> 1 THEN RAISE EXCEPTION 'calculate_ownership_percentage does not take p_workspace_id'; END IF;
    IF v_rpc_business <> 0 THEN RAISE EXCEPTION 'calculate_ownership_percentage still takes p_business_id'; END IF;
    IF v_invoice_workspace <> 1 THEN RAISE EXCEPTION 'next_invoice_number does not take p_workspace_id'; END IF;
    IF v_anon_exec <> 0 THEN RAISE EXCEPTION 'anon can still execute % function(s)', v_anon_exec; END IF;
    IF v_vertical_ok <> v_workspaces THEN RAISE EXCEPTION '% workspaces have no valid vertical', v_workspaces - v_vertical_ok; END IF;
    IF v_capabilities_ok <> v_workspaces THEN RAISE EXCEPTION '% workspaces have no capabilities object', v_workspaces - v_capabilities_ok; END IF;
    IF v_no_workspace_col <> 0 THEN RAISE EXCEPTION 'workspace_id leaked onto % user-scoped or global tables', v_no_workspace_col; END IF;
END $$;

-- PostgREST caches its view of the schema. Without this the renamed tables
-- and columns are invisible to the API until the next reload.
NOTIFY pgrst, 'reload schema';

\echo '--- done ---'
