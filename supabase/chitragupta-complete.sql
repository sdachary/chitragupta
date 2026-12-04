-- ============================================================================
-- CHITRAGUPTA-COMPLETE.SQL — the schema of record
--
-- GENERATED FILE. Do not edit it by hand; edit supabase/migrations/ and
-- regenerate with supabase/dump-schema.sh.
--
-- What it is: the chitragupta schema exactly as the live database has it,
-- plus the five configuration tables that are not tenant data —
-- plan_limits, subscription_pricing, seller_config, consent_versions and
-- hsn_sac_codes.
--
-- What it is NOT:
--   * Not idempotent. It creates objects; running it against a database that
--     already has them fails. For a fresh database only.
--   * Not a migration path. supabase/migrations/ is that. The order matters
--     and each file is applied once.
--
-- It used to be a hand-kept concatenation of the early migration files, and
-- it had drifted badly: 17 of the 34 tables the product runs on were missing,
-- so a fresh database built from it could not hold a business, a user or a
-- transaction. Dumping instead of hand-writing is what stops that recurring.
--
-- Run with:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/chitragupta-complete.sql
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS chitragupta;
GRANT USAGE ON SCHEMA chitragupta TO anon, authenticated, service_role;

--
-- PostgreSQL database dump
--


-- Dumped from database version 16.16 (Ubuntu 16.16-1.pgdg24.04+1)
-- Dumped by pg_dump version 16.16 (Ubuntu 16.16-1.pgdg24.04+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: chitragupta; Type: SCHEMA; Schema: -; Owner: -
--

-- (schema created above)


--
-- Name: consent_feature; Type: TYPE; Schema: chitragupta; Owner: -
--

CREATE TYPE chitragupta.consent_feature AS ENUM (
    'profile_storage',
    'financial_tracking',
    'partner_data',
    'ai_processing',
    'email_updates',
    'marketing'
);


--
-- Name: deletion_request_status; Type: TYPE; Schema: chitragupta; Owner: -
--

CREATE TYPE chitragupta.deletion_request_status AS ENUM (
    'pending',
    'exporting',
    'exported',
    'deleting',
    'deleted',
    'cancelled',
    'failed'
);


--
-- Name: grievance_status; Type: TYPE; Schema: chitragupta; Owner: -
--

CREATE TYPE chitragupta.grievance_status AS ENUM (
    'received',
    'investigating',
    'resolved',
    'rejected',
    'escalated'
);


--
-- Name: grievance_type; Type: TYPE; Schema: chitragupta; Owner: -
--

CREATE TYPE chitragupta.grievance_type AS ENUM (
    'access',
    'correction',
    'erasure',
    'consent',
    'breach',
    'marketing',
    'other'
);


--
-- Name: apply_stock_movements(uuid, jsonb); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.apply_stock_movements(p_workspace_id uuid, p_movements jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'chitragupta'
    AS $$
DECLARE
  m jsonb;
  v_stock uuid;
  v_variant uuid;
  v_batch uuid;
  v_delta numeric;
  v_applied integer := 0;
BEGIN
  IF p_movements IS NULL OR jsonb_array_length(p_movements) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'applied', 0);
  END IF;

  FOR m IN SELECT * FROM jsonb_array_elements(p_movements)
  LOOP
    v_stock := (m->>'stock_id')::uuid;
    v_variant := nullif(m->>'variant_id', '')::uuid;
    v_batch := nullif(m->>'batch_id', '')::uuid;
    v_delta := (m->>'quantity_delta')::numeric;

    -- The item must belong to this shop, or the movement is a bug, not a sale.
    PERFORM 1 FROM chitragupta.stock WHERE id = v_stock AND workspace_id = p_workspace_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'stock item % does not belong to workspace %', v_stock, p_workspace_id;
    END IF;

    -- The parent item always moves.
    UPDATE chitragupta.stock
       SET quantity = quantity + v_delta,
           updated_at = now()
     WHERE id = v_stock AND workspace_id = p_workspace_id;

    -- The variant and the lot move with it, when the line named one.
    IF v_variant IS NOT NULL THEN
      UPDATE chitragupta.stock_variants
         SET quantity = quantity + v_delta
       WHERE id = v_variant AND stock_id = v_stock AND workspace_id = p_workspace_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'variant % does not belong to stock item %', v_variant, v_stock;
      END IF;
    END IF;

    IF v_batch IS NOT NULL THEN
      UPDATE chitragupta.stock_batches
         SET quantity = quantity + v_delta
       WHERE id = v_batch AND stock_id = v_stock AND workspace_id = p_workspace_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'batch % does not belong to stock item %', v_batch, v_stock;
      END IF;
    END IF;

    INSERT INTO chitragupta.stock_movements (
      workspace_id, stock_id, variant_id, batch_id, quantity_delta,
      unit_cost_paise, reason, invoice_id, transaction_id, user_id
    ) VALUES (
      p_workspace_id, v_stock, v_variant, v_batch, v_delta,
      nullif(m->>'unit_cost_paise', '')::bigint,
      m->>'reason',
      nullif(m->>'invoice_id', '')::uuid,
      nullif(m->>'transaction_id', '')::uuid,
      nullif(m->>'user_id', '')::uuid
    );

    v_applied := v_applied + 1;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'applied', v_applied);
END;
$$;


--
-- Name: FUNCTION apply_stock_movements(p_workspace_id uuid, p_movements jsonb); Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON FUNCTION chitragupta.apply_stock_movements(p_workspace_id uuid, p_movements jsonb) IS 'Applies a set of stock movements (delta, item, variant, lot, reason, document) in one transaction and records each one in chitragupta.stock_movements. Raises if any item does not belong to the workspace, so a half-moved shelf is impossible.';


--
-- Name: calculate_next_run(); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.calculate_next_run() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'chitragupta', 'public'
    AS $$
DECLARE
    base_date DATE;
BEGIN
    IF NEW.frequency = 'daily' THEN
        NEW.next_run_at := CURRENT_DATE + INTERVAL '1 day' + NEW.run_time;
    ELSIF NEW.frequency = 'weekly' THEN
        NEW.next_run_at := date_trunc('week', CURRENT_DATE + INTERVAL '7 days') + (COALESCE(NEW.day_of_week, 0) || ' days')::INTERVAL + NEW.run_time;
    ELSIF NEW.frequency = 'monthly' THEN
        NEW.next_run_at := date_trunc('month', CURRENT_DATE) + INTERVAL '1 month' + (COALESCE(NEW.day_of_month - 1, 0) || ' days')::INTERVAL + NEW.run_time;
    ELSIF NEW.frequency = 'quarterly' THEN
        NEW.next_run_at := date_trunc('quarter', CURRENT_DATE) + INTERVAL '3 months' + (COALESCE(NEW.day_of_month - 1, 0) || ' days')::INTERVAL + NEW.run_time;
    END IF;
    NEW.updated_at := NOW();
    RETURN NEW;
END;
$$;


--
-- Name: calculate_ownership_percentage(uuid); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.calculate_ownership_percentage(p_workspace_id uuid) RETURNS TABLE(member_id uuid, calculated_percentage numeric)
    LANGUAGE plpgsql
    SET search_path TO 'chitragupta', 'public'
    AS $$
BEGIN
  RETURN QUERY
  WITH member_nets AS (
    SELECT
      bm.id,
      COALESCE(SUM(CASE
        WHEN t.type = 'investment' THEN COALESCE(t.amount_paise, ROUND(t.amount * 100))
        WHEN t.type = 'withdrawal' THEN -COALESCE(t.amount_paise, ROUND(t.amount * 100))
        ELSE 0
      END), 0)::BIGINT as net_paise
    FROM workspace_members bm
    LEFT JOIN transactions t ON t.partner_id = bm.id
    WHERE bm.workspace_id = p_workspace_id
    GROUP BY bm.id
  ),
  totals AS (
    SELECT SUM(CASE WHEN net_paise > 0 THEN net_paise ELSE 0 END) as total_positive
    FROM member_nets
  )
  SELECT
    mn.id,
    CASE
      WHEN t.total_positive > 0 AND mn.net_paise > 0
        THEN ROUND((mn.net_paise::DECIMAL / t.total_positive) * 100, 2)
      WHEN t.total_positive <= 0
        THEN ROUND(100.0 / (SELECT COUNT(*) FROM workspace_members WHERE workspace_id = p_workspace_id), 2)
      ELSE 0
    END
  FROM member_nets mn
  CROSS JOIN totals t;
END;
$$;


--
-- Name: customer_erasure_candidates(jsonb, uuid); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.customer_erasure_candidates(p_identifiers jsonb, p_workspace_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'chitragupta'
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


--
-- Name: FUNCTION customer_erasure_candidates(p_identifiers jsonb, p_workspace_id uuid); Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON FUNCTION chitragupta.customer_erasure_candidates(p_identifiers jsonb, p_workspace_id uuid) IS 'The shops that hold a customer''s records, the identifiers the ledger resolved for them, and the customers themselves (party_ids). The verification address is the one the shop holds for THAT customer.';


--
-- Name: customer_erasure_customer_ids(uuid, text[], text[], text[], text[], text[]); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.customer_erasure_customer_ids(p_workspace_id uuid, p_names text[], p_phones text[], p_emails text[], p_gstins text[], p_pans text[]) RETURNS uuid[]
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'chitragupta'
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


--
-- Name: FUNCTION customer_erasure_customer_ids(p_workspace_id uuid, p_names text[], p_phones text[], p_emails text[], p_gstins text[], p_pans text[]); Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON FUNCTION chitragupta.customer_erasure_customer_ids(p_workspace_id uuid, p_names text[], p_phones text[], p_emails text[], p_gstins text[], p_pans text[]) IS 'The customers an erasure request is about, resolved from the anchor. The first anchor that resolves wins (phone, GSTIN, PAN, then email, then an unambiguous name) - resolving two anchors that disagree would erase two people.';


--
-- Name: customer_erasure_scrub(text, text[], text, boolean); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.customer_erasure_scrub(p_text text, p_words text[], p_tombstone text, p_json boolean DEFAULT false) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog', 'chitragupta'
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


--
-- Name: generate_grievance_ref(); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.generate_grievance_ref() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
DECLARE
    year_prefix TEXT := to_char(NOW(), 'YYYY');
    seq INT;
BEGIN
    SELECT COALESCE(MAX(SUBSTRING(reference_number FROM '\d+$')::INT), 0) + 1
    INTO seq
    FROM chitragupta.grievances
    WHERE reference_number LIKE 'GRV-' || year_prefix || '-%';

    NEW.reference_number := 'GRV-' || year_prefix || '-' || LPAD(seq::TEXT, 5, '0');
    RETURN NEW;
END;
$_$;


--
-- Name: next_invoice_number(uuid, text); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.next_invoice_number(p_workspace_id uuid, p_prefix text DEFAULT 'BPR'::text) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO 'chitragupta', 'public'
    AS $$
DECLARE
    v_fy TEXT;
    v_seq INTEGER;
    v_year INTEGER;
BEGIN
    v_year := EXTRACT(YEAR FROM CURRENT_DATE);
    IF EXTRACT(MONTH FROM CURRENT_DATE) >= 4 THEN
        v_fy := v_year::TEXT || '-' || (v_year + 1)::TEXT;
    ELSE
        v_fy := (v_year - 1)::TEXT || '-' || v_year::TEXT;
    END IF;

    INSERT INTO invoice_sequences (workspace_id, financial_year, last_sequence)
    VALUES (p_workspace_id, v_fy, 1)
    ON CONFLICT (workspace_id, financial_year)
    DO UPDATE SET last_sequence = invoice_sequences.last_sequence + 1
    RETURNING last_sequence INTO v_seq;

    RETURN p_prefix || '-' || v_fy || '-' || LPAD(v_seq::TEXT, 6, '0');
END;
$$;


--
-- Name: next_seller_invoice_number(); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.next_seller_invoice_number() RETURNS text
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_year integer := EXTRACT(YEAR FROM now())::integer;
  v_month integer := EXTRACT(MONTH FROM now())::integer;
  v_fy text;
BEGIN
  -- The Indian financial year starts in April.
  IF v_month >= 4 THEN
    v_fy := v_year::text || '-' || lpad(((v_year + 1) % 100)::text, 2, '0');
  ELSE
    v_fy := (v_year - 1)::text || '-' || lpad((v_year % 100)::text, 2, '0');
  END IF;

  RETURN 'VAY/' || v_fy || '/' || lpad(nextval('chitragupta.seller_invoice_seq')::text, 6, '0');
END $$;


--
-- Name: process_customer_erasure(uuid, text); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.process_customer_erasure(p_request_id uuid, p_token_hash text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'chitragupta'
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


--
-- Name: FUNCTION process_customer_erasure(p_request_id uuid, p_token_hash text); Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON FUNCTION chitragupta.process_customer_erasure(p_request_id uuid, p_token_hash text) IS 'Anonymises one customer across one shop''s books in a single transaction: the name becomes a tombstone, the contact fields become NULL, free text is scrubbed, and every touched row is recorded. The invoice and its tax values stay - the law requires the shop to keep them. A row that names its customer (customer_id) is anonymised exactly; a row without one is anonymised by name and counted apart.';


--
-- Name: process_deletion_request(uuid); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.process_deletion_request(p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'chitragupta'
    AS $_$
DECLARE
  v_user uuid;
  v_email text;
  v_name text;
  v_phone text;
  v_owned uuid[] := '{}'::uuid[];
  v_table text;
  v_column text;
  v_count bigint := 0;
  v_counts jsonb := '{}'::jsonb;
  v_retention_until timestamptz;
BEGIN
  -- The statutory retention period: 8 years (Income-tax Act s.38(1)(a));
  -- CGST Act s.36(1) requires 72 months, so the longer one applies.
  v_retention_until := now() + interval '8 years';

  SELECT d.user_id, u.email, u.name, u.phone INTO v_user, v_email, v_name, v_phone
    FROM chitragupta.deletion_requests d
    JOIN chitragupta.users u ON u.id = d.user_id
   WHERE d.id = p_request_id
     AND d.status IN ('pending', 'exported', 'failed');

  IF v_user IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_such_request');
  END IF;

  -- The shops this user owns. A membership in someone else's shop is not a
  -- licence to erase it.
  SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_owned
    FROM chitragupta.workspaces
   WHERE owner_id = v_user;

  -- 1. The person's own rows, in every workspace and outside them.
  FOR v_table IN
    SELECT unnest(ARRAY[
      'sessions', 'user_credentials', 'user_totp_secrets', 'consent_records',
      'grievances', 'pii_audit_log', 'csv_imports', 'workspace_members'
    ])
  LOOP
    EXECUTE format('DELETE FROM chitragupta.%I WHERE user_id = $1', v_table) USING v_user;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object(v_table, v_count);
  END LOOP;

  -- Rows that carry the person's details rather than their id.
  DELETE FROM chitragupta.grievances WHERE email = v_email;
  DELETE FROM chitragupta.magic_links WHERE email = v_email;

  -- 2. Every column that still points at the person is blanked. The books
  --    keep their shape; the person is no longer in them.
  FOR v_table, v_column IN
    SELECT * FROM (VALUES
      ('approval_requests','requested_by'),
      ('approval_requests','reviewed_by'),
      ('recurring_transactions','created_by'),
      ('subscription_events','created_by'),
      ('payment_requests','created_by'),
      ('payment_requests','decided_by'),
      ('transactions','deleted_by'),
      ('transactions','partner_id'),
      ('transactions','expense_borne_by')
    ) AS t(v_table, v_column)
  LOOP
    EXECUTE format('UPDATE chitragupta.%I SET %I = NULL WHERE %I = $1', v_table, v_column, v_column) USING v_user;
  END LOOP;

  -- A name typed into a free-text column is the same person.
  IF v_name IS NOT NULL THEN
    UPDATE chitragupta.transactions SET amount_received_by = NULL WHERE amount_received_by = v_name;
  END IF;

  -- 3. The audit trail is the shop's record: keep the row, drop the person.
  --    Rows whose payload quotes the person's own details are the person's
  --    data, not the shop's — they go.
  DELETE FROM chitragupta.audit_logs
   WHERE user_id = v_user
     AND (coalesce(old_values::text, '') LIKE '%' || v_email || '%'
          OR coalesce(new_values::text, '') LIKE '%' || v_email || '%'
          OR (v_phone IS NOT NULL AND (coalesce(old_values::text, '') LIKE '%' || v_phone || '%'
                                       OR coalesce(new_values::text, '') LIKE '%' || v_phone || '%')));
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('audit_logs_personal_payloads', v_count);

  UPDATE chitragupta.audit_logs
     SET user_id = NULL, ip_address = NULL, user_agent = NULL
   WHERE user_id = v_user;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('audit_logs_anonymised', v_count);

  -- 4. The shops this user owns: their books are retained for the statutory
  --    period, anonymised, and purged when the period ends. The shop's own
  --    registration and records stay intact — they are the evidence the
  --    returns were filed against, and altering them would defeat the point
  --    of keeping them.
  IF array_length(v_owned, 1) IS NOT NULL THEN
    UPDATE chitragupta.workspaces
       SET status = 'erased',
           updated_at = now()
     WHERE id = ANY(v_owned);
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object('workspaces_retained', v_count);

    INSERT INTO chitragupta.retention_holds (workspace_id, erased_at, retention_until)
    SELECT w.id, now(), v_retention_until
      FROM chitragupta.workspaces w
     WHERE w.id = ANY(v_owned)
    ON CONFLICT (workspace_id) DO UPDATE
       SET erased_at = EXCLUDED.erased_at,
           retention_until = EXCLUDED.retention_until;
  END IF;

  -- 5. The person's own row is anonymised, not deleted: nine tables point at
  --    it, several of them holding other people's records (approvals,
  --    subscriptions, payments). Deleting the row would take those with it.
  UPDATE chitragupta.users
     SET email = 'erased+' || id::text || '@erased.invalid',
         name = NULL,
         phone = NULL,
         date_of_birth = NULL,
         auth_user_id = NULL,
         email_verified = false,
         email_verified_at = NULL,
         updated_at = now()
   WHERE id = v_user;

  -- 6. The request row stays — it is the audit trail that an erasure
  --    happened — with the scope and the retention recorded.
  UPDATE chitragupta.deletion_requests
     SET status = 'deleted',
         completed_at = now(),
         updated_at = now(),
         metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
           'erased_user', v_user::text,
           'retained_workspaces', to_jsonb(v_owned),
           'retention_until', v_retention_until,
           'retention_years', 8,
           'retention_basis', 'GST Act s.36 (72 months) and Income-tax Act s.38(1)(a) (8 years) record-retention rules',
           'erased_counts', v_counts
         )
   WHERE id = p_request_id;

  RETURN jsonb_build_object(
    'ok', true,
    'user', v_user,
    'retained_workspaces', to_jsonb(v_owned),
    'retention_until', v_retention_until,
    'counts', v_counts
  );
END;
$_$;


--
-- Name: FUNCTION process_deletion_request(p_request_id uuid); Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON FUNCTION chitragupta.process_deletion_request(p_request_id uuid) IS 'Erases one data-erasure request in a single transaction: the person''s own rows everywhere, and every pointer to them blanked. The books of the shops they OWN are retained (statutory retention) on chitragupta.retention_holds until it expires, then purged by purge_expired_retentions. Never a shop they merely belong to. Marks the request deleted; rolls back entirely on any error.';


--
-- Name: purge_expired_retentions(); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.purge_expired_retentions() RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'chitragupta'
    AS $_$
DECLARE
  v_expired uuid[];
  v_table text;
  v_count bigint := 0;
  v_counts jsonb := '{}'::jsonb;
BEGIN
  SELECT coalesce(array_agg(workspace_id), '{}'::uuid[]) INTO v_expired
    FROM chitragupta.retention_holds
   WHERE retention_until <= now();

  IF array_length(v_expired, 1) IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'purged', 0, 'workspaces', '[]'::jsonb);
  END IF;

  -- Every tenant table is keyed by workspace_id, so the whole shop goes in
  -- one sweep. The hold goes with the workspace (ON DELETE CASCADE).
  FOR v_table IN
    SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid
                           AND a.attname = 'workspace_id'
                           AND a.attnum > 0
                           AND NOT a.attisdropped
     WHERE n.nspname = 'chitragupta'
       AND c.relkind = 'r'
  LOOP
    EXECUTE format('DELETE FROM chitragupta.%I WHERE workspace_id = ANY($1)', v_table) USING v_expired;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_counts := v_counts || jsonb_build_object(v_table, v_count);
  END LOOP;

  DELETE FROM chitragupta.workspaces WHERE id = ANY(v_expired);
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('workspaces', v_count);

  RETURN jsonb_build_object(
    'ok', true,
    'purged', v_count,
    'workspaces', to_jsonb(v_expired),
    'counts', v_counts
  );
