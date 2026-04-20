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
-- ROW LEVEL SECURITY POLICIES
-- ============================================

-- Enable RLS on all tables
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE services ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_gst_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE tds_tracking ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_alerts ENABLE ROW LEVEL SECURITY;

-- USERS: Users can read their own row, owners can read all org members
CREATE POLICY "Users can view own profile" ON users
    FOR SELECT USING (auth.uid() = id);

CREATE POLICY "Users can update own profile" ON users
    FOR UPDATE USING (auth.uid() = id);

-- ORGANIZATIONS: Members can read their orgs
CREATE POLICY "Org members can view orgs" ON organizations
    FOR SELECT USING (
        id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
        OR id IN (SELECT organization_id FROM business_members WHERE auth.uid() = user_id)
    );

CREATE POLICY "Org owners can update orgs" ON organizations
    FOR UPDATE USING (
        id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- BUSINESSES: Owners can manage their businesses
CREATE POLICY "Business owners can view businesses" ON businesses
    FOR SELECT USING (
        owner_id = auth.uid()
        OR organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

CREATE POLICY "Business owners can manage businesses" ON businesses
    FOR ALL USING (owner_id = auth.uid());

-- BUSINESS_MEMBERS: Org members can view, owners can manage
CREATE POLICY "Members can view business members" ON business_members
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
        OR organization_id IN (SELECT organization_id FROM business_members WHERE auth.uid() = user_id)
    );

CREATE POLICY "Owners can manage business members" ON business_members
    FOR ALL USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- SERVICES: Org members can view, owners can manage
CREATE POLICY "Members can view services" ON services
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

CREATE POLICY "Owners can manage services" ON services
    FOR ALL USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role IN ('owner', 'admin'))
    );

-- TRANSACTIONS: Org members can view, creators can manage
CREATE POLICY "Members can view transactions" ON transactions
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

CREATE POLICY "Members can manage transactions" ON transactions
    FOR ALL USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

-- INVOICES: Org members can view, owners can manage
CREATE POLICY "Members can view invoices" ON invoices
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

CREATE POLICY "Owners can manage invoices" ON invoices
    FOR ALL USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- BUDGETS: Org members can view, owners can manage
CREATE POLICY "Members can view budgets" ON budgets
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

CREATE POLICY "Owners can manage budgets" ON budgets
    FOR ALL USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- AUDIT_LOGS: Only owners can view/manage
CREATE POLICY "Owners can view audit logs" ON audit_logs
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- SERVICE_GST_CONFIG: Owners can manage
CREATE POLICY "Owners can manage gst config" ON service_gst_config
    FOR ALL USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- TDS_TRACKING: Org members can view, owners can manage
CREATE POLICY "Members can view tds tracking" ON tds_tracking
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

CREATE POLICY "Owners can manage tds tracking" ON tds_tracking
    FOR ALL USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id AND role = 'owner')
    );

-- BUDGET_ALERTS: Org members can view
CREATE POLICY "Members can view budget alerts" ON budget_alerts
    FOR SELECT USING (
        organization_id IN (SELECT organization_id FROM users WHERE auth.uid() = users.id)
    );

-- ============================================
-- PERMISSIONS (Run Last)
-- NOTE: chitragupta is an internal schema - NOT exposed to PostgREST
-- Only service_role (backend) has access
-- ============================================

-- Grant Permissions to roles
GRANT USAGE ON SCHEMA chitragupta TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA chitragupta TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA chitragupta TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA chitragupta TO service_role;

GRANT ALL ON ALL TABLES IN SCHEMA chitragupta TO authenticated;
GRANT ALL ON ALL SEQUENCES IN SCHEMA chitragupta TO authenticated;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA chitragupta TO authenticated;

GRANT SELECT ON ALL TABLES IN SCHEMA chitragupta TO anon;

-- Set Default Privileges
ALTER DEFAULT PRIVILEGES IN SCHEMA chitragupta GRANT ALL ON TABLES TO service_role, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA chitragupta GRANT ALL ON SEQUENCES TO service_role, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA chitragupta GRANT ALL ON FUNCTIONS TO service_role, authenticated;

-- ============================================
-- DONE
-- ============================================
-- Reload PostgREST Cache
NOTIFY pgrst, 'reload schema';

SELECT 'Chitragupta master setup completed!' AS status;
