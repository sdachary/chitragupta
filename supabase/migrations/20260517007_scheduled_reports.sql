-- Scheduled Compliance Reports
CREATE TABLE IF NOT EXISTS chitragupta.scheduled_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES chitragupta.organizations(id) ON DELETE CASCADE,
  report_type TEXT NOT NULL CHECK (report_type IN ('gstr1', 'gstr3b', 'tds_summary', 'profit_loss')),
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'quarterly', 'annual')),
  month_offset INT DEFAULT 0,
  format TEXT NOT NULL DEFAULT 'json' CHECK (format IN ('json', 'csv')),
  email_to TEXT[],
  is_active BOOLEAN DEFAULT true,
  last_generated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chitragupta.report_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES chitragupta.organizations(id) ON DELETE CASCADE,
  scheduled_report_id UUID REFERENCES chitragupta.scheduled_reports(id) ON DELETE CASCADE,
  report_type TEXT NOT NULL,
  period TEXT NOT NULL,
  data JSONB,
  file_path TEXT,
  generated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_reports_org ON chitragupta.scheduled_reports(organization_id);
CREATE INDEX IF NOT EXISTS idx_report_history_org ON chitragupta.report_history(organization_id, report_type);
CREATE INDEX IF NOT EXISTS idx_report_history_period ON chitragupta.report_history(organization_id, period);
