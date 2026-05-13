-- APPROVAL WORKFLOWS
-- Allows sensitive actions to require approval before execution

SET search_path TO chitragupta, public;

CREATE TABLE IF NOT EXISTS approval_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    requested_by UUID REFERENCES users(id),
    reviewed_by UUID REFERENCES users(id),
    entity_type TEXT NOT NULL CHECK (entity_type IN ('transaction', 'budget', 'service', 'partner_invite', 'settlement')),
    entity_id UUID,
    action_type TEXT NOT NULL CHECK (action_type IN ('create', 'update', 'delete')),
    payload JSONB,
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    review_note TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ
);

ALTER TABLE approval_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Members can view approval requests"
    ON approval_requests FOR SELECT
    USING (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid()
    ));

CREATE POLICY "Members can create approval requests"
    ON approval_requests FOR INSERT
    WITH CHECK (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid()
    ));

CREATE POLICY "Owners and admins can update approval requests"
    ON approval_requests FOR UPDATE
    USING (organization_id IN (
        SELECT organization_id FROM business_members WHERE user_id = auth.uid() AND role IN ('OWNER', 'ADMIN')
    ));

CREATE INDEX IF NOT EXISTS idx_approval_requests_org ON approval_requests(organization_id, status);
CREATE INDEX IF NOT EXISTS idx_approval_requests_requested_by ON approval_requests(requested_by);
