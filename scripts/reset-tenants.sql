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

\echo '--- 1. chitragupta tenant data ---'

TRUNCATE TABLE
  chitragupta.approval_requests,
  chitragupta.audit_logs,
  chitragupta.budget_alerts,
  chitragupta.budgets,
  chitragupta.business_members,
  chitragupta.businesses,
  chitragupta.consent_records,
  chitragupta.deletion_requests,
  chitragupta.error_logs,
  chitragupta.grievances,
  chitragupta.invoice_audit_log,
  chitragupta.invoice_sequences,
  chitragupta.invoices,
  chitragupta.organization_gst_config,
  chitragupta.organization_invites,
  chitragupta.organizations,
  chitragupta.payment_requests,
  chitragupta.pii_audit_log,
  chitragupta.recurring_transactions,
  chitragupta.service_gst_config,
  chitragupta.services,
  chitragupta.settlement_schedules,
  chitragupta.subscription_events,
  chitragupta.tds_tracking,
  chitragupta.transactions,
  chitragupta.user_totp_secrets,
  chitragupta.users,
  chitragupta.webhook_deliveries,
  chitragupta.webhook_endpoints,
  chitragupta.webhook_retries
RESTART IDENTITY CASCADE;

\echo '--- 2. bepara tenant data (the legacy schema, dropped at cutover) ---'

TRUNCATE TABLE
  bepara.audit_logs,
  bepara.consent_records,
  bepara.deletion_requests,
  bepara.ewaybill_records,
  bepara.grievances,
  bepara.gst_records,
  bepara.invoice_audit_log,
  bepara.merchant_profile,
  bepara.merchant_subscriptions,
  bepara.monthly_gst_summary,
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
  bepara.tds_records
RESTART IDENTITY CASCADE;

\echo '--- 3. udhyam tenant data (the legacy schema, dropped at cutover) ---'

TRUNCATE TABLE
  udhyam.audit_logs,
  udhyam.consent_records,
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
  v_businesses integer;
  v_transactions integer;
  v_invoices integer;
  v_legacy_profiles integer;
  v_udhyam_profiles integer;
  v_pricing integer;
  v_seller integer;
BEGIN
  SELECT count(*) INTO v_users FROM chitragupta.users;
  SELECT count(*) INTO v_businesses FROM chitragupta.businesses;
  SELECT count(*) INTO v_transactions FROM chitragupta.transactions;
  SELECT count(*) INTO v_invoices FROM chitragupta.invoices;
  SELECT count(*) INTO v_legacy_profiles FROM bepara.merchant_profile;
  SELECT count(*) INTO v_udhyam_profiles FROM udhyam.profiles;
  SELECT count(*) INTO v_pricing FROM chitragupta.subscription_pricing;
  SELECT count(*) INTO v_seller FROM chitragupta.seller_config;

  RAISE NOTICE 'users=% businesses=% transactions=% invoices=% bepara_profiles=% udhyam_profiles=% pricing=% seller=%',
               v_users, v_businesses, v_transactions, v_invoices,
               v_legacy_profiles, v_udhyam_profiles, v_pricing, v_seller;

  IF v_users <> 0 OR v_businesses <> 0 OR v_transactions <> 0 OR v_invoices <> 0 THEN
    RAISE EXCEPTION 'tenant rows survived the wipe';
  END IF;
  IF v_legacy_profiles <> 0 OR v_udhyam_profiles <> 0 THEN
    RAISE EXCEPTION 'legacy tenant rows survived the wipe';
  END IF;
  -- The configuration must survive. A wipe that emptied the price table would
  -- leave a product that cannot be sold.
  IF v_pricing <> 4 THEN RAISE EXCEPTION 'subscription_pricing holds % rows, expected 4', v_pricing; END IF;
  IF v_seller <> 1 THEN RAISE EXCEPTION 'seller_config holds % rows, expected 1', v_seller; END IF;
END $$;

\echo '--- done ---'