END;
$_$;


--
-- Name: FUNCTION purge_expired_retentions(); Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON FUNCTION chitragupta.purge_expired_retentions() IS 'Deletes the books of every shop whose statutory retention hold has expired. One transaction; rolls back entirely on any error.';


--
-- Name: trigger_ownership_update(); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.trigger_ownership_update() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'chitragupta', 'public'
    AS $$
BEGIN
  PERFORM calculate_ownership_percentage(NEW.workspace_id);
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: approval_requests; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.approval_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requested_by uuid,
    reviewed_by uuid,
    entity_type text NOT NULL,
    entity_id uuid,
    action_type text NOT NULL,
    payload jsonb,
    reason text,
    status text DEFAULT 'pending'::text NOT NULL,
    review_note text,
    created_at timestamp with time zone DEFAULT now(),
    reviewed_at timestamp with time zone,
    workspace_id uuid,
    CONSTRAINT approval_requests_action_type_check CHECK ((action_type = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text]))),
    CONSTRAINT approval_requests_entity_type_check CHECK ((entity_type = ANY (ARRAY['transaction'::text, 'budget'::text, 'service'::text, 'partner_invite'::text, 'settlement'::text]))),
    CONSTRAINT approval_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: audit_logs; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid,
    old_values jsonb,
    new_values jsonb,
    ip_address text,
    user_agent text,
    created_at timestamp with time zone DEFAULT now(),
    workspace_id uuid,
    CONSTRAINT audit_logs_action_check CHECK ((action = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text, 'login'::text, 'logout'::text, 'switch_org'::text, 'invite'::text]))),
    CONSTRAINT audit_logs_entity_type_check CHECK ((entity_type = ANY (ARRAY['organization'::text, 'transaction'::text, 'member'::text, 'service'::text, 'invoice'::text, 'budget'::text, 'user'::text])))
);


--
-- Name: budget_alerts; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.budget_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    budget_id uuid,
    threshold integer,
    current_spent numeric(12,2),
    triggered_at timestamp with time zone DEFAULT now(),
    is_read boolean DEFAULT false,
    is_dismissed boolean DEFAULT false,
    current_spent_paise bigint,
    workspace_id uuid
);


--
-- Name: budgets; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.budgets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    budget_type text,
    category text,
    limit_amount numeric(12,2) NOT NULL,
    alert_thresholds integer[] DEFAULT ARRAY[50, 75, 90, 100],
    start_date date,
    end_date date,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    limit_amount_paise bigint,
    workspace_id uuid,
    CONSTRAINT budgets_budget_type_check CHECK ((budget_type = ANY (ARRAY['monthly'::text, 'quarterly'::text, 'yearly'::text, 'custom'::text]))),
    CONSTRAINT budgets_category_check CHECK ((category = ANY (ARRAY['expense'::text, 'income'::text, 'investment'::text]))),
    CONSTRAINT check_limit_paise_positive CHECK ((limit_amount_paise > 0))
);


--
-- Name: city_rates; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.city_rates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    city_name text NOT NULL,
    gold_24k numeric NOT NULL,
    gold_22k numeric NOT NULL,
    silver numeric NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: commission_entries; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.commission_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    partner_id uuid,
    rule_id uuid,
    source_type text DEFAULT 'sale'::text NOT NULL,
    source_id uuid,
    base_amount numeric(12,2) DEFAULT 0 NOT NULL,
    base_amount_paise bigint DEFAULT 0 NOT NULL,
    rate numeric(7,4),
    amount numeric(12,2) DEFAULT 0 NOT NULL,
    amount_paise bigint DEFAULT 0 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    period_start date,
    period_end date,
    payout_id uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    approved_at timestamp with time zone,
    paid_at timestamp with time zone,
    CONSTRAINT commission_entries_source_check CHECK ((source_type = ANY (ARRAY['sale'::text, 'referral'::text, 'adjustment'::text]))),
    CONSTRAINT commission_entries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'paid'::text, 'void'::text])))
);


--
-- Name: commission_rules; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.commission_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    partner_id uuid,
    name text NOT NULL,
    commission_type text DEFAULT 'percentage'::text NOT NULL,
    rate numeric(7,4) DEFAULT 0 NOT NULL,
    fixed_amount numeric(12,2) DEFAULT 0 NOT NULL,
    basis text DEFAULT 'sale_value'::text NOT NULL,
    min_amount numeric(12,2),
    max_amount numeric(12,2),
    effective_from date,
    effective_to date,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT commission_rules_basis_check CHECK ((basis = ANY (ARRAY['sale_value'::text, 'gold_value'::text, 'net_profit'::text]))),
    CONSTRAINT commission_rules_rate_check CHECK (((rate >= (0)::numeric) AND (rate <= (100)::numeric))),
    CONSTRAINT commission_rules_type_check CHECK ((commission_type = ANY (ARRAY['percentage'::text, 'fixed'::text]))),
    CONSTRAINT commission_rules_window_check CHECK (((effective_to IS NULL) OR (effective_from IS NULL) OR (effective_to >= effective_from)))
);


--
-- Name: consent_records; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.consent_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    feature chitragupta.consent_feature NOT NULL,
    granted boolean NOT NULL,
    consent_version_id uuid,
    ip_address inet,
    user_agent text,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb
);


--
-- Name: consent_versions; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.consent_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version integer NOT NULL,
    title text NOT NULL,
    summary text NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    superseded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: csv_imports; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.csv_imports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    user_id uuid NOT NULL,
    import_type text NOT NULL,
    status text DEFAULT 'pending'::text,
    total_rows integer DEFAULT 0,
    successful_rows integer DEFAULT 0,
    failed_rows integer DEFAULT 0,
    error_details jsonb,
    file_path text,
    created_at timestamp with time zone DEFAULT now(),
    completed_at timestamp with time zone
);


--
-- Name: customer_erasure_requests; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.customer_erasure_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    source text DEFAULT 'customer'::text NOT NULL,
    identifiers jsonb DEFAULT '{}'::jsonb NOT NULL,
    verification_token_hash text,
    verification_expires_at timestamp with time zone,
    verified_at timestamp with time zone,
    completed_at timestamp with time zone,
    verified_by_user_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_erasure_requests_source_check CHECK ((source = ANY (ARRAY['customer'::text, 'shop'::text]))),
    CONSTRAINT customer_erasure_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'verified'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: TABLE customer_erasure_requests; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON TABLE chitragupta.customer_erasure_requests IS 'A customer''s request to be erased from a shop''s books. The request is the evidence: it says who asked, how they were verified, and what was anonymised.';


--
-- Name: customer_erasure_rows; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.customer_erasure_rows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    workspace_id uuid NOT NULL,
    table_name text NOT NULL,
    row_id uuid NOT NULL,
    fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    anonymised_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE customer_erasure_rows; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON TABLE chitragupta.customer_erasure_rows IS 'One row per record anonymised under a customer erasure request: the note that says this row was erased, in this request, on this day.';


--
-- Name: customer_ledger; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.customer_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    customer_name text NOT NULL,
    customer_phone text,
    debit numeric,
    credit numeric,
    balance numeric,
    due_date date,
    status text,
    created_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: customers; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.customers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    name text NOT NULL,
    phone text,
    total_spent numeric DEFAULT 0,
    current_balance numeric DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: daily_sales_summary; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.daily_sales_summary (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    sale_date date NOT NULL,
    transaction_count bigint DEFAULT 0,
    total_amount numeric DEFAULT 0,
    total_tax numeric DEFAULT 0,
    avg_transaction numeric DEFAULT 0,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: deletion_requests; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.deletion_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    status chitragupta.deletion_request_status DEFAULT 'pending'::chitragupta.deletion_request_status NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    scheduled_for timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    export_url text,
    cancel_token uuid DEFAULT gen_random_uuid() NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: einvoices; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.einvoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    irn text,
    ack_no text,
    ack_date timestamp with time zone,
    signed_qr_code text,
    status text DEFAULT 'generated'::text,
    created_at timestamp with time zone DEFAULT now(),
    invoice_number text,
    invoice_date date,
    buyer_gstin text,
    buyer_name text,
    buyer_address text,
    items jsonb,
    total_value numeric,
    provider text,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text
);


--
-- Name: COLUMN einvoices.provider; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.einvoices.provider IS 'Which GST portal answered (the value of GST_PORTAL_PROVIDER).';


--
-- Name: COLUMN einvoices.attempts; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.einvoices.attempts IS 'How many times the API has asked the portal for this IRN.';


--
-- Name: COLUMN einvoices.last_error; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.einvoices.last_error IS 'Why the last request to the GST portal failed. Set only on a failure, and the row stays retryable: the IRN is still empty.';


--
-- Name: error_logs; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.error_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    message text NOT NULL,
    name text DEFAULT 'Error'::text NOT NULL,
    stack text,
    url text,
    method text,
    org_id uuid,
    user_id uuid,
    request_id text,
    environment text DEFAULT 'development'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb
);


