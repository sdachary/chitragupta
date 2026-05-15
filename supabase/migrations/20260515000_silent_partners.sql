-- SILENT PARTNERS & ENHANCED TRANSACTIONS
-- Adds silent partner support and enhanced income transaction fields

SET search_path TO chitragupta, public;

-- Step 1: Add is_silent column to business_members
ALTER TABLE business_members
  ADD COLUMN IF NOT EXISTS is_silent BOOLEAN DEFAULT FALSE;

-- Step 2: Add new transaction columns for enhanced income mode
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS customer_name TEXT,
  ADD COLUMN IF NOT EXISTS revenue_amount DECIMAL(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cost_amount DECIMAL(12,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS expense_borne_by UUID REFERENCES business_members(id),
  ADD COLUMN IF NOT EXISTS amount_received_by TEXT,
  ADD COLUMN IF NOT EXISTS needs_refinement BOOLEAN DEFAULT FALSE;

-- Step 3: Add index for filtering transactions needing refinement
CREATE INDEX IF NOT EXISTS idx_transactions_needs_refinement ON transactions(needs_refinement, organization_id) WHERE needs_refinement = TRUE;

SELECT 'Migration complete: silent partners and enhanced transaction fields added' AS status;
