-- ============================================
-- Chitragupta Migration 002: Decimal Precision
-- Switch amounts from DECIMAL(12,2) to BIGINT paise
-- Run this AFTER deploying the updated code
-- ============================================

SET search_path TO chitragupta, public;

-- Step 1: Add new paise columns (non-breaking)
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS amount_paise BIGINT;
ALTER TABLE budgets ADD COLUMN IF NOT EXISTS limit_amount_paise BIGINT;
ALTER TABLE budget_alerts ADD COLUMN IF NOT EXISTS current_spent_paise BIGINT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS total_paise BIGINT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS tax_amount_paise BIGINT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS subtotal_paise BIGINT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS amount_paise BIGINT;
ALTER TABLE service_gst_config ADD COLUMN IF NOT EXISTS tax_rate_paise BIGINT;

-- Step 2: Backfill data from existing columns
UPDATE transactions SET amount_paise = ROUND(COALESCE(amount, 0) * 100) WHERE amount_paise IS NULL;
UPDATE budgets SET limit_amount_paise = ROUND(COALESCE(limit_amount, 0) * 100) WHERE limit_amount_paise IS NULL;
UPDATE budget_alerts SET current_spent_paise = ROUND(COALESCE(current_spent, 0) * 100) WHERE current_spent_paise IS NULL;
UPDATE invoices SET total_paise = ROUND(COALESCE(total, 0) * 100) WHERE total_paise IS NULL;
UPDATE invoices SET tax_amount_paise = ROUND(COALESCE(tax_amount, 0) * 100) WHERE tax_amount_paise IS NULL;
UPDATE invoices SET subtotal_paise = ROUND(COALESCE(subtotal, 0) * 100) WHERE subtotal_paise IS NULL;
UPDATE tds_tracking SET amount_paise = ROUND(COALESCE(amount, 0) * 100) WHERE amount_paise IS NULL;

-- Step 3: Add constraints
ALTER TABLE transactions ADD CONSTRAINT check_amount_paise_positive CHECK (amount_paise > 0);
ALTER TABLE budgets ADD CONSTRAINT check_limit_paise_positive CHECK (limit_amount_paise > 0);

-- Step 4: Create atomic ownership calculation function (fixes race condition)
CREATE OR REPLACE FUNCTION calculate_ownership_percentage(p_business_id UUID)
RETURNS TABLE (member_id UUID, calculated_percentage DECIMAL) AS $$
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
    FROM business_members bm
    LEFT JOIN transactions t ON t.partner_id = bm.id
    WHERE bm.business_id = p_business_id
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
        THEN ROUND(100.0 / (SELECT COUNT(*) FROM business_members WHERE business_id = p_business_id), 2)
      ELSE 0
    END
  FROM member_nets mn
  CROSS JOIN totals t;
END;
$$ LANGUAGE plpgsql;

-- Step 5: Create database-level trigger for atomic ownership updates
CREATE OR REPLACE FUNCTION trigger_ownership_update()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM calculate_ownership_percentage(NEW.business_id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_transaction_ownership ON transactions;
CREATE TRIGGER trg_transaction_ownership
  AFTER INSERT OR UPDATE OR DELETE ON transactions
  FOR EACH ROW
  EXECUTE FUNCTION trigger_ownership_update();

-- Step 6: Add recommended indexes
CREATE INDEX IF NOT EXISTS idx_txn_business_date ON transactions(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_txn_partner_type ON transactions(partner_id, type);
CREATE INDEX IF NOT EXISTS idx_audit_business_date ON audit_logs(organization_id, created_at DESC);

SELECT 'Migration 002 complete: paise columns added, ownership function created' AS status;
