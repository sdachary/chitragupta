#!/usr/bin/env bash
# Rebuild the chitragupta development database.
#
# Dev is a separate DATABASE on the same server: the same schema as live, no
# tenant data, and no route to the live tables. Resetting it is dropping and
# recreating it from the schema of record — one command, instead of a
# table-by-table wipe.
#
# USAGE
#   DATABASE_URL=postgresql://admin:...@127.0.0.1:5432/postgres?sslmode=disable \
#     ./scripts/dev-reset.sh
#
# It must run where psql can reach the server — oradb. The schema of record
# it loads is supabase/chitragupta-complete.sql, which is generated from the
# live database by supabase/dump-schema.sh. Regenerate that file after every
# migration applied to live, or dev will not have the change.
#
# The dev PostgREST is a separate container on 127.0.0.1:3005
# (/opt/supabase/start-dev.sh on oradb). It reconnects to the new database on
# its own, but a restart is cheap and makes the reset obvious in the logs.
set -euo pipefail

DATABASE_URL="${DATABASE_URL:?set DATABASE_URL to the maintenance database of the server}"
DEV_DB="${DEV_DB:-chitragupta_dev}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCHEMA_FILE="${SCHEMA_FILE:-$HERE/../supabase/chitragupta-complete.sql}"
# When the script is deployed on oradb (as /opt/scripts/dev-reset.sh) the
# repo-relative path does not exist; the schema of record is copied to
# /opt/supabase/chitragupta-complete.sql there.
if [ ! -f "$SCHEMA_FILE" ] && [ -f /opt/supabase/chitragupta-complete.sql ]; then
  SCHEMA_FILE=/opt/supabase/chitragupta-complete.sql
fi

if [ ! -f "$SCHEMA_FILE" ]; then
  echo "schema of record not found: $SCHEMA_FILE" >&2
  exit 1
fi

# Split the URL into "base" and "query" so the dev database can be addressed
# with the same credentials and options.
BASE="${DATABASE_URL%/*}"
QUERY=""
case "$DATABASE_URL" in
  *\?*) QUERY="?${DATABASE_URL#*\?}" ;;
esac
DEV_URL="${BASE}/${DEV_DB}${QUERY}"

echo "--- dropping $DEV_DB ---"
# Connections are terminated first: PostgREST holds one open, and a database
# with live connections cannot be dropped.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$DEV_DB' AND pid <> pg_backend_pid();" \
  -c "DROP DATABASE IF EXISTS $DEV_DB;"

echo "--- creating $DEV_DB ---"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE $DEV_DB;"

echo "--- loading the schema of record ---"
psql "$DEV_URL" -v ON_ERROR_STOP=1 -q -f "$SCHEMA_FILE"

echo "--- done: $DEV_DB is empty and carries the live schema ---"
psql "$DEV_URL" -v ON_ERROR_STOP=1 -Atc "
  SELECT 'tables=' || count(*) FROM information_schema.tables WHERE table_schema = 'chitragupta';
" -c "
  SELECT 'tenant users=' || count(*) FROM chitragupta.users;
" -c "
  SELECT 'plans=' || count(*) FROM chitragupta.plan_limits;
"
