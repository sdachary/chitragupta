-- Phase 3: Add missing tables for deferred features

-- 1. Scheduled Reports (for recurring.js handlers)
CREATE TABLE IF NOT EXISTS chitragupta.scheduled_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  name text NOT NULL,
  report_type text NOT NULL,
  cron_expression text NOT NULL,
  is_active boolean DEFAULT true,
  last_generated_at timestamptz,
  next_run_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_scheduled_reports_workspace ON chitragupta.scheduled_reports(workspace_id);
CREATE INDEX IF NOT EXISTS idx_scheduled_reports_active ON chitragupta.scheduled_reports(is_active) WHERE is_active;

CREATE TABLE IF NOT EXISTS chitragupta.report_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  scheduled_report_id uuid REFERENCES chitragupta.scheduled_reports(id),
  report_type text NOT NULL,
  status text NOT NULL, -- 'success', 'failed'
  file_path text,
  error_message text,
  generated_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_report_history_workspace ON chitragupta.report_history(workspace_id);
CREATE INDEX IF NOT EXISTS idx_report_history_scheduled ON chitragupta.report_history(scheduled_report_id);

-- 2. E-invoices (for einvoice handler)
CREATE TABLE IF NOT EXISTS chitragupta.einvoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  transaction_id uuid NOT NULL REFERENCES chitragupta.transactions(id),
  irn text,
  ack_no text,
  ack_date timestamptz,
  signed_qr_code text,
  status text DEFAULT 'generated',
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_einvoices_workspace ON chitragupta.einvoices(workspace_id);
CREATE INDEX IF NOT EXISTS idx_einvoices_transaction ON chitragupta.einvoices(transaction_id);

-- 3. E-waybills (for ewaybill handler - separate from ewaybill_records)
CREATE TABLE IF NOT EXISTS chitragupta.ewaybills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  transaction_id uuid NOT NULL REFERENCES chitragupta.transactions(id),
  ewaybill_number text NOT NULL,
  generated_date timestamptz,
  valid_until timestamptz,
  status text DEFAULT 'active',
  cancelled_at timestamptz,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ewaybills_workspace ON chitragupta.ewaybills(workspace_id);
CREATE INDEX IF NOT EXISTS idx_ewaybills_transaction ON chitragupta.ewaybills(transaction_id);

-- 4. CSV Import tracking
CREATE TABLE IF NOT EXISTS chitragupta.csv_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  user_id uuid NOT NULL REFERENCES chitragupta.users(id),
  import_type text NOT NULL, -- 'transactions', 'services', 'partners', etc.
  status text DEFAULT 'pending', -- 'pending', 'processing', 'completed', 'failed'
  total_rows integer DEFAULT 0,
  successful_rows integer DEFAULT 0,
  failed_rows integer DEFAULT 0,
  error_details jsonb,
  file_path text,
  created_at timestamptz DEFAULT now(),
  completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS idx_csv_imports_workspace ON chitragupta.csv_imports(workspace_id);

-- 5. Webhook endpoints (for general webhook system)
-- webhook_endpoints and webhook_deliveries already exist, just need to ensure RLS
