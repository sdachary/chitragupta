-- Performance indexes for Chitragupta
-- Generated from DB perf analysis (MCP Hub / nvidia)

-- Transactions table: common query patterns filter by business_id, date ranges
CREATE INDEX IF NOT EXISTS idx_transactions_business_id ON chitragupta.transactions (business_id);
CREATE INDEX IF NOT EXISTS idx_transactions_organization_id ON chitragupta.transactions (organization_id);
CREATE INDEX IF NOT EXISTS idx_transactions_transaction_date ON chitragupta.transactions (transaction_date DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON chitragupta.transactions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON chitragupta.transactions (type);

-- Composite index for common filtered queries
CREATE INDEX IF NOT EXISTS idx_transactions_biz_date ON chitragupta.transactions (business_id, transaction_date DESC);

-- Partners table
CREATE INDEX IF NOT EXISTS idx_partners_business_id ON chitragupta.partners (business_id);

-- Invoices table
CREATE INDEX IF NOT EXISTS idx_invoices_business_id ON chitragupta.invoices (business_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON chitragupta.invoices (status);

-- Business members (org membership lookups)
CREATE INDEX IF NOT EXISTS idx_business_members_user_id ON chitragupta.business_members (user_id);
CREATE INDEX IF NOT EXISTS idx_business_members_business_id ON chitragupta.business_members (business_id);

-- Services table
CREATE INDEX IF NOT EXISTS idx_services_business_id ON chitragupta.services (business_id);
