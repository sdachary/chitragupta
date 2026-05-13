-- TWO-FACTOR AUTHENTICATION
-- TOTP-based 2FA for user accounts

SET search_path TO chitragupta, public;

CREATE TABLE IF NOT EXISTS user_totp_secrets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    secret TEXT NOT NULL,
    is_enabled BOOLEAN DEFAULT FALSE,
    backup_codes TEXT[] DEFAULT ARRAY[]::TEXT[],
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE user_totp_secrets ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can manage own 2FA secrets"
    ON user_totp_secrets FOR ALL
    USING (user_id = auth.uid());

CREATE INDEX IF NOT EXISTS idx_user_totp_secrets_user ON user_totp_secrets(user_id);
