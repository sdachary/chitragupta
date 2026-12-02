-- Email-verification columns the local auth code already expects (KAN-123).
--
-- api/middleware/auth.js selects email_verified on every authenticated
-- request and api/utils/auth-local.js PATCHes email_verified +
-- email_verified_at after a verification link is redeemed. The consolidated
-- chitragupta.users table has neither column, so the select failed with
-- `column users.email_verified does not exist` and every request answered
-- 401 "User not found".
--
-- Existing rows stay unverified: the local auth flow never sends a
-- verification email yet, so nobody can become verified until that ships.
-- The ADMIN_EMAILS allow-list in the worker is therefore inert in production
-- (the env var is not set there either); membership role still decides admin
-- rights.

SET search_path TO chitragupta, public;

ALTER TABLE chitragupta.users
  ADD COLUMN IF NOT EXISTS email_verified boolean NOT NULL DEFAULT false;

ALTER TABLE chitragupta.users
  ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
