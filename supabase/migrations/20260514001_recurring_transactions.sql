CREATE TABLE chitragupta.recurring_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES chitragupta.organizations(id) ON DELETE CASCADE,
  business_id UUID REFERENCES chitragupta.businesses(id),
  type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'investment', 'withdrawal')),
  amount DECIMAL(12,2) NOT NULL,
  description TEXT,
  partner_id UUID REFERENCES chitragupta.business_members(id),
  service_id UUID REFERENCES chitragupta.services(id),
  frequency TEXT NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
  day_of_month INTEGER CHECK (day_of_month BETWEEN 1 AND 31),
  day_of_week INTEGER CHECK (day_of_week BETWEEN 0 AND 6),
  next_occurrence DATE NOT NULL,
  end_date DATE,
  max_occurrences INTEGER,
  occurrences_count INTEGER DEFAULT 0,
  is_active BOOLEAN DEFAULT TRUE,
  created_by UUID REFERENCES chitragupta.users(id),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE chitragupta.recurring_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their org recurring transactions"
  ON chitragupta.recurring_transactions FOR SELECT
  USING (organization_id IN (SELECT organization_id FROM chitragupta.business_members WHERE user_id = auth.uid()));

CREATE POLICY "Users can create recurring transactions in their org"
  ON chitragupta.recurring_transactions FOR INSERT
  WITH CHECK (organization_id IN (SELECT organization_id FROM chitragupta.business_members WHERE user_id = auth.uid()));

CREATE POLICY "Users can update recurring transactions in their org"
  ON chitragupta.recurring_transactions FOR UPDATE
  USING (organization_id IN (SELECT organization_id FROM chitragupta.business_members WHERE user_id = auth.uid()));

CREATE POLICY "Users can delete recurring transactions in their org"
  ON chitragupta.recurring_transactions FOR DELETE
  USING (organization_id IN (SELECT organization_id FROM chitragupta.business_members WHERE user_id = auth.uid()));

GRANT ALL ON chitragupta.recurring_transactions TO authenticated, service_role;

CREATE INDEX idx_recurring_txns_next_occurrence ON chitragupta.recurring_transactions(next_occurrence) WHERE is_active = TRUE;
CREATE INDEX idx_recurring_txns_org ON chitragupta.recurring_transactions(organization_id);
