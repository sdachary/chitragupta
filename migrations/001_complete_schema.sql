-- ============================================
-- Chitragupta Master Database Schema
-- Multi-tenant accounting platform
-- Run this ONE file to set up everything
-- ============================================

-- 1. Create dedicated schema
DO $$ BEGIN
    CREATE SCHEMA IF NOT EXISTS chitragupta;
EXCEPTION
    WHEN duplicate_schema THEN NULL;
END $$;

-- 2. Set search path
SET search_path TO chitragupta, public;

-- 3. Force Updates & Renames (If tables exist)
ALTER TABLE chitragupta.users ADD COLUMN IF NOT EXISTS name TEXT;
ALTER TABLE chitragupta.businesses ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active';
ALTER TABLE chitragupta.businesses ADD COLUMN IF NOT EXISTS subscription_tier TEXT DEFAULT 'FREE';

-- Rename 'members' to 'business_members' if it exists from previous runs
DO $$ BEGIN
    IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'chitragupta' AND tablename = 'members') THEN
        ALTER TABLE chitragupta.members RENAME TO business_members;
    END IF;
END $$;

-- ============================================
-- CORE TABLES (Dependency Order)
-- ============================================

-- USERS
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT,
    phone TEXT,
    organization_id UUID,
    role TEXT DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- BUSINESSES
CREATE TABLE IF NOT EXISTS businesses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    type TEXT DEFAULT 'partnership',
    owner_id UUID REFERENCES users(id),
    organization_id UUID,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
    subscription_tier TEXT DEFAULT 'FREE',
    settings JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- SERVICES
CREATE TABLE IF NOT EXISTS services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID,
    business_id UUID REFERENCES businesses(id),
    name TEXT NOT NULL,
    price_per_unit DECIMAL(12,2) DEFAULT 0,
    unit TEXT DEFAULT 'unit',
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- BUSINESS MEMBERS (Aligned with Worker logic)
CREATE TABLE IF NOT EXISTS business_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID,
    business_id UUID REFERENCES businesses(id),
    user_id UUID REFERENCES users(id),
    member_name TEXT NOT NULL,
    role TEXT DEFAULT 'partner',
    ownership_percentage DECIMAL(5,2) DEFAULT 0,
    email TEXT,
    phone TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- TRANSACTIONS
CREATE TABLE IF NOT EXISTS transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID,
    business_id UUID REFERENCES businesses(id),
    type TEXT NOT NULL CHECK (type IN ('income', 'expense', 'investment', 'withdrawal', 'settlement')),
    amount DECIMAL(12,2) NOT NULL,
    description TEXT,
    partner_id UUID REFERENCES business_members(id),
    service_id UUID REFERENCES services(id),
    created_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ORGANIZATIONS (Multi-tenant)
CREATE TABLE IF NOT EXISTS organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    subscription_tier TEXT DEFAULT 'free' CHECK (subscription_tier IN ('free', 'starter', 'pro', 'enterprise')),
    plan_limit_transactions INTEGER DEFAULT 100,
    plan_limit_members INTEGER DEFAULT 5,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- INVOICES
CREATE TABLE IF NOT EXISTS invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    invoice_number TEXT UNIQUE NOT NULL,
    customer_name TEXT,
    customer_email TEXT,
    items JSONB DEFAULT '[]',
    subtotal DECIMAL(12,2) DEFAULT 0,
    tax_rate DECIMAL(5,2) DEFAULT 0,
    tax_amount DECIMAL(12,2) DEFAULT 0,
    total DECIMAL(12,2) DEFAULT 0,
    status TEXT DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'paid', 'overdue')),
    transaction_ids UUID[],
    due_date TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- SERVICE GST CONFIG
CREATE TABLE IF NOT EXISTS service_gst_config (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    service_id UUID REFERENCES services(id) ON DELETE CASCADE,
    hsn_code TEXT,
    tax_rate DECIMAL(5,2) DEFAULT 18,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(organization_id, service_id)
);

-- TDS TRACKING
CREATE TABLE IF NOT EXISTS tds_tracking (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    amount DECIMAL(12,2),
    certificate_number TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- BUDGETS
CREATE TABLE IF NOT EXISTS budgets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    budget_type TEXT CHECK (budget_type IN ('monthly', 'quarterly', 'yearly', 'custom')),
    category TEXT CHECK (category IN ('expense', 'income', 'investment')),
    limit_amount DECIMAL(12,2) NOT NULL,
    alert_thresholds INTEGER[] DEFAULT ARRAY[50,75,90,100],
    start_date DATE,
    end_date DATE,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- BUDGET ALERTS
CREATE TABLE IF NOT EXISTS budget_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    budget_id UUID REFERENCES budgets(id) ON DELETE CASCADE,
    threshold INTEGER,
    current_spent DECIMAL(12,2),
    triggered_at TIMESTAMPTZ DEFAULT NOW(),
    is_read BOOLEAN DEFAULT FALSE,
    is_dismissed BOOLEAN DEFAULT FALSE
);

-- AUDIT LOGS
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    user_id UUID,
    action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete', 'login', 'logout', 'switch_org', 'invite')),
    entity_type TEXT NOT NULL CHECK (entity_type IN ('organization', 'transaction', 'business_member', 'service', 'invoice', 'budget', 'user')),
    entity_id UUID,
    old_values JSONB,
    new_values JSONB,
    ip_address TEXT,
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================
-- INDEXES
-- ============================================

CREATE INDEX IF NOT EXISTS idx_organizations_slug ON organizations(slug);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_businesses_owner ON businesses(owner_id);
CREATE INDEX IF NOT EXISTS idx_transactions_org ON transactions(organization_id);
CREATE INDEX IF NOT EXISTS idx_transactions_business ON transactions(business_id);
CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_org ON audit_logs(organization_id, created_at DESC);

-- ============================================
-- PERMISSIONS (Run Last)
-- ============================================

-- Grant Permissions
GRANT USAGE ON SCHEMA chitragupta TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA chitragupta TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA chitragupta TO anon, authenticated, service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA chitragupta TO anon, authenticated, service_role;

-- Set Default Privileges
ALTER DEFAULT PRIVILEGES IN SCHEMA chitragupta GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA chitragupta GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA chitragupta GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;

-- ============================================
-- DONE
-- ============================================
-- Reload PostgREST Cache
NOTIFY pgrst, 'reload schema';

SELECT 'Chitragupta master setup completed!' AS status;