--
-- Name: ewaybill_records; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.ewaybill_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    ewaybill_number text NOT NULL,
    generated_date timestamp with time zone,
    valid_until timestamp with time zone,
    status text DEFAULT 'active'::text,
    transporter_name text,
    transporter_doc_number text,
    transporter_doc_date date,
    vehicle_number text,
    vehicle_type text,
    distance_km integer,
    from_address text,
    to_address text,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: ewaybills; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.ewaybills (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    ewaybill_number text,
    generated_date timestamp with time zone,
    valid_until timestamp with time zone,
    status text DEFAULT 'active'::text,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    from_address text,
    to_address text,
    transport_mode text,
    vehicle_number text,
    distance_km numeric,
    provider text,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    valid_from timestamp with time zone
);


--
-- Name: COLUMN ewaybills.vehicle_number; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.ewaybills.vehicle_number IS 'Vehicle the consignment moves in';


--
-- Name: COLUMN ewaybills.distance_km; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.ewaybills.distance_km IS 'Distance covered, in kilometres';


--
-- Name: COLUMN ewaybills.last_error; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.ewaybills.last_error IS 'Why the last request to the GST portal failed. Set only on a failure, and the row stays retryable.';


--
-- Name: COLUMN ewaybills.valid_from; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.ewaybills.valid_from IS 'When the e-way bill becomes valid, as the portal states it.';


--
-- Name: grievances; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.grievances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    name text NOT NULL,
    email text NOT NULL,
    phone text,
    grievance_type chitragupta.grievance_type NOT NULL,
    description text NOT NULL,
    status chitragupta.grievance_status DEFAULT 'received'::chitragupta.grievance_status NOT NULL,
    reference_number text,
    acknowledged_at timestamp with time zone DEFAULT now(),
    responded_at timestamp with time zone,
    resolved_at timestamp with time zone,
    response text,
    internal_notes text,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: gst_records; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.gst_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    gstin text,
    taxable_value numeric NOT NULL,
    cgst numeric,
    sgst numeric,
    igst numeric,
    total_gst numeric NOT NULL,
    period_month integer NOT NULL,
    period_year integer NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: hsn_sac_codes; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.hsn_sac_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    description text NOT NULL,
    type text NOT NULL,
    gst_rate numeric(5,2) DEFAULT 18 NOT NULL,
    category text,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT hsn_sac_codes_type_check CHECK ((type = ANY (ARRAY['hsn'::text, 'sac'::text])))
);


--
-- Name: inventory_logs; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.inventory_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    product_id uuid,
    user_id uuid,
    change_amount numeric,
    reason text,
    created_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);


--
-- Name: invoice_audit_log; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.invoice_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_number text NOT NULL,
    action text NOT NULL,
    old_values jsonb,
    new_values jsonb,
    performed_by uuid,
    ip_address text,
    created_at timestamp with time zone DEFAULT now(),
    workspace_id uuid,
    CONSTRAINT invoice_audit_log_action_check CHECK ((action = ANY (ARRAY['created'::text, 'sent'::text, 'paid'::text, 'cancelled'::text, 'amended'::text, 'downloaded'::text])))
);


--
-- Name: invoice_sequences; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.invoice_sequences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    financial_year text NOT NULL,
    last_sequence integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    workspace_id uuid
);


--
-- Name: invoices; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_number text NOT NULL,
    customer_name text,
    customer_email text,
    items jsonb DEFAULT '[]'::jsonb,
    subtotal numeric(12,2) DEFAULT 0,
    tax_rate numeric(5,2) DEFAULT 0,
    tax_amount numeric(12,2) DEFAULT 0,
    total numeric(12,2) DEFAULT 0,
    status text DEFAULT 'draft'::text,
    transaction_ids uuid[],
    due_date timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    total_paise bigint,
    tax_amount_paise bigint,
    subtotal_paise bigint,
    workspace_id uuid,
    customer_id uuid,
    CONSTRAINT invoices_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'paid'::text, 'overdue'::text])))
);


--
-- Name: COLUMN invoices.customer_id; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.invoices.customer_id IS 'The customer this bill is for. The name is what the bill prints; this is what tells two customers of the same name apart. NULL for a walk-in.';


--
-- Name: magic_links; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.magic_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    purpose text DEFAULT 'verify'::text NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone
);


--
-- Name: otp_codes; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.otp_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    code_hash text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone
);


--
-- Name: parties; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.parties (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    name text NOT NULL,
    phone text,
    type text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    gstin text,
    pan text
);


--
-- Name: COLUMN parties.gstin; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.parties.gstin IS 'GST registration number of the party';


--
-- Name: COLUMN parties.pan; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.parties.pan IS 'PAN of the party';


--
-- Name: payment_logs; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.payment_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    merchant_id uuid,
    customer_id uuid,
    amount numeric NOT NULL,
    customer_name text,
    created_at timestamp with time zone DEFAULT now(),
    status text,
    order_id uuid,
    reason text,
    deleted_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: payment_requests; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.payment_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    tier text DEFAULT 'PAID'::text NOT NULL,
    billing_cycle text DEFAULT 'monthly'::text NOT NULL,
    amount numeric NOT NULL,
    utr text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_by uuid,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    invoice_number text,
    invoice_type text,
    tax_mode text,
    taxable_amount numeric(12,2),
    cgst_amount numeric(12,2),
    sgst_amount numeric(12,2),
    igst_amount numeric(12,2),
    total_tax numeric(12,2),
    place_of_supply text,
    buyer_gstin text,
    invoice_issued_at timestamp with time zone,
    CONSTRAINT payment_requests_cycle CHECK ((billing_cycle = ANY (ARRAY['monthly'::text, 'annual'::text]))),
    CONSTRAINT payment_requests_invoice_type_check CHECK (((invoice_type IS NULL) OR (invoice_type = ANY (ARRAY['bill_of_supply'::text, 'tax_invoice'::text])))),
    CONSTRAINT payment_requests_status CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: payouts; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.payouts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    partner_id uuid NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    gross_amount numeric(12,2) DEFAULT 0 NOT NULL,
    gross_amount_paise bigint DEFAULT 0 NOT NULL,
    tds_amount numeric(12,2) DEFAULT 0 NOT NULL,
    tds_amount_paise bigint DEFAULT 0 NOT NULL,
    net_amount numeric(12,2) DEFAULT 0 NOT NULL,
    net_amount_paise bigint DEFAULT 0 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    method text,
    reference text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_at timestamp with time zone,
    CONSTRAINT payouts_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: pii_audit_log; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.pii_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    action text NOT NULL,
    resource_type text NOT NULL,
    resource_id text,
    ip_address inet,
    user_agent text,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: plan_limits; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.plan_limits (
    tier text NOT NULL,
    max_transactions_per_day integer NOT NULL,
    max_members integer NOT NULL,
    max_organizations integer DEFAULT 1 NOT NULL,
    max_transaction_amount numeric(12,2),
    features jsonb DEFAULT '{}'::jsonb,
    description text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: products; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    name text NOT NULL,
    hsn_code text,
    stock_quantity numeric DEFAULT 0,
    purchase_price numeric DEFAULT 0,
    sale_price numeric DEFAULT 0,
    gst_percentage numeric DEFAULT 0,
    purity text,
    category text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone,
    weight_grams numeric(10,3),
    making_charge_mode text DEFAULT 'percentage'::text,
    making_charge_value numeric(12,2) DEFAULT 0,
    making_charge_percent numeric(7,4) DEFAULT 0,
    making_charge_discount_percent numeric(7,4) DEFAULT 0,
    CONSTRAINT products_making_charge_mode_check CHECK ((making_charge_mode = ANY (ARRAY['per_gram'::text, 'per_item'::text, 'percentage'::text])))
);


--
-- Name: purchase_history; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.purchase_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    merchant_id uuid,
    product_id uuid,
    purchase_date date NOT NULL,
    weight numeric,
    cost_per_gram numeric,
    total_value numeric,
    created_at timestamp with time zone DEFAULT now(),
    user_id uuid,
    category text,
    product_name text,
    hsn_code text,
    deleted_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now(),
    tax_amount numeric
);


--
-- Name: purchase_items; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.purchase_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    purchase_transaction_id uuid NOT NULL,
    item_name text NOT NULL,
    quantity integer NOT NULL,
    purchase_price numeric NOT NULL,
    total_price numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    hsn_code text,
    gst_rate numeric DEFAULT 0
);


--
-- Name: purchase_products; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.purchase_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    purchase_id uuid NOT NULL,
    product_id uuid,
    quantity numeric NOT NULL,
    rate numeric NOT NULL,
    amount numeric NOT NULL,
    user_id uuid,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: purchase_transactions; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.purchase_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    supplier_name text NOT NULL,
    supplier_gstin text,
    supplier_pan text,
    total_amount numeric NOT NULL,
    transaction_date date NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: record_edits; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.record_edits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    table_name text NOT NULL,
    record_id text NOT NULL,
    merchant_id uuid NOT NULL,
    edited_by text NOT NULL,
    old_values jsonb NOT NULL,
    new_values jsonb NOT NULL,
    edit_reason text NOT NULL,
    status text DEFAULT 'pending'::text,
    reviewed_by text,
    review_notes text,
    created_at timestamp with time zone DEFAULT now(),
    reviewed_at timestamp with time zone
);


--
-- Name: recurring_transactions; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.recurring_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    type text NOT NULL,
    amount numeric(12,2) NOT NULL,
    description text,
    partner_id uuid,
    service_id uuid,
    frequency text NOT NULL,
    day_of_month integer,
    day_of_week integer,
    next_occurrence date NOT NULL,
    end_date date,
    max_occurrences integer,
    occurrences_count integer DEFAULT 0,
    is_active boolean DEFAULT true,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    workspace_id uuid,
    CONSTRAINT recurring_transactions_day_of_month_check CHECK (((day_of_month >= 1) AND (day_of_month <= 31))),
    CONSTRAINT recurring_transactions_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6))),
    CONSTRAINT recurring_transactions_frequency_check CHECK ((frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text, 'yearly'::text]))),
    CONSTRAINT recurring_transactions_type_check CHECK ((type = ANY (ARRAY['income'::text, 'expense'::text, 'investment'::text, 'withdrawal'::text])))
);


--
-- Name: referrals; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.referrals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    partner_id uuid,
    code text NOT NULL,
    referrer_name text NOT NULL,
    referrer_phone text,
    attribution_window_days integer DEFAULT 30 NOT NULL,
    commission_type text DEFAULT 'percentage'::text NOT NULL,
    rate numeric(7,4) DEFAULT 0 NOT NULL,
    fixed_amount numeric(12,2) DEFAULT 0 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    total_referred integer DEFAULT 0 NOT NULL,
    total_earned numeric(12,2) DEFAULT 0 NOT NULL,
    last_clicked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referrals_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'expired'::text]))),
    CONSTRAINT referrals_type_check CHECK ((commission_type = ANY (ARRAY['percentage'::text, 'fixed'::text]))),
    CONSTRAINT referrals_window_check CHECK ((attribution_window_days = ANY (ARRAY[7, 15, 30])))
);


--
-- Name: report_history; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.report_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    scheduled_report_id uuid,
    report_type text NOT NULL,
    status text NOT NULL,
    file_path text,
    error_message text,
    generated_at timestamp with time zone DEFAULT now()
);


--
-- Name: retention_holds; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.retention_holds (
    workspace_id uuid NOT NULL,
    erased_at timestamp with time zone DEFAULT now() NOT NULL,
    retention_until timestamp with time zone NOT NULL,
    reason text DEFAULT 'owner data erasure'::text NOT NULL
);


--
-- Name: TABLE retention_holds; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON TABLE chitragupta.retention_holds IS 'Books kept past an erasure because the law requires a business to keep them (8 years). The daily cron purges the shop when the hold expires.';


--
-- Name: sales_history; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.sales_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    user_id uuid,
    customer_id uuid,
    order_type text,
    status text,
    subtotal numeric,
    gst_amount numeric,
    total_amount numeric,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    customer_name text,
    balance_due numeric,
    customer_phone text,
    tax_amount numeric,
    deleted_at timestamp with time zone,
    invoice_no text,
    customer_addr text,
    paid_amount numeric
);


--
-- Name: sales_items; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.sales_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    item_name text NOT NULL,
    quantity numeric NOT NULL,
    unit_price numeric NOT NULL,
    gst_rate numeric DEFAULT 0,
    total_price numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    variant_id uuid,
    variant_label text,
    batch_id uuid,
    batch_label text,
    hsn_code text,
    unit text
);


--
-- Name: sales_order_items; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.sales_order_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    order_id uuid NOT NULL,
    product_id uuid,
    quantity numeric NOT NULL,
    price_at_purchase numeric NOT NULL,
    making_charge numeric,
    created_at timestamp with time zone DEFAULT now(),
    user_id uuid,
    deleted_at timestamp with time zone
);


--
-- Name: sales_transactions; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.sales_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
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
    created_at timestamp with time zone DEFAULT now(),
    hsn_code text,
    irn text,
    acknum text,
    ewaybill text,
    payment_method text,
    payment_reference text
);


--
-- Name: scheduled_reports; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.scheduled_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    name text NOT NULL,
    report_type text NOT NULL,
    cron_expression text NOT NULL,
    is_active boolean DEFAULT true,
    last_generated_at timestamp with time zone,
    next_run_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: seller_config; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.seller_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    legal_name text DEFAULT 'Vayalabs'::text NOT NULL,
    gstin text,
    state_code text DEFAULT '21'::text NOT NULL,
    tax_mode text DEFAULT 'none'::text NOT NULL,
    sac_code text DEFAULT '998314'::text NOT NULL,
    invoice_prefix text DEFAULT 'VAY'::text NOT NULL,
    address text,
    email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT seller_config_state_code_check CHECK ((state_code ~ '^\d{2}$'::text)),
    CONSTRAINT seller_config_tax_mode_check CHECK ((tax_mode = ANY (ARRAY['none'::text, 'inclusive'::text])))
);


--
-- Name: seller_invoice_seq; Type: SEQUENCE; Schema: chitragupta; Owner: -
--

CREATE SEQUENCE chitragupta.seller_invoice_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: service_gst_config; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.service_gst_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id uuid,
    hsn_code text,
    tax_rate numeric(5,2) DEFAULT 18,
    created_at timestamp with time zone DEFAULT now(),
    tax_rate_paise bigint,
    workspace_id uuid
);


--
-- Name: services; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.services (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    price_per_unit numeric(12,2) DEFAULT 0,
    unit text DEFAULT 'unit'::text,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    workspace_id uuid
);


--
-- Name: sessions; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    refresh_token_hash text,
    refresh_expires_at timestamp with time zone
);


--
-- Name: settlement_schedules; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.settlement_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    frequency text NOT NULL,
    day_of_week integer,
    day_of_month integer,
    run_time time without time zone DEFAULT '23:59:00'::time without time zone NOT NULL,
    next_run_at timestamp with time zone,
    last_run_at timestamp with time zone,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    workspace_id uuid,
    CONSTRAINT settlement_schedules_day_of_month_check CHECK (((day_of_month >= 1) AND (day_of_month <= 31))),
    CONSTRAINT settlement_schedules_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6))),
    CONSTRAINT settlement_schedules_frequency_check CHECK ((frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text, 'quarterly'::text])))
);


