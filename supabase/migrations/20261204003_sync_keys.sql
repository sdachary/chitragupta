-- The machine credential belongs in the database (KAN-166).
--
-- The key used to live in a Cloudflare KV namespace bound as `AUTH_KEYS`,
-- and production never had that binding: the key was minted on every
-- request, so the one handed to the caller failed the moment it was used.
-- `GET /api/v1/sync/key` answered 200 with a key that could not work.
--
-- The credential belongs next to the session tokens it looks like: hashed,
-- expiring, revocable by deleting the row. The database is already the
-- API's store and the API is already its only writer (KAN-136), so this
-- needs no new Cloudflare resource and no binding that a deployment can
-- forget.
--
-- The key is scoped to one workspace: the sync writes into that workspace
-- and nowhere else. That replaces the global `MAIN_ORG_ID` - there is no
-- "main org" to configure, because the operator who mints the key says
-- which workspace the key may write into.
--
-- The plaintext is returned once, when the key is minted. Only its hash is
-- stored, so a leaked database row does not leak a usable credential.

CREATE TABLE IF NOT EXISTS chitragupta.sync_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash text NOT NULL UNIQUE,
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_sync_keys_expires_at ON chitragupta.sync_keys (expires_at);
CREATE INDEX IF NOT EXISTS idx_sync_keys_workspace_id ON chitragupta.sync_keys (workspace_id);

COMMENT ON TABLE chitragupta.sync_keys IS
  'Machine credentials for the machine-to-machine sync. The key is stored hashed; the plaintext is returned once, when it is minted. A key is scoped to one workspace and may only write into it.';

-- The second line of defence, on every table (KAN-136).
ALTER TABLE chitragupta.sync_keys ENABLE ROW LEVEL SECURITY;

-- Only the API touches this table: it is the only writer, and a credential
-- is not something a browser may read. The browser roles get nothing.
REVOKE ALL ON chitragupta.sync_keys FROM PUBLIC, anon, authenticated;
GRANT ALL ON chitragupta.sync_keys TO service_role;
GRANT ALL ON chitragupta.sync_keys TO admin;

-- PostgREST caches the schema.
NOTIFY pgrst, 'reload schema';
