# PulseOps Article Evidence

This document separates what the repository implements from what still needs a measured benchmark run. Use it as source material for articles, demos, and portfolio writeups without inventing performance numbers.

## Architecture Evidence

PulseOps is an event analytics system with four main runtime paths:

1. Event producers send JSON events to the Fastify ingest API at `POST /api/v1/events` or `POST /api/v1/events/batch`.
2. The ingest API validates payload shape, applies API-key auth, attaches `org_id` and `project_id`, and publishes accepted events to Kafka topic `events-raw`.
3. The worker consumes Kafka messages, writes raw events to PostgreSQL through an idempotency table, and updates daily aggregate rows only for new events.
4. The GraphQL API authenticates `X-API-Key`, serves dashboard queries from `daily_aggregates` when possible, falls back to filtered raw event queries when filters require it, and caches query responses in Redis with tenant/project cache-version keys.

Primary code references:

- Ingest API: `services/ingest-api/src/index.ts`
- Event schema: `services/ingest-api/src/schemas/event.ts`
- Worker: `services/worker/src/index.ts`
- Daily aggregation: `services/worker/src/aggregators/daily.ts`
- GraphQL schema/resolvers: `services/graphql-api/src/schema.ts`, `services/graphql-api/src/resolvers.ts`
- Database initialization: `scripts/init-db.sql`
- Performance migration notes: `migrations/006_performance_optimizations.sql`

## Event Flow

Accepted single events return `202 Accepted` after Kafka publish. Batch events return `202 Accepted` with the accepted count after validating and publishing all messages in the batch. The API does not synchronously wait for PostgreSQL writes, so ingestion acceptance and analytics availability are intentionally decoupled.

Kafka messages are keyed by `org_id:project_id:user/session/event`, which preserves tenant context while spreading a hot tenant across more partition keys than org-only routing. Hot tenants can still concentrate aggregate updates on the same tenant/project metric rows, so Kafka partition distribution and aggregate write contention both need measurement.

## PostgreSQL Writes

The worker first inserts `(org_id, project_id, event_id)` into `event_dedup_keys` inside the same transaction as raw-event and aggregate writes. If that insert conflicts, the worker treats the Kafka message as a duplicate and skips aggregate updates.

For new events, the worker writes into `events`:

- `org_id`
- `project_id`
- `event_name`
- `user_id`
- `session_id`
- `properties`
- `timestamp`

It then increments daily aggregate rows in `daily_aggregates` for:

- `dau`, after inserting a distinct `(org_id, project_id, date, user_id)` row into `daily_active_users`
- `event_count` grouped by `event_name`
- `total_events`

The aggregate table has a uniqueness constraint on `(org_id, project_id, metric_name, date, dimensions)`, allowing `INSERT ... ON CONFLICT ... DO UPDATE` increments.

## Redis Cache

The GraphQL resolvers cache dashboard query results in Redis with keys that include `orgId`, `projectId`, cache version, date range, query type, event name where relevant, and normalized filters. Current resolver TTL is 300 seconds. The worker increments `cache_version:{org_id}:{project_id}` after new aggregate writes so subsequent reads use a fresh cache namespace.

Cacheable paths include:

- `dailyActiveUsers`
- `eventCounts`
- `totalEvents`
- `metrics`
- `eventCountsOverTime`

`recentEvents` currently queries PostgreSQL directly.

Cache invalidation correctness is covered by `tests/integration/cache-correctness.test.ts`. The integration test populates a real Redis cache entry through the GraphQL resolver, processes a real worker event for the same tenant/project, verifies `cache_version:{org_id}:{project_id}` increments, and verifies the next GraphQL read uses the fresh namespace and sees the updated aggregate.

## Kafka Decoupling

Kafka decouples request acceptance from database writes. This lets the ingest API absorb short bursts as long as Kafka accepts messages, while the worker controls database write pressure. Operationally, this means both ingest latency and end-to-end data freshness must be measured:

- Ingest acceptance latency: HTTP request start to `202 Accepted`.
- Queue lag: Kafka produced offset to committed consumer offset.
- Analytics lag: event timestamp or ingestion time to visible aggregate/query result.

Do not claim analytics are real-time unless a benchmark run measures acceptable lag under the stated load.

## Observability Evidence

The ingest API exposes Prometheus text metrics at `GET /metrics`. The endpoint currently includes HTTP request counts and duration, tenant/project-scoped ingest counters, batch ingest counters, Kafka produced/error counters, and PostgreSQL pool gauges. The live integration test `services/ingest-api/tests/integration/ingest.test.ts` verifies that the endpoint emits the core coordination series.

