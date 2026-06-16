#!/usr/bin/env bash
set -euo pipefail

RUN_ID="${RUN_ID:-$(date -u +%Y-%m-%dT%H-%M-%SZ)}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:16-alpine}"
HOST_PORT="${HOST_PORT:-}"
CONTAINER_NAME="${CONTAINER_NAME:-pulseops-migration-proof-${RUN_ID//[^a-zA-Z0-9]/-}}"
OUTPUT="${OUTPUT:-docs/migrations/evidence/fresh-migration-${RUN_ID}.txt}"
DB_USER="pulseops"
DB_PASSWORD="dev_password_change_in_production"
DB_NAME="pulseops_dev"

mkdir -p "$(dirname "$OUTPUT")"
: > "$OUTPUT"

log() {
  printf '%s\n' "$*" | tee -a "$OUTPUT"
}

cleanup() {
  docker stop "$CONTAINER_NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

log "# Fresh Migration Verification"
log ""
log "run_id: ${RUN_ID}"
log "postgres_image: ${POSTGRES_IMAGE}"
log "container: ${CONTAINER_NAME}"
log "host_port_requested: ${HOST_PORT:-auto}"
log ""

if [[ -n "$HOST_PORT" ]]; then
  PORT_SPEC="127.0.0.1:${HOST_PORT}:5432"
else
  PORT_SPEC="127.0.0.1::5432"
fi

docker run --rm -d \
  --name "$CONTAINER_NAME" \
  -e "POSTGRES_USER=${DB_USER}" \
  -e "POSTGRES_PASSWORD=${DB_PASSWORD}" \
  -e "POSTGRES_DB=${DB_NAME}" \
  -p "$PORT_SPEC" \
  "$POSTGRES_IMAGE" >/dev/null

if [[ -z "$HOST_PORT" ]]; then
  HOST_PORT="$(docker port "$CONTAINER_NAME" 5432/tcp | awk -F: 'NR == 1 { print $NF }')"
fi

log "host_port_actual: ${HOST_PORT}"

for _ in $(seq 1 60); do
  if docker exec "$CONTAINER_NAME" pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

docker exec "$CONTAINER_NAME" pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null

log "## Migration Output"
DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@localhost:${HOST_PORT}/${DB_NAME}" \
  pnpm --filter @pulseops/ingest-api db:migrate 2>&1 | tee -a "$OUTPUT"

psql_temp() {
  docker exec "$CONTAINER_NAME" psql -X -U "$DB_USER" -d "$DB_NAME" -tAc "$1"
}

log ""
log "## Schema Checks"

migrations="$(psql_temp "SELECT string_agg(filename, ', ' ORDER BY filename) FROM schema_migrations;")"
partition_count="$(psql_temp "SELECT count(*) FROM pg_inherits WHERE inhparent = 'events'::regclass;")"
materialized_view="$(psql_temp "SELECT to_regclass('public.mv_dashboard_metrics') IS NOT NULL;")"
expected_indexes="$(psql_temp "SELECT string_agg(indexname, ', ' ORDER BY indexname) FROM pg_indexes WHERE schemaname = 'public' AND indexname IN ('idx_events_org_project_time', 'idx_events_tenant_metric_time', 'idx_events_event_id_time', 'idx_mv_dashboard_unique');")"
unwanted_objects="$(psql_temp "
WITH unwanted(name) AS (
  VALUES
    ('idx_api_keys_key_fingerprint'),
    ('idx_api_keys_key_hash'),
    ('idx_api_keys_org_id'),
    ('idx_events_user_id_time'),
    ('idx_events_session_id'),
    ('events_event_id_timestamp_key')
),
objects AS (
  SELECT indexname AS name FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL
  SELECT conname AS name FROM pg_constraint WHERE connamespace = 'public'::regnamespace
)
SELECT COALESCE(string_agg(objects.name, ', ' ORDER BY objects.name), '')
FROM objects
JOIN unwanted USING (name);
")"

log "schema_migrations: ${migrations}"
log "event_partitions: ${partition_count}"
log "mv_dashboard_metrics_exists: ${materialized_view}"
log "expected_indexes: ${expected_indexes}"
log "unwanted_duplicate_objects: ${unwanted_objects:-none}"

if [[ "$migrations" != "006_performance_optimizations.sql, 007_article_evidence_schema.sql" ]]; then
  log "FAIL: migration ledger did not contain the expected migration files"
  exit 1
fi

if [[ "$partition_count" -lt 6 ]]; then
  log "FAIL: expected at least 6 event partitions for the local benchmark window"
  exit 1
fi

if [[ "$materialized_view" != "t" ]]; then
  log "FAIL: mv_dashboard_metrics was not created"
  exit 1
fi

if [[ "$expected_indexes" != "idx_events_event_id_time, idx_events_org_project_time, idx_events_tenant_metric_time, idx_mv_dashboard_unique" ]]; then
  log "FAIL: expected benchmark/query-plan indexes were not present"
  exit 1
fi

if [[ -n "$unwanted_objects" ]]; then
  log "FAIL: fresh migration produced duplicate legacy objects: ${unwanted_objects}"
  exit 1
fi

log ""
log "PASS: fresh migration produced the expected schema without known duplicate index/constraint drift."
