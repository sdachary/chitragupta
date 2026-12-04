-- The GST portal credentials belong to the shop, not to the deployment (KAN-148).
--
-- The portal ties the GSTIN, the app key, the password and the signing
-- certificate to ONE GSTIN, so a deployment-wide credential can only ever file
-- for one shop. The provider read all four from the deployment environment
-- (GST_PORTAL_*), which made the official provider a single-shop install: a
-- second shop's invoice would be signed with the first shop's certificate,
-- and the portal would refuse it - correctly, but only after we sent it.
--
-- So the credentials live per shop, in the database, encrypted at rest. The
-- encryption key never reaches the database: the database holds ciphertext,
-- the API holds the key. A leaked database row is therefore not a usable
-- credential.
--
-- The signing certificate is NOT here, and that is deliberate (the owner's
-- call, 2026-12-04): we never hold a customer's private signing key. It is
-- supplied per filing, used for that call and written nowhere.
--
-- The credentials are a separate table from workspace_gst_config on purpose:
-- that row is read with select('*') by the profile handlers and handed to the
-- browser, so a secret must never live in it.

CREATE TABLE IF NOT EXISTS chitragupta.workspace_gst_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  gstin text NOT NULL,
  app_key_enc text NOT NULL,
  password_enc text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workspace_gst_credentials_workspace_gstin_key UNIQUE (workspace_id, gstin)
);

CREATE INDEX IF NOT EXISTS idx_workspace_gst_credentials_workspace_id
  ON chitragupta.workspace_gst_credentials (workspace_id);

COMMENT ON TABLE chitragupta.workspace_gst_credentials IS
  'The GST portal credentials of one shop: the GSTIN they belong to, the app key and the password, both encrypted at rest with the deployment''s key. The signing certificate is never stored - the owner decided we do not hold a customer''s private key.';

COMMENT ON COLUMN chitragupta.workspace_gst_credentials.app_key_enc IS
  'The portal app key, encrypted (AES-256-GCM, key in GST_CREDENTIALS_KEY).';

COMMENT ON COLUMN chitragupta.workspace_gst_credentials.password_enc IS
  'The portal password, encrypted (AES-256-GCM, key in GST_CREDENTIALS_KEY).';

-- The second line of defence, on every table (KAN-136).
ALTER TABLE chitragupta.workspace_gst_credentials ENABLE ROW LEVEL SECURITY;

-- Only the API touches this table: a portal password is not something a
-- browser may read, and the browser roles get nothing.
REVOKE ALL ON chitragupta.workspace_gst_credentials FROM PUBLIC, anon, authenticated;
GRANT ALL ON chitragupta.workspace_gst_credentials TO service_role;
GRANT ALL ON chitragupta.workspace_gst_credentials TO admin;

-- PostgREST caches the schema.
NOTIFY pgrst, 'reload schema';
