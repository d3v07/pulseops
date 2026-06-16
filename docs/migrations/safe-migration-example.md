# Safe Migration Example

This document shows how PulseOps documents performance-oriented PostgreSQL migrations without overstating safety. It includes both a reusable concurrent-index example and the current fresh-schema verification command used for article evidence.

## Current Migration Proof

PulseOps applies `scripts/init-db.sql` first, then SQL files under `migrations/` through `services/ingest-api/scripts/migrate.ts`. The current migration proof command starts a throwaway PostgreSQL 16 container, runs the same migrator against a blank database, and verifies that:

- `schema_migrations` records `006_performance_optimizations.sql` and `007_article_evidence_schema.sql`.
- event partitions are created for the local benchmark window.
- `mv_dashboard_metrics` exists for query-plan evidence.
- expected dashboard/query-plan indexes exist.
- known duplicate legacy objects do not reappear on a fresh install.

Run:

```bash
pnpm db:verify:fresh
```

The command writes raw output to:

```text
docs/migrations/evidence/fresh-migration-<run-id>.txt
```

The checked local evidence file is:

```text
docs/migrations/evidence/fresh-migration-2026-06-16-fresh-migration.txt
```

This proves the local fresh-schema path is reproducible for the checked command and PostgreSQL image. It does not prove online production migration safety for an existing large table.

## Scenario

Add an index for a common dashboard query pattern:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_events_org_project_timestamp
ON events(org_id, project_id, timestamp DESC);
```

## Why This Is Safer

- `CREATE INDEX CONCURRENTLY` avoids taking the same blocking write lock as a normal `CREATE INDEX`.
- `IF NOT EXISTS` makes repeated local/dev runs idempotent.
- The index matches the resolver shape that filters by `org_id`, `project_id`, and date range.

## Remaining Risks

- Concurrent index builds still consume CPU, memory, disk, and I/O.
- The command cannot run inside a transaction block.
- Failed concurrent index builds can leave invalid indexes that need manual cleanup.
- Large tables may need a maintenance window even when writes are not blocked.
- Partitioned tables may require indexes on partitions depending on the PostgreSQL version and table definition.

## Preflight Checks

```sql
SELECT schemaname, relname, n_live_tup
FROM pg_stat_user_tables
WHERE relname = 'events';

SELECT pid, state, wait_event_type, wait_event, query
FROM pg_stat_activity
WHERE datname = current_database();
```

## Execution

Run the index creation as a standalone statement:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_events_org_project_timestamp
ON events(org_id, project_id, timestamp DESC);
```

## Verification

Check that PostgreSQL can use the index for tenant/project date-range queries:

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT COUNT(*)
FROM events
WHERE org_id = '00000000-0000-0000-0000-000000000001'
  AND project_id = '00000000-0000-0000-0000-000000000002'
  AND timestamp >= '2026-06-01'
  AND timestamp < '2026-07-01';
```

Store the plan output under `docs/query-plans/` with the date, schema version, and dataset size.

## Rollback

Rollback is also a standalone concurrent statement:

```sql
DROP INDEX CONCURRENTLY IF EXISTS idx_events_org_project_timestamp;
```

## Public Wording

Safe:

> The migration uses PostgreSQL's concurrent index build to reduce write blocking risk, and the benchmark report includes query plans before and after the change.

Unsafe without evidence:

> The migration is zero-downtime.

> The migration has no production impact.
