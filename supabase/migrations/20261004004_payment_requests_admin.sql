-- ============================================================================
-- 004: manual-payment requests + super-admin flag
--
-- Paid activation is request-then-approve (payments are manual UPI/bank):
-- upgradeSubscriptionHandler writes a pending row here instead of flipping
-- the tier, and a super-admin approves after reconciling the UTR against
-- statements. RLS is on with NO policies: app users never touch this table
-- directly (the worker uses the service key, which bypasses RLS); anon and
-- authenticated get nothing.
--
-- is_admin starts with exactly one account: the owner. More admins are added
-- with: UPDATE chitragupta.users SET is_admin = true WHERE email = '...';
-- ============================================================================

ALTER TABLE chitragupta.users
    ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS chitragupta.payment_requests (
    id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    business_id uuid NOT NULL REFERENCES chitragupta.businesses(id) ON DELETE CASCADE,
    tier text NOT NULL DEFAULT 'PAID',
    billing_cycle text NOT NULL DEFAULT 'monthly',
    amount numeric NOT NULL,
    utr text NOT NULL,
    status text NOT NULL DEFAULT 'pending',
    created_by uuid REFERENCES chitragupta.users(id) ON DELETE SET NULL,
    decided_by uuid REFERENCES chitragupta.users(id) ON DELETE SET NULL,
    decided_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT payment_requests_status CHECK (status IN ('pending', 'approved', 'rejected')),
    CONSTRAINT payment_requests_cycle CHECK (billing_cycle IN ('monthly', 'annual'))
);

ALTER TABLE chitragupta.payment_requests ENABLE ROW LEVEL SECURITY;

UPDATE chitragupta.users SET is_admin = true WHERE email = 'deepakachary246@gmail.com';
