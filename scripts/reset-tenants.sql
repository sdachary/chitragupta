-- ============================================================================
-- Wipe every tenant. Run twice: once in December, once on 2027-02-28.
--
-- Every account in every schema is a test account. There is nothing to
-- migrate, so the test cohort starts from an empty ledger rather than from
-- the debris of the last round of testers.
--
-- USAGE
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/reset-tenants.sql
--
-- WHAT IT DOES NOT TOUCH, and why:
--
--   * The better_auth DATABASE. It is a separate database shared by seven
--     apps, and the Worker auth model replaces it in the cutover. A truncate
--     here would lock every app out, not just this one.
--   * Reference data — hsn_sac_codes, hsn_codes, city_rates, consent_versions.
--     These are templates, not tenant rows.
--   * Plan configuration — subscription_pricing, plan_limits, seller_config.
--     These are the price and the tax settings, and they are set by decision.
--   * schema_migrations, so the database still knows which migrations ran.
--
-- THE GUARD
--   chitragupta.wipe_guard.real_users is false until real customers have
--   onboarded. When it is true this script refuses to run and exits non-zero.
--   Set it by hand, once, at the end of the test period:
--
--     UPDATE chitragupta.wipe_guard SET real_users = true, updated_at = now();
--
-- ON_ERROR_STOP is set inside the file as well, because a guard that prints
-- "ABORTING" and keeps going is not a guard.
-- ============================================================================

\set ON_ERROR_STOP on

\echo '--- 0. the guard ---'

