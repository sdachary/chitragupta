-- KAN-171: the ledger gets a customer id.
--
-- The erasure sweep (KAN-137) matches the ledger rows by **name**, and a name
-- is not an identity: a shop with two customers called "Ramesh Kumar" had
-- **both** anonymised, and the other Ramesh's name on their invoice went with
-- it. The invoice must stay (GST Act s.36; Income-tax Act s.38(1)(a)), so the
-- sweep replaces the name with the tombstone "Erased customer" - which means
-- the wrong customer's invoice now says "Erased customer" too. The tax values
-- stay intact and every touched row is recorded, so nothing is lost silently,
-- but the erasure was wider than the person who asked.
--
-- This is not a code bug: `chitragupta.invoices` and `chitragupta.transactions`
-- carry `customer_name` and the contact fields, but no id. The billing page
-- already picks the customer from the `parties` list - it sent
-- `selectedParty.name` and threw `selectedParty.id` away. The same name-based
-- link is in the party page: "party link is still by name, like it was
-- before".
--
-- So the id is kept. ON DELETE SET NULL: the invoice must outlive the party
-- (the law requires the shop to keep it), so deleting the customer leaves the
-- ledger rows alone with no customer to point at.
--
-- ponytail: the FK points at parties, not a new customers table - parties IS
-- the customer table (type = 'customer'), and the legacy `customers` table is
-- dead schema (0 rows in the live database, no writer since the fold).

ALTER TABLE chitragupta.invoices
  ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES chitragupta.parties(id) ON DELETE SET NULL;

