-- ============================================
-- Chitragupta Migration: Partner GSTIN & E-Invoice
-- Adds GSTIN to business_members, e-invoice columns to transactions
-- ============================================

SET search_path TO chitragupta, public;

-- Step 1: Add GSTIN to business_members
ALTER TABLE business_members 
ADD COLUMN IF NOT EXISTS gstin TEXT;

-- Step 2: Add index for GSTIN lookups (B2B transactions)
CREATE INDEX IF NOT EXISTS idx_business_members_gstin ON business_members(gstin);

-- Step 3: Add e-invoice columns to transactions
ALTER TABLE transactions 
ADD COLUMN IF NOT EXISTS customer_gstin TEXT,
ADD COLUMN IF NOT EXISTS irn TEXT,
ADD COLUMN IF NOT EXISTS irn_generated_at TIMESTAMPTZ;

SELECT 'Migration complete: partner GSTIN and e-invoice columns added' AS status;
