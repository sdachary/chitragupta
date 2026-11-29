-- Fold udhyam (jewellery) and bepara (general) tables into chitragupta schema
-- under workspace_id with correct vertical presets.
--
-- Mapping (by email):
--   deepakachary246@gmail.com → workspace 9754d870-e713-4393-894d-dc0ace5a58fc (DM)
--   sdachary@gmail.com → workspace 07ec4a2a-d34a-4e0d-87ab-29768d531e3d (Deepak's Business)
--
-- udhyam profile_id (text) → workspace_id
-- bepara merchant_id (uuid) → workspace_id

-- 1. Drop existing tables (they exist but are empty from previous run)
DROP TABLE IF EXISTS chitragupta.customers CASCADE;
DROP TABLE IF EXISTS chitragupta.products CASCADE;
DROP TABLE IF EXISTS chitragupta.sales_history CASCADE;
DROP TABLE IF EXISTS chitragupta.sales_order_items CASCADE;
DROP TABLE IF EXISTS chitragupta.purchase_history CASCADE;
DROP TABLE IF EXISTS chitragupta.purchase_products CASCADE;
DROP TABLE IF EXISTS chitragupta.customer_ledger CASCADE;
DROP TABLE IF EXISTS chitragupta.payment_logs CASCADE;
DROP TABLE IF EXISTS chitragupta.record_edits CASCADE;
DROP TABLE IF EXISTS chitragupta.city_rates CASCADE;
DROP TABLE IF EXISTS chitragupta.inventory_logs CASCADE;
DROP TABLE IF EXISTS chitragupta.parties CASCADE;
DROP TABLE IF EXISTS chitragupta.stock CASCADE;
DROP TABLE IF EXISTS chitragupta.stock_variants CASCADE;
DROP TABLE IF EXISTS chitragupta.stock_batches CASCADE;
DROP TABLE IF EXISTS chitragupta.sales_transactions CASCADE;
DROP TABLE IF EXISTS chitragupta.sales_items CASCADE;
DROP TABLE IF EXISTS chitragupta.purchase_transactions CASCADE;
DROP TABLE IF EXISTS chitragupta.purchase_items CASCADE;
DROP TABLE IF EXISTS chitragupta.gst_records CASCADE;
DROP TABLE IF EXISTS chitragupta.tds_records CASCADE;
DROP TABLE IF EXISTS chitragupta.ewaybill_records CASCADE;
DROP TABLE IF EXISTS chitragupta.daily_sales_summary CASCADE;

-- 2. Create mapping tables (separate for text and uuid source IDs)
CREATE TEMP TABLE migration_workspace_map_text AS
SELECT
  'udhyam' AS source_schema,
  p.id AS source_id,
  w.id AS workspace_id,
  'jewellery' AS vertical
FROM udhyam.profiles p
JOIN chitragupta.users u ON u.email = p.email
JOIN chitragupta.workspace_members wm ON wm.user_id = u.id
JOIN chitragupta.workspaces w ON w.id = wm.workspace_id
WHERE p.email IN ('deepakachary246@gmail.com', 'sdachary@gmail.com');

CREATE TEMP TABLE migration_workspace_map_uuid AS
SELECT
  'bepara' AS source_schema,
  mp.id AS source_id,
  w.id AS workspace_id,
  'general' AS vertical
FROM bepara.merchant_profile mp
JOIN chitragupta.users u ON u.email = mp.email
JOIN chitragupta.workspace_members wm ON wm.user_id = u.id
JOIN chitragupta.workspaces w ON w.id = wm.workspace_id
WHERE mp.email IN ('deepakachary246@gmail.com', 'sdachary@gmail.com');

-- Pre-filtered mapping tables for bepara (to avoid JOIN syntax issues)
CREATE TEMP TABLE bepara_map AS
SELECT source_id, workspace_id FROM migration_workspace_map_uuid;

-- Verify mappings
SELECT * FROM migration_workspace_map_text;
SELECT * FROM migration_workspace_map_uuid;

-- 3. UDHAYAM TABLES (jewellery vertical)

-- 3.1 customers (udhyam: id text, merchant_id text, name, phone, total_spent, current_balance, created_at)
CREATE TABLE chitragupta.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  name text NOT NULL,
  phone text,
  total_spent numeric DEFAULT 0,
  current_balance numeric DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX idx_customers_workspace ON chitragupta.customers(workspace_id);

INSERT INTO chitragupta.customers (id, workspace_id, name, phone, total_spent, current_balance, created_at, updated_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  c.name,
  c.phone,
  c.total_spent,
  c.current_balance,
  c.created_at,
  c.created_at
FROM udhyam.customers c
JOIN migration_workspace_map_text mwm ON mwm.source_id = c.merchant_id AND mwm.source_schema = 'udhyam';

-- 3.2 products (udhyam: id uuid, user_id text, name, hsn_code, stock_quantity, purchase_price, sale_price, gst_percentage, purity, category, created_at, updated_at, deleted_at)
CREATE TABLE chitragupta.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  name text NOT NULL,
  hsn_code text,
  stock_quantity numeric DEFAULT 0,
  purchase_price numeric DEFAULT 0,
  sale_price numeric DEFAULT 0,
  gst_percentage numeric DEFAULT 0,
  purity text,
  category text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX idx_products_workspace ON chitragupta.products(workspace_id);

INSERT INTO chitragupta.products (id, workspace_id, name, hsn_code, stock_quantity, purchase_price, sale_price, gst_percentage, purity, category, created_at, updated_at, deleted_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  p.name,
  p.hsn_code,
  p.stock_quantity,
  p.purchase_price,
  p.sale_price,
  p.gst_percentage,
  p.purity,
  p.category,
  p.created_at,
  p.updated_at,
  p.deleted_at
FROM udhyam.products p
JOIN migration_workspace_map_text mwm ON mwm.source_id = p.user_id AND mwm.source_schema = 'udhyam';

-- 3.3 sales_history (udhyam: id text, user_id text, customer_id text, order_type, status, subtotal, gst_amount, total_amount, notes, created_at, updated_at, customer_name, balance_due, customer_phone, tax_amount, deleted_at, invoice_no, customer_addr, paid_amount)
CREATE TABLE chitragupta.sales_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  user_id uuid,
  customer_id uuid,
  order_type text,
  status text,
  subtotal numeric,
  gst_amount numeric,
  total_amount numeric,
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  customer_name text,
  balance_due numeric,
  customer_phone text,
  tax_amount numeric,
  deleted_at timestamptz,
  invoice_no text,
  customer_addr text,
  paid_amount numeric
);
CREATE INDEX idx_sales_history_workspace ON chitragupta.sales_history(workspace_id);

INSERT INTO chitragupta.sales_history (id, workspace_id, user_id, customer_id, order_type, status, subtotal, gst_amount, total_amount, notes, created_at, updated_at, customer_name, balance_due, customer_phone, tax_amount, deleted_at, invoice_no, customer_addr, paid_amount)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  NULL::uuid,
  NULL::uuid,
  sh.order_type,
  sh.status,
  sh.subtotal,
  sh.gst_amount,
  sh.total_amount,
  sh.notes,
  sh.created_at,
  sh.updated_at,
  sh.customer_name,
  sh.balance_due,
  sh.customer_phone,
  sh.tax_amount,
  sh.deleted_at,
  sh.invoice_no,
  sh.customer_addr,
  sh.paid_amount
FROM udhyam.sales_history sh
JOIN migration_workspace_map_text mwm ON mwm.source_id = sh.user_id AND mwm.source_schema = 'udhyam';

-- 3.4 sales_order_items (udhyam: id text, order_id text, product_id text, quantity numeric, price_at_purchase numeric, making_charge numeric, created_at, user_id text, deleted_at)
CREATE TABLE chitragupta.sales_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  order_id uuid NOT NULL,
  product_id uuid,
  quantity numeric NOT NULL,
  price_at_purchase numeric NOT NULL,
  making_charge numeric,
  created_at timestamptz DEFAULT now(),
  user_id uuid,
  deleted_at timestamptz
);
CREATE INDEX idx_sales_order_items_workspace ON chitragupta.sales_order_items(workspace_id);

INSERT INTO chitragupta.sales_order_items (id, workspace_id, order_id, product_id, quantity, price_at_purchase, making_charge, created_at, user_id, deleted_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  soi.order_id::uuid,
  soi.product_id::uuid,
  soi.quantity,
  soi.price_at_purchase,
  soi.making_charge,
  soi.created_at,
  soi.user_id::uuid,
  soi.deleted_at
FROM udhyam.sales_order_items soi
JOIN migration_workspace_map_text mwm ON mwm.source_id = soi.user_id AND mwm.source_schema = 'udhyam';

-- 3.5 purchase_history (udhyam: id text, merchant_id text, product_id text, purchase_date, weight, cost_per_gram, total_value, created_at, user_id text, category, product_name, hsn_code, deleted_at, updated_at, tax_amount)
CREATE TABLE chitragupta.purchase_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  merchant_id uuid,
  product_id uuid,
  purchase_date date NOT NULL,
  weight numeric,
  cost_per_gram numeric,
  total_value numeric,
  created_at timestamptz DEFAULT now(),
  user_id uuid,
  category text,
  product_name text,
  hsn_code text,
  deleted_at timestamptz,
  updated_at timestamptz DEFAULT now(),
  tax_amount numeric
);
CREATE INDEX idx_purchase_history_workspace ON chitragupta.purchase_history(workspace_id);

INSERT INTO chitragupta.purchase_history (id, workspace_id, merchant_id, product_id, purchase_date, weight, cost_per_gram, total_value, created_at, user_id, category, product_name, hsn_code, deleted_at, updated_at, tax_amount)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  ph.merchant_id::uuid,
  ph.product_id::uuid,
  ph.purchase_date,
  ph.weight,
  ph.cost_per_gram,
  ph.total_value,
  ph.created_at,
  ph.user_id::uuid,
  ph.category,
  ph.product_name,
  ph.hsn_code,
  ph.deleted_at,
  ph.updated_at,
  ph.tax_amount
FROM udhyam.purchase_history ph
JOIN migration_workspace_map_text mwm ON mwm.source_id = ph.user_id AND mwm.source_schema = 'udhyam';

-- 3.6 purchase_products (udhyam: id text, purchase_id text, product_id text, quantity numeric, rate numeric, amount numeric, user_id text, created_at)
CREATE TABLE chitragupta.purchase_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  purchase_id uuid NOT NULL,
  product_id uuid,
  quantity numeric NOT NULL,
  rate numeric NOT NULL,
  amount numeric NOT NULL,
  user_id uuid,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX idx_purchase_products_workspace ON chitragupta.purchase_products(workspace_id);

INSERT INTO chitragupta.purchase_products (id, workspace_id, purchase_id, product_id, quantity, rate, amount, user_id, created_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  pp.purchase_id::uuid,
  pp.product_id::uuid,
  pp.quantity,
  pp.rate,
  pp.amount,
  pp.user_id::uuid,
  pp.created_at
FROM udhyam.purchase_products pp
JOIN migration_workspace_map_text mwm ON mwm.source_id = pp.user_id AND mwm.source_schema = 'udhyam';

-- 3.7 customer_ledger (udhyam: id text, user_id text, customer_name, customer_phone, debit, credit, balance, due_date, status, created_at, deleted_at, updated_at)
CREATE TABLE chitragupta.customer_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  customer_name text NOT NULL,
  customer_phone text,
  debit numeric,
  credit numeric,
  balance numeric,
  due_date date,
  status text,
  created_at timestamptz DEFAULT now(),
  deleted_at timestamptz,
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX idx_customer_ledger_workspace ON chitragupta.customer_ledger(workspace_id);

INSERT INTO chitragupta.customer_ledger (id, workspace_id, customer_name, customer_phone, debit, credit, balance, due_date, status, created_at, deleted_at, updated_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  cl.customer_name,
  cl.customer_phone,
  cl.debit,
  cl.credit,
  cl.balance,
  cl.due_date,
  cl.status,
  cl.created_at,
  cl.deleted_at,
  cl.updated_at
FROM udhyam.customer_ledger cl
JOIN migration_workspace_map_text mwm ON mwm.source_id = cl.user_id AND mwm.source_schema = 'udhyam';

-- 3.8 payment_logs (udhyam: id text, merchant_id text, customer_id text, amount numeric, customer_name, created_at, status, order_id text, reason, deleted_at, updated_at)
CREATE TABLE chitragupta.payment_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  merchant_id uuid,
  customer_id uuid,
  amount numeric NOT NULL,
  customer_name text,
  created_at timestamptz DEFAULT now(),
  status text,
  order_id uuid,
  reason text,
  deleted_at timestamptz,
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX idx_payment_logs_workspace ON chitragupta.payment_logs(workspace_id);

INSERT INTO chitragupta.payment_logs (id, workspace_id, merchant_id, customer_id, amount, customer_name, created_at, status, order_id, reason, deleted_at, updated_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  pl.merchant_id::uuid,
  pl.customer_id::uuid,
  pl.amount,
  pl.customer_name,
  pl.created_at,
  pl.status,
  pl.order_id::uuid,
  pl.reason,
  pl.deleted_at,
  pl.update_at
FROM udhyam.payment_logs pl
JOIN migration_workspace_map_text mwm ON mwm.source_id = pl.merchant_id AND mwm.source_schema = 'udhyam';

-- 3.9 record_edits (udhyam: id text, table_name, record_id, merchant_id text, edited_by, old_values, new_values, edit_reason, status, reviewed_by, review_notes, created_at, reviewed_at)
CREATE TABLE chitragupta.record_edits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  table_name text NOT NULL,
  record_id text NOT NULL,
  merchant_id uuid NOT NULL,
  edited_by text NOT NULL,
  old_values jsonb NOT NULL,
  new_values jsonb NOT NULL,
  edit_reason text NOT NULL,
  status text DEFAULT 'pending',
  reviewed_by text,
  review_notes text,
  created_at timestamptz DEFAULT now(),
  reviewed_at timestamptz
);
CREATE INDEX idx_record_edits_workspace ON chitragupta.record_edits(workspace_id);

INSERT INTO chitragupta.record_edits (id, workspace_id, table_name, record_id, merchant_id, edited_by, old_values, new_values, edit_reason, status, reviewed_by, review_notes, created_at, reviewed_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  re.table_name,
  re.record_id,
  re.merchant_id::uuid,
  re.edited_by,
  re.old_values,
  re.new_values,
  re.edit_reason,
  re.status,
  re.reviewed_by,
  re.review_notes,
  re.created_at,
  re.reviewed_at
FROM udhyam.record_edits re
JOIN migration_workspace_map_text mwm ON mwm.source_id = re.merchant_id AND mwm.source_schema = 'udhyam';

-- 3.10 city_rates (udhyam: id text, city_name, gold_24k, gold_22k, silver, updated_at)
CREATE TABLE chitragupta.city_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  city_name text NOT NULL,
  gold_24k numeric NOT NULL,
  gold_22k numeric NOT NULL,
  silver numeric NOT NULL,
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX idx_city_rates_workspace ON chitragupta.city_rates(workspace_id);

INSERT INTO chitragupta.city_rates (id, workspace_id, city_name, gold_24k, gold_22k, silver, updated_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  cr.city_name,
  cr.gold_24k,
  cr.gold_22k,
  cr.silver,
  cr.updated_at
FROM udhyam.city_rates cr
CROSS JOIN migration_workspace_map_text mwm;

-- 3.11 inventory_logs (udhyam: id text, product_id text, user_id text, change_amount, reason, created_at, deleted_at)
CREATE TABLE chitragupta.inventory_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  product_id uuid,
  user_id uuid,
  change_amount numeric,
  reason text,
  created_at timestamptz DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX idx_inventory_logs_workspace ON chitragupta.inventory_logs(workspace_id);

INSERT INTO chitragupta.inventory_logs (id, workspace_id, product_id, user_id, change_amount, reason, created_at, deleted_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  il.product_id::uuid,
  il.user_id::uuid,
  il.change_amount,
  il.reason,
  il.created_at,
  il.deleted_at
FROM udhyam.inventory_logs il
JOIN migration_workspace_map_text mwm ON mwm.source_id = il.user_id AND mwm.source_schema = 'udhyam';

-- 4. BEPARA TABLES (general vertical)

-- 4.1 parties (bepara: id uuid, merchant_id uuid, name, phone, type, created_at)
CREATE TABLE chitragupta.parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  name text NOT NULL,
  phone text,
  type text NOT NULL,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX idx_parties_workspace ON chitragupta.parties(workspace_id);

INSERT INTO chitragupta.parties (id, workspace_id, name, phone, type, created_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  p.name,
  p.phone,
  p.type,
  p.created_at
FROM bepara.parties p
JOIN bepara_map mwm ON mwm.source_id = p.merchant_id;

-- 4.2 stock (bepara: id uuid, merchant_id uuid, item_name, category, unit, quantity, min_stock_level, last_purchase_price, selling_price, created_at, updated_at)
CREATE TABLE chitragupta.stock (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  item_name text NOT NULL,
  category text,
  unit text,
  quantity numeric DEFAULT 0,
  min_stock_level numeric DEFAULT 0,
  last_purchase_price numeric DEFAULT 0,
  selling_price numeric DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX idx_stock_workspace ON chitragupta.stock(workspace_id);

INSERT INTO chitragupta.stock (id, workspace_id, item_name, category, unit, quantity, min_stock_level, last_purchase_price, selling_price, created_at, updated_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  s.item_name,
  s.category,
  s.unit,
  s.quantity,
  s.min_stock_level,
  s.last_purchase_price,
  s.selling_price,
  s.created_at,
  s.updated_at
FROM bepara.stock s
JOIN bepara_map mwm ON mwm.source_id = s.merchant_id;

-- 4.3 stock_variants (bepara: id uuid, stock_id uuid, variant_id uuid, variant_name, sku, selling_price, quantity, min_stock_level, created_at, updated_at)
-- Links through stock.merchant_id
CREATE TABLE chitragupta.stock_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  stock_id uuid NOT NULL,
  variant_name text NOT NULL,
  sku text,
  selling_price numeric NOT NULL,
  quantity numeric DEFAULT 0,
  min_stock_level numeric DEFAULT 0,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX idx_stock_variants_workspace ON chitragupta.stock_variants(workspace_id);

INSERT INTO chitragupta.stock_variants (id, workspace_id, stock_id, variant_name, sku, selling_price, quantity, min_stock_level, created_at, updated_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  sv.stock_id,
  sv.variant_name,
  sv.sku,
  sv.selling_price,
  sv.quantity,
  sv.min_stock_level,
  sv.created_at,
  sv.updated_at
FROM bepara.stock_variants sv
JOIN bepara_map mwm ON mwm.source_id = sv.stock_id;

-- 4.4 stock_batches (bepara: id uuid, stock_id uuid, variant_id uuid, batch_no, expiry_date, quantity, purchase_price, created_at, updated_at)
-- Links through stock.merchant_id
CREATE TABLE chitragupta.stock_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  stock_id uuid NOT NULL,
  variant_id uuid,
  batch_no text NOT NULL,
  expiry_date date,
  quantity numeric NOT NULL,
  purchase_price numeric,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX idx_stock_batches_workspace ON chitragupta.stock_batches(workspace_id);

INSERT INTO chitragupta.stock_batches (id, workspace_id, stock_id, variant_id, batch_no, expiry_date, quantity, purchase_price, created_at, updated_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  sb.stock_id,
  sb.variant_id,
  sb.batch_no,
  sb.expiry_date,
  sb.quantity,
  sb.purchase_price,
  sb.created_at,
  sb.updated_at
FROM bepara.stock_batches sb
JOIN bepara.stock s ON s.id = sb.stock_id
JOIN bepara_map mwm ON mwm.source_id = s.merchant_id;

-- 4.5 sales_transactions (bepara: id uuid, merchant_id uuid, customer_name, customer_phone, customer_gstin, customer_pan, itc_eligible, financial_year, sgst_amount, cgst_amount, igst_amount, cess_amount, total_amount, tax_amount, discount_amount, net_amount, mode, invoice_number, created_at, hsn_code, irn, acknum, ewaybill, payment_method, payment_reference)
CREATE TABLE chitragupta.sales_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  customer_name text NOT NULL,
  customer_phone text,
  customer_gstin text,
  customer_pan text,
  itc_eligible boolean DEFAULT false,
  financial_year text,
  sgst_amount numeric DEFAULT 0,
  cgst_amount numeric DEFAULT 0,
  igst_amount numeric DEFAULT 0,
  cess_amount numeric DEFAULT 0,
  total_amount numeric NOT NULL,
  tax_amount numeric DEFAULT 0,
  discount_amount numeric DEFAULT 0,
  net_amount numeric NOT NULL,
  mode text NOT NULL,
  invoice_number text,
  created_at timestamptz DEFAULT now(),
  hsn_code text,
  irn text,
  acknum text,
  ewaybill text,
  payment_method text,
  payment_reference text
);
CREATE INDEX idx_sales_transactions_workspace ON chitragupta.sales_transactions(workspace_id);

INSERT INTO chitragupta.sales_transactions (id, workspace_id, customer_name, customer_phone, customer_gstin, customer_pan, itc_eligible, financial_year, sgst_amount, cgst_amount, igst_amount, cess_amount, total_amount, tax_amount, discount_amount, net_amount, mode, invoice_number, created_at, hsn_code, irn, acknum, ewaybill, payment_method, payment_reference)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  st.customer_name,
  st.customer_phone,
  st.customer_gstin,
  st.customer_pan,
  st.itc_eligible,
  st.financial_year,
  st.sgst_amount,
  st.cgst_amount,
  st.igst_amount,
  st.cess_amount,
  st.total_amount,
  st.tax_amount,
  st.discount_amount,
  st.net_amount,
  st.mode,
  st.invoice_number,
  st.created_at,
  st.hsn_code,
  st.irn,
  st.acknum,
  st.ewaybill,
  st.payment_method,
  st.payment_reference
FROM bepara.sales_transactions st
JOIN bepara_map mwm ON mwm.source_id = st.merchant_id;

-- 4.6 sales_items (bepara: id uuid, transaction_id uuid, item_name, quantity, unit_price, gst_rate, total_price, created_at, variant_id, variant_label, batch_id, batch_label, hsn_code, unit)
-- Links through sales_transactions.merchant_id
CREATE TABLE chitragupta.sales_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  transaction_id uuid NOT NULL,
  item_name text NOT NULL,
  quantity numeric NOT NULL,
  unit_price numeric NOT NULL,
  gst_rate numeric DEFAULT 0,
  total_price numeric NOT NULL,
  created_at timestamptz DEFAULT now(),
  variant_id uuid,
  variant_label text,
  batch_id uuid,
  batch_label text,
  hsn_code text,
  unit text
);
CREATE INDEX idx_sales_items_workspace ON chitragupta.sales_items(workspace_id);

INSERT INTO chitragupta.sales_items (id, workspace_id, transaction_id, item_name, quantity, unit_price, gst_rate, total_price, created_at, variant_id, variant_label, batch_id, batch_label, hsn_code, unit)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  si.transaction_id,
  si.item_name,
  si.quantity,
  si.unit_price,
  si.gst_rate,
  si.total_price,
  si.created_at,
  si.variant_id,
  si.variant_label,
  si.batch_id,
  si.batch_label,
  si.hsn_code,
  si.unit
FROM bepara.sales_items si
JOIN bepara.sales_transactions st ON st.id = si.transaction_id
JOIN bepara_map mwm ON mwm.source_id = st.merchant_id;

-- 4.7 purchase_transactions (bepara: id uuid, merchant_id uuid, supplier_name, total_amount, transaction_date, created_at)
CREATE TABLE chitragupta.purchase_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  supplier_name text NOT NULL,
  supplier_gstin text,
  supplier_pan text,
  total_amount numeric NOT NULL,
  transaction_date date NOT NULL,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX idx_purchase_transactions_workspace ON chitragupta.purchase_transactions(workspace_id);

INSERT INTO chitragupta.purchase_transactions (id, workspace_id, supplier_name, supplier_gstin, supplier_pan, total_amount, transaction_date, created_at)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  pt.supplier_name,
  NULL,
  NULL,
  pt.total_amount,
  pt.transaction_date,
  pt.created_at
FROM bepara.purchase_transactions pt
JOIN bepara_map mwm ON mwm.source_id = pt.merchant_id;

-- 4.8 purchase_items (bepara: id uuid, purchase_transaction_id uuid, item_name, quantity integer, purchase_price, total_price, created_at)
-- Links through purchase_transactions.merchant_id
-- Note: bepara purchase_items doesn't have hsn_code or gst_rate columns
CREATE TABLE chitragupta.purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  purchase_transaction_id uuid NOT NULL,
  item_name text NOT NULL,
  quantity integer NOT NULL,
  purchase_price numeric NOT NULL,
  total_price numeric NOT NULL,
  created_at timestamptz DEFAULT now(),
  hsn_code text,
  gst_rate numeric DEFAULT 0
);
CREATE INDEX idx_purchase_items_workspace ON chitragupta.purchase_items(workspace_id);

INSERT INTO chitragupta.purchase_items (id, workspace_id, purchase_transaction_id, item_name, quantity, purchase_price, total_price, created_at, hsn_code, gst_rate)
SELECT
  gen_random_uuid(),
  mwm.workspace_id,
  pi.purchase_transaction_id,
  pi.item_name,
  pi.quantity,
  pi.purchase_price,
  pi.total_price,
  pi.created_at,
  NULL,
  0
FROM bepara.purchase_items pi
JOIN bepara.purchase_transactions pt ON pt.id = pi.purchase_transaction_id
JOIN bepara_map mwm ON mwm.source_id = pt.merchant_id;

-- 4.9 gst_records (bepara: id uuid, merchant_id uuid, transaction_id uuid, gstin, taxable_value, cgst, sgst, igst, total_gst, period_month, period_year, created_at)
CREATE TABLE chitragupta.gst_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  transaction_id uuid NOT NULL,
  gstin text,
  taxable_value numeric NOT NULL,
  cgst numeric,
  sgst numeric,
  igst numeric,
  total_gst numeric NOT NULL,
  period_month integer NOT NULL,
  period_year integer NOT NULL,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX idx_gst_records_workspace ON chitragupta.gst_records(workspace_id);

INSERT INTO chitragupta.gst_records (id, workspace_id, transaction_id, gstin, taxable_value, cgst, sgst, igst, total_gst, period_month, period_year, created_at)
SELECT
  gen_random_uuid(),
  bm.workspace_id,
  gr.transaction_id,
  gr.gstin,
  gr.taxable_value,
  gr.cgst,
  gr.sgst,
  gr.igst,
  gr.total_gst,
  gr.period_month,
  gr.period_year,
  gr.created_at
FROM bepara.gst_records gr
JOIN bepara_map bm ON bm.source_id = gr.merchant_id;

-- 4.10 tds_records (bepara: id uuid, merchant_id uuid, transaction_id uuid, transaction_type, section, rate, taxable_amount, tds_amount, deductee_name, deductee_pan, deductee_gstin, period_month, period_year, certificate_issued, filed_in_return, created_at)
CREATE TABLE chitragupta.tds_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  transaction_id uuid,
  transaction_type text NOT NULL,
  section text NOT NULL,
  rate numeric NOT NULL,
  taxable_amount numeric NOT NULL,
  tds_amount numeric NOT NULL,
  deductee_name text,
  deductee_pan text,
  deductee_gstin text,
  period_month integer NOT NULL,
  period_year integer NOT NULL,
  certificate_issued boolean DEFAULT false,
  filed_in_return boolean DEFAULT false,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX idx_tds_records_workspace ON chitragupta.tds_records(workspace_id);

INSERT INTO chitragupta.tds_records (id, workspace_id, transaction_id, transaction_type, section, rate, taxable_amount, tds_amount, deductee_name, deductee_pan, deductee_gstin, period_month, period_year, certificate_issued, filed_in_return, created_at)
SELECT
  gen_random_uuid(),
  bm.workspace_id,
  tr.transaction_id,
  tr.transaction_type,
  tr.section,
  tr.rate,
  tr.taxable_amount,
  tr.tds_amount,
  tr.deductee_name,
  tr.deductee_pan,
  tr.deductee_gstin,
  tr.period_month,
  tr.period_year,
  tr.certificate_issued,
  tr.filed_in_return,
  tr.created_at
FROM bepara.tds_records tr
JOIN bepara_map bm ON bm.source_id = tr.merchant_id;

-- 4.11 ewaybill_records (bepara: id uuid, merchant_id uuid, transaction_id uuid, ewaybill_number, generated_date, valid_until, status, transporter_name, transporter_doc_number, transporter_doc_date, vehicle_number, vehicle_type, distance_km, from_address, to_address, cancelled_at, created_at)
CREATE TABLE chitragupta.ewaybill_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  transaction_id uuid NOT NULL,
  ewaybill_number text NOT NULL,
  generated_date timestamptz,
  valid_until timestamptz,
  status text DEFAULT 'active',
  transporter_name text,
  transporter_doc_number text,
  transporter_doc_date date,
  vehicle_number text,
  vehicle_type text,
  distance_km integer,
  from_address text,
  to_address text,
  cancelled_at timestamptz,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX idx_ewaybill_records_workspace ON chitragupta.ewaybill_records(workspace_id);

INSERT INTO chitragupta.ewaybill_records (id, workspace_id, transaction_id, ewaybill_number, generated_date, valid_until, status, transporter_name, transporter_doc_number, transporter_doc_date, vehicle_number, vehicle_type, distance_km, from_address, to_address, cancelled_at, created_at)
SELECT
  gen_random_uuid(),
  bm.workspace_id,
  er.transaction_id,
  er.ewaybill_number,
  er.generated_date,
  er.valid_until,
  er.status,
  er.transporter_name,
  er.transporter_doc_number,
  er.transporter_doc_date,
  er.vehicle_number,
  er.vehicle_type,
  er.distance_km,
  er.from_address,
  er.to_address,
  er.cancelled_at,
  er.created_at
FROM bepara.ewaybill_records er
JOIN bepara_map bm ON bm.source_id = er.merchant_id;

-- 4.12 daily_sales_summary (bepara: id uuid, merchant_id uuid, sale_date, transaction_count, total_amount, total_tax, avg_transaction)
CREATE TABLE chitragupta.daily_sales_summary (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id),
  sale_date date NOT NULL,
  transaction_count bigint DEFAULT 0,
  total_amount numeric DEFAULT 0,
  total_tax numeric DEFAULT 0,
  avg_transaction numeric DEFAULT 0,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX idx_daily_sales_summary_workspace ON chitragupta.daily_sales_summary(workspace_id);

INSERT INTO chitragupta.daily_sales_summary (id, workspace_id, sale_date, transaction_count, total_amount, total_tax, avg_transaction, created_at)
SELECT
  gen_random_uuid(),
  bm.workspace_id,
  dss.sale_date,
  dss.transaction_count,
  dss.total_amount,
  dss.total_tax,
  dss.avg_transaction,
  now()
FROM bepara.daily_sales_summary dss
JOIN bepara_map bm ON bm.source_id = dss.merchant_id;

-- 5. Update workspaces vertical for the mapped workspaces
UPDATE chitragupta.workspaces
SET vertical = 'jewellery'
WHERE id = '9754d870-e713-4393-894d-dc0ace5a58fc'; -- DM (deepakachary246@gmail.com)

UPDATE chitragupta.workspaces
SET vertical = 'jewellery'
WHERE id = '07ec4a2a-d34a-4e0d-87ab-29768d531e3d'; -- Deepak's Business (sdachary@gmail.com)

-- 6. Verification queries
SELECT 'udhyam tables migrated:' AS check;
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'chitragupta'
AND table_name IN ('customers', 'products', 'sales_history', 'sales_order_items', 'purchase_history', 'purchase_products', 'customer_ledger', 'payment_logs', 'record_edits', 'city_rates', 'inventory_logs')
ORDER BY table_name;

SELECT 'bepara tables migrated:' AS check;
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'chitragupta'
AND table_name IN ('parties', 'stock', 'stock_variants', 'stock_batches', 'sales_transactions', 'sales_items', 'purchase_transactions', 'purchase_items', 'gst_records', 'tds_records', 'ewaybill_records', 'daily_sales_summary')
ORDER BY table_name;

SELECT 'workspace verticals:' AS check;
SELECT id, name, vertical FROM chitragupta.workspaces;

SELECT 'data counts:' AS check;
SELECT 'customers' AS table, count(*) FROM chitragupta.customers
UNION ALL SELECT 'products', count(*) FROM chitragupta.products
UNION ALL SELECT 'sales_history', count(*) FROM chitragupta.sales_history
UNION ALL SELECT 'sales_order_items', count(*) FROM chitragupta.sales_order_items
UNION ALL SELECT 'purchase_history', count(*) FROM chitragupta.purchase_history
UNION ALL SELECT 'purchase_products', count(*) FROM chitragupta.purchase_products
UNION ALL SELECT 'customer_ledger', count(*) FROM chitragupta.customer_ledger
UNION ALL SELECT 'payment_logs', count(*) FROM chitragupta.payment_logs
UNION ALL SELECT 'record_edits', count(*) FROM chitragupta.record_edits
UNION ALL SELECT 'city_rates', count(*) FROM chitragupta.city_rates
UNION ALL SELECT 'inventory_logs', count(*) FROM chitragupta.inventory_logs
UNION ALL SELECT 'parties', count(*) FROM chitragupta.parties
UNION ALL SELECT 'stock', count(*) FROM chitragupta.stock
UNION ALL SELECT 'stock_variants', count(*) FROM chitragupta.stock_variants
UNION ALL SELECT 'stock_batches', count(*) FROM chitragupta.stock_batches
UNION ALL SELECT 'sales_transactions', count(*) FROM chitragupta.sales_transactions
UNION ALL SELECT 'sales_items', count(*) FROM chitragupta.sales_items
UNION ALL SELECT 'purchase_transactions', count(*) FROM chitragupta.purchase_transactions
UNION ALL SELECT 'purchase_items', count(*) FROM chitragupta.purchase_items
UNION ALL SELECT 'gst_records', count(*) FROM chitragupta.gst_records
UNION ALL SELECT 'tds_records', count(*) FROM chitragupta.tds_records
UNION ALL SELECT 'ewaybill_records', count(*) FROM chitragupta.ewaybill_records
UNION ALL SELECT 'daily_sales_summary', count(*) FROM chitragupta.daily_sales_summary;