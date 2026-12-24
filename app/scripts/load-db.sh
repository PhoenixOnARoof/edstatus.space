#!/usr/bin/env bash
# Loads schema and backdata into an empty database, in one transaction.
# schema.sql drops tables and seed.sql truncates them, so this refuses to run if any table exists.
# Usage: DATABASE_URL=postgres://... load-db.sh /path/to/backdata
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"
dir=$(cd "${1:?usage: load-db.sh BACKDATA_DIR}" && pwd)
export PGTZ=UTC PGOPTIONS='-c client_min_messages=warning'

existing=$(psql "$DATABASE_URL" -XAtc "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r','p','v','m') AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'")
if [ "$existing" != 0 ]; then
  echo "refusing: database already has $existing tables or views" >&2
  exit 1
fi

# The files carry their own BEGIN/COMMIT; strip those so everything commits or rolls back together.
{
  echo 'BEGIN;'
  sed -E '/^(BEGIN|COMMIT);$/d' "$dir/schema.sql" "$dir/seed.sql"
  echo "COPY status_samples (sampled_at,source,http_status,reachable,api_status,api_code,message,latency_ms,error_code,origin) FROM STDIN WITH (FORMAT csv, HEADER true);"
  cat "$dir/status_samples.csv"
  echo '\.'
  echo 'COMMIT;'
  echo 'ANALYZE;'
} | psql "$DATABASE_URL" -Xq -v ON_ERROR_STOP=1

psql "$DATABASE_URL" -X -c "SELECT origin, count(*) FROM status_samples GROUP BY 1 ORDER BY 1"