The GraphQL API also exposes `GET /metrics` for resolver duration, resolver counts, API-key auth failures, Redis cache hit/miss counts by query family, and PostgreSQL pool gauges. A checked scrape after two authenticated dashboard queries is saved at `docs/benchmarks/evidence/graphql-metrics-2026-06-16.txt`.

The worker exposes `GET /metrics` on port 3003 for processed events, processing errors, processing duration, cache invalidation count, and PostgreSQL pool gauges. A checked scrape after a 5-event worker catch-up smoke is saved at `docs/benchmarks/evidence/worker-metrics-2026-06-16.txt`. DB write duration remains in structured worker logs as `db_write_duration_ms`; do not claim it is exposed as a Prometheus DB-write histogram until that specific metric is wired and scraped.

## Tenant Mapping

The codebase uses `org_id` and `project_id` as the tenant isolation boundary. Some docs or articles may use the generic term `tenant_id`; in PulseOps that maps to:

| Concept | PulseOps field | Notes |
| --- | --- | --- |
| Tenant | `org_id` | Organization-level boundary from API-key auth. |
| Workspace/app | `project_id` | Project under an organization. |
| Synthetic tenant label | `properties.tenant_id` | Useful for generated benchmark data, not an auth boundary. |

Direct ingest requests cannot choose arbitrary `org_id`; the API attaches it from the authenticated API key. Project-scoped API keys also reject mismatched `project_id` values. Synthetic benchmark JSONL can include tenant metadata for analysis, but production ingest treats API-key auth as the source of truth.

Tenant isolation evidence lives in `tests/integration/tenant-isolation.test.ts`, `tests/integration/graphql-authz.test.ts`, and the live ingest checks in `services/ingest-api/tests/integration/ingest.test.ts`. The ingest integration tests verify that the demo project-scoped API key rejects cross-project single and batch writes.

## Partitions And Indexes

The initial schema partitions `events` by `timestamp` with monthly partitions for the local 90-day benchmark window. Existing indexes support tenant/time and project/time query patterns:

- `idx_events_org_time` on `(org_id, timestamp DESC)`
- `idx_events_project_time` on `(project_id, timestamp DESC)`
- `idx_events_org_project_time` on `(org_id, project_id, timestamp DESC)`
- `idx_events_event_id` on `(org_id, project_id, event_id)`
- `idx_aggregates_lookup` on `(org_id, project_id, date)`
- `idx_aggregates_metric` on `(metric_name, date)`

`migrations/006_performance_optimizations.sql` adds additional index and materialized-view ideas, but benchmark claims should cite the actual migration state used during the run.

## Tenant-Skew Metrics To Capture

Tenant skew is the main stress pattern for this system because Kafka keys, aggregate rows, and cache keys are tenant/project scoped. Benchmark reports should include:

- Tenant distribution: hot, medium, and quiet tenant event counts.
- Hottest tenant share of total events.
- Kafka partition distribution by produced messages and consumer lag.
- PostgreSQL write latency and lock/wait behavior during hot-tenant bursts.
- Aggregate row conflict/update rate for hot `(org_id, project_id, metric_name, date, dimensions)` keys.
- Dashboard query latency for hot tenant vs quiet tenant.
- Cache hit ratio by query family.
- Late-arrival count and duplicate count in the generated workload.

## Benchmark Commands

Generate synthetic JSONL without sending it:

```bash
pnpm --silent benchmark:generate -- --tenants 100 --events 100000 --days 30 --hot-tenant-ratio 0.6 --late-arrival-ratio 0.05 --duplicate-ratio 0.01 --output jsonl > docs/benchmarks/evidence/events.jsonl
```

Send synthetic events directly to a local ingest API:

```bash
API_URL=http://localhost:3001 API_KEY=demo_key_change_this pnpm benchmark:generate -- --tenants 100 --events 10000 --days 7 --hot-tenant-ratio 0.6 --late-arrival-ratio 0.05 --duplicate-ratio 0.01 --output direct
```

Run k6 ingest throughput:

```bash
API_URL=http://localhost:3001 API_KEY=demo_key_change_this pnpm benchmark:ingest
```

Run hot-tenant skew:

```bash
pnpm benchmark:seed-tenants -- --tenants 100 --hot-tenants 1 --medium-tenants 10 --manifest tmp/benchmark-tenants.json
TENANT_KEYS_FILE=tmp/benchmark-tenants.json API_URL=http://localhost:3001 pnpm benchmark:hot-tenant
RUN_ID=<same-run-id> TENANT_KEYS_FILE=tmp/benchmark-tenants.json pnpm benchmark:hot-db -- --require-complete
```

