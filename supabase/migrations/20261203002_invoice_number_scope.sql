-- Invoice numbers are per shop; the unique constraint was global (KAN-145).
--
-- next_invoice_number keeps its sequence per (workspace_id, financial_year),
-- so every shop's first bill of the year is PREFIX-FY-000001. The unique
-- constraint on invoices.invoice_number was global, so the second shop with
-- the same prefix could not save a bill at all:
--
--   duplicate key value violates unique constraint "invoices_invoice_number_key"
--
-- The uniqueness of an invoice number is a property of the shop, not of the
-- platform: two shops may each have INV-001. Nothing reads invoice_number
-- without scoping it to a workspace, so the constraint was only ever in the
-- way.

ALTER TABLE chitragupta.invoices
  DROP CONSTRAINT IF EXISTS invoices_invoice_number_key;

CREATE UNIQUE INDEX IF NOT EXISTS invoices_workspace_invoice_number_uniq
  ON chitragupta.invoices (workspace_id, invoice_number);

COMMENT ON INDEX chitragupta.invoices_workspace_invoice_number_uniq IS
  'An invoice number is unique within a shop, not across the platform. Two shops may each have INV-001; the old global constraint stopped the second shop from saving a bill at all.';

NOTIFY pgrst, 'reload schema';
