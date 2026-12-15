# Workspace-owned expense category examples (KAN-322)

The embedding-based categorizer learns only from the workspace's own labelled
expenses. There is no global category table and no cross-tenant read.

## Storage

`supabase/migrations/20261215001_category_examples.sql` adds
`chitragupta.category_examples`:

- `workspace_id`, `category`, `text`, `embedding float4[]`;
- one unique example per `(workspace_id, category, text)`;
- optional `source_transaction_id` so an example can be traced back;
- RLS enabled, service role only, like the other API-owned tables.

The category is the expense row's own service name. The embedded text is the
transaction description, falling back to the service name when the description
is blank. Deleted and unlabelled rows are excluded, duplicates are collapsed,
and a workspace is capped at eight examples per category and 200 total.

## Backfill

`POST /api/v1/organizations/:org_id/expenses/category-examples/backfill`
requires `X-Backfill-Token: $EMBED_BACKFILL_TOKEN`. It reads only that
workspace's services and expense transactions, embeds the derived texts through
`lib/embeddings.js`, and upserts the rows.

## Categorize

`POST /api/v1/organizations/:org_id/expenses/categorize` takes
`{ description }` and returns `{ category, confidence, source }`. It embeds the
description through the same free adapter, ranks the workspace's examples and
accepts the nearest category only when its vote confidence is at least
`0.55`. Below that floor it falls back to a deterministic word-overlap rule
over the workspace's own service names; an ambiguous match becomes
`source: "unknown"` with `category: null`. No global rule list is used.

Embedding is tunnel-first (`EMBED_TUNNEL_URL`, optional CF Access service token
`EMBED_CLIENT_ID`/`EMBED_CLIENT_SECRET`) with an 800 ms timeout. Any failure or
contract mismatch falls back to Workers AI `@cf/baai/bge-small-en-v1.5` (384-d),
logged as `{"event":"embed_fallback","reason":...}`. There is no paid endpoint,
paid vector DB, or query-time GPU. The `AI` binding is configured in the Pages
dashboard, not in `wrangler.toml`.

## Verify

```sh
NODE_OPTIONS=--experimental-vm-modules npx jest tests/unit/worker/category-examples.test.js --runInBand
npm test
npm run build
```