Run dashboard query benchmark:

```bash
GRAPHQL_URL=http://localhost:3002/graphql ORG_ID=00000000-0000-0000-0000-000000000001 PROJECT_ID=00000000-0000-0000-0000-000000000002 pnpm benchmark:dashboard
```

Run cold/warm dashboard cache measurement:

```bash
RUN_ID=cache-smoke WARM_ITERATIONS=12 pnpm benchmark:cache -- --run-id cache-smoke --warm-iterations 12
```

Capture run-scoped PostgreSQL query plans and the GraphQL cache-path note:

```bash
RUN_ID=2026-06-16-final-benchmark-smoke \
ORG_ID=00000000-0000-4000-8000-0000000f4241 \
PROJECT_ID=00000000-0000-4000-8000-0000001e8481 \
CACHE_EVIDENCE=docs/benchmarks/evidence/dashboard-cache-2026-06-16-final-benchmark-smoke.json \
pnpm query-plans:capture
```

Run worker catch-up measurement from HTTP acceptance through Kafka to persisted rows:

```bash
pnpm benchmark:worker -- --run-id worker-catchup-smoke --events 1000 --batch-size 100 --poll-ms 500 --timeout-ms 60000
```

Run the controlled worker retry/offset proof:

```bash
docker compose stop worker
pnpm prove:worker-retry-offsets -- --timeout-ms 120000 --poll-ms 500
docker compose start worker
```

Run backpressure benchmark:

```bash
API_URL=http://localhost:3001 API_KEY=demo_key_change_this pnpm benchmark:backpressure
```

Run the full local benchmark suite and generate an evidence-backed report:

```bash
RUN_ID=local-smoke API_URL=http://localhost:3001 GRAPHQL_URL=http://localhost:3002/graphql API_KEY=demo_key_change_this pnpm benchmark
pnpm benchmark:report -- --run-id local-smoke --output docs/benchmarks/local-smoke-pulseops-benchmark.md
```

Verify the fresh PostgreSQL migration path:

```bash
pnpm db:verify:fresh
```

## Safe Public Claims

These claims are supported by repository evidence:

- PulseOps uses a Fastify ingest API, Kafka queue, worker aggregation process, PostgreSQL storage, Redis query cache, and GraphQL query layer.
- Ingestion is decoupled from PostgreSQL writes by Kafka.
- The data model scopes events and aggregates by `org_id` and `project_id`.
- Raw events are partitioned by timestamp in the initial database schema.
- Dashboard resolvers use Redis caching for several aggregate query paths.
- The repository includes synthetic skew generation and k6 benchmark scripts that can produce evidence for throughput, hot-tenant behavior, dashboard query latency, and backpressure.
- `pnpm db:verify:fresh` runs the migrator against a throwaway PostgreSQL 16 database and proves the fresh local schema path creates expected partitions, materialized dashboard evidence objects, and migration ledger rows without the known duplicate legacy index names. The checked evidence file is `docs/migrations/evidence/fresh-migration-2026-06-16-final-fresh-migration.txt`.
- In the clean full local benchmark report `docs/benchmarks/2026-06-16-clean-full-benchmark.md`, all benchmark suites completed after a Docker volume reset using conservative local rates. The run produced ingest, hot-tenant, hot-tenant DB reconciliation, dashboard, cache, worker catch-up, backpressure, and run-scoped query-plan evidence, and final Kafka lag was 0.
- In the canonical `2026-06-16-final-benchmark-smoke` report, the ingest smoke run accepted 226 HTTP batch requests at 14.96 requests/second with 0% HTTP request failure and p95 request latency of 7.17 ms. This is request acceptance evidence, not immediate-persistence evidence.
- The heavier `2026-06-16-ingest-scale` report is the better source for ingest stress claims. In that local run, 100 RPS for 2 minutes was clean at the HTTP layer, 500 RPS showed stress through 1,119 dropped iterations and 716.94 ms p95 latency, and the 1000 RPS target was not sustained: actual request rate was 469.37 requests/second, dropped iterations were 158,898, HTTP failure rate was 0.739%, and p99 reached 15000.34 ms.
- The same ingest-scale snapshot captured Kafka lag of 10,254,305 messages for consumer group `pulseops-aggregators`. That supports a coordination/backpressure claim, not a claim that all attempted events were persisted or aggregated.
- In that same canonical smoke report, the hot-tenant DB evidence reconciled 249 successful hot-tenant k6 requests with 249 persisted events and Kafka lag 0. The hot tenant class produced 201 of those 249 persisted events.
- The canonical dashboard cache smoke measured a 32.34 ms cold GraphQL dashboard request, then a 1.54 ms warm median and 2.31 ms warm p95 across 5 warm requests after three Redis keys were created for the tenant/project/date range.
- The canonical worker catch-up smoke accepted 200 events through HTTP/Kafka, persisted 200 raw event rows, and returned Kafka lag to 0. The measured persisted rate until caught up was 92.72 events/second for that bounded local workload.
- The 2026-06-16 controlled worker retry proof stopped the compose worker, ran a local worker with a one-shot crash hook after `processEvent` and before Kafka offset commit, and saved `docs/benchmarks/evidence/worker-retry-offsets-2026-06-16-worker-retry-proof-3.json`. In that proof, the worker exited with code 86, the probe event had exactly 1 raw event row, 1 dedupe key, and aggregate value 1 after the crash, Kafka lag was 1 after the crash, replay kept those database counts at 1, and Kafka lag returned to 0.
- `pnpm benchmark:hot-db -- --require-complete` measures persisted hot-tenant distribution, aggregate-key pressure, burst windows, partition spread, representative hot/quiet query plans, an after-run PostgreSQL lock/activity snapshot, and reconciliation between k6 requests, Kafka lag, and persisted rows for a specific `run_id`.
- In the canonical `2026-06-16-final-benchmark-smoke` hot-tenant DB evidence, `pnpm benchmark:hot-db -- --require-complete` reconciled 249 successful hot-tenant k6 requests with 249 persisted hot-test events and Kafka lag 0. The persisted events were 201 hot-class events, 40 quiet-class events, and 8 medium-class events. Evidence: `docs/benchmarks/evidence/hot-tenant-db-2026-06-16-final-benchmark-smoke.json`.
- The final 2026-06-16 smoke report now includes run-scoped query-plan evidence under `docs/query-plans/2026-06-16-final-benchmark-smoke-*.md`. Those files capture the run ID, Git commit, target hot-tenant org/project, row counts, indexes, event partitions, exact SQL, EXPLAIN ANALYZE output, and interpretation. The GraphQL cache-path file explicitly records that Redis cache hits do not have a PostgreSQL EXPLAIN plan and must be cited from the dashboard cache JSON evidence instead.

