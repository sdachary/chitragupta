#!/usr/bin/env bash
# Regenerate supabase/chitragupta-complete.sql from the live database.
#
# The complete-schema file is a GENERATED artefact. It used to be a hand-kept
# concatenation of the early migration files, and it drifted: it carried 17 of
# the 34 tables the product actually runs on, so a fresh database built from it
# was missing businesses, users, transactions, invoices and the plan tables.
# It is now dumped from the database that runs the product, so it cannot drift
# again.
#
# USAGE
#   DATABASE_URL=postgresql://... ./supabase/dump-schema.sh
#
# It dumps the chitragupta schema plus the five configuration tables that are
# not tenant data. Tenant tables are deliberately left out: a fresh database
# must start empty.
set -euo pipefail

DATABASE_URL="${DATABASE_URL:?set DATABASE_URL to the database to dump}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="$HERE/chitragupta-complete.sql"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

CONFIG_TABLES=(plan_limits subscription_pricing seller_config consent_versions hsn_sac_codes)

TABLE_ARGS=()
for t in "${CONFIG_TABLES[@]}"; do
  # The pattern must be schema-qualified: an unqualified name matches the
  # tables of the same name in EVERY exposed schema, and pg_dump then refuses
  # the combination outright.
  TABLE_ARGS+=(--table="chitragupta.$t")
done

# --no-owner drops the "OWNER TO admin" lines. --no-privileges is NOT used:
# the grants are part of the schema of record. PostgREST reads through the
# anon, authenticated and service_role roles, so a database restored without
# them answers "permission denied" to every request.
pg_dump "$DATABASE_URL" --schema-only --no-owner -n chitragupta > "$TMP/schema.sql"
pg_dump "$DATABASE_URL" --data-only --inserts --no-owner -n chitragupta "${TABLE_ARGS[@]}" > "$TMP/data.sql"

{
  cat <<'HEADER'
-- ============================================================================
-- CHITRAGUPTA-COMPLETE.SQL — the schema of record
--
-- GENERATED FILE. Do not edit it by hand; edit supabase/migrations/ and
-- regenerate with supabase/dump-schema.sh.
--
-- What it is: the chitragupta schema exactly as the live database has it,
-- plus the five configuration tables that are not tenant data —
-- plan_limits, subscription_pricing, seller_config, consent_versions and
-- hsn_sac_codes.
--
-- What it is NOT:
--   * Not idempotent. It creates objects; running it against a database that
--     already has them fails. For a fresh database only.
--   * Not a migration path. supabase/migrations/ is that. The order matters
--     and each file is applied once.
--
-- It used to be a hand-kept concatenation of the early migration files, and
-- it had drifted badly: 17 of the 34 tables the product runs on were missing,
-- so a fresh database built from it could not hold a business, a user or a
-- transaction. Dumping instead of hand-writing is what stops that recurring.
--
-- Run with:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/chitragupta-complete.sql
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS chitragupta;
GRANT USAGE ON SCHEMA chitragupta TO anon, authenticated, service_role;

HEADER
  # The \restrict markers are a psql-injection guard for untrusted dumps. This
  # file is ours and is never piped from somewhere else, so they are noise.
  # The dump's own "CREATE SCHEMA chitragupta" goes too — the header above
  # creates it with IF NOT EXISTS.
  grep -v '^\\restrict ' "$TMP/schema.sql" \
    | grep -v '^\\unrestrict ' \
    | sed 's/^CREATE SCHEMA chitragupta;$/-- (schema created above)/'
  printf '\n-- ============================================================================\n'
  printf -- '-- Configuration and reference data. Not tenant data.\n'
  printf -- '-- ============================================================================\n\n'
  grep -v '^\\restrict ' "$TMP/data.sql" | grep -v '^\\unrestrict '
  printf '\nNOTIFY pgrst, '"'"'reload schema'"'"';\n'
} > "$OUT"

echo "wrote $OUT ($(wc -l < "$OUT") lines)"
