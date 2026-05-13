-- ============================================
-- Chitragupta Migration 003: GST Compliance
-- HSN/SAC codes, GST fields, invoice audit log
-- ============================================

SET search_path TO chitragupta, public;

-- Step 1: HSN/SAC Codes Reference Table
CREATE TABLE IF NOT EXISTS hsn_sac_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('hsn', 'sac')),
    gst_rate DECIMAL(5,2) NOT NULL DEFAULT 18,
    category TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Step 2: GST Columns on Transactions
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS hsn_sac_code TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS gst_rate DECIMAL(5,2) DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS taxable_value_paise BIGINT DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS cgst_amount DECIMAL(12,2) DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS sgst_amount DECIMAL(12,2) DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS igst_amount DECIMAL(12,2) DEFAULT 0;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS invoice_type TEXT CHECK (invoice_type IN ('regular', 'bill_of_supply', 'export', 'sez', 'nil_rated', 'reverse_charge'));
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS place_of_supply TEXT;

-- Step 3: Organization GST Configuration
CREATE TABLE IF NOT EXISTS organization_gst_config (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE UNIQUE,
    gstin TEXT,
    business_name TEXT,
    address TEXT,
    state_code TEXT,
    default_hsn_sac TEXT,
    default_gst_rate DECIMAL(5,2) DEFAULT 18,
    invoice_prefix TEXT DEFAULT 'BPR',
    is_registered BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Step 4: Invoice Audit Log (per gst-compliance skill)
CREATE TABLE IF NOT EXISTS invoice_audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    invoice_number TEXT NOT NULL,
    action TEXT NOT NULL CHECK (action IN ('created', 'sent', 'paid', 'cancelled', 'amended', 'downloaded')),
    old_values JSONB,
    new_values JSONB,
    performed_by UUID,
    ip_address TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Step 5: Invoice Numbering — Financial Year Sequence
CREATE TABLE IF NOT EXISTS invoice_sequences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    financial_year TEXT NOT NULL,
    last_sequence INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(organization_id, financial_year)
);

CREATE OR REPLACE FUNCTION next_invoice_number(p_org_id UUID, p_prefix TEXT DEFAULT 'BPR')
RETURNS TEXT AS $$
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

    INSERT INTO invoice_sequences (organization_id, financial_year, last_sequence)
    VALUES (p_org_id, v_fy, 1)
    ON CONFLICT (organization_id, financial_year)
    DO UPDATE SET last_sequence = invoice_sequences.last_sequence + 1
    RETURNING last_sequence INTO v_seq;

    RETURN p_prefix || '-' || v_fy || '-' || LPAD(v_seq::TEXT, 6, '0');
END;
$$ LANGUAGE plpgsql;

-- Step 6: Indexes
CREATE INDEX IF NOT EXISTS idx_transactions_gst ON transactions(organization_id, gst_rate) WHERE gst_rate > 0;
CREATE INDEX IF NOT EXISTS idx_transactions_hsn ON transactions(hsn_sac_code);
CREATE INDEX IF NOT EXISTS idx_invoice_audit_org ON invoice_audit_log(organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hsn_sac_code ON hsn_sac_codes(code);
CREATE INDEX IF NOT EXISTS idx_hsn_sac_active ON hsn_sac_codes(is_active) WHERE is_active = TRUE;

-- Step 7: RLS Policies
ALTER TABLE hsn_sac_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE organization_gst_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_sequences ENABLE ROW LEVEL SECURITY;

-- HSN/SAC: Public read for active codes
CREATE POLICY "Anyone can view active HSN/SAC codes" ON hsn_sac_codes
    FOR SELECT USING (is_active = TRUE);

-- Org GST Config: Org members can view, owners can manage
CREATE POLICY "Members can view org GST config" ON organization_gst_config
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

CREATE POLICY "Owners can manage org GST config" ON organization_gst_config
    FOR ALL USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- Invoice Audit Log: Owners can view
CREATE POLICY "Owners can view invoice audit log" ON invoice_audit_log
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- Invoice Sequences: Org members can view
CREATE POLICY "Members can view invoice sequences" ON invoice_sequences
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

-- Step 8: Permissions
GRANT ALL ON ALL TABLES IN SCHEMA chitragupta TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA chitragupta TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA chitragupta TO authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA chitragupta TO authenticated;
GRANT SELECT ON hsn_sac_codes TO anon;

SELECT 'Migration 003 complete: GST compliance tables added' AS status;
