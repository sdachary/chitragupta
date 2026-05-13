-- ============================================
-- Chitragupta Migration 004: TDS Compliance
-- Add missing columns, section codes for 194J/194H/194C
-- ============================================

SET search_path TO chitragupta, public;

-- Step 1: Add missing columns to tds_tracking
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS recipient_name TEXT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS recipient_tan TEXT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS tds_rate DECIMAL(5,2) DEFAULT 0;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS tds_amount DECIMAL(12,2) DEFAULT 0;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS certificate_no TEXT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS filing_period TEXT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS section_code TEXT CHECK (section_code IN ('194J', '194H', '194C', '194I', '194DA', 'other'));
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS amount_paise BIGINT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS tds_amount_paise BIGINT;
ALTER TABLE tds_tracking ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Step 2: Backfill amount_paise from existing amount
UPDATE tds_tracking SET amount_paise = ROUND(COALESCE(amount, 0) * 100) WHERE amount_paise IS NULL;
UPDATE tds_tracking SET tds_amount_paise = ROUND(COALESCE(tds_amount, 0) * 100) WHERE tds_amount_paise IS NULL;

-- Step 3: Add index for faster TDS queries
CREATE INDEX IF NOT EXISTS idx_tds_org_filing ON tds_tracking(organization_id, filing_period);
CREATE INDEX IF NOT EXISTS idx_tds_section ON tds_tracking(section_code);

SELECT 'Migration 004 complete: TDS compliance columns added' AS status;