--
-- Name: stock; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.stock (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    item_name text NOT NULL,
    category text,
    unit text,
    quantity numeric DEFAULT 0,
    min_stock_level numeric DEFAULT 0,
    last_purchase_price numeric DEFAULT 0,
    selling_price numeric DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    hsn_code text
);


--
-- Name: COLUMN stock.hsn_code; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.stock.hsn_code IS 'HSN code the item is filed under on the GST portal';


--
-- Name: stock_batches; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.stock_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    stock_id uuid NOT NULL,
    variant_id uuid,
    batch_no text NOT NULL,
    expiry_date date,
    quantity numeric NOT NULL,
    purchase_price numeric,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: stock_movements; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.stock_movements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    stock_id uuid,
    variant_id uuid,
    batch_id uuid,
    quantity_delta numeric NOT NULL,
    unit_cost_paise bigint,
    reason text NOT NULL,
    invoice_id uuid,
    transaction_id uuid,
    user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE stock_movements; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON TABLE chitragupta.stock_movements IS 'Every change to a stock quantity: the delta, the reason (sale, purchase, adjustment) and the document it came from. stock.quantity is the running total of this ledger.';


--
-- Name: stock_variants; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.stock_variants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    stock_id uuid NOT NULL,
    variant_name text NOT NULL,
    sku text,
    selling_price numeric NOT NULL,
    quantity numeric DEFAULT 0,
    min_stock_level numeric DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: subscription_events; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.subscription_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid,
    from_tier text,
    to_tier text NOT NULL,
    reason text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: subscription_pricing; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.subscription_pricing (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tier text NOT NULL,
    billing_cycle text NOT NULL,
    price numeric(10,2) DEFAULT 0 NOT NULL,
    currency text DEFAULT 'INR'::text NOT NULL,
    features text[] DEFAULT '{}'::text[],
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT subscription_pricing_billing_cycle_check CHECK ((billing_cycle = ANY (ARRAY['monthly'::text, 'annual'::text]))),
    CONSTRAINT subscription_pricing_tier_check CHECK ((tier = ANY (ARRAY['FREE'::text, 'PAID'::text])))
);


--
-- Name: sync_keys; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.sync_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key_hash text NOT NULL,
    workspace_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    rotated_at timestamp with time zone
);


--
-- Name: TABLE sync_keys; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON TABLE chitragupta.sync_keys IS 'Machine credentials for the machine-to-machine sync. The key is stored hashed; the plaintext is returned once, when it is minted. A key is scoped to one workspace and may only write into it.';


--
-- Name: tds_records; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.tds_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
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
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_tracking; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.tds_tracking (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transaction_id uuid,
    amount numeric(12,2),
    certificate_number text,
    created_at timestamp with time zone DEFAULT now(),
    amount_paise bigint,
    recipient_name text,
    recipient_tan text,
    tds_rate numeric(5,2) DEFAULT 0,
    tds_amount numeric(12,2) DEFAULT 0,
    certificate_no text,
    filing_period text,
    section_code text,
    tds_amount_paise bigint,
    updated_at timestamp with time zone DEFAULT now(),
    workspace_id uuid,
    CONSTRAINT tds_tracking_section_code_check CHECK ((section_code = ANY (ARRAY['194J'::text, '194H'::text, '194C'::text, '194I'::text, '194DA'::text, 'other'::text])))
);


--
-- Name: transactions; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    type text NOT NULL,
    amount numeric(12,2) NOT NULL,
    description text,
    partner_id uuid,
    service_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    amount_paise bigint,
    hsn_sac_code text,
    gst_rate numeric(5,2) DEFAULT 0,
    taxable_value_paise bigint DEFAULT 0,
    cgst_amount numeric(12,2) DEFAULT 0,
    sgst_amount numeric(12,2) DEFAULT 0,
    igst_amount numeric(12,2) DEFAULT 0,
    invoice_type text,
    place_of_supply text,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    customer_name text,
    revenue_amount numeric(12,2) DEFAULT 0,
    cost_amount numeric(12,2) DEFAULT 0,
    expense_borne_by uuid,
    amount_received_by text,
    needs_refinement boolean DEFAULT false,
    status text DEFAULT 'settled'::text,
    customer_gstin text,
    irn text,
    irn_generated_at timestamp with time zone,
    workspace_id uuid,
    metadata jsonb,
    customer_id uuid,
    CONSTRAINT check_amount_paise_positive CHECK ((amount_paise > 0)),
    CONSTRAINT transactions_invoice_type_check CHECK ((invoice_type = ANY (ARRAY['regular'::text, 'bill_of_supply'::text, 'export'::text, 'sez'::text, 'nil_rated'::text, 'reverse_charge'::text]))),
    CONSTRAINT transactions_status_check CHECK ((status = ANY (ARRAY['settled'::text, 'pending'::text]))),
    CONSTRAINT transactions_type_check CHECK ((type = ANY (ARRAY['income'::text, 'expense'::text, 'investment'::text, 'withdrawal'::text, 'settlement'::text])))
);


--
-- Name: COLUMN transactions.status; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.transactions.status IS 'Status of the transaction (settled or pending)';


--
-- Name: COLUMN transactions.metadata; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.transactions.metadata IS 'Where the row came from: {"category": "compute" | "infrastructure", "source": "karma" | "vishwakarma", ...}. Free-form, written by the API only - the browser role holds no grant on this table.';


--
-- Name: COLUMN transactions.customer_id; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.transactions.customer_id IS 'The customer this ledger entry is for. NULL for a walk-in, a purchase (the name there is the supplier) or a row written before the id existed.';


--
-- Name: user_credentials; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.user_credentials (
    user_id uuid NOT NULL,
    password_hash text NOT NULL,
    salt text NOT NULL,
    iterations integer DEFAULT 100000 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: user_totp_secrets; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.user_totp_secrets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    secret text NOT NULL,
    is_enabled boolean DEFAULT false,
    backup_codes text[] DEFAULT ARRAY[]::text[],
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: users; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    name text,
    phone text,
    role text DEFAULT 'member'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    auth_user_id text,
    date_of_birth date,
    is_admin boolean DEFAULT false NOT NULL,
    email_verified boolean DEFAULT false NOT NULL,
    email_verified_at timestamp with time zone,
    CONSTRAINT users_adult_only CHECK (((date_of_birth IS NULL) OR (date_of_birth <= (CURRENT_DATE - '18 years'::interval)))),
    CONSTRAINT users_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'member'::text])))
);


--
-- Name: webhook_deliveries; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.webhook_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    webhook_id uuid,
    event_type text NOT NULL,
    payload jsonb,
    response_status integer,
    response_body text,
    success boolean DEFAULT false,
    attempt_count integer DEFAULT 1,
    next_retry_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: webhook_endpoints; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.webhook_endpoints (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    url text NOT NULL,
    events text[] DEFAULT '{}'::text[] NOT NULL,
    secret text,
    is_active boolean DEFAULT true,
    last_triggered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    workspace_id uuid
);


--
-- Name: webhook_retries; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.webhook_retries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_type text NOT NULL,
    payload jsonb,
    target_url text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempt_count integer DEFAULT 0,
    max_attempts integer DEFAULT 5,
    last_error text,
    last_attempt_at timestamp with time zone,
    next_retry_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    workspace_id uuid,
    CONSTRAINT webhook_retries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'delivering'::text, 'delivered'::text, 'failed'::text])))
);


--
-- Name: wipe_guard; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.wipe_guard (
    id boolean DEFAULT true NOT NULL,
    real_users boolean DEFAULT false NOT NULL,
    note text,
    wiped_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wipe_guard_id_check CHECK (id)
);


--
-- Name: workspace_gst_config; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.workspace_gst_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    gstin text,
    business_name text,
    address text,
    state_code text,
    default_hsn_sac text,
    default_gst_rate numeric(5,2) DEFAULT 18,
    invoice_prefix text DEFAULT 'BPR'::text,
    is_registered boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    workspace_id uuid
);


--
-- Name: workspace_gst_credentials; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.workspace_gst_credentials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    workspace_id uuid NOT NULL,
    gstin text NOT NULL,
    app_key_enc text NOT NULL,
    password_enc text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE workspace_gst_credentials; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON TABLE chitragupta.workspace_gst_credentials IS 'The GST portal credentials of one shop: the GSTIN they belong to, the app key and the password, both encrypted at rest with the deployment''s key. The signing certificate is never stored - the owner decided we do not hold a customer''s private key.';


--
-- Name: COLUMN workspace_gst_credentials.app_key_enc; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.workspace_gst_credentials.app_key_enc IS 'The portal app key, encrypted (AES-256-GCM, key in GST_CREDENTIALS_KEY).';


--
-- Name: COLUMN workspace_gst_credentials.password_enc; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.workspace_gst_credentials.password_enc IS 'The portal password, encrypted (AES-256-GCM, key in GST_CREDENTIALS_KEY).';


--
-- Name: workspace_invites; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.workspace_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    email text,
    role text DEFAULT 'MEMBER'::text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    used_at timestamp with time zone,
    workspace_id uuid
);


--
-- Name: workspace_members; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.workspace_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    member_name text NOT NULL,
    role text DEFAULT 'partner'::text,
    ownership_percentage numeric(5,2) DEFAULT 0,
    email text,
    phone text,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    is_silent boolean DEFAULT false,
    gstin text,
    workspace_id uuid,
    bank_account_name text,
    bank_account_number text,
    bank_ifsc text,
    upi_id text,
    default_commission_rate numeric(7,4)
);


--
-- Name: workspaces; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.workspaces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    type text DEFAULT 'partnership'::text,
    owner_id uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    status text DEFAULT 'active'::text,
    subscription_tier text DEFAULT 'FREE'::text,
    subscription_status text DEFAULT 'active'::text,
    subscription_period_start timestamp with time zone,
    subscription_period_end timestamp with time zone,
    silent_partner_enabled boolean DEFAULT false NOT NULL,
    shop_enabled boolean DEFAULT true NOT NULL,
    trial_end timestamp with time zone DEFAULT (now() + '14 days'::interval),
    vertical text DEFAULT 'general'::text NOT NULL,
    capabilities jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT businesses_subscription_status_check CHECK ((subscription_status = ANY (ARRAY['active'::text, 'past_due'::text, 'canceled'::text, 'paused'::text]))),
    CONSTRAINT workspaces_vertical_check CHECK ((vertical = ANY (ARRAY['general'::text, 'jewellery'::text])))
);


--
-- Name: COLUMN workspaces.trial_end; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.workspaces.trial_end IS 'End of the free trial. NULL means no trial window (paid tiers). The trial ends at this instant OR at plan_limits.max_transactions for the FREE tier, whichever comes first. Set by the admin subscription handler when a paid tier is applied.';


--
-- Name: approval_requests approval_requests_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.approval_requests
    ADD CONSTRAINT approval_requests_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: budget_alerts budget_alerts_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.budget_alerts
    ADD CONSTRAINT budget_alerts_pkey PRIMARY KEY (id);


--
-- Name: budgets budgets_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.budgets
    ADD CONSTRAINT budgets_pkey PRIMARY KEY (id);


--
-- Name: city_rates city_rates_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.city_rates
    ADD CONSTRAINT city_rates_pkey PRIMARY KEY (id);


--
-- Name: commission_entries commission_entries_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.commission_entries
    ADD CONSTRAINT commission_entries_pkey PRIMARY KEY (id);


--
-- Name: commission_rules commission_rules_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.commission_rules
    ADD CONSTRAINT commission_rules_pkey PRIMARY KEY (id);


--
-- Name: consent_records consent_records_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.consent_records
    ADD CONSTRAINT consent_records_pkey PRIMARY KEY (id);


--
-- Name: consent_versions consent_versions_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.consent_versions
    ADD CONSTRAINT consent_versions_pkey PRIMARY KEY (id);


--
-- Name: consent_versions consent_versions_version_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.consent_versions
    ADD CONSTRAINT consent_versions_version_key UNIQUE (version);


--
-- Name: csv_imports csv_imports_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.csv_imports
    ADD CONSTRAINT csv_imports_pkey PRIMARY KEY (id);


--
-- Name: customer_erasure_requests customer_erasure_requests_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customer_erasure_requests
    ADD CONSTRAINT customer_erasure_requests_pkey PRIMARY KEY (id);


--
-- Name: customer_erasure_rows customer_erasure_rows_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customer_erasure_rows
    ADD CONSTRAINT customer_erasure_rows_pkey PRIMARY KEY (id);


--
-- Name: customer_ledger customer_ledger_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customer_ledger
    ADD CONSTRAINT customer_ledger_pkey PRIMARY KEY (id);


--
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);


--
-- Name: daily_sales_summary daily_sales_summary_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.daily_sales_summary
    ADD CONSTRAINT daily_sales_summary_pkey PRIMARY KEY (id);


--
-- Name: deletion_requests deletion_requests_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.deletion_requests
    ADD CONSTRAINT deletion_requests_pkey PRIMARY KEY (id);


--
-- Name: einvoices einvoices_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.einvoices
    ADD CONSTRAINT einvoices_pkey PRIMARY KEY (id);


--
-- Name: error_logs error_logs_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.error_logs
    ADD CONSTRAINT error_logs_pkey PRIMARY KEY (id);


--
-- Name: ewaybill_records ewaybill_records_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.ewaybill_records
    ADD CONSTRAINT ewaybill_records_pkey PRIMARY KEY (id);


--
-- Name: ewaybills ewaybills_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.ewaybills
    ADD CONSTRAINT ewaybills_pkey PRIMARY KEY (id);


--
-- Name: grievances grievances_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.grievances
    ADD CONSTRAINT grievances_pkey PRIMARY KEY (id);


--
-- Name: grievances grievances_reference_number_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.grievances
    ADD CONSTRAINT grievances_reference_number_key UNIQUE (reference_number);


--
-- Name: gst_records gst_records_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.gst_records
    ADD CONSTRAINT gst_records_pkey PRIMARY KEY (id);


--
-- Name: hsn_sac_codes hsn_sac_codes_code_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.hsn_sac_codes
    ADD CONSTRAINT hsn_sac_codes_code_key UNIQUE (code);


--
-- Name: hsn_sac_codes hsn_sac_codes_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.hsn_sac_codes
    ADD CONSTRAINT hsn_sac_codes_pkey PRIMARY KEY (id);


--
-- Name: inventory_logs inventory_logs_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.inventory_logs
    ADD CONSTRAINT inventory_logs_pkey PRIMARY KEY (id);


--
-- Name: invoice_audit_log invoice_audit_log_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_audit_log
    ADD CONSTRAINT invoice_audit_log_pkey PRIMARY KEY (id);


--
-- Name: invoice_sequences invoice_sequences_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_sequences
    ADD CONSTRAINT invoice_sequences_pkey PRIMARY KEY (id);


