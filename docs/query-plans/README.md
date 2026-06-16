# Query Plan Evidence

Store PostgreSQL query plans here when preparing a benchmark report.

Recommended filename format:

```text
YYYY-MM-DD-query-name-dataset-size.md
```

Capture plans with:

```sql
EXPLAIN (ANALYZE, BUFFERS)
SELECT ...
```

Or capture the standard PulseOps evidence set from the live Docker database:

```bash
./scripts/capture-query-plans.sh
```

For a benchmark run, pass the run ID and the tenant/project being analyzed:

```bash
RUN_ID=2026-06-16-final-benchmark-smoke \
ORG_ID=00000000-0000-4000-8000-0000000f4241 \
PROJECT_ID=00000000-0000-4000-8000-0000001e8481 \
CACHE_EVIDENCE=docs/benchmarks/evidence/dashboard-cache-2026-06-16-final-benchmark-smoke.json \
pnpm query-plans:capture
```

Each plan file should include:

- Git commit SHA.
- Dataset size and date range.
- PostgreSQL version.
- Relevant indexes and partitions.
- The exact SQL query.
- Full `EXPLAIN (ANALYZE, BUFFERS)` output.
- Short observation about whether partition pruning and expected indexes were used.

Redis cache hits bypass PostgreSQL, so cached GraphQL paths should be documented as a cache evidence note that links to the dashboard cache JSON measurement, not as a PostgreSQL EXPLAIN plan.

`mv_dashboard_metrics` plans are schema evidence only unless a source file in `services/graphql-api/src/` actually queries that materialized view for the same commit. The current GraphQL resolvers use `daily_aggregates`, raw `events`, and Redis-cached resolver responses.
