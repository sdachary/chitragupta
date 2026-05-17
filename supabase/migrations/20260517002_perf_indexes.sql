-- Performance indexes for Chitragupta transactions
CREATE INDEX IF NOT EXISTS idx_transactions_business_id ON chitragupta.transactions (business_id);
CREATE INDEX IF NOT EXISTS idx_transactions_organization_id ON chitragupta.transactions (organization_id);
CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON chitragupta.transactions (created_at DESC);

-- Business members (org membership lookups)
CREATE INDEX IF NOT EXISTS idx_business_members_user_id ON chitragupta.business_members (user_id);
CREATE INDEX IF NOT EXISTS idx_business_members_business_id ON chitragupta.business_members (business_id);

-- Services table
CREATE INDEX IF NOT EXISTS idx_services_business_id ON chitragupta.services (business_id);

-- Recurring transactions
CREATE INDEX IF NOT EXISTS idx_recurring_business_id ON chitragupta.recurring_transactions (business_id);