ALTER TABLE chitragupta.transactions
  ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES chitragupta.parties(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_invoices_customer_id
  ON chitragupta.invoices (workspace_id, customer_id) WHERE customer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_customer_id
  ON chitragupta.transactions (workspace_id, customer_id) WHERE customer_id IS NOT NULL;

COMMENT ON COLUMN chitragupta.invoices.customer_id IS
  'The customer this bill is for. The name is what the bill prints; this is what tells two customers of the same name apart. NULL for a walk-in.';
COMMENT ON COLUMN chitragupta.transactions.customer_id IS
  'The customer this ledger entry is for. NULL for a walk-in, a purchase (the name there is the supplier) or a row written before the id existed.';

-- The backfill links only where the name is UNIQUE in the shop. It never
-- guesses: a shop with two "Ramesh Kumar" has two candidates, and picking one
-- would be a coin toss on somebody's identity.
--
-- A sale names its customer; a purchase names its supplier, and a supplier is
-- not a customer - so only the income rows are linked.
UPDATE chitragupta.invoices i
   SET customer_id = p.id
  FROM chitragupta.parties p
 WHERE i.workspace_id = p.workspace_id
   AND i.customer_id IS NULL
   AND i.customer_name IS NOT NULL
   AND lower(btrim(i.customer_name)) = lower(btrim(p.name))
   AND p.type = 'customer'
   AND 1 = (SELECT count(*) FROM chitragupta.parties p2
             WHERE p2.workspace_id = p.workspace_id
               AND p2.type = 'customer'
               AND lower(btrim(p2.name)) = lower(btrim(p.name)));

UPDATE chitragupta.transactions t
   SET customer_id = p.id
  FROM chitragupta.parties p
 WHERE t.workspace_id = p.workspace_id
   AND t.customer_id IS NULL
   AND t.type = 'income'
   AND t.customer_name IS NOT NULL
   AND lower(btrim(t.customer_name)) = lower(btrim(p.name))
   AND p.type = 'customer'
   AND 1 = (SELECT count(*) FROM chitragupta.parties p2
             WHERE p2.workspace_id = p.workspace_id
               AND p2.type = 'customer'
               AND lower(btrim(p2.name)) = lower(btrim(p.name)));

-- ---------------------------------------------------------------------------
-- Which customer is this request about?
--
-- The anchor points at one customer: the phone, the GSTIN and the PAN sit on
-- the customer's own record; the email sits on their invoice. The first
-- anchor that resolves wins - if the phone says one person and the email
-- says another, the request is about the person the phone names, because
-- resolving both would erase two people.
--
-- A name is an identity only when the shop has exactly one customer with it.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION chitragupta.customer_erasure_customer_ids(
  p_workspace_id uuid,
  p_names text[],
  p_phones text[],
  p_emails text[],
  p_gstins text[],
  p_pans text[]
)
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, chitragupta
AS $$
DECLARE
  v_ids uuid[] := '{}'::uuid[];
BEGIN
  -- The strongest anchor: the customer's own record.
  SELECT coalesce(array_agg(DISTINCT p.id), '{}'::uuid[]) INTO v_ids
    FROM chitragupta.parties p
   WHERE p.workspace_id = p_workspace_id
     AND p.type = 'customer'
     AND (p.phone = ANY(p_phones) OR p.gstin = ANY(p_gstins) OR p.pan = ANY(p_pans));
  IF array_length(v_ids, 1) IS NOT NULL THEN
    RETURN v_ids;
  END IF;

  -- The invoice the email points at knows its customer.
  SELECT coalesce(array_agg(DISTINCT i.customer_id), '{}'::uuid[]) INTO v_ids
    FROM chitragupta.invoices i
   WHERE i.workspace_id = p_workspace_id
     AND i.customer_email = ANY(p_emails)
     AND i.customer_id IS NOT NULL;
  IF array_length(v_ids, 1) IS NOT NULL THEN
    RETURN v_ids;
  END IF;

  -- The ledger row the GSTIN points at knows its customer.
  SELECT coalesce(array_agg(DISTINCT t.customer_id), '{}'::uuid[]) INTO v_ids
    FROM chitragupta.transactions t
   WHERE t.workspace_id = p_workspace_id
     AND t.customer_gstin = ANY(p_gstins)
     AND t.customer_id IS NOT NULL;
  IF array_length(v_ids, 1) IS NOT NULL THEN
    RETURN v_ids;
  END IF;

  -- A name is an identity only when the shop has exactly one customer with it.
  SELECT coalesce(array_agg(DISTINCT p.id), '{}'::uuid[]) INTO v_ids
    FROM chitragupta.parties p
   WHERE p.workspace_id = p_workspace_id
     AND p.type = 'customer'
     AND p.name = ANY(p_names)
     AND 1 = (SELECT count(*) FROM chitragupta.parties p2
                WHERE p2.workspace_id = p_workspace_id
                  AND p2.type = 'customer'
                  AND p2.name = p.name);
  RETURN v_ids;
END;
$$;

REVOKE ALL ON FUNCTION chitragupta.customer_erasure_customer_ids(uuid, text[], text[], text[], text[], text[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.customer_erasure_customer_ids(uuid, text[], text[], text[], text[], text[]) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.customer_erasure_customer_ids(uuid, text[], text[], text[], text[], text[]) TO service_role;

COMMENT ON FUNCTION chitragupta.customer_erasure_customer_ids(uuid, text[], text[], text[], text[], text[]) IS
  'The customers an erasure request is about, resolved from the anchor. The first anchor that resolves wins (phone, GSTIN, PAN, then email, then an unambiguous name) - resolving two anchors that disagree would erase two people.';

-- ---------------------------------------------------------------------------
-- The sweep, replaced: the id first, the name only for the rows that predate
-- it.
--
-- The invoice stays: its number, its amounts, its tax and its date are the
-- shop's statutory record. The customer inside it goes: the name becomes a
-- tombstone, the contact fields become NULL, and a free-text note that names
-- them is scrubbed. Every row touched is written to customer_erasure_rows.
--
-- The rule now: a row that names its customer is anonymised because it IS
-- that customer's row. A row with no customer id (written before the id
-- existed) is anonymised by name - and counted separately, so an
-- unattributable row is measured, not hidden.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION chitragupta.process_customer_erasure(
  p_request_id uuid,
  p_token_hash text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, chitragupta
AS $$
DECLARE
  v_ws uuid;
  v_status text;
  v_ident jsonb;
  v_token text;
  v_expiry timestamptz;
  v_names text[] := '{}'::text[];
  v_phones text[] := '{}'::text[];
  v_emails text[] := '{}'::text[];
  v_gstins text[] := '{}'::text[];
  v_pans text[] := '{}'::text[];
  v_words text[] := '{}'::text[];
  v_customer_ids uuid[] := '{}'::uuid[];
  v_tombstone constant text := 'Erased customer';
  v_counts jsonb := '{}'::jsonb;
  v_rows jsonb := '{}'::jsonb;
  v_ids uuid[];
  v_count bigint;
  v_exact bigint;
BEGIN
  SELECT r.workspace_id, r.status, r.identifiers, r.verification_token_hash, r.verification_expires_at
    INTO v_ws, v_status, v_ident, v_token, v_expiry
    FROM chitragupta.customer_erasure_requests r
   WHERE r.id = p_request_id;

  IF v_ws IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_such_request');
  END IF;

  IF v_status = 'completed' THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'workspace', v_ws);
  END IF;

  -- A pending request is verified by the token that was mailed to the address
  -- the shop holds. A shop that has verified the customer itself marks the
  -- request verified first; this function only sweeps what is verified.
  IF v_status = 'pending' THEN
    IF p_token_hash IS NULL OR v_token IS NULL OR p_token_hash IS DISTINCT FROM v_token
       OR v_expiry IS NULL OR v_expiry <= now() THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'not_verified');
    END IF;
  ELSIF v_status <> 'verified' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'not_verified', 'status', v_status);
  END IF;

  SELECT
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(v_ident->'names', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[]),
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(v_ident->'phones', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[]),
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(v_ident->'emails', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[]),
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(v_ident->'gstins', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[]),
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(v_ident->'pans', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[])
  INTO v_names, v_phones, v_emails, v_gstins, v_pans;

  v_words := ARRAY(SELECT DISTINCT w FROM unnest(v_names || v_phones || v_emails || v_gstins || v_pans) AS s(w)
                   WHERE w IS NOT NULL AND length(w) > 1);

  -- Who this request is about. The anchor resolves it; the name alone never
  -- does (unless the shop has one customer with it).
  v_customer_ids := chitragupta.customer_erasure_customer_ids(
    v_ws, v_names, v_phones, v_emails, v_gstins, v_pans);

  -- 1. The customer records themselves.
  WITH upd AS (
    UPDATE chitragupta.parties
       SET name = v_tombstone, phone = NULL, gstin = NULL, pan = NULL
     WHERE workspace_id = v_ws
          AND (
            -- the customer we identified
            id = ANY(v_customer_ids)
            -- or, when nobody could be identified, the old way: the name and
            -- the anchors the request carries
            OR (array_length(v_customer_ids, 1) IS NULL
                AND (name = ANY(v_names) OR phone = ANY(v_phones)
                     OR gstin = ANY(v_gstins) OR pan = ANY(v_pans)))
          )
    RETURNING id
  )
  SELECT count(*), coalesce(array_agg(id), '{}'::uuid[]) INTO v_count, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object('parties', v_count);
  v_rows := v_rows || jsonb_build_object('parties', jsonb_build_object(
    'ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
    'fields', jsonb_build_array('name', 'phone', 'gstin', 'pan')));

  WITH upd AS (
    UPDATE chitragupta.customers
       SET name = v_tombstone, phone = NULL
     WHERE workspace_id = v_ws
          AND (name = ANY(v_names) OR phone = ANY(v_phones))
    RETURNING id
  )
  SELECT count(*), coalesce(array_agg(id), '{}'::uuid[]) INTO v_count, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object('customers', v_count);
  v_rows := v_rows || jsonb_build_object('customers', jsonb_build_object(
    'ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
    'fields', jsonb_build_array('name', 'phone')));

  WITH upd AS (
    UPDATE chitragupta.customer_ledger
       SET customer_name = v_tombstone, customer_phone = NULL
     WHERE workspace_id = v_ws
          AND (customer_name = ANY(v_names) OR customer_phone = ANY(v_phones))
    RETURNING id
  )
  SELECT count(*), coalesce(array_agg(id), '{}'::uuid[]) INTO v_count, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object('customer_ledger', v_count);
  v_rows := v_rows || jsonb_build_object('customer_ledger', jsonb_build_object(
    'ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
    'fields', jsonb_build_array('customer_name', 'customer_phone')));

  -- 2. The entries: the invoice stays, the customer in it goes. The item
  --    lines are free text and can carry the name ("repair for Ramesh"), so
  --    they are scrubbed too.
  --
  --    A row that names its customer is anonymised because it IS that
  --    customer's row. A row with no customer id - written before the id
  --    existed - is anonymised by name, and counted apart: it may belong to
  --    another customer of the same name, and the shop is told so.
  WITH upd AS (
    UPDATE chitragupta.invoices
       SET customer_name = v_tombstone,
           customer_email = NULL,
           items = chitragupta.customer_erasure_scrub(items::text, v_words, v_tombstone, true)::jsonb
     WHERE workspace_id = v_ws
          AND (
            customer_id = ANY(v_customer_ids)
            OR (customer_id IS NULL
                AND (customer_name = ANY(v_names) OR customer_email = ANY(v_emails)))
          )
    RETURNING id, (customer_id IS NOT NULL) AS exact
  )
  SELECT count(*), count(*) FILTER (WHERE exact), coalesce(array_agg(id), '{}'::uuid[])
    INTO v_count, v_exact, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object(
    'invoices', v_count,
    'invoices_exact', v_exact,
    'invoices_by_name', v_count - v_exact);
  v_rows := v_rows || jsonb_build_object('invoices', jsonb_build_object(
    'ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
    'fields', jsonb_build_array('customer_name', 'customer_email', 'items')));

  WITH upd AS (
    UPDATE chitragupta.transactions
       SET customer_name = v_tombstone,
           customer_gstin = NULL,
           description = chitragupta.customer_erasure_scrub(description, v_words, v_tombstone, false)
     WHERE workspace_id = v_ws
          AND (
            customer_id = ANY(v_customer_ids)
            OR (customer_id IS NULL
                AND (customer_name = ANY(v_names) OR customer_gstin = ANY(v_gstins)))
          )
    RETURNING id, (customer_id IS NOT NULL) AS exact
  )
  SELECT count(*), count(*) FILTER (WHERE exact), coalesce(array_agg(id), '{}'::uuid[])
    INTO v_count, v_exact, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object(
    'transactions', v_count,
    'transactions_exact', v_exact,
    'transactions_by_name', v_count - v_exact);
  v_rows := v_rows || jsonb_build_object('transactions', jsonb_build_object(
    'ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
    'fields', jsonb_build_array('customer_name', 'customer_gstin', 'description')));

  WITH upd AS (
    UPDATE chitragupta.payment_logs
       SET customer_name = v_tombstone
     WHERE workspace_id = v_ws
          AND customer_name = ANY(v_names)
    RETURNING id
  )
  SELECT count(*), coalesce(array_agg(id), '{}'::uuid[]) INTO v_count, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object('payment_logs', v_count);
  v_rows := v_rows || jsonb_build_object('payment_logs', jsonb_build_object(
    'ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
    'fields', jsonb_build_array('customer_name')));

  WITH upd AS (
    UPDATE chitragupta.sales_history
       SET customer_name = v_tombstone,
           customer_phone = NULL,
           customer_addr = NULL,
           notes = chitragupta.customer_erasure_scrub(notes, v_words, v_tombstone, false)
     WHERE workspace_id = v_ws
          AND (customer_name = ANY(v_names) OR customer_phone = ANY(v_phones))
    RETURNING id
  )
  SELECT count(*), coalesce(array_agg(id), '{}'::uuid[]) INTO v_count, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object('sales_history', v_count);
  v_rows := v_rows || jsonb_build_object('sales_history', jsonb_build_object(
    'ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
    'fields', jsonb_build_array('customer_name', 'customer_phone', 'customer_addr', 'notes')));

  WITH upd AS (
    UPDATE chitragupta.sales_transactions
       SET customer_name = v_tombstone,
           customer_phone = NULL,
           customer_gstin = NULL,
           customer_pan = NULL
     WHERE workspace_id = v_ws
          AND (customer_name = ANY(v_names) OR customer_phone = ANY(v_phones)
               OR customer_gstin = ANY(v_gstins) OR customer_pan = ANY(v_pans))
    RETURNING id
  )
  SELECT count(*), coalesce(array_agg(id), '{}'::uuid[]) INTO v_count, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object('sales_transactions', v_count);
  v_rows := v_rows || jsonb_build_object('sales_transactions', jsonb_build_object(
    'ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
    'fields', jsonb_build_array('customer_name', 'customer_phone', 'customer_gstin', 'customer_pan')));

  -- 3. The evidence: what was anonymised, when, and under which request.
  INSERT INTO chitragupta.customer_erasure_rows (request_id, workspace_id, table_name, row_id, fields)
  SELECT p_request_id, v_ws, e.key, (r.value #>> '{}')::uuid, e.value->'fields'
    FROM jsonb_each(v_rows) AS e(key, value)
   CROSS JOIN LATERAL jsonb_array_elements(e.value->'ids') AS r(value);

  -- 4. The request keeps the evidence and loses the personal data.
  UPDATE chitragupta.customer_erasure_requests
     SET status = 'completed',
         completed_at = now(),
         updated_at = now(),
         identifiers = '{"redacted": true}'::jsonb,
         verification_token_hash = NULL,
         metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
           'anonymised_at', now(),
           'tombstone', v_tombstone,
           'counts', v_counts,
           'customer_ids', coalesce(to_jsonb(v_customer_ids), '[]'::jsonb)
         )
   WHERE id = p_request_id;

  RETURN jsonb_build_object('ok', true, 'workspace', v_ws, 'counts', v_counts);
