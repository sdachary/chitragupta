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

CREATE FUNCTION chitragupta.calculate_ownership_percentage(p_business_id uuid) RETURNS TABLE(member_id uuid, calculated_percentage numeric)
    LANGUAGE plpgsql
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
    FROM business_members bm
    LEFT JOIN transactions t ON t.partner_id = bm.id
    WHERE bm.business_id = p_business_id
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
        THEN ROUND(100.0 / (SELECT COUNT(*) FROM business_members WHERE business_id = p_business_id), 2)
      ELSE 0
    END
  FROM member_nets mn
  CROSS JOIN totals t;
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

CREATE FUNCTION chitragupta.next_invoice_number(p_org_id uuid, p_prefix text DEFAULT 'BPR'::text) RETURNS text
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

    INSERT INTO invoice_sequences (organization_id, financial_year, last_sequence)
    VALUES (p_org_id, v_fy, 1)
    ON CONFLICT (organization_id, financial_year)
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
-- Name: trigger_ownership_update(); Type: FUNCTION; Schema: chitragupta; Owner: -
--

CREATE FUNCTION chitragupta.trigger_ownership_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM calculate_ownership_percentage(NEW.business_id);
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
    organization_id uuid,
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
    CONSTRAINT approval_requests_action_type_check CHECK ((action_type = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text]))),
    CONSTRAINT approval_requests_entity_type_check CHECK ((entity_type = ANY (ARRAY['transaction'::text, 'budget'::text, 'service'::text, 'partner_invite'::text, 'settlement'::text]))),
    CONSTRAINT approval_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


--
-- Name: audit_logs; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    user_id uuid,
    action text NOT NULL,
    entity_type text NOT NULL,
    entity_id uuid,
    old_values jsonb,
    new_values jsonb,
    ip_address text,
    user_agent text,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT audit_logs_action_check CHECK ((action = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text, 'login'::text, 'logout'::text, 'switch_org'::text, 'invite'::text]))),
    CONSTRAINT audit_logs_entity_type_check CHECK ((entity_type = ANY (ARRAY['organization'::text, 'transaction'::text, 'member'::text, 'service'::text, 'invoice'::text, 'budget'::text, 'user'::text])))
);


--
-- Name: budget_alerts; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.budget_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    budget_id uuid,
    threshold integer,
    current_spent numeric(12,2),
    triggered_at timestamp with time zone DEFAULT now(),
    is_read boolean DEFAULT false,
    is_dismissed boolean DEFAULT false,
    current_spent_paise bigint
);


--
-- Name: budgets; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.budgets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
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
    CONSTRAINT budgets_budget_type_check CHECK ((budget_type = ANY (ARRAY['monthly'::text, 'quarterly'::text, 'yearly'::text, 'custom'::text]))),
    CONSTRAINT budgets_category_check CHECK ((category = ANY (ARRAY['expense'::text, 'income'::text, 'investment'::text]))),
    CONSTRAINT check_limit_paise_positive CHECK ((limit_amount_paise > 0))
);


--
-- Name: business_members; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.business_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    business_id uuid,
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
    gstin text
);


--
-- Name: businesses; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.businesses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    type text DEFAULT 'partnership'::text,
    owner_id uuid,
    organization_id uuid,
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
    CONSTRAINT businesses_subscription_status_check CHECK ((subscription_status = ANY (ARRAY['active'::text, 'past_due'::text, 'canceled'::text, 'paused'::text])))
);


--
-- Name: COLUMN businesses.trial_end; Type: COMMENT; Schema: chitragupta; Owner: -
--

COMMENT ON COLUMN chitragupta.businesses.trial_end IS 'End of the free trial. NULL means no trial window (paid tiers). The trial ends at this instant OR at plan_limits.max_transactions for the FREE tier, whichever comes first. Set by the admin subscription handler when a paid tier is applied.';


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
-- Name: invoice_audit_log; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.invoice_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    invoice_number text NOT NULL,
    action text NOT NULL,
    old_values jsonb,
    new_values jsonb,
    performed_by uuid,
    ip_address text,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT invoice_audit_log_action_check CHECK ((action = ANY (ARRAY['created'::text, 'sent'::text, 'paid'::text, 'cancelled'::text, 'amended'::text, 'downloaded'::text])))
);


