-- Add auth_user_id to chitragupta.users for GoTrue PKCE link
ALTER TABLE chitragupta.users ADD COLUMN IF NOT EXISTS auth_user_id UUID REFERENCES auth.users(id);

-- Drop password_hash since GoTrue handles auth now
ALTER TABLE chitragupta.users DROP COLUMN IF EXISTS password_hash;

-- Add index for auth_user_id lookups
CREATE INDEX IF NOT EXISTS idx_users_auth_user_id ON chitragupta.users(auth_user_id);
