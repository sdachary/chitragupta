-- KAN-124 — refresh-token rotation and session GC.
--
-- A session row now carries two tokens:
--   token_hash          - SHA-256 of the access token (the chitragupta_token cookie)
--   refresh_token_hash  - SHA-256 of the refresh token (the chitragupta_refresh cookie)
--
-- The refresh token lives 30 days, the access token 7 days. Refreshing rotates
-- both, so a refresh token is good for exactly one use.
--
-- Legacy rows (created before this migration) have refresh_token_hash NULL:
-- they keep working as access-only sessions until expires_at and are then
-- collected by the GC.

BEGIN;

ALTER TABLE chitragupta.sessions
  ADD COLUMN IF NOT EXISTS refresh_token_hash text,
  ADD COLUMN IF NOT EXISTS refresh_expires_at timestamp with time zone;

-- The access-token hash is already unique; the refresh hash must be too, so a
-- rotated-out refresh token can never match two live sessions.
CREATE UNIQUE INDEX IF NOT EXISTS sessions_refresh_token_hash_idx
  ON chitragupta.sessions (refresh_token_hash)
  WHERE refresh_token_hash IS NOT NULL;

-- The GC scans by expiry.
CREATE INDEX IF NOT EXISTS sessions_refresh_expires_at_idx
  ON chitragupta.sessions (refresh_expires_at);

COMMIT;