--
-- Name: invoice_sequences; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.invoice_sequences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    financial_year text NOT NULL,
    last_sequence integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: invoices; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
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
    CONSTRAINT invoices_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'paid'::text, 'overdue'::text])))
);


--
-- Name: organization_gst_config; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.organization_gst_config (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    gstin text,
    business_name text,
    address text,
    state_code text,
    default_hsn_sac text,
    default_gst_rate numeric(5,2) DEFAULT 18,
    invoice_prefix text DEFAULT 'BPR'::text,
    is_registered boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: organization_invites; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.organization_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid,
    organization_id uuid,
    code text NOT NULL,
    email text,
    role text DEFAULT 'MEMBER'::text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    used_at timestamp with time zone
);


--
-- Name: organizations; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.organizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    subscription_tier text DEFAULT 'free'::text,
    plan_limit_transactions integer DEFAULT 100,
    plan_limit_members integer DEFAULT 5,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT organizations_subscription_tier_check CHECK ((subscription_tier = ANY (ARRAY['free'::text, 'starter'::text, 'pro'::text, 'enterprise'::text])))
);


--
-- Name: payment_requests; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.payment_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid NOT NULL,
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
-- Name: recurring_transactions; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.recurring_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    business_id uuid,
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
    CONSTRAINT recurring_transactions_day_of_month_check CHECK (((day_of_month >= 1) AND (day_of_month <= 31))),
    CONSTRAINT recurring_transactions_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6))),
    CONSTRAINT recurring_transactions_frequency_check CHECK ((frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text, 'yearly'::text]))),
    CONSTRAINT recurring_transactions_type_check CHECK ((type = ANY (ARRAY['income'::text, 'expense'::text, 'investment'::text, 'withdrawal'::text])))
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
    organization_id uuid,
    service_id uuid,
    hsn_code text,
    tax_rate numeric(5,2) DEFAULT 18,
    created_at timestamp with time zone DEFAULT now(),
    tax_rate_paise bigint
);


--
-- Name: services; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.services (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    business_id uuid,
    name text NOT NULL,
    price_per_unit numeric(12,2) DEFAULT 0,
    unit text DEFAULT 'unit'::text,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: settlement_schedules; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.settlement_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    frequency text NOT NULL,
    day_of_week integer,
    day_of_month integer,
    run_time time without time zone DEFAULT '23:59:00'::time without time zone NOT NULL,
    next_run_at timestamp with time zone,
    last_run_at timestamp with time zone,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT settlement_schedules_day_of_month_check CHECK (((day_of_month >= 1) AND (day_of_month <= 31))),
    CONSTRAINT settlement_schedules_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6))),
    CONSTRAINT settlement_schedules_frequency_check CHECK ((frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text, 'quarterly'::text])))
);


--
-- Name: subscription_events; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.subscription_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id uuid,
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
-- Name: tds_tracking; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.tds_tracking (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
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
    CONSTRAINT tds_tracking_section_code_check CHECK ((section_code = ANY (ARRAY['194J'::text, '194H'::text, '194C'::text, '194I'::text, '194DA'::text, 'other'::text])))
);


--
-- Name: transactions; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
    business_id uuid,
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
    organization_id uuid,
    role text DEFAULT 'member'::text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    auth_user_id text,
    date_of_birth date,
    is_admin boolean DEFAULT false NOT NULL,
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
    organization_id uuid,
    url text NOT NULL,
    events text[] DEFAULT '{}'::text[] NOT NULL,
    secret text,
    is_active boolean DEFAULT true,
    last_triggered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: webhook_retries; Type: TABLE; Schema: chitragupta; Owner: -
--

CREATE TABLE chitragupta.webhook_retries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    organization_id uuid,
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
-- Name: businesses businesses_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.businesses
    ADD CONSTRAINT businesses_pkey PRIMARY KEY (id);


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
-- Name: deletion_requests deletion_requests_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.deletion_requests
    ADD CONSTRAINT deletion_requests_pkey PRIMARY KEY (id);


--
-- Name: error_logs error_logs_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.error_logs
    ADD CONSTRAINT error_logs_pkey PRIMARY KEY (id);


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
-- Name: invoice_audit_log invoice_audit_log_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_audit_log
    ADD CONSTRAINT invoice_audit_log_pkey PRIMARY KEY (id);


--
-- Name: invoice_sequences invoice_sequences_organization_id_financial_year_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_sequences
    ADD CONSTRAINT invoice_sequences_organization_id_financial_year_key UNIQUE (organization_id, financial_year);


