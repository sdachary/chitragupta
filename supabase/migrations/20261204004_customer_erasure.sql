-- KAN-137: a customer of the shop can be erased.
--
-- The owner's erasure (KAN-135) handles the account holder. A customer has no
-- account: their name, phone, email, PAN and GSTIN sit in the ledger, and
-- until now nothing could remove them. The law wants both at once - the shop
-- must keep the invoice (GST Act s.36, 72 months; Income-tax Act s.38(1)(a),
-- 8 years) and the customer must be able to be erased - so the invoice stays
-- and the customer inside it is replaced by a tombstone: the number, the
-- amounts, the tax and the date stay; the personal fields go.
--
-- The sweep lives in the database because it has to be one transaction (a
-- half-erased customer is worse than a failed erasure) and because the rule
-- is a rule about the data: which rows belong to the customer is decided by
-- the ledger, not by the caller.
--
-- What it cannot do: the ledger's entries carry no customer id, so a shop
-- with two customers of the same name cannot tell them apart. The sweep
-- anonymises both and records every row it touched. The tax values stay, so
-- the books are still right - only the names are gone.

-- ---------------------------------------------------------------------------
-- The requests
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS chitragupta.customer_erasure_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  -- pending  - asked for, not yet proven
  -- verified - the customer proved it (the mailed link) or the shop vouched
  -- completed - the sweep ran; the personal fields are gone
  -- failed   - the sweep rolled back; the request stays retryable
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'completed', 'failed')),
  -- customer - the customer asked; shop - the shop asked on their behalf
  source text NOT NULL DEFAULT 'customer'
    CHECK (source IN ('customer', 'shop')),
  -- The identifiers, resolved against the ledger when the request was made.
  -- They are redacted when the sweep completes - the request row must not be
  -- the one place the personal data survives.
  identifiers jsonb NOT NULL DEFAULT '{}'::jsonb,
  verification_token_hash text,
  verification_expires_at timestamptz,
  verified_at timestamptz,
  completed_at timestamptz,
  verified_by_user_id uuid REFERENCES chitragupta.users(id) ON DELETE SET NULL,
  -- The evidence: what was anonymised, when, and under which request.
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_erasure_requests_workspace
  ON chitragupta.customer_erasure_requests(workspace_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_erasure_requests_token
  ON chitragupta.customer_erasure_requests(verification_token_hash)
  WHERE verification_token_hash IS NOT NULL;

-- One row per anonymised record: the note that says "this row was erased, in
-- this request, on this day".
CREATE TABLE IF NOT EXISTS chitragupta.customer_erasure_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL REFERENCES chitragupta.customer_erasure_requests(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  table_name text NOT NULL,
  row_id uuid NOT NULL,
  fields jsonb NOT NULL DEFAULT '{}'::jsonb,
  anonymised_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customer_erasure_rows_request
  ON chitragupta.customer_erasure_rows(request_id);

CREATE INDEX IF NOT EXISTS idx_customer_erasure_rows_workspace
  ON chitragupta.customer_erasure_rows(workspace_id, anonymised_at DESC);

ALTER TABLE chitragupta.customer_erasure_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE chitragupta.customer_erasure_rows ENABLE ROW LEVEL SECURITY;

-- Only the API's own identity may read or write these (KAN-136).
REVOKE ALL ON chitragupta.customer_erasure_requests FROM anon, authenticated, PUBLIC;
REVOKE ALL ON chitragupta.customer_erasure_rows FROM anon, authenticated, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.customer_erasure_requests TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.customer_erasure_rows TO service_role;

-- ---------------------------------------------------------------------------
-- The scrubber: a free-text note can carry the customer's name
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION chitragupta.customer_erasure_scrub(
  p_text text,
  p_words text[],
  p_tombstone text,
  p_json boolean DEFAULT false
)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, chitragupta
AS $$
DECLARE
  v_word text;
  v_out text := p_text;
  v_escaped text;
BEGIN
  IF p_text IS NULL THEN
    RETURN NULL;
  END IF;

  FOREACH v_word IN ARRAY COALESCE(p_words, '{}'::text[]) LOOP
    IF v_word IS NULL OR length(v_word) < 2 THEN
      CONTINUE;
    END IF;

    IF p_json THEN
      -- The jsonb text representation escapes the word the same way the
      -- document does, so replacing the escaped form cannot break the json.
      v_escaped := substring(to_jsonb(v_word)::text FROM 2 FOR char_length(to_jsonb(v_word)::text) - 2);
      v_out := replace(v_out, v_escaped, p_tombstone);
    ELSE
      v_out := replace(v_out, v_word, p_tombstone);
    END IF;
  END LOOP;

  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION chitragupta.customer_erasure_scrub(text, text[], text, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.customer_erasure_scrub(text, text[], text, boolean) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.customer_erasure_scrub(text, text[], text, boolean) TO service_role;

-- ---------------------------------------------------------------------------
-- The candidates: which shops hold this customer's records, and who is it
--
-- A name alone does not identify a customer - "Ramesh Kumar" is not an
-- identity, and a shop has more than one of them. So a request needs an
-- anchor: a phone number, an email address, a GSTIN or a PAN. The anchor
-- finds the shop; the shop's own records say who the customer is.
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

    -- The address the shop holds for this customer: the invoice that names
    -- them. This is how the customer proves who they are - the link goes to
    -- an address the shop already has, never to one the caller typed in.
    SELECT coalesce(array_agg(DISTINCT i.customer_email), '{}'::text[])
      INTO v_r_emails
      FROM chitragupta.invoices i
     WHERE i.workspace_id = v_ws
       AND i.customer_email IS NOT NULL
       AND (i.customer_name = ANY(v_r_names) OR i.customer_email = ANY(v_emails));
    v_r_emails := ARRAY(SELECT DISTINCT n FROM unnest(v_r_emails) AS s(n) WHERE n IS NOT NULL AND n <> '');

    v_out := v_out || jsonb_build_object(
      'workspace_id', v_ws,
      'workspace_name', v_ws_name,
      'names', to_jsonb(v_r_names),
      'phones', to_jsonb(v_r_phones),
      'emails', to_jsonb(v_r_emails),
      'gstins', to_jsonb(v_r_gstins),
      'pans', to_jsonb(v_r_pans)
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'workspaces', v_out);
END;
$$;

REVOKE ALL ON FUNCTION chitragupta.customer_erasure_candidates(jsonb, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.customer_erasure_candidates(jsonb, uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.customer_erasure_candidates(jsonb, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- The sweep
--
-- The invoice stays: its number, its amounts, its tax and its date are the
-- shop's statutory record. The customer inside it goes: the name becomes a
-- tombstone, the contact fields become NULL, and a free-text note that names
-- them is scrubbed. Every row touched is written to customer_erasure_rows.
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
  v_tombstone constant text := 'Erased customer';
  v_counts jsonb := '{}'::jsonb;
  v_rows jsonb := '{}'::jsonb;
  v_ids uuid[];
  v_count bigint;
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

  -- 1. The customer records themselves.
  WITH upd AS (
    UPDATE chitragupta.parties
       SET name = v_tombstone, phone = NULL, gstin = NULL, pan = NULL
     WHERE workspace_id = v_ws
          AND (name = ANY(v_names) OR phone = ANY(v_phones) OR gstin = ANY(v_gstins) OR pan = ANY(v_pans))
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
  WITH upd AS (
    UPDATE chitragupta.invoices
       SET customer_name = v_tombstone,
           customer_email = NULL,
           items = chitragupta.customer_erasure_scrub(items::text, v_words, v_tombstone, true)::jsonb
     WHERE workspace_id = v_ws
          AND (customer_name = ANY(v_names) OR customer_email = ANY(v_emails))
    RETURNING id
  )
  SELECT count(*), coalesce(array_agg(id), '{}'::uuid[]) INTO v_count, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object('invoices', v_count);
  v_rows := v_rows || jsonb_build_object('invoices', jsonb_build_object(
    'ids', coalesce(to_jsonb(v_ids), '[]'::jsonb),
    'fields', jsonb_build_array('customer_name', 'customer_email', 'items')));

  WITH upd AS (
    UPDATE chitragupta.transactions
       SET customer_name = v_tombstone,
           customer_gstin = NULL,
           description = chitragupta.customer_erasure_scrub(description, v_words, v_tombstone, false)
     WHERE workspace_id = v_ws
          AND (customer_name = ANY(v_names) OR customer_gstin = ANY(v_gstins))
    RETURNING id
  )
  SELECT count(*), coalesce(array_agg(id), '{}'::uuid[]) INTO v_count, v_ids FROM upd;
  v_counts := v_counts || jsonb_build_object('transactions', v_count);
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
           'counts', v_counts
         )
   WHERE id = p_request_id;

  RETURN jsonb_build_object('ok', true, 'workspace', v_ws, 'counts', v_counts);
END;
$$;

REVOKE ALL ON FUNCTION chitragupta.process_customer_erasure(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION chitragupta.process_customer_erasure(uuid, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION chitragupta.process_customer_erasure(uuid, text) TO service_role;

COMMENT ON TABLE chitragupta.customer_erasure_requests IS
  'A customer''s request to be erased from a shop''s books. The request is the evidence: it says who asked, how they were verified, and what was anonymised.';
COMMENT ON TABLE chitragupta.customer_erasure_rows IS
  'One row per record anonymised under a customer erasure request: the note that says this row was erased, in this request, on this day.';
COMMENT ON FUNCTION chitragupta.process_customer_erasure(uuid, text) IS
  'Anonymises one customer across one shop''s books in a single transaction: the name becomes a tombstone, the contact fields become NULL, free text is scrubbed, and every touched row is recorded. The invoice and its tax values stay - the law requires the shop to keep them.';

NOTIFY pgrst, 'reload schema';