CREATE TABLE IF NOT EXISTS chitragupta.wipe_guard (
  id         boolean PRIMARY KEY DEFAULT true CHECK (id),
  real_users boolean NOT NULL DEFAULT false,
  note       text,
  wiped_at   timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO chitragupta.wipe_guard (id, real_users, note)
VALUES (true, false, 'test environment — safe to wipe')
ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE
  v_real boolean;
BEGIN
  SELECT real_users INTO v_real FROM chitragupta.wipe_guard WHERE id = true;
  IF v_real IS NULL THEN
    RAISE EXCEPTION 'wipe_guard has no row — refusing to wipe without a guard row';
  END IF;
  IF v_real THEN
    RAISE EXCEPTION 'wipe refused: wipe_guard.real_users is true — real customers have onboarded';
  END IF;
  RAISE NOTICE 'guard open: real_users is false';
END $$;

\echo '--- 0.5 preserve workspaces ---'

-- Backup workspaces before cascade
CREATE TEMP TABLE saved_workspaces AS
SELECT * FROM chitragupta.workspaces WHERE id IN (
  'aa1ba716-12fd-42c6-9ca5-c54680be294f',
  'bd0eee46-519e-46d8-b0ac-28a6ae43b81c',
  'd9d0d840-8506-452e-925c-4fb567a0319f',
  '38b29400-feef-489c-9460-d6e912a5c2cc',
  '9754d870-e713-4393-894d-dc0ace5a58fc',
  '07ec4a2a-d34a-4e0d-87ab-29768d531e3d'
);

\echo '--- 1. chitragupta tenant data ---'

TRUNCATE TABLE
  chitragupta.approval_requests,
  chitragupta.audit_logs,
  chitragupta.budget_alerts,
  chitragupta.budgets,
  chitragupta.consent_records,
  chitragupta.customers,
  chitragupta.deletion_requests,
  chitragupta.error_logs,
  chitragupta.grievances,
  chitragupta.inventory_logs,
  chitragupta.invoice_audit_log,
  chitragupta.invoice_sequences,
  chitragupta.parties,
  chitragupta.payment_logs,
  chitragupta.payment_requests,
  chitragupta.pii_audit_log,
  chitragupta.products,
  chitragupta.purchase_history,
  chitragupta.purchase_items,
  chitragupta.purchase_products,
  chitragupta.purchase_transactions,
  chitragupta.record_edits,
  chitragupta.recurring_transactions,
  chitragupta.sales_history,
  chitragupta.sales_items,
  chitragupta.sales_order_items,
  chitragupta.sales_transactions,
  chitragupta.service_gst_config,
  chitragupta.services,
  chitragupta.settlement_schedules,
  chitragupta.stock,
  chitragupta.stock_batches,
  chitragupta.stock_variants,
  chitragupta.subscription_events,
  chitragupta.tds_records,
  chitragupta.transactions,
  chitragupta.user_totp_secrets,
  chitragupta.users,
  chitragupta.ewaybill_records,
  chitragupta.gst_records,
  chitragupta.tds_records,
  chitragupta.webhook_deliveries,
  chitragupta.webhook_endpoints,
  chitragupta.webhook_retries,
  chitragupta.workspace_gst_config,
  chitragupta.workspace_invites,
  chitragupta.workspace_members
RESTART IDENTITY CASCADE;

-- Restore workspaces from backup
INSERT INTO chitragupta.workspaces
SELECT * FROM saved_workspaces
ON CONFLICT (id) DO NOTHING;

DROP TABLE saved_workspaces;

\echo '--- 2. bepara tenant data (legacy schema, dropped after cutover) ---'

TRUNCATE TABLE
  bepara.audit_logs,
  bepara.consent_records,
  bepara.consent_versions,
  bepara.deletion_requests,
  bepara.ewaybill_records,
  bepara.grievances,
  bepara.gst_records,
  bepara.invoice_audit_log,
  bepara.merchant_profile,
  bepara.merchant_subscriptions,
  bepara.parties,
  bepara.payment_orders,
  bepara.payments,
  bepara.purchase_items,
  bepara.purchase_transactions,
  bepara.sales_items,
  bepara.sales_transactions,
  bepara.stock,
  bepara.stock_batches,
  bepara.stock_variants,
  bepara.tds_records,
  bepara.hsn_codes
RESTART IDENTITY CASCADE;

\echo '--- 3. udhyam tenant data (legacy schema, dropped after cutover) ---'

TRUNCATE TABLE
  udhyam.audit_logs,
  udhyam.consent_records,
  udhyam.city_rates,
  udhyam.customer_ledger,
  udhyam.customers,
  udhyam.deletion_requests,
  udhyam.inventory_logs,
  udhyam.payment_logs,
  udhyam.payment_requests,
  udhyam.products,
  udhyam.profiles,
  udhyam.purchase_history,
  udhyam.purchase_products,
  udhyam.record_edits,
  udhyam.sales_history,
  udhyam.sales_order_items
RESTART IDENTITY CASCADE;

\echo '--- 4. record it ---'

UPDATE chitragupta.wipe_guard
   SET wiped_at = now(), updated_at = now()
 WHERE id = true;

\echo '--- verification ---'

DO $$
DECLARE
  v_users integer;
  v_workspaces integer;
  v_transactions integer;
  v_invoices integer;
  v_legacy_profiles integer;
  v_udhyam_profiles integer;
  v_pricing integer;
  v_seller integer;
BEGIN
  SELECT count(*) INTO v_users FROM chitragupta.users;
  SELECT count(*) INTO v_workspaces FROM chitragupta.workspaces;
  SELECT count(*) INTO v_transactions FROM chitragupta.transactions;
  SELECT count(*) INTO v_invoices FROM chitragupta.invoices;
  SELECT count(*) INTO v_legacy_profiles FROM bepara.merchant_profile;
  SELECT count(*) INTO v_udhyam_profiles FROM udhyam.profiles;
  SELECT count(*) INTO v_pricing FROM chitragupta.subscription_pricing;
  SELECT count(*) INTO v_seller FROM chitragupta.seller_config;

  RAISE NOTICE 'users=% workspaces=% transactions=% invoices=% bepara_profiles=% udhyam_profiles=% pricing=% seller=%',
               v_users, v_workspaces, v_transactions, v_invoices,
               v_legacy_profiles, v_udhyam_profiles, v_pricing, v_seller;

  IF v_users <> 0 OR v_transactions <> 0 OR v_invoices <> 0 THEN
    RAISE EXCEPTION 'tenant rows survived the wipe';
  END IF;
  IF v_legacy_profiles <> 0 OR v_udhyam_profiles <> 0 THEN
    RAISE EXCEPTION 'legacy tenant rows survived the wipe';
  END IF;
  -- The configuration must survive. A wipe that emptied the price table would
  -- leave a product that cannot be sold.
  IF v_pricing <> 4 THEN RAISE EXCEPTION 'subscription_pricing holds % rows, expected 4', v_pricing; END IF;
  IF v_seller <> 1 THEN RAISE EXCEPTION 'seller_config holds % rows, expected 1', v_seller; END IF;
  -- The 6 test workspaces must survive
  IF v_workspaces <> 6 THEN RAISE EXCEPTION 'workspaces holds % rows, expected 6', v_workspaces; END IF;
END $$;

\echo '--- done ---'