--
-- Name: invoice_sequences invoice_sequences_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_sequences
    ADD CONSTRAINT invoice_sequences_pkey PRIMARY KEY (id);


--
-- Name: invoices invoices_invoice_number_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoices
    ADD CONSTRAINT invoices_invoice_number_key UNIQUE (invoice_number);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: business_members members_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.business_members
    ADD CONSTRAINT members_pkey PRIMARY KEY (id);


--
-- Name: organization_gst_config organization_gst_config_organization_id_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.organization_gst_config
    ADD CONSTRAINT organization_gst_config_organization_id_key UNIQUE (organization_id);


--
-- Name: organization_gst_config organization_gst_config_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.organization_gst_config
    ADD CONSTRAINT organization_gst_config_pkey PRIMARY KEY (id);


--
-- Name: organization_invites organization_invites_code_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.organization_invites
    ADD CONSTRAINT organization_invites_code_key UNIQUE (code);


--
-- Name: organization_invites organization_invites_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.organization_invites
    ADD CONSTRAINT organization_invites_pkey PRIMARY KEY (id);


--
-- Name: organizations organizations_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.organizations
    ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);


--
-- Name: organizations organizations_slug_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.organizations
    ADD CONSTRAINT organizations_slug_key UNIQUE (slug);


--
-- Name: payment_requests payment_requests_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payment_requests
    ADD CONSTRAINT payment_requests_pkey PRIMARY KEY (id);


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
-- Name: recurring_transactions recurring_transactions_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_pkey PRIMARY KEY (id);


--
-- Name: seller_config seller_config_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.seller_config
    ADD CONSTRAINT seller_config_pkey PRIMARY KEY (id);


--
-- Name: service_gst_config service_gst_config_organization_id_service_id_key; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.service_gst_config
    ADD CONSTRAINT service_gst_config_organization_id_service_id_key UNIQUE (organization_id, service_id);


--
-- Name: service_gst_config service_gst_config_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.service_gst_config
    ADD CONSTRAINT service_gst_config_pkey PRIMARY KEY (id);


--
-- Name: services services_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.services
    ADD CONSTRAINT services_pkey PRIMARY KEY (id);


--
-- Name: settlement_schedules settlement_schedules_pkey; Type: CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.settlement_schedules
    ADD CONSTRAINT settlement_schedules_pkey PRIMARY KEY (id);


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
-- Name: idx_approval_requests_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_approval_requests_org ON chitragupta.approval_requests USING btree (organization_id, status);


--
-- Name: idx_approval_requests_requested_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_approval_requests_requested_by ON chitragupta.approval_requests USING btree (requested_by);


--
-- Name: idx_approval_requests_reviewed_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_approval_requests_reviewed_by ON chitragupta.approval_requests USING btree (reviewed_by);


--
-- Name: idx_audit_business_date; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_audit_business_date ON chitragupta.audit_logs USING btree (organization_id, created_at DESC);


--
-- Name: idx_audit_logs_entity; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_audit_logs_entity ON chitragupta.audit_logs USING btree (entity_type, entity_id);


--
-- Name: idx_audit_logs_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_audit_logs_org ON chitragupta.audit_logs USING btree (organization_id, created_at DESC);


--
-- Name: idx_budget_alerts_budget_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_budget_alerts_budget_id ON chitragupta.budget_alerts USING btree (budget_id);


--
-- Name: idx_budget_alerts_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_budget_alerts_org ON chitragupta.budget_alerts USING btree (organization_id);


--
-- Name: idx_budget_alerts_unread; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_budget_alerts_unread ON chitragupta.budget_alerts USING btree (is_read, is_dismissed) WHERE ((is_read = false) AND (is_dismissed = false));


--
-- Name: idx_budgets_active; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_budgets_active ON chitragupta.budgets USING btree (is_active) WHERE (is_active = true);


--
-- Name: idx_budgets_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_budgets_org ON chitragupta.budgets USING btree (organization_id);


--
-- Name: idx_business_members_business_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_business_members_business_id ON chitragupta.business_members USING btree (business_id);


--
-- Name: idx_business_members_gstin; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_business_members_gstin ON chitragupta.business_members USING btree (gstin);


--
-- Name: idx_business_members_user_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_business_members_user_id ON chitragupta.business_members USING btree (user_id);


