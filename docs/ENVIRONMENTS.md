# Environments — live and dev

Two environments, two databases, one schema of record.

| | Live | Dev |
|---|---|---|
| Who uses it | real users (from the February cohort) | development, preview builds, migrations rehearsal |
| Database | `postgres` on oradb, schema `chitragupta` | `chitragupta_dev` on oradb, schema `chitragupta` |
| Data | real rows | none — rebuilt from the schema of record |
| Reached by the app at | `https://api.vayalabs.in/rest/v1` | `https://api.vayalabs.in/dev/rest/v1` |
| PostgREST | container `supabase_postgrest`, port 3000 | container `supabase_postgrest_dev`, port 3005 |
| Cloudflare Worker | promoted version at `chitragupta.vayalabs.in` | unpromoted preview version of the same Worker, alias `pr-<n>-chitragupta.…workers.dev` |

Both databases live on the same PostgreSQL server but are **separate
databases**: a dev query cannot read a live row, and dev is reset by dropping
and recreating the database rather than by truncating tables one by one.

## Why a separate database and not a separate schema

A separate schema in the live database would be cheaper, but it would leave
the dev tables and the live tables sharing one database — one runaway dev
query competes with live traffic, and a stray `TRUNCATE` with the wrong
search path reaches live rows. The separate database costs one extra
PostgREST container (about 17 MB of the 1 GB box) and nothing else.

## The dev route

Caddy strips the prefix before proxying:

```
handle_path /dev/rest/v1/* {
    reverse_proxy 127.0.0.1:3005
}
```

So `https://api.vayalabs.in/dev/rest/v1/plan_limits` reaches the dev
PostgREST as `/plan_limits`, exactly as the live route reaches the live one.
There is no separate hostname: the Cloudflare API token in this workspace has
no DNS permission, so a new name would need the dashboard.

## Cloudflare Worker (one Worker, two versions)

| Version | `SUPABASE_URL` | `SUPABASE_SCHEMA` | `ENVIRONMENT` |
|---|---|---|---|
| promoted (production) | `https://api.vayalabs.in` | `chitragupta` | `production` |
| preview (unpromoted, KAN-25) | `https://api.vayalabs.in/dev` | `chitragupta` | `staging` |

The preview override is a `--secrets-file` value on that uploaded version only;
the production version keeps the live URL. `/api/health` reports the pair
(`environment`, `database`) so a reviewer can confirm the isolation.

The preview environment used to point at the live database. A branch build
could therefore read and write real users' rows, which is exactly the thing
the two environments exist to prevent.

## Rebuilding dev

```bash
# on oradb
DATABASE_URL='postgresql://admin:…@127.0.0.1:5432/postgres?sslmode=disable' \
  /opt/scripts/dev-reset.sh
```

It drops `chitragupta_dev`, recreates it, and loads
`supabase/chitragupta-complete.sql` — the schema of record. The repo copy of
that script is `scripts/dev-reset.sh`.

## The schema of record

`supabase/chitragupta-complete.sql` is generated, not hand-written:

```bash
# on oradb, where pg_dump can reach the database
DATABASE_URL='postgresql://admin:…@127.0.0.1:5432/postgres?sslmode=disable' \
  ./supabase/dump-schema.sh
```

It carries the live schema plus the five configuration tables that are not
tenant data: `plan_limits`, `subscription_pricing`, `seller_config`,
`consent_versions`, `hsn_sac_codes`. Tenant rows are left out on purpose — a
fresh database starts empty.

It is verified against live by restoring it into a scratch database and
comparing a structural fingerprint (tables, columns, constraints, indexes,
policies, sequences, functions) and the grants for `anon`, `authenticated` and
`service_role`. Both must match.

## Applying a migration

Migrations live in `supabase/migrations/` and are applied by hand, in order,
to live:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/migrations/<file>.sql
```

Each file carries its own verification block, so the output says what it did
and fails loudly if the result is not what it should be.

After a migration is on live:

1. regenerate the schema of record (`supabase/dump-schema.sh`) and commit it;
2. rebuild dev (`scripts/dev-reset.sh`) so dev has the change.

## Local development

`wrangler pages dev` reads `wrangler.toml`, whose `[vars]` point at live.
For a local run against dev, put a `.dev.vars` next to `wrangler.toml`:

```
SUPABASE_URL=https://api.vayalabs.in/dev
SUPABASE_SCHEMA=chitragupta
ENVIRONMENT=staging
SUPABASE_ANON_KEY=…
SUPABASE_SERVICE_ROLE_KEY=…
```

`.dev.vars` is git-ignored. Never commit it.
