-- Phase 7: Database Security Hardening
-- Fix: function_search_path_mutable, anon_security_definer, materialized_view_in_api

-- ==========================================
-- 1. Fix missing search_path on functions
-- ==========================================
DO $$
BEGIN
  -- chitragupta
  ALTER FUNCTION chitragupta.next_invoice_number(UUID, TEXT) SET search_path TO chitragupta, public;
  ALTER FUNCTION chitragupta.calculate_next_run() SET search_path TO chitragupta, public;
  EXCEPTION WHEN undefined_function THEN RAISE NOTICE 'chitragupta function missing (non-fatal)';
END;
$$;

DO $$
BEGIN
  ALTER FUNCTION bepara.prevent_invoice_tampering() SET search_path TO bepara, public;
  ALTER FUNCTION bepara.deduct_stock(UUID, TEXT, DECIMAL) SET search_path TO bepara, public;
  ALTER FUNCTION bepara.add_stock(UUID, TEXT, DECIMAL) SET search_path TO bepara, public;
  ALTER FUNCTION bepara.add_stock(UUID, TEXT, DECIMAL, DECIMAL) SET search_path TO bepara, public;
  ALTER FUNCTION bepara.generate_invoice_number(VARCHAR) SET search_path TO bepara, public;
  ALTER FUNCTION bepara.check_invoice_limit(UUID, INTEGER) SET search_path TO bepara, public;
  ALTER FUNCTION bepara.update_subscription_statuses() SET search_path TO bepara, public;
  ALTER FUNCTION bepara.get_all_merchant_subscriptions() SET search_path TO bepara, public;
  ALTER FUNCTION bepara.refresh_dashboard_views() SET search_path TO bepara, public;
  ALTER FUNCTION bepara.get_active_customer_count(UUID) SET search_path TO bepara, public;
  ALTER FUNCTION bepara.handle_new_user() SET search_path TO bepara, public;
  ALTER FUNCTION bepara.handle_new_user_subscription() SET search_path TO bepara, public;
  ALTER FUNCTION bepara.handle_new_merchant_subscription() SET search_path TO bepara, public;
  EXCEPTION WHEN undefined_function THEN RAISE NOTICE 'bepara function missing (non-fatal)';
END;
$$;

DO $$
BEGIN
  ALTER FUNCTION kanak.update_updated_at_column() SET search_path TO kanak, public;
  ALTER FUNCTION kanak.handle_new_user() SET search_path TO kanak, public;
  ALTER FUNCTION kanak.update_order_timestamp() SET search_path TO kanak, public;
  ALTER FUNCTION kanak.test_fn() SET search_path TO kanak, public;
  EXCEPTION WHEN undefined_function THEN RAISE NOTICE 'kanak function missing (non-fatal)';
END;
$$;

-- ==========================================
-- 2. Revoke EXECUTE FROM anon for SECURITY DEFINER functions
-- ==========================================

-- bepara: non-trigger SECURITY DEFINER functions
REVOKE EXECUTE ON FUNCTION bepara.add_stock(UUID, TEXT, DECIMAL) FROM anon;
REVOKE EXECUTE ON FUNCTION bepara.add_stock(UUID, TEXT, DECIMAL, DECIMAL) FROM anon;
REVOKE EXECUTE ON FUNCTION bepara.generate_invoice_number(VARCHAR) FROM anon;
REVOKE EXECUTE ON FUNCTION bepara.get_active_customer_count(UUID) FROM anon;
REVOKE EXECUTE ON FUNCTION bepara.get_all_merchant_subscriptions() FROM anon;
REVOKE EXECUTE ON FUNCTION bepara.refresh_dashboard_views() FROM anon;
REVOKE EXECUTE ON FUNCTION bepara.update_subscription_statuses() FROM anon;

-- kanak: non-trigger SECURITY DEFINER functions
REVOKE EXECUTE ON FUNCTION kanak.adjust_stock(UUID, DECIMAL, TEXT) FROM anon;
REVOKE EXECUTE ON FUNCTION kanak.apply_approved_edit(UUID) FROM anon;
REVOKE EXECUTE ON FUNCTION kanak.clear_merchant_data() FROM anon;
REVOKE EXECUTE ON FUNCTION kanak.update_city_rates(TEXT, NUMERIC, NUMERIC, NUMERIC) FROM anon;

-- ==========================================
-- 3. Materialized views: revoke SELECT from anon
-- ==========================================

REVOKE SELECT ON bepara.daily_sales_summary FROM anon;
REVOKE SELECT ON bepara.monthly_gst_summary FROM anon;

-- ==========================================
-- 4. Auth settings (not SQL-settable)
--    Enable via Dashboard > Authentication > Settings:
--    - Leaked password protection
--    - Additional MFA methods
-- ==========================================