--
-- Name: idx_businesses_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_businesses_org ON chitragupta.businesses USING btree (organization_id);


--
-- Name: idx_businesses_owner; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_businesses_owner ON chitragupta.businesses USING btree (owner_id);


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
-- Name: idx_grievances_email; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_grievances_email ON chitragupta.grievances USING btree (email);


--
-- Name: idx_grievances_status; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_grievances_status ON chitragupta.grievances USING btree (status);


--
-- Name: idx_hsn_sac_active; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_hsn_sac_active ON chitragupta.hsn_sac_codes USING btree (is_active) WHERE (is_active = true);


--
-- Name: idx_hsn_sac_code; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_hsn_sac_code ON chitragupta.hsn_sac_codes USING btree (code);


--
-- Name: idx_invoice_audit_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_invoice_audit_org ON chitragupta.invoice_audit_log USING btree (organization_id, created_at DESC);


--
-- Name: idx_invoices_number; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_invoices_number ON chitragupta.invoices USING btree (invoice_number);


--
-- Name: idx_invoices_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_invoices_org ON chitragupta.invoices USING btree (organization_id);


--
-- Name: idx_invoices_status; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_invoices_status ON chitragupta.invoices USING btree (status);


--
-- Name: idx_members_business; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_members_business ON chitragupta.business_members USING btree (business_id);


--
-- Name: idx_members_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_members_org ON chitragupta.business_members USING btree (organization_id);


--
-- Name: idx_organization_invites_business_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_organization_invites_business_id ON chitragupta.organization_invites USING btree (business_id);


--
-- Name: idx_organizations_active; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_organizations_active ON chitragupta.organizations USING btree (is_active) WHERE (is_active = true);


--
-- Name: idx_organizations_slug; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_organizations_slug ON chitragupta.organizations USING btree (slug);


--
-- Name: idx_payment_requests_business_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payment_requests_business_id ON chitragupta.payment_requests USING btree (business_id);


--
-- Name: idx_payment_requests_created_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payment_requests_created_by ON chitragupta.payment_requests USING btree (created_by);


--
-- Name: idx_payment_requests_decided_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_payment_requests_decided_by ON chitragupta.payment_requests USING btree (decided_by);


--
-- Name: idx_pii_audit_log_user_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_pii_audit_log_user_id ON chitragupta.pii_audit_log USING btree (user_id);


--
-- Name: idx_pricing_tier_cycle; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE UNIQUE INDEX idx_pricing_tier_cycle ON chitragupta.subscription_pricing USING btree (tier, billing_cycle);


--
-- Name: idx_recurring_business_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_recurring_business_id ON chitragupta.recurring_transactions USING btree (business_id);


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
-- Name: idx_recurring_txns_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_recurring_txns_org ON chitragupta.recurring_transactions USING btree (organization_id);


--
-- Name: idx_service_gst_config_service_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_service_gst_config_service_id ON chitragupta.service_gst_config USING btree (service_id);


--
-- Name: idx_services_business; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_services_business ON chitragupta.services USING btree (business_id);


--
-- Name: idx_services_business_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_services_business_id ON chitragupta.services USING btree (business_id);


--
-- Name: idx_services_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_services_org ON chitragupta.services USING btree (organization_id);


--
-- Name: idx_settlement_schedules_next_run; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_settlement_schedules_next_run ON chitragupta.settlement_schedules USING btree (next_run_at) WHERE (is_active = true);


--
-- Name: idx_settlement_schedules_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_settlement_schedules_org ON chitragupta.settlement_schedules USING btree (organization_id);


--
-- Name: idx_subscription_events_business; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_subscription_events_business ON chitragupta.subscription_events USING btree (business_id, created_at DESC);


--
-- Name: idx_subscription_events_created_by; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_subscription_events_created_by ON chitragupta.subscription_events USING btree (created_by);


--
-- Name: idx_tds_org_filing; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_tds_org_filing ON chitragupta.tds_tracking USING btree (organization_id, filing_period);


--
-- Name: idx_tds_section; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_tds_section ON chitragupta.tds_tracking USING btree (section_code);


--
-- Name: idx_tds_tracking_transaction_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_tds_tracking_transaction_id ON chitragupta.tds_tracking USING btree (transaction_id);


--
-- Name: idx_transactions_business; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_business ON chitragupta.transactions USING btree (business_id);


--
-- Name: idx_transactions_business_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_business_id ON chitragupta.transactions USING btree (business_id);


