-- ============================================================================
-- Phase 22: Chitragupta DPDP Compliance
-- Consent records, deletion requests, grievances, PII audit log
-- ============================================================================

-- Consent versions
CREATE TABLE IF NOT EXISTS chitragupta.consent_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version INT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    superseded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Consent features specific to Chitragupta
DO $$ BEGIN
    CREATE TYPE chitragupta.consent_feature AS ENUM (
        'profile_storage',
        'financial_tracking',
        'partner_data',
        'ai_processing',
        'email_updates',
        'marketing'
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS chitragupta.consent_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    feature chitragupta.consent_feature NOT NULL,
    granted BOOLEAN NOT NULL,
    consent_version_id UUID REFERENCES chitragupta.consent_versions(id),
    ip_address INET,
    user_agent TEXT,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,
    metadata JSONB DEFAULT '{}',
    CONSTRAINT unique_active_consent UNIQUE (user_id, feature, granted_at)
);

CREATE INDEX IF NOT EXISTS idx_consent_records_user_id ON chitragupta.consent_records(user_id);
CREATE INDEX IF NOT EXISTS idx_consent_records_feature ON chitragupta.consent_records(feature);

-- Deletion requests
DO $$ BEGIN
    CREATE TYPE chitragupta.deletion_request_status AS ENUM (
        'pending', 'exporting', 'exported', 'deleting', 'deleted', 'cancelled', 'failed'
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS chitragupta.deletion_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    status chitragupta.deletion_request_status NOT NULL DEFAULT 'pending',
    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    scheduled_for TIMESTAMPTZ NOT NULL,
    completed_at TIMESTAMPTZ,
    export_url TEXT,
    cancel_token UUID NOT NULL DEFAULT gen_random_uuid(),
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deletion_requests_user_id ON chitragupta.deletion_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_deletion_requests_status ON chitragupta.deletion_requests(status);
CREATE INDEX IF NOT EXISTS idx_deletion_requests_scheduled ON chitragupta.deletion_requests(scheduled_for) WHERE status = 'pending';

-- Grievances
DO $$ BEGIN
    CREATE TYPE chitragupta.grievance_type AS ENUM (
        'access', 'correction', 'erasure', 'consent', 'breach', 'marketing', 'other'
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    CREATE TYPE chitragupta.grievance_status AS ENUM (
        'received', 'investigating', 'resolved', 'rejected', 'escalated'
    );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS chitragupta.grievances (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT,
    grievance_type chitragupta.grievance_type NOT NULL,
    description TEXT NOT NULL,
    status chitragupta.grievance_status NOT NULL DEFAULT 'received',
    reference_number TEXT UNIQUE,
    acknowledged_at TIMESTAMPTZ DEFAULT NOW(),
    responded_at TIMESTAMPTZ,
    resolved_at TIMESTAMPTZ,
    response TEXT,
    internal_notes TEXT,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_grievances_email ON chitragupta.grievances(email);
CREATE INDEX IF NOT EXISTS idx_grievances_status ON chitragupta.grievances(status);

-- Auto-generate reference number
CREATE OR REPLACE FUNCTION chitragupta.generate_grievance_ref()
RETURNS TRIGGER AS $$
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
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_grievance_ref ON chitragupta.grievances;
CREATE TRIGGER trg_grievance_ref
    BEFORE INSERT ON chitragupta.grievances
    FOR EACH ROW
    WHEN (NEW.reference_number IS NULL)
    EXECUTE FUNCTION chitragupta.generate_grievance_ref();

-- PII access audit log (separate from existing audit_logs)
CREATE TABLE IF NOT EXISTS chitragupta.pii_audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    ip_address INET,
    user_agent TEXT,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pii_audit_log_user_id ON chitragupta.pii_audit_log(user_id);

-- Seed consent version
INSERT INTO chitragupta.consent_versions (version, title, summary)
VALUES (1, 'DPDP Consent v1 (June 2026)',
  'Granular consent per feature as required by DPDP Act 2023. You can withdraw consent for any feature at any time from Settings.')
ON CONFLICT (version) DO NOTHING;
