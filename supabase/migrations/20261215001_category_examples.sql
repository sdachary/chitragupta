-- Workspace-owned expense category examples (KAN-322 / KAN-317).
--
-- The auto-categorizer compares a new expense description against examples the
-- workspace already labelled itself. There is no global or cross-tenant table
-- of "correct" categories: a row here always comes from this workspace's own
-- historical transaction and its service label. Service role only, like the
-- other tables the API owns (KAN-136).

CREATE TABLE IF NOT EXISTS chitragupta.category_examples (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id         uuid NOT NULL REFERENCES chitragupta.workspaces(id) ON DELETE CASCADE,
  category             text NOT NULL CHECK (char_length(btrim(category)) BETWEEN 1 AND 80),
  text                 text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 500),
  embedding            float4[] NOT NULL,
  source_transaction_id uuid REFERENCES chitragupta.transactions(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT category_examples_unique_example UNIQUE (workspace_id, category, text)
);

CREATE INDEX IF NOT EXISTS category_examples_workspace_category_idx
  ON chitragupta.category_examples (workspace_id, category);

ALTER TABLE chitragupta.category_examples ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON chitragupta.category_examples FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON chitragupta.category_examples TO service_role;

COMMENT ON TABLE chitragupta.category_examples IS
  'Workspace-owned labelled expense descriptions used by the zero-cost embedding categorizer. Every row derives from that workspace''s own transactions.';