--
-- Name: invoice_sequences invoice_sequences_workspace_id_financial_year_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_sequences
    ADD CONSTRAINT invoice_sequences_workspace_id_financial_year_key UNIQUE (workspace_id, financial_year);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: magic_links magic_links_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.magic_links
    ADD CONSTRAINT magic_links_pkey PRIMARY KEY (id);


--
-- Name: magic_links magic_links_token_hash_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.magic_links
    ADD CONSTRAINT magic_links_token_hash_key UNIQUE (token_hash);


--
-- Name: workspace_members members_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_members
    ADD CONSTRAINT members_pkey PRIMARY KEY (id);


--
-- Name: otp_codes otp_codes_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.otp_codes
    ADD CONSTRAINT otp_codes_pkey PRIMARY KEY (id);


--
-- Name: parties parties_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.parties
    ADD CONSTRAINT parties_pkey PRIMARY KEY (id);


--
-- Name: payment_logs payment_logs_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payment_logs
    ADD CONSTRAINT payment_logs_pkey PRIMARY KEY (id);


--
-- Name: payment_requests payment_requests_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payment_requests
    ADD CONSTRAINT payment_requests_pkey PRIMARY KEY (id);


--
-- Name: payouts payouts_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payouts
    ADD CONSTRAINT payouts_pkey PRIMARY KEY (id);


--
-- Name: pii_audit_log pii_audit_log_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.pii_audit_log
    ADD CONSTRAINT pii_audit_log_pkey PRIMARY KEY (id);


--
-- Name: plan_limits plan_limits_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.plan_limits
    ADD CONSTRAINT plan_limits_pkey PRIMARY KEY (tier);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: purchase_history purchase_history_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.purchase_history
    ADD CONSTRAINT purchase_history_pkey PRIMARY KEY (id);


--
-- Name: purchase_items purchase_items_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.purchase_items
    ADD CONSTRAINT purchase_items_pkey PRIMARY KEY (id);


--
-- Name: purchase_products purchase_products_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.purchase_products
    ADD CONSTRAINT purchase_products_pkey PRIMARY KEY (id);


--
-- Name: purchase_transactions purchase_transactions_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.purchase_transactions
    ADD CONSTRAINT purchase_transactions_pkey PRIMARY KEY (id);


--
-- Name: record_edits record_edits_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.record_edits
    ADD CONSTRAINT record_edits_pkey PRIMARY KEY (id);


--
-- Name: recurring_transactions recurring_transactions_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_pkey PRIMARY KEY (id);


--
-- Name: referrals referrals_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.referrals
    ADD CONSTRAINT referrals_pkey PRIMARY KEY (id);


--
-- Name: report_history report_history_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.report_history
    ADD CONSTRAINT report_history_pkey PRIMARY KEY (id);


--
-- Name: retention_holds retention_holds_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.retention_holds
    ADD CONSTRAINT retention_holds_pkey PRIMARY KEY (workspace_id);


--
-- Name: sales_history sales_history_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sales_history
    ADD CONSTRAINT sales_history_pkey PRIMARY KEY (id);


--
-- Name: sales_items sales_items_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sales_items
    ADD CONSTRAINT sales_items_pkey PRIMARY KEY (id);


--
-- Name: sales_order_items sales_order_items_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sales_order_items
    ADD CONSTRAINT sales_order_items_pkey PRIMARY KEY (id);


--
-- Name: sales_transactions sales_transactions_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sales_transactions
    ADD CONSTRAINT sales_transactions_pkey PRIMARY KEY (id);


--
-- Name: scheduled_reports scheduled_reports_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.scheduled_reports
    ADD CONSTRAINT scheduled_reports_pkey PRIMARY KEY (id);


--
-- Name: seller_config seller_config_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.seller_config
    ADD CONSTRAINT seller_config_pkey PRIMARY KEY (id);


--
-- Name: service_gst_config service_gst_config_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.service_gst_config
    ADD CONSTRAINT service_gst_config_pkey PRIMARY KEY (id);


--
-- Name: service_gst_config service_gst_config_workspace_id_service_id_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.service_gst_config
    ADD CONSTRAINT service_gst_config_workspace_id_service_id_key UNIQUE (workspace_id, service_id);


--
-- Name: services services_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.services
    ADD CONSTRAINT services_pkey PRIMARY KEY (id);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);


--
-- Name: sessions sessions_token_hash_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sessions
    ADD CONSTRAINT sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: settlement_schedules settlement_schedules_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.settlement_schedules
    ADD CONSTRAINT settlement_schedules_pkey PRIMARY KEY (id);


--
-- Name: stock_batches stock_batches_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock_batches
    ADD CONSTRAINT stock_batches_pkey PRIMARY KEY (id);


--
-- Name: stock_movements stock_movements_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock_movements
    ADD CONSTRAINT stock_movements_pkey PRIMARY KEY (id);


--
-- Name: stock stock_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock
    ADD CONSTRAINT stock_pkey PRIMARY KEY (id);


--
-- Name: stock_variants stock_variants_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock_variants
    ADD CONSTRAINT stock_variants_pkey PRIMARY KEY (id);


--
-- Name: subscription_events subscription_events_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.subscription_events
    ADD CONSTRAINT subscription_events_pkey PRIMARY KEY (id);


--
-- Name: subscription_pricing subscription_pricing_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.subscription_pricing
    ADD CONSTRAINT subscription_pricing_pkey PRIMARY KEY (id);


--
-- Name: sync_keys sync_keys_key_hash_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sync_keys
    ADD CONSTRAINT sync_keys_key_hash_key UNIQUE (key_hash);


--
-- Name: sync_keys sync_keys_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sync_keys
    ADD CONSTRAINT sync_keys_pkey PRIMARY KEY (id);


--
-- Name: tds_records tds_records_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.tds_records
    ADD CONSTRAINT tds_records_pkey PRIMARY KEY (id);


--
-- Name: tds_tracking tds_tracking_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.tds_tracking
    ADD CONSTRAINT tds_tracking_pkey PRIMARY KEY (id);


--
-- Name: transactions transactions_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_pkey PRIMARY KEY (id);


--
-- Name: consent_records unique_active_consent; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.consent_records
    ADD CONSTRAINT unique_active_consent UNIQUE (user_id, feature, granted_at);


--
-- Name: user_credentials user_credentials_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.user_credentials
    ADD CONSTRAINT user_credentials_pkey PRIMARY KEY (user_id);


--
-- Name: user_totp_secrets user_totp_secrets_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.user_totp_secrets
    ADD CONSTRAINT user_totp_secrets_pkey PRIMARY KEY (id);