--
-- Name: idx_transactions_created_at; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_created_at ON chitragupta.transactions USING btree (created_at DESC);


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
-- Name: idx_transactions_gst; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_gst ON chitragupta.transactions USING btree (organization_id, gst_rate) WHERE (gst_rate > (0)::numeric);


--
-- Name: idx_transactions_hsn; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_hsn ON chitragupta.transactions USING btree (hsn_sac_code);


--
-- Name: idx_transactions_needs_refinement; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_needs_refinement ON chitragupta.transactions USING btree (needs_refinement, organization_id) WHERE (needs_refinement = true);


--
-- Name: idx_transactions_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_org ON chitragupta.transactions USING btree (organization_id);


--
-- Name: idx_transactions_organization_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_organization_id ON chitragupta.transactions USING btree (organization_id);


--
-- Name: idx_transactions_service_id; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_service_id ON chitragupta.transactions USING btree (service_id);


--
-- Name: idx_transactions_type; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_transactions_type ON chitragupta.transactions USING btree (type);


--
-- Name: idx_txn_business_date; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_txn_business_date ON chitragupta.transactions USING btree (business_id, created_at DESC);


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
-- Name: idx_users_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_users_org ON chitragupta.users USING btree (organization_id);


--
-- Name: idx_webhook_delivery_retry; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_webhook_delivery_retry ON chitragupta.webhook_deliveries USING btree (next_retry_at) WHERE ((success = false) AND (next_retry_at IS NOT NULL));


--
-- Name: idx_webhook_delivery_webhook; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_webhook_delivery_webhook ON chitragupta.webhook_deliveries USING btree (webhook_id);


--
-- Name: idx_webhook_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_webhook_org ON chitragupta.webhook_endpoints USING btree (organization_id);


--
-- Name: idx_webhook_retries_next_retry; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_webhook_retries_next_retry ON chitragupta.webhook_retries USING btree (next_retry_at) WHERE (status = 'pending'::text);


--
-- Name: idx_webhook_retries_org; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE INDEX idx_webhook_retries_org ON chitragupta.webhook_retries USING btree (organization_id);


--
-- Name: seller_config_singleton; Type: INDEX; Schema: chitragupta; Owner: -
--

CREATE UNIQUE INDEX seller_config_singleton ON chitragupta.seller_config USING btree ((true));


--
-- Name: grievances trg_grievance_ref; Type: TRIGGER; Schema: chitragupta; Owner: -
--

CREATE TRIGGER trg_grievance_ref BEFORE INSERT ON chitragupta.grievances FOR EACH ROW WHEN ((new.reference_number IS NULL)) EXECUTE FUNCTION chitragupta.generate_grievance_ref();


--
-- Name: settlement_schedules trg_settlement_schedules_calc_next_run; Type: TRIGGER; Schema: chitragupta; Owner: -
--

CREATE TRIGGER trg_settlement_schedules_calc_next_run BEFORE INSERT OR UPDATE ON chitragupta.settlement_schedules FOR EACH ROW EXECUTE FUNCTION chitragupta.calculate_next_run();


--
-- Name: approval_requests approval_requests_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.approval_requests
    ADD CONSTRAINT approval_requests_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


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
-- Name: audit_logs audit_logs_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.audit_logs
    ADD CONSTRAINT audit_logs_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: budget_alerts budget_alerts_budget_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.budget_alerts
    ADD CONSTRAINT budget_alerts_budget_id_fkey FOREIGN KEY (budget_id) REFERENCES chitragupta.budgets(id) ON DELETE CASCADE;


--
-- Name: budget_alerts budget_alerts_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.budget_alerts
    ADD CONSTRAINT budget_alerts_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: budgets budgets_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.budgets
    ADD CONSTRAINT budgets_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: businesses businesses_owner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.businesses
    ADD CONSTRAINT businesses_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES chitragupta.users(id);


--
-- Name: consent_records consent_records_consent_version_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.consent_records
    ADD CONSTRAINT consent_records_consent_version_id_fkey FOREIGN KEY (consent_version_id) REFERENCES chitragupta.consent_versions(id);


--
-- Name: invoice_audit_log invoice_audit_log_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_audit_log
    ADD CONSTRAINT invoice_audit_log_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: invoice_sequences invoice_sequences_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoice_sequences
    ADD CONSTRAINT invoice_sequences_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.invoices
    ADD CONSTRAINT invoices_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: business_members members_business_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.business_members
    ADD CONSTRAINT members_business_id_fkey FOREIGN KEY (business_id) REFERENCES chitragupta.businesses(id);


