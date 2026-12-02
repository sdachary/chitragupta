-- KAN-125: the parties form collects GSTIN and PAN, but the folded-in
-- chitragupta.parties table never got the columns (they still live only on
-- bepara.merchant_profile). The API takes both, so the table needs them.
--
-- The stock form collects an HSN code for the same reason — the GST portal
-- files an item under its HSN, and without it the merchant types it on every
-- bill instead of once. The column never made it into the folded-in table
-- either (the live ledger keeps it on transactions.hsn_sac_code).
--
-- The e-invoice and e-way bill handlers (api/business/handlers/transactions.js)
-- write columns that the tables never had — 20261129005_phase3_tables.sql
-- created both tables with a narrower shape than the handlers assumed, so
-- every e-invoice and e-way bill call died on "column does not exist". The
-- columns below are the ones the handlers already write; nothing else changes.
--
-- Nothing else changes: the browser no longer reads or writes these tables
-- directly — it goes through the service-role API, which scopes every query
-- to the caller's workspace.

ALTER TABLE chitragupta.parties
  ADD COLUMN IF NOT EXISTS gstin text,
  ADD COLUMN IF NOT EXISTS pan text;

ALTER TABLE chitragupta.stock
  ADD COLUMN IF NOT EXISTS hsn_code text;

ALTER TABLE chitragupta.einvoices
  ADD COLUMN IF NOT EXISTS invoice_number text,
  ADD COLUMN IF NOT EXISTS invoice_date date,
  ADD COLUMN IF NOT EXISTS buyer_gstin text,
  ADD COLUMN IF NOT EXISTS buyer_name text,
  ADD COLUMN IF NOT EXISTS buyer_address text,
  ADD COLUMN IF NOT EXISTS items jsonb,
  ADD COLUMN IF NOT EXISTS total_value numeric;

ALTER TABLE chitragupta.ewaybills
  ADD COLUMN IF NOT EXISTS from_address text,
  ADD COLUMN IF NOT EXISTS to_address text,
  ADD COLUMN IF NOT EXISTS transport_mode text,
  ADD COLUMN IF NOT EXISTS vehicle_number text,
  ADD COLUMN IF NOT EXISTS distance_km numeric;

COMMENT ON COLUMN chitragupta.parties.gstin IS 'GST registration number of the party';
COMMENT ON COLUMN chitragupta.parties.pan IS 'PAN of the party';
COMMENT ON COLUMN chitragupta.stock.hsn_code IS 'HSN code the item is filed under on the GST portal';
COMMENT ON COLUMN chitragupta.ewaybills.vehicle_number IS 'Vehicle the consignment moves in';
COMMENT ON COLUMN chitragupta.ewaybills.distance_km IS 'Distance covered, in kilometres';

-- The API reads and writes these tables through PostgREST, which caches the
-- schema. Without this notification it keeps answering "Could not find the
-- 'gstin' column of 'parties' in the schema cache" until it is restarted.
NOTIFY pgrst, 'reload schema';