--
-- Name: user_totp_secrets user_totp_secrets_user_id_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.user_totp_secrets
    ADD CONSTRAINT user_totp_secrets_user_id_key UNIQUE (user_id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: webhook_deliveries webhook_deliveries_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.webhook_deliveries
    ADD CONSTRAINT webhook_deliveries_pkey PRIMARY KEY (id);


--
-- Name: webhook_endpoints webhook_endpoints_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.webhook_endpoints
    ADD CONSTRAINT webhook_endpoints_pkey PRIMARY KEY (id);


--
-- Name: webhook_retries webhook_retries_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.webhook_retries
    ADD CONSTRAINT webhook_retries_pkey PRIMARY KEY (id);


--
-- Name: wipe_guard wipe_guard_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.wipe_guard
    ADD CONSTRAINT wipe_guard_pkey PRIMARY KEY (id);


--
-- Name: workspace_gst_config workspace_gst_config_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_gst_config
    ADD CONSTRAINT workspace_gst_config_pkey PRIMARY KEY (id);


--
-- Name: workspace_gst_config workspace_gst_config_workspace_id_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_gst_config
    ADD CONSTRAINT workspace_gst_config_workspace_id_key UNIQUE (workspace_id);


--
-- Name: workspace_gst_credentials workspace_gst_credentials_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_gst_credentials
    ADD CONSTRAINT workspace_gst_credentials_pkey PRIMARY KEY (id);


--
-- Name: workspace_gst_credentials workspace_gst_credentials_workspace_gstin_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_gst_credentials
    ADD CONSTRAINT workspace_gst_credentials_workspace_gstin_key UNIQUE (workspace_id, gstin);


--
-- Name: workspace_invites workspace_invites_code_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_invites
    ADD CONSTRAINT workspace_invites_code_key UNIQUE (code);


--
-- Name: workspace_invites workspace_invites_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_invites
    ADD CONSTRAINT workspace_invites_pkey PRIMARY KEY (id);


--
-- Name: workspaces workspacees_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspaces
    ADD CONSTRAINT workspacees_pkey PRIMARY KEY (id);


--
-- Name: einvoices_workspace_transaction_uniq; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE UNIQUE INDEX einvoices_workspace_transaction_uniq ON chitragupta.einvoices USING btree (workspace_id, transaction_id);


--
-- Name: idx_approval_requests_requested_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_approval_requests_requested_by ON chitragupta.approval_requests USING btree (requested_by);


--
-- Name: idx_approval_requests_reviewed_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_approval_requests_reviewed_by ON chitragupta.approval_requests USING btree (reviewed_by);


--
-- Name: idx_audit_logs_entity; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_audit_logs_entity ON chitragupta.audit_logs USING btree (entity_type, entity_id);


--
-- Name: idx_budget_alerts_budget_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_budget_alerts_budget_id ON chitragupta.budget_alerts USING btree (budget_id);


--
-- Name: idx_budget_alerts_unread; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_budget_alerts_unread ON chitragupta.budget_alerts USING btree (is_read, is_dismissed) WHERE ((is_read = false) AND (is_dismissed = false));


--
-- Name: idx_budgets_active; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_budgets_active ON chitragupta.budgets USING btree (is_active) WHERE (is_active = true);


--
-- Name: idx_city_rates_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_city_rates_workspace ON chitragupta.city_rates USING btree (workspace_id);


--
-- Name: idx_commission_entries_partner; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_commission_entries_partner ON chitragupta.commission_entries USING btree (workspace_id, partner_id);


--
-- Name: idx_commission_entries_source; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_commission_entries_source ON chitragupta.commission_entries USING btree (workspace_id, source_type, source_id);


--
-- Name: idx_commission_entries_status; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_commission_entries_status ON chitragupta.commission_entries USING btree (workspace_id, status);


--
-- Name: idx_commission_entries_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_commission_entries_workspace ON chitragupta.commission_entries USING btree (workspace_id);


--
-- Name: idx_commission_rules_partner; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_commission_rules_partner ON chitragupta.commission_rules USING btree (workspace_id, partner_id);


--
-- Name: idx_commission_rules_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_commission_rules_workspace ON chitragupta.commission_rules USING btree (workspace_id);


--
-- Name: idx_consent_records_consent_version_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_consent_records_consent_version_id ON chitragupta.consent_records USING btree (consent_version_id);


--
-- Name: idx_consent_records_feature; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_consent_records_feature ON chitragupta.consent_records USING btree (feature);


--
-- Name: idx_consent_records_user_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_consent_records_user_id ON chitragupta.consent_records USING btree (user_id);


--
-- Name: idx_csv_imports_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_csv_imports_workspace ON chitragupta.csv_imports USING btree (workspace_id);


--
-- Name: idx_customer_erasure_requests_token; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE UNIQUE INDEX idx_customer_erasure_requests_token ON chitragupta.customer_erasure_requests USING btree (verification_token_hash) WHERE (verification_token_hash IS NOT NULL);


--
-- Name: idx_customer_erasure_requests_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_customer_erasure_requests_workspace ON chitragupta.customer_erasure_requests USING btree (workspace_id, created_at DESC);


--
-- Name: idx_customer_erasure_rows_request; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_customer_erasure_rows_request ON chitragupta.customer_erasure_rows USING btree (request_id);


--
-- Name: idx_customer_erasure_rows_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_customer_erasure_rows_workspace ON chitragupta.customer_erasure_rows USING btree (workspace_id, anonymised_at DESC);


--
-- Name: idx_customer_ledger_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_customer_ledger_workspace ON chitragupta.customer_ledger USING btree (workspace_id);


--
-- Name: idx_customers_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_customers_workspace ON chitragupta.customers USING btree (workspace_id);


--
-- Name: idx_daily_sales_summary_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_daily_sales_summary_workspace ON chitragupta.daily_sales_summary USING btree (workspace_id);


--
-- Name: idx_deletion_requests_scheduled; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_deletion_requests_scheduled ON chitragupta.deletion_requests USING btree (scheduled_for) WHERE (status = 'pending'::chitragupta.deletion_request_status);


--
-- Name: idx_deletion_requests_status; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_deletion_requests_status ON chitragupta.deletion_requests USING btree (status);


--
-- Name: idx_deletion_requests_user_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_deletion_requests_user_id ON chitragupta.deletion_requests USING btree (user_id);


--
-- Name: idx_einvoices_transaction; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_einvoices_transaction ON chitragupta.einvoices USING btree (transaction_id);


--
-- Name: idx_einvoices_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_einvoices_workspace ON chitragupta.einvoices USING btree (workspace_id);


--
-- Name: idx_error_logs_created_at; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_error_logs_created_at ON chitragupta.error_logs USING btree (created_at DESC);


--
-- Name: idx_error_logs_environment; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_error_logs_environment ON chitragupta.error_logs USING btree (environment);


--
-- Name: idx_error_logs_name; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_error_logs_name ON chitragupta.error_logs USING btree (name);


--
-- Name: idx_error_logs_org_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_error_logs_org_id ON chitragupta.error_logs USING btree (org_id);


--
-- Name: idx_ewaybill_records_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_ewaybill_records_workspace ON chitragupta.ewaybill_records USING btree (workspace_id);


--
-- Name: idx_ewaybills_transaction; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_ewaybills_transaction ON chitragupta.ewaybills USING btree (transaction_id);


--
-- Name: idx_ewaybills_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_ewaybills_workspace ON chitragupta.ewaybills USING btree (workspace_id);


--
-- Name: idx_grievances_email; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_grievances_email ON chitragupta.grievances USING btree (email);


--
-- Name: idx_grievances_status; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_grievances_status ON chitragupta.grievances USING btree (status);


--
-- Name: idx_gst_records_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_gst_records_workspace ON chitragupta.gst_records USING btree (workspace_id);


--
-- Name: idx_hsn_sac_active; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_hsn_sac_active ON chitragupta.hsn_sac_codes USING btree (is_active) WHERE (is_active = true);


--
-- Name: idx_hsn_sac_code; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_hsn_sac_code ON chitragupta.hsn_sac_codes USING btree (code);


--
-- Name: idx_inventory_logs_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_inventory_logs_workspace ON chitragupta.inventory_logs USING btree (workspace_id);


--
-- Name: idx_invoice_audit_log_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_invoice_audit_log_workspace ON chitragupta.invoice_audit_log USING btree (workspace_id);


--
-- Name: idx_invoices_customer_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_invoices_customer_id ON chitragupta.invoices USING btree (workspace_id, customer_id) WHERE (customer_id IS NOT NULL);


--
-- Name: idx_invoices_number; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_invoices_number ON chitragupta.invoices USING btree (invoice_number);


--
-- Name: idx_invoices_status; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_invoices_status ON chitragupta.invoices USING btree (status);


--
-- Name: idx_parties_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_parties_workspace ON chitragupta.parties USING btree (workspace_id);


--
-- Name: idx_payment_logs_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payment_logs_workspace ON chitragupta.payment_logs USING btree (workspace_id);


--
-- Name: idx_payment_requests_created_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payment_requests_created_by ON chitragupta.payment_requests USING btree (created_by);


--
-- Name: idx_payment_requests_decided_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payment_requests_decided_by ON chitragupta.payment_requests USING btree (decided_by);


--
-- Name: idx_payment_requests_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payment_requests_workspace ON chitragupta.payment_requests USING btree (workspace_id);


--
-- Name: idx_payment_requests_workspace_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payment_requests_workspace_id ON chitragupta.payment_requests USING btree (workspace_id);


--
-- Name: idx_payouts_partner; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payouts_partner ON chitragupta.payouts USING btree (workspace_id, partner_id);


--
-- Name: idx_payouts_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payouts_workspace ON chitragupta.payouts USING btree (workspace_id);


--
-- Name: idx_pii_audit_log_user_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_pii_audit_log_user_id ON chitragupta.pii_audit_log USING btree (user_id);


--
-- Name: idx_pricing_tier_cycle; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE UNIQUE INDEX idx_pricing_tier_cycle ON chitragupta.subscription_pricing USING btree (tier, billing_cycle);


--
-- Name: idx_products_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_products_workspace ON chitragupta.products USING btree (workspace_id);


--
-- Name: idx_purchase_history_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_purchase_history_workspace ON chitragupta.purchase_history USING btree (workspace_id);


--
-- Name: idx_purchase_items_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_purchase_items_workspace ON chitragupta.purchase_items USING btree (workspace_id);


--
-- Name: idx_purchase_products_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_purchase_products_workspace ON chitragupta.purchase_products USING btree (workspace_id);


--
-- Name: idx_purchase_transactions_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_purchase_transactions_workspace ON chitragupta.purchase_transactions USING btree (workspace_id);


--
-- Name: idx_record_edits_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_record_edits_workspace ON chitragupta.record_edits USING btree (workspace_id);


--
-- Name: idx_recurring_transactions_created_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_recurring_transactions_created_by ON chitragupta.recurring_transactions USING btree (created_by);


--
-- Name: idx_recurring_transactions_partner_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_recurring_transactions_partner_id ON chitragupta.recurring_transactions USING btree (partner_id);


--
-- Name: idx_recurring_transactions_service_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_recurring_transactions_service_id ON chitragupta.recurring_transactions USING btree (service_id);


--
-- Name: idx_recurring_txns_next_occurrence; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_recurring_txns_next_occurrence ON chitragupta.recurring_transactions USING btree (next_occurrence) WHERE (is_active = true);


--
-- Name: idx_referrals_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_referrals_workspace ON chitragupta.referrals USING btree (workspace_id);


--
-- Name: idx_referrals_workspace_code; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE UNIQUE INDEX idx_referrals_workspace_code ON chitragupta.referrals USING btree (workspace_id, lower(code));


--
-- Name: idx_report_history_scheduled; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_report_history_scheduled ON chitragupta.report_history USING btree (scheduled_report_id);


--
-- Name: idx_report_history_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_report_history_workspace ON chitragupta.report_history USING btree (workspace_id);


--
-- Name: idx_sales_history_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_sales_history_workspace ON chitragupta.sales_history USING btree (workspace_id);


--
-- Name: idx_sales_items_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_sales_items_workspace ON chitragupta.sales_items USING btree (workspace_id);


--
-- Name: idx_sales_order_items_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_sales_order_items_workspace ON chitragupta.sales_order_items USING btree (workspace_id);


--
-- Name: idx_sales_transactions_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_sales_transactions_workspace ON chitragupta.sales_transactions USING btree (workspace_id);


--
-- Name: idx_scheduled_reports_active; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_scheduled_reports_active ON chitragupta.scheduled_reports USING btree (is_active) WHERE is_active;


--
-- Name: idx_scheduled_reports_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_scheduled_reports_workspace ON chitragupta.scheduled_reports USING btree (workspace_id);


--
-- Name: idx_service_gst_config_service_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_service_gst_config_service_id ON chitragupta.service_gst_config USING btree (service_id);


--
-- Name: idx_settlement_schedules_next_run; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_settlement_schedules_next_run ON chitragupta.settlement_schedules USING btree (next_run_at) WHERE (is_active = true);


--
-- Name: idx_stock_batches_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_stock_batches_workspace ON chitragupta.stock_batches USING btree (workspace_id);


--
-- Name: idx_stock_variants_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_stock_variants_workspace ON chitragupta.stock_variants USING btree (workspace_id);


--
-- Name: idx_stock_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_stock_workspace ON chitragupta.stock USING btree (workspace_id);


--
-- Name: idx_subscription_events_created_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_subscription_events_created_by ON chitragupta.subscription_events USING btree (created_by);


--
-- Name: idx_subscription_events_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_subscription_events_workspace ON chitragupta.subscription_events USING btree (workspace_id, created_at DESC);


--
-- Name: idx_sync_keys_expires_at; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_sync_keys_expires_at ON chitragupta.sync_keys USING btree (expires_at);


--
-- Name: idx_sync_keys_workspace_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_sync_keys_workspace_id ON chitragupta.sync_keys USING btree (workspace_id);


--
-- Name: idx_tds_records_workspace; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_tds_records_workspace ON chitragupta.tds_records USING btree (workspace_id);


--
-- Name: idx_tds_section; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_tds_section ON chitragupta.tds_tracking USING btree (section_code);


--
-- Name: idx_tds_tracking_transaction_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_tds_tracking_transaction_id ON chitragupta.tds_tracking USING btree (transaction_id);


--
-- Name: idx_transactions_created_at; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_created_at ON chitragupta.transactions USING btree (created_at DESC);


--
-- Name: idx_transactions_customer_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_customer_id ON chitragupta.transactions USING btree (workspace_id, customer_id) WHERE (customer_id IS NOT NULL);


--
-- Name: idx_transactions_date; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_date ON chitragupta.transactions USING btree (created_at DESC);


--
-- Name: idx_transactions_deleted_at; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_deleted_at ON chitragupta.transactions USING btree (deleted_at);


--
-- Name: idx_transactions_deleted_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_deleted_by ON chitragupta.transactions USING btree (deleted_by);


--
-- Name: idx_transactions_expense_borne_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_expense_borne_by ON chitragupta.transactions USING btree (expense_borne_by);


--
-- Name: idx_transactions_hsn; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_hsn ON chitragupta.transactions USING btree (hsn_sac_code);


--
-- Name: idx_transactions_service_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_service_id ON chitragupta.transactions USING btree (service_id);


--
-- Name: idx_transactions_type; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_type ON chitragupta.transactions USING btree (type);


--
-- Name: idx_txn_partner_type; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_txn_partner_type ON chitragupta.transactions USING btree (partner_id, type);


--
-- Name: idx_user_totp_secrets_user; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_user_totp_secrets_user ON chitragupta.user_totp_secrets USING btree (user_id);


--
-- Name: idx_users_auth_user_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_users_auth_user_id ON chitragupta.users USING btree (auth_user_id);


--
-- Name: idx_users_email; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_users_email ON chitragupta.users USING btree (email);


--
-- Name: idx_webhook_delivery_retry; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_webhook_delivery_retry ON chitragupta.webhook_deliveries USING btree (next_retry_at) WHERE ((success = false) AND (next_retry_at IS NOT NULL));


--
-- Name: idx_webhook_delivery_webhook; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_webhook_delivery_webhook ON chitragupta.webhook_deliveries USING btree (webhook_id);


--
-- Name: idx_webhook_retries_next_retry; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_webhook_retries_next_retry ON chitragupta.webhook_retries USING btree (next_retry_at) WHERE (status = 'pending'::text);


--
-- Name: idx_workspace_gst_credentials_workspace_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_workspace_gst_credentials_workspace_id ON chitragupta.workspace_gst_credentials USING btree (workspace_id);


--
-- Name: idx_workspace_members_gstin; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_workspace_members_gstin ON chitragupta.workspace_members USING btree (gstin);


--
-- Name: idx_workspace_members_user_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_workspace_members_user_id ON chitragupta.workspace_members USING btree (user_id);


--
-- Name: idx_workspacees_owner; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_workspacees_owner ON chitragupta.workspaces USING btree (owner_id);


--
-- Name: invoices_workspace_invoice_number_uniq; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE UNIQUE INDEX invoices_workspace_invoice_number_uniq ON chitragupta.invoices USING btree (workspace_id, invoice_number);


--
-- Name: INDEX invoices_workspace_invoice_number_uniq; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON INDEX chitragupta.invoices_workspace_invoice_number_uniq IS 'An invoice number is unique within a shop, not across the platform. Two shops may each have INV-001; the old global constraint stopped the second shop from saving a bill at all.';


--
-- Name: magic_links_email_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX magic_links_email_idx ON chitragupta.magic_links USING btree (email);


--
-- Name: magic_links_expires_at_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX magic_links_expires_at_idx ON chitragupta.magic_links USING btree (expires_at);


--
-- Name: magic_links_token_hash_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX magic_links_token_hash_idx ON chitragupta.magic_links USING btree (token_hash);


--
-- Name: otp_codes_email_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX otp_codes_email_idx ON chitragupta.otp_codes USING btree (email);


--
-- Name: otp_codes_expires_at_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX otp_codes_expires_at_idx ON chitragupta.otp_codes USING btree (expires_at);


--
-- Name: seller_config_singleton; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE UNIQUE INDEX seller_config_singleton ON chitragupta.seller_config USING btree ((true));


--
-- Name: sessions_expires_at_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX sessions_expires_at_idx ON chitragupta.sessions USING btree (expires_at);


--
-- Name: sessions_refresh_expires_at_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX sessions_refresh_expires_at_idx ON chitragupta.sessions USING btree (refresh_expires_at);


--
-- Name: sessions_refresh_token_hash_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE UNIQUE INDEX sessions_refresh_token_hash_idx ON chitragupta.sessions USING btree (refresh_token_hash) WHERE (refresh_token_hash IS NOT NULL);


--
-- Name: sessions_token_hash_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX sessions_token_hash_idx ON chitragupta.sessions USING btree (token_hash);


--
-- Name: sessions_user_id_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX sessions_user_id_idx ON chitragupta.sessions USING btree (user_id);


--
-- Name: stock_movements_workspace_stock_idx; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX stock_movements_workspace_stock_idx ON chitragupta.stock_movements USING btree (workspace_id, stock_id, created_at DESC);


--
-- Name: grievances trg_grievance_ref; Type: TRIGGER; Schema: chitragupta; Owner: -
--

CREATE TRIGGER trg_grievance_ref BEFORE INSERT ON chitragupta.grievances FOR EACH ROW WHEN ((new.reference_number IS NULL)) EXECUTE FUNCTION chitragupta.generate_grievance_ref();


--
-- Name: settlement_schedules trg_settlement_schedules_calc_next_run; Type: TRIGGER; Schema: chitragupta; Owner: -
--

CREATE TRIGGER trg_settlement_schedules_calc_next_run BEFORE INSERT OR UPDATE ON chitragupta.settlement_schedules FOR EACH ROW EXECUTE FUNCTION chitragupta.calculate_next_run();


--
-- Name: approval_requests approval_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.approval_requests
    ADD CONSTRAINT approval_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES chitragupta.users(id);


--
-- Name: approval_requests approval_requests_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.approval_requests
    ADD CONSTRAINT approval_requests_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES chitragupta.users(id);


--
-- Name: approval_requests approval_requests_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.approval_requests
    ADD CONSTRAINT approval_requests_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: audit_logs audit_logs_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.audit_logs
    ADD CONSTRAINT audit_logs_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: budget_alerts budget_alerts_budget_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.budget_alerts
    ADD CONSTRAINT budget_alerts_budget_id_fkey FOREIGN KEY (budget_id) REFERENCES chitragupta.budgets(id) ON DELETE CASCADE;


--
-- Name: budget_alerts budget_alerts_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.budget_alerts
    ADD CONSTRAINT budget_alerts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: budgets budgets_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.budgets
    ADD CONSTRAINT budgets_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: workspaces businesses_owner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspaces
    ADD CONSTRAINT businesses_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES chitragupta.users(id);


--
-- Name: city_rates city_rates_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.city_rates
    ADD CONSTRAINT city_rates_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: commission_entries commission_entries_partner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.commission_entries
    ADD CONSTRAINT commission_entries_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES chitragupta.workspace_members(id) ON DELETE CASCADE;


--
-- Name: commission_entries commission_entries_rule_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.commission_entries
    ADD CONSTRAINT commission_entries_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES chitragupta.commission_rules(id) ON DELETE SET NULL;


--
-- Name: commission_entries commission_entries_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.commission_entries
    ADD CONSTRAINT commission_entries_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: commission_rules commission_rules_partner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.commission_rules
    ADD CONSTRAINT commission_rules_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES chitragupta.workspace_members(id) ON DELETE CASCADE;


--
-- Name: commission_rules commission_rules_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.commission_rules
    ADD CONSTRAINT commission_rules_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: consent_records consent_records_consent_version_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.consent_records
    ADD CONSTRAINT consent_records_consent_version_id_fkey FOREIGN KEY (consent_version_id) REFERENCES chitragupta.consent_versions(id);


--
-- Name: csv_imports csv_imports_user_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.csv_imports
    ADD CONSTRAINT csv_imports_user_id_fkey FOREIGN KEY (user_id) REFERENCES chitragupta.users(id);


--
-- Name: csv_imports csv_imports_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.csv_imports
    ADD CONSTRAINT csv_imports_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: customer_erasure_requests customer_erasure_requests_verified_by_user_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customer_erasure_requests
    ADD CONSTRAINT customer_erasure_requests_verified_by_user_id_fkey FOREIGN KEY (verified_by_user_id) REFERENCES chitragupta.users(id) ON DELETE SET NULL;


--
-- Name: customer_erasure_requests customer_erasure_requests_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customer_erasure_requests
    ADD CONSTRAINT customer_erasure_requests_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: customer_erasure_rows customer_erasure_rows_request_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customer_erasure_rows
    ADD CONSTRAINT customer_erasure_rows_request_id_fkey FOREIGN KEY (request_id) REFERENCES chitragupta.customer_erasure_requests(id) ON DELETE CASCADE;


--
-- Name: customer_erasure_rows customer_erasure_rows_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customer_erasure_rows
    ADD CONSTRAINT customer_erasure_rows_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: customer_ledger customer_ledger_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customer_ledger
    ADD CONSTRAINT customer_ledger_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: customers customers_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.customers
    ADD CONSTRAINT customers_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: daily_sales_summary daily_sales_summary_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.daily_sales_summary
    ADD CONSTRAINT daily_sales_summary_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: einvoices einvoices_transaction_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.einvoices
    ADD CONSTRAINT einvoices_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES chitragupta.transactions(id);


--
-- Name: einvoices einvoices_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.einvoices
    ADD CONSTRAINT einvoices_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: ewaybill_records ewaybill_records_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.ewaybill_records
    ADD CONSTRAINT ewaybill_records_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: ewaybills ewaybills_transaction_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.ewaybills
    ADD CONSTRAINT ewaybills_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES chitragupta.transactions(id);


--
-- Name: ewaybills ewaybills_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.ewaybills
    ADD CONSTRAINT ewaybills_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: gst_records gst_records_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.gst_records
    ADD CONSTRAINT gst_records_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: inventory_logs inventory_logs_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.inventory_logs
    ADD CONSTRAINT inventory_logs_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: invoice_audit_log invoice_audit_log_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_audit_log
    ADD CONSTRAINT invoice_audit_log_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: invoice_sequences invoice_sequences_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_sequences
    ADD CONSTRAINT invoice_sequences_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_customer_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoices
    ADD CONSTRAINT invoices_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES chitragupta.parties(id) ON DELETE SET NULL;


--
-- Name: invoices invoices_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoices
    ADD CONSTRAINT invoices_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: workspace_members members_user_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_members
    ADD CONSTRAINT members_user_id_fkey FOREIGN KEY (user_id) REFERENCES chitragupta.users(id);


--
-- Name: parties parties_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.parties
    ADD CONSTRAINT parties_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: payment_logs payment_logs_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payment_logs
    ADD CONSTRAINT payment_logs_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: payment_requests payment_requests_created_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payment_requests
    ADD CONSTRAINT payment_requests_created_by_fkey FOREIGN KEY (created_by) REFERENCES chitragupta.users(id) ON DELETE SET NULL;


--
-- Name: payment_requests payment_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payment_requests
    ADD CONSTRAINT payment_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES chitragupta.users(id) ON DELETE SET NULL;


--
-- Name: payment_requests payment_requests_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payment_requests
    ADD CONSTRAINT payment_requests_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: payouts payouts_partner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payouts
    ADD CONSTRAINT payouts_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES chitragupta.workspace_members(id) ON DELETE CASCADE;


--
-- Name: payouts payouts_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payouts
    ADD CONSTRAINT payouts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: products products_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.products
    ADD CONSTRAINT products_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: purchase_history purchase_history_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.purchase_history
    ADD CONSTRAINT purchase_history_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: purchase_items purchase_items_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.purchase_items
    ADD CONSTRAINT purchase_items_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: purchase_products purchase_products_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.purchase_products
    ADD CONSTRAINT purchase_products_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: purchase_transactions purchase_transactions_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.purchase_transactions
    ADD CONSTRAINT purchase_transactions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: record_edits record_edits_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.record_edits
    ADD CONSTRAINT record_edits_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: recurring_transactions recurring_transactions_created_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_created_by_fkey FOREIGN KEY (created_by) REFERENCES chitragupta.users(id);


--
-- Name: recurring_transactions recurring_transactions_partner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES chitragupta.workspace_members(id);


--
-- Name: recurring_transactions recurring_transactions_service_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_service_id_fkey FOREIGN KEY (service_id) REFERENCES chitragupta.services(id);


--
-- Name: recurring_transactions recurring_transactions_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: referrals referrals_partner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.referrals
    ADD CONSTRAINT referrals_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES chitragupta.workspace_members(id) ON DELETE CASCADE;


--
-- Name: referrals referrals_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.referrals
    ADD CONSTRAINT referrals_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: report_history report_history_scheduled_report_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.report_history
    ADD CONSTRAINT report_history_scheduled_report_id_fkey FOREIGN KEY (scheduled_report_id) REFERENCES chitragupta.scheduled_reports(id);


--
-- Name: report_history report_history_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.report_history
    ADD CONSTRAINT report_history_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: retention_holds retention_holds_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.retention_holds
    ADD CONSTRAINT retention_holds_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: sales_history sales_history_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sales_history
    ADD CONSTRAINT sales_history_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: sales_items sales_items_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sales_items
    ADD CONSTRAINT sales_items_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: sales_order_items sales_order_items_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sales_order_items
    ADD CONSTRAINT sales_order_items_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: sales_transactions sales_transactions_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sales_transactions
    ADD CONSTRAINT sales_transactions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: scheduled_reports scheduled_reports_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.scheduled_reports
    ADD CONSTRAINT scheduled_reports_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: service_gst_config service_gst_config_service_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.service_gst_config
    ADD CONSTRAINT service_gst_config_service_id_fkey FOREIGN KEY (service_id) REFERENCES chitragupta.services(id) ON DELETE CASCADE;


--
-- Name: service_gst_config service_gst_config_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.service_gst_config
    ADD CONSTRAINT service_gst_config_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: services services_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.services
    ADD CONSTRAINT services_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: sessions sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES chitragupta.users(id) ON DELETE CASCADE;


--
-- Name: settlement_schedules settlement_schedules_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.settlement_schedules
    ADD CONSTRAINT settlement_schedules_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: stock_batches stock_batches_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock_batches
    ADD CONSTRAINT stock_batches_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: stock_movements stock_movements_invoice_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock_movements
    ADD CONSTRAINT stock_movements_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES chitragupta.invoices(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_stock_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock_movements
    ADD CONSTRAINT stock_movements_stock_id_fkey FOREIGN KEY (stock_id) REFERENCES chitragupta.stock(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_transaction_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock_movements
    ADD CONSTRAINT stock_movements_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES chitragupta.transactions(id) ON DELETE SET NULL;


--
-- Name: stock_movements stock_movements_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock_movements
    ADD CONSTRAINT stock_movements_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: stock_variants stock_variants_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock_variants
    ADD CONSTRAINT stock_variants_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: stock stock_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.stock
    ADD CONSTRAINT stock_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: subscription_events subscription_events_created_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.subscription_events
    ADD CONSTRAINT subscription_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES chitragupta.users(id);


--
-- Name: subscription_events subscription_events_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.subscription_events
    ADD CONSTRAINT subscription_events_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: sync_keys sync_keys_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.sync_keys
    ADD CONSTRAINT sync_keys_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: tds_records tds_records_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.tds_records
    ADD CONSTRAINT tds_records_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: tds_tracking tds_tracking_transaction_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.tds_tracking
    ADD CONSTRAINT tds_tracking_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES chitragupta.transactions(id) ON DELETE SET NULL;


--
-- Name: tds_tracking tds_tracking_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.tds_tracking
    ADD CONSTRAINT tds_tracking_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: transactions transactions_customer_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES chitragupta.parties(id) ON DELETE SET NULL;


--
-- Name: transactions transactions_deleted_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES chitragupta.users(id);


--
-- Name: transactions transactions_expense_borne_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_expense_borne_by_fkey FOREIGN KEY (expense_borne_by) REFERENCES chitragupta.workspace_members(id);


--
-- Name: transactions transactions_partner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES chitragupta.workspace_members(id);


--
-- Name: transactions transactions_service_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_service_id_fkey FOREIGN KEY (service_id) REFERENCES chitragupta.services(id);


--
-- Name: transactions transactions_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: user_credentials user_credentials_user_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.user_credentials
    ADD CONSTRAINT user_credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES chitragupta.users(id) ON DELETE CASCADE;


--
-- Name: user_totp_secrets user_totp_secrets_user_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.user_totp_secrets
    ADD CONSTRAINT user_totp_secrets_user_id_fkey FOREIGN KEY (user_id) REFERENCES chitragupta.users(id) ON DELETE CASCADE;


--
-- Name: webhook_deliveries webhook_deliveries_webhook_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.webhook_deliveries
    ADD CONSTRAINT webhook_deliveries_webhook_id_fkey FOREIGN KEY (webhook_id) REFERENCES chitragupta.webhook_endpoints(id) ON DELETE CASCADE;


--
-- Name: webhook_endpoints webhook_endpoints_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.webhook_endpoints
    ADD CONSTRAINT webhook_endpoints_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: webhook_retries webhook_retries_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.webhook_retries
    ADD CONSTRAINT webhook_retries_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: workspace_gst_config workspace_gst_config_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_gst_config
    ADD CONSTRAINT workspace_gst_config_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: workspace_gst_credentials workspace_gst_credentials_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_gst_credentials
    ADD CONSTRAINT workspace_gst_credentials_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: workspace_invites workspace_invites_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_invites
    ADD CONSTRAINT workspace_invites_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE;


--
-- Name: workspace_members workspace_members_workspace_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES chitragupta.workspaces(id);


--
-- Name: plan_limits Anyone can read plan_limits; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Anyone can read plan_limits" ON chitragupta.plan_limits FOR SELECT TO anon, authenticated USING (true);


--
-- Name: hsn_sac_codes Anyone can view active HSN/SAC codes; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Anyone can view active HSN/SAC codes" ON chitragupta.hsn_sac_codes FOR SELECT USING ((is_active = true));


--
-- Name: subscription_pricing Anyone can view subscription pricing; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Anyone can view subscription pricing" ON chitragupta.subscription_pricing FOR SELECT USING (true);


--
-- Name: service_gst_config Block all access to service_gst_config; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block all access to service_gst_config" ON chitragupta.service_gst_config USING (false);


--
-- Name: services Block all access to services; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block all access to services" ON chitragupta.services USING (false);


--
-- Name: tds_tracking Block all access to tds_tracking; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block all access to tds_tracking" ON chitragupta.tds_tracking USING (false);


--
-- Name: workspaces Block all access to workspaces; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block all access to workspaces" ON chitragupta.workspaces USING (false);


--
-- Name: commission_entries Block direct access to commission entries; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block direct access to commission entries" ON chitragupta.commission_entries TO anon, authenticated USING (false) WITH CHECK (false);


--
-- Name: commission_rules Block direct access to commission rules; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block direct access to commission rules" ON chitragupta.commission_rules TO anon, authenticated USING (false) WITH CHECK (false);


--
-- Name: payouts Block direct access to payouts; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block direct access to payouts" ON chitragupta.payouts TO anon, authenticated USING (false) WITH CHECK (false);


--
-- Name: referrals Block direct access to referrals; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block direct access to referrals" ON chitragupta.referrals TO anon, authenticated USING (false) WITH CHECK (false);


--
-- Name: seller_config Seller config is readable; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Seller config is readable" ON chitragupta.seller_config FOR SELECT TO authenticated, service_role USING (true);


--
-- Name: error_logs Service role can insert error_logs; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Service role can insert error_logs" ON chitragupta.error_logs FOR INSERT TO service_role WITH CHECK (true);


--
-- Name: plan_limits Service role can manage plan_limits; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Service role can manage plan_limits" ON chitragupta.plan_limits TO service_role USING (true);


--
-- Name: subscription_events Service role can manage subscription_events; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Service role can manage subscription_events" ON chitragupta.subscription_events TO service_role USING (true);


--
-- Name: error_logs Service role can select error_logs; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Service role can select error_logs" ON chitragupta.error_logs FOR SELECT TO service_role USING (true);


--
-- Name: approval_requests; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.approval_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: budget_alerts; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.budget_alerts ENABLE ROW LEVEL SECURITY;

--
-- Name: budgets; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.budgets ENABLE ROW LEVEL SECURITY;

--
-- Name: city_rates; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.city_rates ENABLE ROW LEVEL SECURITY;

--
-- Name: commission_entries; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.commission_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: commission_rules; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.commission_rules ENABLE ROW LEVEL SECURITY;

--
-- Name: consent_records; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.consent_records ENABLE ROW LEVEL SECURITY;

--
-- Name: consent_versions; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.consent_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: csv_imports; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.csv_imports ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_erasure_requests; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.customer_erasure_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_erasure_rows; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.customer_erasure_rows ENABLE ROW LEVEL SECURITY;

--
-- Name: customer_ledger; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.customer_ledger ENABLE ROW LEVEL SECURITY;

--
-- Name: customers; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.customers ENABLE ROW LEVEL SECURITY;

--
-- Name: daily_sales_summary; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.daily_sales_summary ENABLE ROW LEVEL SECURITY;

--
-- Name: deletion_requests; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.deletion_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: einvoices; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.einvoices ENABLE ROW LEVEL SECURITY;

--
-- Name: error_logs; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.error_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: ewaybill_records; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.ewaybill_records ENABLE ROW LEVEL SECURITY;

--
-- Name: ewaybills; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.ewaybills ENABLE ROW LEVEL SECURITY;

--
-- Name: grievances; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.grievances ENABLE ROW LEVEL SECURITY;

--
-- Name: gst_records; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.gst_records ENABLE ROW LEVEL SECURITY;

--
-- Name: hsn_sac_codes; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.hsn_sac_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: inventory_logs; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.inventory_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: invoice_audit_log; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.invoice_audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: invoice_sequences; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.invoice_sequences ENABLE ROW LEVEL SECURITY;

--
-- Name: invoices; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: magic_links; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.magic_links ENABLE ROW LEVEL SECURITY;

--
-- Name: otp_codes; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.otp_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: parties; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.parties ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_logs; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.payment_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_requests; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.payment_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: payouts; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.payouts ENABLE ROW LEVEL SECURITY;

--
-- Name: pii_audit_log; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.pii_audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: plan_limits; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.plan_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: products; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.products ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_history; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.purchase_history ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_items; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.purchase_items ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_products; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.purchase_products ENABLE ROW LEVEL SECURITY;

--
-- Name: purchase_transactions; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.purchase_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: record_edits; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.record_edits ENABLE ROW LEVEL SECURITY;

--
-- Name: recurring_transactions; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.recurring_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: referrals; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.referrals ENABLE ROW LEVEL SECURITY;

--
-- Name: report_history; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.report_history ENABLE ROW LEVEL SECURITY;

--
-- Name: retention_holds; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.retention_holds ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_history; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.sales_history ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_items; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.sales_items ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_order_items; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.sales_order_items ENABLE ROW LEVEL SECURITY;

--
-- Name: sales_transactions; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.sales_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: scheduled_reports; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.scheduled_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: seller_config; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.seller_config ENABLE ROW LEVEL SECURITY;

--
-- Name: service_gst_config; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.service_gst_config ENABLE ROW LEVEL SECURITY;

--
-- Name: services; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.services ENABLE ROW LEVEL SECURITY;

--
-- Name: sessions; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: settlement_schedules; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.settlement_schedules ENABLE ROW LEVEL SECURITY;

--
-- Name: stock; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.stock ENABLE ROW LEVEL SECURITY;

--
-- Name: stock_batches; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.stock_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: stock_movements; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.stock_movements ENABLE ROW LEVEL SECURITY;

--
-- Name: stock_variants; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.stock_variants ENABLE ROW LEVEL SECURITY;

--
-- Name: subscription_events; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.subscription_events ENABLE ROW LEVEL SECURITY;

--
-- Name: subscription_pricing; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.subscription_pricing ENABLE ROW LEVEL SECURITY;

--
-- Name: sync_keys; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.sync_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: tds_records; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.tds_records ENABLE ROW LEVEL SECURITY;

--
-- Name: tds_tracking; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.tds_tracking ENABLE ROW LEVEL SECURITY;

--
-- Name: transactions; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: user_credentials; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.user_credentials ENABLE ROW LEVEL SECURITY;

--
-- Name: user_totp_secrets; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.user_totp_secrets ENABLE ROW LEVEL SECURITY;

--
-- Name: users; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.users ENABLE ROW LEVEL SECURITY;

--
-- Name: webhook_deliveries; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.webhook_deliveries ENABLE ROW LEVEL SECURITY;

--
-- Name: webhook_endpoints; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.webhook_endpoints ENABLE ROW LEVEL SECURITY;

--
-- Name: webhook_retries; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.webhook_retries ENABLE ROW LEVEL SECURITY;

--
-- Name: wipe_guard; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.wipe_guard ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_gst_config; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.workspace_gst_config ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_gst_credentials; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.workspace_gst_credentials ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_invites; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.workspace_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: workspace_members; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.workspace_members ENABLE ROW LEVEL SECURITY;

--
-- Name: workspaces; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.workspaces ENABLE ROW LEVEL SECURITY;

--
-- Name: SCHEMA chitragupta; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA chitragupta TO anon;
GRANT USAGE ON SCHEMA chitragupta TO authenticated;
GRANT USAGE ON SCHEMA chitragupta TO service_role;


--
-- Name: FUNCTION apply_stock_movements(p_workspace_id uuid, p_movements jsonb); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.apply_stock_movements(p_workspace_id uuid, p_movements jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.apply_stock_movements(p_workspace_id uuid, p_movements jsonb) TO service_role;


--
-- Name: FUNCTION calculate_next_run(); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.calculate_next_run() FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.calculate_next_run() TO service_role;


--
-- Name: FUNCTION calculate_ownership_percentage(p_workspace_id uuid); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.calculate_ownership_percentage(p_workspace_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.calculate_ownership_percentage(p_workspace_id uuid) TO service_role;


--
-- Name: FUNCTION customer_erasure_candidates(p_identifiers jsonb, p_workspace_id uuid); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.customer_erasure_candidates(p_identifiers jsonb, p_workspace_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.customer_erasure_candidates(p_identifiers jsonb, p_workspace_id uuid) TO service_role;


--
-- Name: FUNCTION customer_erasure_customer_ids(p_workspace_id uuid, p_names text[], p_phones text[], p_emails text[], p_gstins text[], p_pans text[]); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.customer_erasure_customer_ids(p_workspace_id uuid, p_names text[], p_phones text[], p_emails text[], p_gstins text[], p_pans text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.customer_erasure_customer_ids(p_workspace_id uuid, p_names text[], p_phones text[], p_emails text[], p_gstins text[], p_pans text[]) TO service_role;


--
-- Name: FUNCTION customer_erasure_scrub(p_text text, p_words text[], p_tombstone text, p_json boolean); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.customer_erasure_scrub(p_text text, p_words text[], p_tombstone text, p_json boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.customer_erasure_scrub(p_text text, p_words text[], p_tombstone text, p_json boolean) TO service_role;


--
-- Name: FUNCTION generate_grievance_ref(); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.generate_grievance_ref() FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.generate_grievance_ref() TO service_role;


--
-- Name: FUNCTION next_invoice_number(p_workspace_id uuid, p_prefix text); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.next_invoice_number(p_workspace_id uuid, p_prefix text) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.next_invoice_number(p_workspace_id uuid, p_prefix text) TO service_role;


--
-- Name: FUNCTION next_seller_invoice_number(); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.next_seller_invoice_number() FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.next_seller_invoice_number() TO service_role;


--
-- Name: FUNCTION process_customer_erasure(p_request_id uuid, p_token_hash text); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.process_customer_erasure(p_request_id uuid, p_token_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.process_customer_erasure(p_request_id uuid, p_token_hash text) TO service_role;


--
-- Name: FUNCTION process_deletion_request(p_request_id uuid); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.process_deletion_request(p_request_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.process_deletion_request(p_request_id uuid) TO service_role;


--
-- Name: FUNCTION purge_expired_retentions(); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.purge_expired_retentions() FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.purge_expired_retentions() TO service_role;


--
-- Name: FUNCTION trigger_ownership_update(); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.trigger_ownership_update() FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.trigger_ownership_update() TO service_role;


--
-- Name: TABLE approval_requests; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.approval_requests TO service_role;


--
-- Name: TABLE audit_logs; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.audit_logs TO service_role;


--
-- Name: TABLE budget_alerts; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.budget_alerts TO service_role;


--
-- Name: TABLE budgets; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.budgets TO service_role;


--
-- Name: TABLE city_rates; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.city_rates TO service_role;


--
-- Name: TABLE commission_entries; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.commission_entries TO service_role;


--
-- Name: TABLE commission_rules; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.commission_rules TO service_role;


--
-- Name: TABLE consent_records; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.consent_records TO service_role;


--
-- Name: TABLE consent_versions; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.consent_versions TO service_role;


--
-- Name: TABLE csv_imports; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.csv_imports TO service_role;


--
-- Name: TABLE customer_erasure_requests; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.customer_erasure_requests TO service_role;


--
-- Name: TABLE customer_erasure_rows; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.customer_erasure_rows TO service_role;


--
-- Name: TABLE customer_ledger; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.customer_ledger TO service_role;


--
-- Name: TABLE customers; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.customers TO service_role;


--
-- Name: TABLE daily_sales_summary; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.daily_sales_summary TO service_role;


--
-- Name: TABLE deletion_requests; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.deletion_requests TO service_role;


--
-- Name: TABLE einvoices; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.einvoices TO service_role;


--
-- Name: TABLE error_logs; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.error_logs TO service_role;


--
-- Name: TABLE ewaybill_records; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.ewaybill_records TO service_role;


--
-- Name: TABLE ewaybills; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.ewaybills TO service_role;


--
-- Name: TABLE grievances; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.grievances TO service_role;


--
-- Name: TABLE gst_records; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.gst_records TO service_role;


--
-- Name: TABLE hsn_sac_codes; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.hsn_sac_codes TO service_role;
GRANT SELECT ON TABLE chitragupta.hsn_sac_codes TO anon;


--
-- Name: TABLE inventory_logs; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.inventory_logs TO service_role;


--
-- Name: TABLE invoice_audit_log; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.invoice_audit_log TO service_role;


--
-- Name: TABLE invoice_sequences; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.invoice_sequences TO service_role;


--
-- Name: TABLE invoices; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.invoices TO service_role;


--
-- Name: TABLE magic_links; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.magic_links TO service_role;


--
-- Name: TABLE otp_codes; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.otp_codes TO service_role;


--
-- Name: TABLE parties; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.parties TO service_role;


--
-- Name: TABLE payment_logs; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.payment_logs TO service_role;


--
-- Name: TABLE payment_requests; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.payment_requests TO service_role;


--
-- Name: TABLE payouts; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.payouts TO service_role;


--
-- Name: TABLE pii_audit_log; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.pii_audit_log TO service_role;


--
-- Name: TABLE plan_limits; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.plan_limits TO service_role;
GRANT SELECT ON TABLE chitragupta.plan_limits TO anon;


--
-- Name: TABLE products; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.products TO service_role;


--
-- Name: TABLE purchase_history; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.purchase_history TO service_role;


--
-- Name: TABLE purchase_items; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.purchase_items TO service_role;


--
-- Name: TABLE purchase_products; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.purchase_products TO service_role;


--
-- Name: TABLE purchase_transactions; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.purchase_transactions TO service_role;


--
-- Name: TABLE record_edits; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.record_edits TO service_role;


--
-- Name: TABLE recurring_transactions; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.recurring_transactions TO service_role;


--
-- Name: TABLE referrals; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.referrals TO service_role;


--
-- Name: TABLE report_history; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.report_history TO service_role;


--
-- Name: TABLE retention_holds; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.retention_holds TO service_role;


--
-- Name: TABLE sales_history; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.sales_history TO service_role;


--
-- Name: TABLE sales_items; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.sales_items TO service_role;


--
-- Name: TABLE sales_order_items; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.sales_order_items TO service_role;


--
-- Name: TABLE sales_transactions; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.sales_transactions TO service_role;


--
-- Name: TABLE scheduled_reports; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.scheduled_reports TO service_role;


--
-- Name: TABLE seller_config; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.seller_config TO service_role;


--
-- Name: SEQUENCE seller_invoice_seq; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON SEQUENCE chitragupta.seller_invoice_seq TO service_role;


--
-- Name: TABLE service_gst_config; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.service_gst_config TO service_role;


--
-- Name: TABLE services; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.services TO service_role;


--
-- Name: TABLE sessions; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.sessions TO service_role;


--
-- Name: TABLE settlement_schedules; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.settlement_schedules TO service_role;


--
-- Name: TABLE stock; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.stock TO service_role;


--
-- Name: TABLE stock_batches; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.stock_batches TO service_role;


--
-- Name: TABLE stock_movements; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.stock_movements TO service_role;


--
-- Name: TABLE stock_variants; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.stock_variants TO service_role;


--
-- Name: TABLE subscription_events; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.subscription_events TO service_role;


--
-- Name: TABLE subscription_pricing; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.subscription_pricing TO service_role;
GRANT SELECT ON TABLE chitragupta.subscription_pricing TO anon;


--
-- Name: TABLE sync_keys; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.sync_keys TO service_role;
GRANT ALL ON TABLE chitragupta.sync_keys TO admin;


--
-- Name: TABLE tds_records; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.tds_records TO service_role;


--
-- Name: TABLE tds_tracking; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.tds_tracking TO service_role;


--
-- Name: TABLE transactions; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.transactions TO service_role;


--
-- Name: TABLE user_credentials; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.user_credentials TO service_role;


--
-- Name: TABLE user_totp_secrets; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.user_totp_secrets TO service_role;


--
-- Name: TABLE users; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.users TO service_role;


--
-- Name: TABLE webhook_deliveries; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.webhook_deliveries TO service_role;


--
-- Name: TABLE webhook_endpoints; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.webhook_endpoints TO service_role;


--
-- Name: TABLE webhook_retries; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.webhook_retries TO service_role;


--
-- Name: TABLE wipe_guard; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.wipe_guard TO service_role;


--
-- Name: TABLE workspace_gst_config; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.workspace_gst_config TO service_role;


--
-- Name: TABLE workspace_gst_credentials; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.workspace_gst_credentials TO service_role;
GRANT ALL ON TABLE chitragupta.workspace_gst_credentials TO admin;


--
-- Name: TABLE workspace_invites; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.workspace_invites TO service_role;


--
-- Name: TABLE workspace_members; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.workspace_members TO service_role;


--
-- Name: TABLE workspaces; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.workspaces TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: chitragupta; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: chitragupta; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: chitragupta; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta GRANT ALL ON FUNCTIONS TO admin;
ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: chitragupta; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: chitragupta; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta GRANT ALL ON TABLES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: chitragupta; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA chitragupta GRANT ALL ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--



-- ============================================================================
-- Configuration and reference data. Not tenant data.
-- ============================================================================

--
-- PostgreSQL database dump
--


-- Dumped from database version 16.16 (Ubuntu 16.16-1.pgdg24.04+1)
-- Dumped by pg_dump version 16.16 (Ubuntu 16.16-1.pgdg24.04+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: consent_versions; Type: TABLE DATA; Schema: chitragupta; Owner: -
--

INSERT INTO chitragupta.consent_versions VALUES ('3c43eef5-92c2-4c5a-aacb-a912fff1a80d', 1, 'DPDP Consent v1 (June 2026)', 'Granular consent per feature as required by DPDP Act 2023. You can withdraw consent for any feature at any time from Settings.', '2026-06-19 03:50:48.945185+00', '2026-06-19 03:50:48.945185+00', NULL, '2026-06-19 03:50:48.945185+00');


--
-- Data for Name: hsn_sac_codes; Type: TABLE DATA; Schema: chitragupta; Owner: -
--



--
-- Data for Name: plan_limits; Type: TABLE DATA; Schema: chitragupta; Owner: -
--

INSERT INTO chitragupta.plan_limits VALUES ('FREE', 25, 2, 1, NULL, '{"reports": true, "support": "community", "api_access": true, "csv_import": true, "gst_compliance": true}', 'Trial plan — 14 days, 25 records a day, 2 members', '2026-05-17 02:55:13.825173+00');
INSERT INTO chitragupta.plan_limits VALUES ('PAID', -1, -1, -1, NULL, '{"reports": true, "api_access": true, "csv_import": true, "white_label": true, "gst_compliance": true, "tds_compliance": true, "priority_support": true}', 'Paid plan — unlimited transactions, members and organizations', '2026-10-05 04:27:09.463266+00');


--
-- Data for Name: seller_config; Type: TABLE DATA; Schema: chitragupta; Owner: -
--

INSERT INTO chitragupta.seller_config VALUES ('d5567808-801a-4d10-ba05-a5a7c3701c5a', 'Vayalabs', NULL, '21', 'none', '998314', 'VAY', 'Odisha, India', NULL, '2026-11-29 08:23:52.951426+00', '2026-11-29 08:23:52.951426+00');


--
-- Data for Name: subscription_pricing; Type: TABLE DATA; Schema: chitragupta; Owner: -
--

INSERT INTO chitragupta.subscription_pricing VALUES ('31d93f19-681a-48ef-873c-e5bbc730df26', 'FREE', 'annual', 0.00, 'INR', '{"Up to 100 transactions","Up to 5 members","Basic reports","Email support"}', '2026-05-17 04:01:20.322718+00');
INSERT INTO chitragupta.subscription_pricing VALUES ('43bc67c3-f2c8-4f25-9e31-711a97c3c822', 'FREE', 'monthly', 0.00, 'INR', '{"Up to 100 transactions","Up to 5 members","Basic reports","Email support"}', '2026-05-17 04:01:20.322718+00');
INSERT INTO chitragupta.subscription_pricing VALUES ('eb9126b1-1ca0-4fc0-81f9-b3e47a7c91f7', 'PAID', 'annual', 9999.00, 'INR', '{"Unlimited transactions","Unlimited members","GST compliance","TDS compliance","CSV import",Reports,"API access","Priority support","2 months free"}', '2026-10-05 04:27:09.461552+00');
INSERT INTO chitragupta.subscription_pricing VALUES ('958d72be-72ae-417f-8701-066dd3dca9a2', 'PAID', 'monthly', 999.00, 'INR', '{"Unlimited transactions","Unlimited members","GST compliance","TDS compliance","CSV import",Reports,"API access","Priority support"}', '2026-10-05 04:27:09.461552+00');


--
-- PostgreSQL database dump complete
--



NOTIFY pgrst, 'reload schema';
