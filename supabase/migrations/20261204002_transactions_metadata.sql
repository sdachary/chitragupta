-- The ledger needs one column the handlers have been writing since before the
-- schema was settled: where a transaction came from.
--
-- The karma and vishwakarma handlers wrote `category`, `date` and `metadata`
-- into `chitragupta.transactions`. None of the three exists - the live table
-- has 30 columns and no `category`, no `date` and no `metadata` - so every
-- karma task failed with:
--
--   Could not find the 'category' column of 'transactions' in the schema cache
--
-- Two of the three have a home now. The direction is `type` (checked against
-- income/expense/investment/withdrawal/settlement), the date is `created_at`,
-- and the money is in paise as well as rupees. What has nowhere to go is the
-- provenance - which programme produced the row (karma, vishwakarma, a monthly
-- sync of either) - and the compliance report reads it to split the ledger by
-- source.
--
-- jsonb, nullable, no default: a row that predates this column has no source
-- and says so.

ALTER TABLE chitragupta.transactions
  ADD COLUMN IF NOT EXISTS metadata jsonb;

COMMENT ON COLUMN chitragupta.transactions.metadata IS
  'Where the row came from: {"category": "compute" | "infrastructure", "source": "karma" | "vishwakarma", ...}. Free-form, written by the API only - the browser role holds no grant on this table.';

NOTIFY pgrst, 'reload schema';