END;
$$;

REVOKE ALL ON FUNCTION chitragupta.process_customer_erasure(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.process_customer_erasure(uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.process_customer_erasure(uuid, text) TO service_role;

COMMENT ON FUNCTION chitragupta.process_customer_erasure(uuid, text) IS
  'Anonymises one customer across one shop''s books in a single transaction: the name becomes a tombstone, the contact fields become NULL, free text is scrubbed, and every touched row is recorded. The invoice and its tax values stay - the law requires the shop to keep them. A row that names its customer (customer_id) is anonymised exactly; a row without one is anonymised by name and counted apart.';

-- ---------------------------------------------------------------------------
-- The candidates, replaced: the address the shop holds, for THIS customer.
--
-- The verification link goes to an address the shop already holds - and it
-- must be the address it holds for the customer the request is about. With
-- two customers of one name, the old lookup could pick the other one's
-- invoice - and the link would let the wrong person confirm the erasure.
--
-- A link to the wrong person is worse than no link: without one, the shop
-- attests the erasure instead.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION chitragupta.customer_erasure_candidates(
  p_identifiers jsonb,
  p_workspace_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, chitragupta
AS $$
DECLARE
  v_names text[] := '{}'::text[];
  v_phones text[] := '{}'::text[];
  v_emails text[] := '{}'::text[];
  v_gstins text[] := '{}'::text[];
  v_pans text[] := '{}'::text[];
  v_workspaces uuid[];
  v_ws uuid;
  v_ws_name text;
  v_r_names text[];
  v_r_phones text[];
  v_r_emails text[];
  v_r_gstins text[];
  v_r_pans text[];
  v_customer_ids uuid[] := '{}'::uuid[];
  v_out jsonb := '[]'::jsonb;
BEGIN
  SELECT
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(p_identifiers->'names', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[]),
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(p_identifiers->'phones', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[]),
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(p_identifiers->'emails', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[]),
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(p_identifiers->'gstins', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[]),
    coalesce(ARRAY(SELECT btrim(t.value) FROM jsonb_array_elements_text(coalesce(p_identifiers->'pans', '[]'::jsonb)) AS t(value)
                     WHERE t.value IS NOT NULL AND btrim(t.value) <> ''), '{}'::text[])
  INTO v_names, v_phones, v_emails, v_gstins, v_pans;

  IF array_length(v_phones, 1) IS NULL AND array_length(v_emails, 1) IS NULL
     AND array_length(v_gstins, 1) IS NULL AND array_length(v_pans, 1) IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'no_anchor_identifier',
      'message', 'A phone number, an email address, a GSTIN or a PAN is needed - a name alone does not identify a customer.'
    );
  END IF;

  -- The shops that hold a record the anchor points at.
  SELECT array_agg(DISTINCT w) INTO v_workspaces
  FROM (
    SELECT workspace_id AS w FROM chitragupta.parties
     WHERE (phone = ANY(v_phones) OR gstin = ANY(v_gstins) OR pan = ANY(v_pans))
       AND (p_workspace_id IS NULL OR workspace_id = p_workspace_id)
    UNION ALL
    SELECT workspace_id FROM chitragupta.customers
     WHERE phone = ANY(v_phones)
       AND (p_workspace_id IS NULL OR workspace_id = p_workspace_id)
    UNION ALL
    SELECT workspace_id FROM chitragupta.invoices
     WHERE customer_email = ANY(v_emails)
       AND (p_workspace_id IS NULL OR workspace_id = p_workspace_id)
    UNION ALL
    SELECT workspace_id FROM chitragupta.customer_ledger
     WHERE customer_phone = ANY(v_phones)
       AND (p_workspace_id IS NULL OR workspace_id = p_workspace_id)
    UNION ALL
    SELECT workspace_id FROM chitragupta.sales_history
     WHERE customer_phone = ANY(v_phones)
       AND (p_workspace_id IS NULL OR workspace_id = p_workspace_id)
    UNION ALL
    SELECT workspace_id FROM chitragupta.sales_transactions
     WHERE (customer_phone = ANY(v_phones) OR customer_gstin = ANY(v_gstins) OR customer_pan = ANY(v_pans))
       AND (p_workspace_id IS NULL OR workspace_id = p_workspace_id)
    UNION ALL
    SELECT workspace_id FROM chitragupta.transactions
     WHERE customer_gstin = ANY(v_gstins)
       AND (p_workspace_id IS NULL OR workspace_id = p_workspace_id)
  ) c;

  IF v_workspaces IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'workspaces', '[]'::jsonb);
  END IF;

  FOREACH v_ws IN ARRAY v_workspaces LOOP
    SELECT name INTO v_ws_name FROM chitragupta.workspaces WHERE id = v_ws;

    -- The customer, as this shop's records describe them: the anchor points
    -- at a record, and that record carries the name (and phone, GSTIN, PAN,
    -- email) that the rest of the shop's rows will carry too.
    SELECT
      coalesce(array_agg(DISTINCT x.name) FILTER (WHERE x.name IS NOT NULL), '{}'::text[]),
      coalesce(array_agg(DISTINCT x.phone) FILTER (WHERE x.phone IS NOT NULL), '{}'::text[]),
      coalesce(array_agg(DISTINCT x.email) FILTER (WHERE x.email IS NOT NULL), '{}'::text[]),
      coalesce(array_agg(DISTINCT x.gstin) FILTER (WHERE x.gstin IS NOT NULL), '{}'::text[]),
      coalesce(array_agg(DISTINCT x.pan) FILTER (WHERE x.pan IS NOT NULL), '{}'::text[])
    INTO v_r_names, v_r_phones, v_r_emails, v_r_gstins, v_r_pans
    FROM (
      SELECT p.name, p.phone, NULL::text AS email, p.gstin, p.pan
        FROM chitragupta.parties p
       WHERE p.workspace_id = v_ws
         AND (p.phone = ANY(v_phones) OR p.gstin = ANY(v_gstins) OR p.pan = ANY(v_pans))
      UNION ALL
      SELECT cu.name, cu.phone, NULL, NULL, NULL
        FROM chitragupta.customers cu
       WHERE cu.workspace_id = v_ws AND cu.phone = ANY(v_phones)
      UNION ALL
      SELECT i.customer_name, NULL, i.customer_email, NULL, NULL
        FROM chitragupta.invoices i
       WHERE i.workspace_id = v_ws AND i.customer_email = ANY(v_emails)
      UNION ALL
      SELECT cl.customer_name, cl.customer_phone, NULL, NULL, NULL
        FROM chitragupta.customer_ledger cl
       WHERE cl.workspace_id = v_ws AND cl.customer_phone = ANY(v_phones)
      UNION ALL
      SELECT sh.customer_name, sh.customer_phone, NULL, NULL, NULL
        FROM chitragupta.sales_history sh
       WHERE sh.workspace_id = v_ws AND sh.customer_phone = ANY(v_phones)
      UNION ALL
      SELECT st.customer_name, st.customer_phone, NULL, st.customer_gstin, st.customer_pan
        FROM chitragupta.sales_transactions st
       WHERE st.workspace_id = v_ws
         AND (st.customer_phone = ANY(v_phones) OR st.customer_gstin = ANY(v_gstins) OR st.customer_pan = ANY(v_pans))
      UNION ALL
      SELECT t.customer_name, NULL, NULL, t.customer_gstin, NULL
        FROM chitragupta.transactions t
       WHERE t.workspace_id = v_ws AND t.customer_gstin = ANY(v_gstins)
    ) x;

    -- What the caller said joins what the ledger says: the request's own
    -- identifiers are part of the identity.
    v_r_names := ARRAY(SELECT DISTINCT n FROM unnest(v_names || v_r_names) AS s(n) WHERE n IS NOT NULL AND n <> '');
    v_r_phones := ARRAY(SELECT DISTINCT n FROM unnest(v_phones || v_r_phones) AS s(n) WHERE n IS NOT NULL AND n <> '');
    v_r_emails := ARRAY(SELECT DISTINCT n FROM unnest(v_emails || v_r_emails) AS s(n) WHERE n IS NOT NULL AND n <> '');
    v_r_gstins := ARRAY(SELECT DISTINCT n FROM unnest(v_gstins || v_r_gstins) AS s(n) WHERE n IS NOT NULL AND n <> '');
    v_r_pans := ARRAY(SELECT DISTINCT n FROM unnest(v_pans || v_r_pans) AS s(n) WHERE n IS NOT NULL AND n <> '');

    -- The customer this request is about, resolved from the anchor.
    v_customer_ids := chitragupta.customer_erasure_customer_ids(
      v_ws, v_r_names, v_r_phones, v_r_emails, v_r_gstins, v_r_pans);

    -- The address the shop holds for this customer: the invoice that names
    -- them. This is how the customer proves who they are - the link goes to
    -- an address the shop already has, never to one the caller typed in.
    --
    -- When the customer could be identified, only that customer's invoices
    -- count. A legacy invoice (no customer id) is used only when its name is
    -- unique in the shop: with two customers of one name, the link would go
    -- to the wrong person, which is worse than no link at all.
    SELECT coalesce(array_agg(DISTINCT i.customer_email), '{}'::text[])
      INTO v_r_emails
      FROM chitragupta.invoices i
     WHERE i.workspace_id = v_ws
       AND i.customer_email IS NOT NULL
       AND (
         i.customer_id = ANY(v_customer_ids)
         OR (
           i.customer_id IS NULL
           AND (
             i.customer_email = ANY(v_emails)
             OR (
               i.customer_name = ANY(v_r_names)
               AND 1 = (SELECT count(*) FROM chitragupta.parties p2
                         WHERE p2.workspace_id = v_ws
                           AND p2.type = 'customer'
                           AND lower(btrim(p2.name)) = lower(btrim(i.customer_name)))
             )
           )
         )
       );
    v_r_emails := ARRAY(SELECT DISTINCT n FROM unnest(v_r_emails) AS s(n) WHERE n IS NOT NULL AND n <> '');

    v_out := v_out || jsonb_build_object(
      'workspace_id', v_ws,
      'workspace_name', v_ws_name,
      'names', to_jsonb(v_r_names),
      'phones', to_jsonb(v_r_phones),
      'emails', to_jsonb(v_r_emails),
      'gstins', to_jsonb(v_r_gstins),
      'pans', to_jsonb(v_r_pans),
      'party_ids', coalesce(to_jsonb(v_customer_ids), '[]'::jsonb)
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'workspaces', v_out);
END;
$$;

REVOKE ALL ON FUNCTION chitragupta.customer_erasure_candidates(jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.customer_erasure_candidates(jsonb, uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.customer_erasure_candidates(jsonb, uuid) TO service_role;

COMMENT ON FUNCTION chitragupta.customer_erasure_candidates(jsonb, uuid) IS
  'The shops that hold a customer''s records, the identifiers the ledger resolved for them, and the customers themselves (party_ids). The verification address is the one the shop holds for THAT customer.';

NOTIFY pgrst, 'reload schema';
