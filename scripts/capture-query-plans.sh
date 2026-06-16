#!/usr/bin/env bash
set -euo pipefail

OUT_DIR="${OUT_DIR:-docs/query-plans}"
DB_CONTAINER="${DB_CONTAINER:-pulseops-postgres}"
DB_USER="${DB_USER:-pulseops}"
DB_NAME="${DB_NAME:-pulseops_dev}"
RUN_ID="${RUN_ID:-}"
STAMP="${STAMP:-${RUN_ID:-$(date +%F)}}"
ORG_ID="${ORG_ID:-00000000-0000-0000-0000-000000000001}"
PROJECT_ID="${PROJECT_ID:-00000000-0000-0000-0000-000000000002}"
CACHE_EVIDENCE="${CACHE_EVIDENCE:-}"

if [[ -n "$RUN_ID" && ! "$RUN_ID" =~ ^[A-Za-z0-9._-]+$ ]]; then
  echo "RUN_ID may only contain letters, numbers, dots, underscores, and hyphens: $RUN_ID" >&2
  exit 1
fi

if [[ ! "$ORG_ID" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]; then
  echo "ORG_ID must be a UUID: $ORG_ID" >&2
  exit 1
fi

if [[ ! "$PROJECT_ID" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]]; then
  echo "PROJECT_ID must be a UUID: $PROJECT_ID" >&2
  exit 1
fi

mkdir -p "$OUT_DIR"

psql_exec() {
  docker exec "$DB_CONTAINER" psql -X -U "$DB_USER" -d "$DB_NAME" "$@"
}

capture_plan() {
  local name="$1"
  local title="$2"
  local query="$3"
  local interpretation="$4"
  local file="$OUT_DIR/${STAMP}-${name}.md"

  {
    echo "# $title"
    echo
    echo "Captured: $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
    echo "Run ID: ${RUN_ID:-not set}"
    echo "Git commit: $(git rev-parse HEAD 2>/dev/null || echo unknown)"
    echo "Command: RUN_ID=${RUN_ID:-} ./scripts/capture-query-plans.sh"
    echo "Target org_id: $ORG_ID"
    echo "Target project_id: $PROJECT_ID"
    echo
    echo "## PostgreSQL Version"
    echo
    echo '```text'
    psql_exec -Atc "SHOW server_version;"
    echo '```'
    echo
    echo "## Benchmark Run Counts"
    echo
    echo '```text'
    if [[ -n "$RUN_ID" ]]; then
      psql_exec -Atc "SELECT 'events_for_run_id=' || count(*) FROM events WHERE properties->>'run_id' = '$RUN_ID'; SELECT 'target_tenant_events_for_run_id=' || count(*) FROM events WHERE properties->>'run_id' = '$RUN_ID' AND org_id = '$ORG_ID' AND project_id = '$PROJECT_ID';"
    else
      echo "RUN_ID not supplied; run-specific counts not captured."
    fi
    echo '```'
    echo
    echo "## Table Row Counts"
    echo
    echo '```text'
    psql_exec -Atc "SELECT 'events=' || count(*) FROM events; SELECT 'daily_aggregates=' || count(*) FROM daily_aggregates; SELECT 'hourly_aggregates=' || count(*) FROM hourly_aggregates; SELECT 'mv_dashboard_metrics=' || count(*) FROM mv_dashboard_metrics;"
    echo '```'
    echo
    echo "## Relevant Indexes"
    echo
    echo '```text'
    psql_exec -Atc "SELECT tablename || ': ' || indexname || ' => ' || indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('events', 'daily_aggregates', 'hourly_aggregates', 'mv_dashboard_metrics') ORDER BY tablename, indexname;"
    echo '```'
    echo
    echo "## Event Partitions"
    echo
    echo '```text'
    psql_exec -Atc "SELECT inhrelid::regclass::text FROM pg_inherits WHERE inhparent = 'events'::regclass ORDER BY 1;"
    echo '```'
    echo
    echo "## Query"
    echo
    echo '```sql'
    echo "$query"
    echo '```'
    echo
    echo "## EXPLAIN ANALYZE"
    echo
    echo '```text'
    psql_exec -v ON_ERROR_STOP=1 -c "$query"
    echo '```'
    echo
    echo "## Interpretation"
    echo
    echo "$interpretation"
  } > "$file"

  echo "$file"
}

capture_cache_note() {
  local file="$OUT_DIR/${STAMP}-graphql-cache-path.md"
  local evidence_file="${CACHE_EVIDENCE:-docs/benchmarks/evidence/dashboard-cache-${RUN_ID}.json}"

  {
    echo "# Dashboard Cache Evidence Note"
    echo
    echo "Captured: $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
    echo "Run ID: ${RUN_ID:-not set}"
    echo "Git commit: $(git rev-parse HEAD 2>/dev/null || echo unknown)"
    echo "Target org_id: $ORG_ID"
    echo "Target project_id: $PROJECT_ID"
    echo
    echo "## Benchmark Run Counts"
    echo
    echo '```text'
    if [[ -n "$RUN_ID" ]]; then
      psql_exec -Atc "SELECT 'events_for_run_id=' || count(*) FROM events WHERE properties->>'run_id' = '$RUN_ID'; SELECT 'target_tenant_events_for_run_id=' || count(*) FROM events WHERE properties->>'run_id' = '$RUN_ID' AND org_id = '$ORG_ID' AND project_id = '$PROJECT_ID';"
    else
      echo "RUN_ID not supplied; run-specific counts not captured."
    fi
    echo '```'
    echo
    echo "## Table Row Counts"
    echo
    echo '```text'
    psql_exec -Atc "SELECT 'events=' || count(*) FROM events; SELECT 'daily_aggregates=' || count(*) FROM daily_aggregates; SELECT 'hourly_aggregates=' || count(*) FROM hourly_aggregates; SELECT 'mv_dashboard_metrics=' || count(*) FROM mv_dashboard_metrics;"
    echo '```'
    echo
    echo "## Relevant Indexes"
    echo
    echo '```text'
    psql_exec -Atc "SELECT tablename || ': ' || indexname || ' => ' || indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('events', 'daily_aggregates', 'hourly_aggregates', 'mv_dashboard_metrics') ORDER BY tablename, indexname;"
    echo '```'
    echo
    echo "## GraphQL Query Text"
    echo
    echo '```graphql'
    echo "query DashboardCacheBenchmark(\$orgId: ID!, \$projectId: ID!, \$startDate: Date!, \$endDate: Date!) {"
    echo "  metrics(orgId: \$orgId, projectId: \$projectId, startDate: \$startDate, endDate: \$endDate) {"
    echo "    totalEvents"
    echo "    dailyActiveUsers { date value }"
    echo "    topEvents { eventName count }"
    echo "    dateRange { start end }"
    echo "  }"
    echo "}"
    echo '```'
    echo
    echo "## EXPLAIN ANALYZE"
    echo
    echo "No PostgreSQL EXPLAIN ANALYZE is recorded for cached vs uncached GraphQL timing. The warm path is served through Redis and resolver-level cache behavior, so a PostgreSQL plan would not represent the cached request."
    echo
    echo "## Dashboard Cache Evidence"
    echo
    if [[ -n "$RUN_ID" && -f "$evidence_file" ]]; then
      echo "Run-scoped cache evidence: \`$evidence_file\`."
    elif [[ -n "$RUN_ID" ]]; then
      echo "Expected run-scoped cache evidence file was not found: \`$evidence_file\`."
    else
      echo "Set RUN_ID to link this note to a run-scoped dashboard cache evidence file."
    fi
    echo
    echo "## Interpretation"
    echo
    echo "Use the dashboard cache JSON evidence for cold and warm GraphQL timings. Use the PostgreSQL plans in the other files from this run for database access paths; do not invent a cached GraphQL EXPLAIN plan."
  } > "$file"

  echo "$file"
}

capture_plan \
  "tenant-dashboard-index-disabled" \
  "Tenant Dashboard Raw Event Query With Index Scans Disabled" \
  "BEGIN;
SET LOCAL enable_indexscan = off;
SET LOCAL enable_bitmapscan = off;
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, event_id, event_name, user_id, session_id, timestamp, properties
FROM events
WHERE org_id = '$ORG_ID'
  AND project_id = '$PROJECT_ID'
  AND timestamp >= NOW() - INTERVAL '7 days'
ORDER BY timestamp DESC
LIMIT 100;
ROLLBACK;" \
  "Index and bitmap scans are disabled in this session to show the cost shape when PostgreSQL cannot use the tenant/time access path. This is not a dropped-index benchmark; it is planner-controlled evidence for comparison."

capture_plan \
  "tenant-dashboard-chosen-index" \
  "Tenant Dashboard Raw Event Query With Chosen Indexes" \
  "EXPLAIN (ANALYZE, BUFFERS)
SELECT id, event_id, event_name, user_id, session_id, timestamp, properties
FROM events
WHERE org_id = '$ORG_ID'
  AND project_id = '$PROJECT_ID'
  AND timestamp >= NOW() - INTERVAL '7 days'
ORDER BY timestamp DESC
LIMIT 100;" \
  "This is the normal tenant dashboard raw-event access path for this run. Use this plan to verify whether PostgreSQL chooses the tenant/project/timestamp index or another timestamp-oriented partition index, and how many partition children are touched."

capture_plan \
  "partition-pruning-24h" \
  "Partition Pruning Over Last 24 Hours" \
  "EXPLAIN (ANALYZE, BUFFERS)
SELECT COUNT(*) AS events_in_window
FROM events
WHERE org_id = '$ORG_ID'
  AND project_id = '$PROJECT_ID'
  AND timestamp >= NOW() - INTERVAL '24 hours'
  AND timestamp < NOW();" \
  "This query demonstrates the partition set touched for a narrow dashboard window. Compare the child tables and subplans removed here with the 30-day plan from the same run."

capture_plan \
  "partition-pruning-30d" \
  "Partition Pruning Over Last 30 Days" \
  "EXPLAIN (ANALYZE, BUFFERS)
SELECT COUNT(*) AS events_in_window
FROM events
WHERE org_id = '$ORG_ID'
  AND project_id = '$PROJECT_ID'
  AND timestamp >= NOW() - INTERVAL '30 days'
  AND timestamp < NOW();" \
  "This 30-day query is the broader scan/pruning comparison for the 24-hour plan from the same run. With monthly local partitions, it can touch more than one child partition depending on the date and available benchmark rows."

capture_plan \
  "aggregate-daily-dashboard" \
  "Daily Aggregate Dashboard Query" \
  "EXPLAIN (ANALYZE, BUFFERS)
SELECT date, metric_name, SUM(metric_value) AS metric_value
FROM daily_aggregates
WHERE org_id = '$ORG_ID'
  AND project_id = '$PROJECT_ID'
  AND metric_name IN ('dau', 'event_count', 'total_events')
  AND date >= CURRENT_DATE - INTERVAL '90 days'
GROUP BY date, metric_name
ORDER BY date ASC, metric_name ASC;" \
  "This plan is the dashboard aggregate read path. It should touch aggregate rows rather than raw event rows."

capture_plan \
  "materialized-dashboard" \
  "Materialized Dashboard Metrics Query Schema Evidence" \
  "EXPLAIN (ANALYZE, BUFFERS)
SELECT date, event_count, unique_users, unique_sessions, events_by_name
FROM mv_dashboard_metrics
WHERE org_id = '$ORG_ID'
  AND project_id = '$PROJECT_ID'
  AND date >= CURRENT_DATE - INTERVAL '30 days'
ORDER BY date DESC;" \
  "This plan captures the materialized dashboard view as schema/query-plan evidence only. The current GraphQL resolvers do not read mv_dashboard_metrics; runtime dashboard paths are daily_aggregates, raw events, and Redis-cached resolver results."

capture_cache_note