--
-- Name: business_members members_user_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.business_members
    ADD CONSTRAINT members_user_id_fkey FOREIGN KEY (user_id) REFERENCES chitragupta.users(id);


--
-- Name: organization_gst_config organization_gst_config_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.organization_gst_config
    ADD CONSTRAINT organization_gst_config_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: organization_invites organization_invites_business_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.organization_invites
    ADD CONSTRAINT organization_invites_business_id_fkey FOREIGN KEY (business_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: payment_requests payment_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.payment_requests
    ADD CONSTRAINT payment_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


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
-- Name: recurring_transactions recurring_transactions_business_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_business_id_fkey FOREIGN KEY (business_id) REFERENCES chitragupta.businesses(id);


--
-- Name: recurring_transactions recurring_transactions_created_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_created_by_fkey FOREIGN KEY (created_by) REFERENCES chitragupta.users(id);


--
-- Name: recurring_transactions recurring_transactions_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: recurring_transactions recurring_transactions_partner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES chitragupta.business_members(id);


--
-- Name: recurring_transactions recurring_transactions_service_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.recurring_transactions
    ADD CONSTRAINT recurring_transactions_service_id_fkey FOREIGN KEY (service_id) REFERENCES chitragupta.services(id);


--
-- Name: service_gst_config service_gst_config_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.service_gst_config
    ADD CONSTRAINT service_gst_config_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: service_gst_config service_gst_config_service_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.service_gst_config
    ADD CONSTRAINT service_gst_config_service_id_fkey FOREIGN KEY (service_id) REFERENCES chitragupta.services(id) ON DELETE CASCADE;


--
-- Name: services services_business_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.services
    ADD CONSTRAINT services_business_id_fkey FOREIGN KEY (business_id) REFERENCES chitragupta.businesses(id);


--
-- Name: settlement_schedules settlement_schedules_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.settlement_schedules
    ADD CONSTRAINT settlement_schedules_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: subscription_events subscription_events_business_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.subscription_events
    ADD CONSTRAINT subscription_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: subscription_events subscription_events_created_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.subscription_events
    ADD CONSTRAINT subscription_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES chitragupta.users(id);


--
-- Name: tds_tracking tds_tracking_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.tds_tracking
    ADD CONSTRAINT tds_tracking_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: tds_tracking tds_tracking_transaction_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.tds_tracking
    ADD CONSTRAINT tds_tracking_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES chitragupta.transactions(id) ON DELETE SET NULL;


--
-- Name: transactions transactions_business_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_business_id_fkey FOREIGN KEY (business_id) REFERENCES chitragupta.businesses(id);


--
-- Name: transactions transactions_deleted_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES chitragupta.users(id);


--
-- Name: transactions transactions_expense_borne_by_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_expense_borne_by_fkey FOREIGN KEY (expense_borne_by) REFERENCES chitragupta.business_members(id);


--
-- Name: transactions transactions_partner_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES chitragupta.business_members(id);


--
-- Name: transactions transactions_service_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.transactions
    ADD CONSTRAINT transactions_service_id_fkey FOREIGN KEY (service_id) REFERENCES chitragupta.services(id);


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
-- Name: webhook_endpoints webhook_endpoints_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.webhook_endpoints
    ADD CONSTRAINT webhook_endpoints_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


--
-- Name: webhook_retries webhook_retries_organization_id_fkey; Type: FK CONSTRAINT; Schema: chitragupta; Owner: -
--

ALTER TABLE ONLY chitragupta.webhook_retries
    ADD CONSTRAINT webhook_retries_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES chitragupta.businesses(id) ON DELETE CASCADE;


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
-- Name: businesses Block all access to businesses; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block all access to businesses" ON chitragupta.businesses USING (false);


--
-- Name: organizations Block all access to organizations; Type: POLICY; Schema: chitragupta; Owner: -
--

CREATE POLICY "Block all access to organizations" ON chitragupta.organizations USING (false);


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
-- Name: business_members; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.business_members ENABLE ROW LEVEL SECURITY;

--
-- Name: businesses; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.businesses ENABLE ROW LEVEL SECURITY;

--
-- Name: error_logs; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.error_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: hsn_sac_codes; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.hsn_sac_codes ENABLE ROW LEVEL SECURITY;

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
-- Name: organization_gst_config; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.organization_gst_config ENABLE ROW LEVEL SECURITY;

--
-- Name: organization_invites; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.organization_invites ENABLE ROW LEVEL SECURITY;

--
-- Name: organizations; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.organizations ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_requests; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.payment_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: plan_limits; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.plan_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: recurring_transactions; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.recurring_transactions ENABLE ROW LEVEL SECURITY;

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
-- Name: settlement_schedules; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.settlement_schedules ENABLE ROW LEVEL SECURITY;

--
-- Name: subscription_events; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.subscription_events ENABLE ROW LEVEL SECURITY;

--
-- Name: subscription_pricing; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.subscription_pricing ENABLE ROW LEVEL SECURITY;

--
-- Name: tds_tracking; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.tds_tracking ENABLE ROW LEVEL SECURITY;

--
-- Name: transactions; Type: ROW SECURITY; Schema: chitragupta; Owner: -
--

ALTER TABLE chitragupta.transactions ENABLE ROW LEVEL SECURITY;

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
-- Name: SCHEMA chitragupta; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA chitragupta TO anon;
GRANT USAGE ON SCHEMA chitragupta TO authenticated;
GRANT USAGE ON SCHEMA chitragupta TO service_role;


--
-- Name: FUNCTION calculate_next_run(); Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON FUNCTION chitragupta.calculate_next_run() TO anon;
GRANT ALL ON FUNCTION chitragupta.calculate_next_run() TO authenticated;
GRANT ALL ON FUNCTION chitragupta.calculate_next_run() TO service_role;


--
-- Name: FUNCTION calculate_ownership_percentage(p_business_id uuid); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.calculate_ownership_percentage(p_business_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.calculate_ownership_percentage(p_business_id uuid) TO anon;
GRANT ALL ON FUNCTION chitragupta.calculate_ownership_percentage(p_business_id uuid) TO authenticated;
GRANT ALL ON FUNCTION chitragupta.calculate_ownership_percentage(p_business_id uuid) TO service_role;


--
-- Name: FUNCTION next_invoice_number(p_org_id uuid, p_prefix text); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.next_invoice_number(p_org_id uuid, p_prefix text) FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.next_invoice_number(p_org_id uuid, p_prefix text) TO anon;
GRANT ALL ON FUNCTION chitragupta.next_invoice_number(p_org_id uuid, p_prefix text) TO authenticated;
GRANT ALL ON FUNCTION chitragupta.next_invoice_number(p_org_id uuid, p_prefix text) TO service_role;


--
-- Name: FUNCTION next_seller_invoice_number(); Type: ACL; Schema: chitragupta; Owner: -
--

REVOKE ALL ON FUNCTION chitragupta.next_seller_invoice_number() FROM PUBLIC;
GRANT ALL ON FUNCTION chitragupta.next_seller_invoice_number() TO service_role;
GRANT ALL ON FUNCTION chitragupta.next_seller_invoice_number() TO authenticated;


--
-- Name: FUNCTION trigger_ownership_update(); Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON FUNCTION chitragupta.trigger_ownership_update() TO anon;
GRANT ALL ON FUNCTION chitragupta.trigger_ownership_update() TO authenticated;
GRANT ALL ON FUNCTION chitragupta.trigger_ownership_update() TO service_role;


--
-- Name: TABLE approval_requests; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.approval_requests TO authenticated;
GRANT ALL ON TABLE chitragupta.approval_requests TO service_role;


--
-- Name: TABLE audit_logs; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.audit_logs TO authenticated;
GRANT ALL ON TABLE chitragupta.audit_logs TO service_role;


--
-- Name: TABLE budget_alerts; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.budget_alerts TO authenticated;
GRANT ALL ON TABLE chitragupta.budget_alerts TO service_role;


--
-- Name: TABLE budgets; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.budgets TO authenticated;
GRANT ALL ON TABLE chitragupta.budgets TO service_role;


--
-- Name: TABLE business_members; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.business_members TO authenticated;
GRANT ALL ON TABLE chitragupta.business_members TO service_role;


--
-- Name: TABLE businesses; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.businesses TO authenticated;
GRANT ALL ON TABLE chitragupta.businesses TO service_role;


--
-- Name: TABLE error_logs; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.error_logs TO authenticated;
GRANT ALL ON TABLE chitragupta.error_logs TO service_role;


--
-- Name: TABLE hsn_sac_codes; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.hsn_sac_codes TO authenticated;
GRANT ALL ON TABLE chitragupta.hsn_sac_codes TO service_role;
GRANT SELECT ON TABLE chitragupta.hsn_sac_codes TO anon;


--
-- Name: TABLE invoice_audit_log; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.invoice_audit_log TO authenticated;
GRANT ALL ON TABLE chitragupta.invoice_audit_log TO service_role;


--
-- Name: TABLE invoice_sequences; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.invoice_sequences TO authenticated;
GRANT ALL ON TABLE chitragupta.invoice_sequences TO service_role;


--
-- Name: TABLE invoices; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.invoices TO authenticated;
GRANT ALL ON TABLE chitragupta.invoices TO service_role;


--
-- Name: TABLE organization_gst_config; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.organization_gst_config TO authenticated;
GRANT ALL ON TABLE chitragupta.organization_gst_config TO service_role;


--
-- Name: TABLE organization_invites; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE chitragupta.organization_invites TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE chitragupta.organization_invites TO service_role;


--
-- Name: TABLE organizations; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.organizations TO authenticated;
GRANT ALL ON TABLE chitragupta.organizations TO service_role;


--
-- Name: TABLE plan_limits; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.plan_limits TO authenticated;
GRANT ALL ON TABLE chitragupta.plan_limits TO service_role;
GRANT SELECT ON TABLE chitragupta.plan_limits TO anon;


--
-- Name: TABLE recurring_transactions; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.recurring_transactions TO authenticated;
GRANT ALL ON TABLE chitragupta.recurring_transactions TO service_role;


--
-- Name: TABLE seller_config; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.seller_config TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE chitragupta.seller_config TO authenticated;


--
-- Name: SEQUENCE seller_invoice_seq; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON SEQUENCE chitragupta.seller_invoice_seq TO service_role;
GRANT SELECT,USAGE ON SEQUENCE chitragupta.seller_invoice_seq TO authenticated;


--
-- Name: TABLE service_gst_config; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.service_gst_config TO authenticated;
GRANT ALL ON TABLE chitragupta.service_gst_config TO service_role;


--
-- Name: TABLE services; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.services TO authenticated;
GRANT ALL ON TABLE chitragupta.services TO service_role;


--
-- Name: TABLE settlement_schedules; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.settlement_schedules TO authenticated;
GRANT ALL ON TABLE chitragupta.settlement_schedules TO service_role;


--
-- Name: TABLE subscription_events; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.subscription_events TO authenticated;
GRANT ALL ON TABLE chitragupta.subscription_events TO service_role;


--
-- Name: TABLE subscription_pricing; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.subscription_pricing TO authenticated;
GRANT ALL ON TABLE chitragupta.subscription_pricing TO service_role;
GRANT SELECT ON TABLE chitragupta.subscription_pricing TO anon;


--
-- Name: TABLE tds_tracking; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.tds_tracking TO authenticated;
GRANT ALL ON TABLE chitragupta.tds_tracking TO service_role;


--
-- Name: TABLE transactions; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.transactions TO authenticated;
GRANT ALL ON TABLE chitragupta.transactions TO service_role;


--
-- Name: TABLE user_totp_secrets; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.user_totp_secrets TO authenticated;
GRANT ALL ON TABLE chitragupta.user_totp_secrets TO service_role;


--
-- Name: TABLE users; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.users TO authenticated;
GRANT ALL ON TABLE chitragupta.users TO service_role;


--
-- Name: TABLE webhook_deliveries; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.webhook_deliveries TO authenticated;
GRANT ALL ON TABLE chitragupta.webhook_deliveries TO service_role;


--
-- Name: TABLE webhook_endpoints; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.webhook_endpoints TO authenticated;
GRANT ALL ON TABLE chitragupta.webhook_endpoints TO service_role;


--
-- Name: TABLE webhook_retries; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.webhook_retries TO authenticated;
GRANT ALL ON TABLE chitragupta.webhook_retries TO service_role;


--
-- Name: TABLE wipe_guard; Type: ACL; Schema: chitragupta; Owner: -
--

GRANT ALL ON TABLE chitragupta.wipe_guard TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: chitragupta; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: chitragupta; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE admin IN SCHEMA chitragupta GRANT ALL ON TABLES TO service_role;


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
