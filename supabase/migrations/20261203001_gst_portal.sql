-- The GST portal round trip (KAN-131).
--
-- The e-invoice request record already existed and is correct; what was
-- missing is the round trip to the portal. These columns carry what that
-- round trip produces and what it failed with:
--
--   irn / ack_no / ack_date / signed_qr_code   -- the portal's answer
--   provider                                    -- which portal answered
--   attempts                                    -- how many times we asked
--   last_error                                  -- why the last ask failed
--
-- A failed attempt must never look like a success, so the reason sits on the
-- row next to the empty IRN, and the row stays retryable.

ALTER TABLE chitragupta.einvoices
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text;

ALTER TABLE chitragupta.ewaybills
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text;

-- The e-way bill carries the date it becomes valid and the date it expires.
-- `generated_date` is when we asked for it; the portal decides the validity
-- window from the distance and the vehicle. The handler was writing
-- `valid_from`, which is not a column of the table, so every e-way bill
-- request failed with "Could not find the 'valid_from' column".
ALTER TABLE chitragupta.ewaybills
  ADD COLUMN IF NOT EXISTS valid_from timestamptz;

-- The number comes from the portal, so before the portal answers there is
-- none. The column was NOT NULL, and the handler filled it with a made-up
-- EWB-<timestamp> to get past that — a number that looked like the
-- government's and was not. The request row now says 'requested' and waits.
ALTER TABLE chitragupta.ewaybills
  ALTER COLUMN ewaybill_number DROP NOT NULL;

-- One e-invoice request per invoice: a retry updates the row it already made
-- instead of leaving a second 'requested' row that never resolves. (An
-- invoice has one IRN; a cancelled IRN is a status on the same row.)
CREATE UNIQUE INDEX IF NOT EXISTS einvoices_workspace_transaction_uniq
  ON chitragupta.einvoices (workspace_id, transaction_id);

COMMENT ON COLUMN chitragupta.einvoices.last_error IS
  'Why the last request to the GST portal failed. Set only on a failure, and the row stays retryable: the IRN is still empty.';
COMMENT ON COLUMN chitragupta.einvoices.attempts IS
  'How many times the API has asked the portal for this IRN.';
COMMENT ON COLUMN chitragupta.einvoices.provider IS
  'Which GST portal answered (the value of GST_PORTAL_PROVIDER).';
COMMENT ON COLUMN chitragupta.ewaybills.valid_from IS
  'When the e-way bill becomes valid, as the portal states it.';
COMMENT ON COLUMN chitragupta.ewaybills.last_error IS
  'Why the last request to the GST portal failed. Set only on a failure, and the row stays retryable.';

NOTIFY pgrst, 'reload schema';