## Unsafe Public Claims Until Measured

Do not publish these as facts without a dated benchmark report and environment details:

- Specific events-per-second throughput beyond the exact dated run and workload.
- Specific p95 or p99 ingest latency beyond the exact dated run and workload.
- Specific p95 or p99 dashboard query latency.
- Kafka lag limits or dashboard freshness guarantees under load. The ingest-scale report captures a large lag snapshot, but it does not establish a stable upper bound or catch-up SLO.
- General exactly-once processing claims across every crash/rebalance/failure mode. The worker retry proof covers one controlled post-processing/pre-offset-commit replay window.
- PostgreSQL write capacity under hot-tenant skew.
- Production lock/wait behavior from `benchmark:hot-db`; its lock/activity data is an after-run snapshot unless a report explicitly says it sampled continuously during load.
- Redis cache hit ratio in realistic usage. The local cold/warm cache timing exists, but it is not a production cache-hit-ratio measurement.
- Horizontal scalability claims.
- Production availability or SLO claims.

## Article-Ready Paragraph

While building PulseOps, I saw a smaller version of this coordination problem. In the canonical local Docker smoke run on June 16, 2026, the ingest API accepted 226 batch requests at 14.96 requests per second with 0% HTTP request failure and 7.17 ms p95 request latency, while a separate worker catch-up proof accepted 200 events, persisted 200 raw event rows, and returned Kafka lag to 0. In the heavier ingest-scale run, the 1000 RPS target was not sustained locally and Kafka lag reached 10,254,305 messages, which made the coordination boundary explicit: HTTP acceptance was not the same thing as database visibility. The dashboard cache path showed the same issue in another form: one cold GraphQL dashboard request took 32.34 ms and populated three Redis keys; the warm median over 5 repeat requests was 1.54 ms. That is the point: a single incoming event was not just one database write. It entered through a Fastify ingest API, moved through Kafka, was consumed by a worker, written idempotently into partitioned PostgreSQL, aggregated into daily buckets, invalidated Redis-backed GraphQL cache keys, and appeared later in dashboard reads. The lesson was not that PulseOps was operating at massive scale. It was not. The lesson was that even at project scale, the hard part became coordination: ingestion, batching, tenant-aware metrics, cache freshness, dashboard latency, and keeping the database predictable under uneven load.
