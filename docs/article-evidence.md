# PulseOps Article Evidence

This document is the strict evidence guide for using PulseOps in the article "Postgres Scales Until Coordination Becomes the Product."

Do not use it as a hype sheet. A public claim is safe only when it points to a dated benchmark report, evidence JSON, query plan, test, migration, or source file in this repository.

## Publishability Status

The repository has useful local evidence, but no checked-in benchmark report currently qualifies as final publishable performance evidence under the stricter clean-tree rule.

- `docs/benchmarks/2026-06-16-clean-full-benchmark.md` is the best full-suite local run, but it records `Dirty tree | yes`.
- `docs/benchmarks/2026-06-16-ingest-scale-pulseops-benchmark.md` is useful stress evidence, but it also records a dirty tree and should be framed as internal/local stress evidence.
- Future runs now write `docs/benchmarks/evidence/run-metadata-<run-id>.json` before benchmark suites start, so the report generator can distinguish pre-run git cleanliness from evidence files created by the run.

For final article numbers, commit implementation and documentation changes first, rerun the clean benchmark flow, and cite only a report that says `Dirty tree | no`.

## A. Safe Public Claims

These claims are supported by code and repository evidence:

- PulseOps uses a Fastify ingest API, Kafka, a worker process, PostgreSQL, Redis, and a GraphQL dashboard API.
- HTTP ingest acceptance is decoupled from PostgreSQL visibility by Kafka. A `202 Accepted` response means Kafka accepted the message, not that the event is already queryable in PostgreSQL.
- The real authorization and tenant boundary is `org_id` plus `project_id`.
- `tenant_id` exists in some schema objects as a generated compatibility column equal to `org_id`; it is not the auth boundary. `properties.tenant_id` is synthetic benchmark metadata only.
- Raw events are range-partitioned by event `timestamp` with monthly local partitions.
- Dashboard resolvers read aggregate tables when no property filter is needed and fall back to raw `events` for filtered paths or recent events.
- Redis cache keys include `orgId`, `projectId`, cache version, query family, date range, and filters. Cache invalidation is namespace versioning; old keys remain until TTL expiry.
- Worker idempotency is bounded by `event_dedup_keys` and aggregate updates in the `processEvent` transaction. The repo proves duplicate handling and one controlled Kafka replay window, not global exactly-once processing.
- The benchmark suite can produce evidence for ingest acceptance, hot-tenant skew, dashboard query latency, cold-vs-warm cache behavior, worker catch-up, backpressure load, and query plans.
- Materialized dashboard query plans are schema/query-plan evidence only. The current GraphQL resolvers do not read `mv_dashboard_metrics`.

## B. Unsafe Public Claims

Do not publish these claims from current evidence:

- PulseOps is production-ready.
- PulseOps proves production scale, Supabase scale, or a universal Postgres capacity limit.
- PulseOps sustained 1000 RPS end-to-end locally. The heavier ingest-scale run explicitly shows that target was not sustained.
- The local cache timing proves a realistic production cache-hit ratio.
- Kafka lag has a stable SLO or upper bound.
- Dashboard freshness is guaranteed under load.
- The system provides exactly-once processing across every crash, rebalance, broker, network, and database failure mode.
- Horizontal scalability has been demonstrated.
- The materialized view is on the runtime GraphQL dashboard path.
- Backpressure behavior has been fully characterized unless the k6 summary is correlated with Kafka lag, worker catch-up, and database metrics from the same run.

## C. Evidence-Backed Benchmark Numbers

Existing measured numbers can be used for internal review, but final article publication should wait for a clean-tree rerun.

| Evidence | Current measured result | Publish caveat |
| --- | ---: | --- |
| Clean full local benchmark | `docs/benchmarks/2026-06-16-clean-full-benchmark.md` completed ingest, hot tenant, hot DB reconciliation, dashboard, cache, worker catch-up, backpressure, and query-plan capture | Report says `Dirty tree | yes`; rerun after commit before final citation |
| Ingest throughput in clean-full run | 400 requests, 20.00 req/s, p95 8.02 ms, 0.00% HTTP failures | Local request-acceptance number only |
| Hot-tenant DB reconciliation in clean-full run | 424 persisted hot-test events, hot class 349/424, Kafka lag 0 | Local short run; not long-duration contention evidence |
| Dashboard query in clean-full run | 42,324 GraphQL requests, 2115.89 req/s, p95 6.79 ms, 0.00% HTTP failures | Local k6 query mix; not a production dashboard SLO |
| Cache smoke in clean-full run | Cold 115.26 ms, warm median 1.29 ms, warm p95 3.85 ms over 10 warm requests | Same run ID but default demo tenant/project, not the hot tenant; not a cache-hit-ratio claim |
| Worker catch-up in clean-full run | 200 accepted events, 200 persisted rows, final Kafka lag 0, 107.48 persisted events/s until caught up | Bounded local worker catch-up smoke |
| Backpressure k6 in clean-full run | 487 requests, p95 4.31 ms, 0.00% HTTP failures | k6 summary only; needs same-run lag/DB correlation for stronger claims |
| Ingest-scale stress run | 100 RPS was clean at HTTP layer; 500 RPS showed dropped iterations and p95 716.94 ms; 1000 RPS target was not sustained | Dirty-tree stress evidence; use to avoid overclaiming |
| Ingest-scale Kafka lag snapshot | 10,254,305 messages lag for `pulseops-aggregators` | Coordination/backpressure evidence, not a persistence guarantee |

## D. Files Supporting Each Claim

| Claim | Supporting files |
| --- | --- |
| Ingest API publishes to Kafka and returns acceptance | `services/ingest-api/src/index.ts`, `services/ingest-api/src/events.ts`, `tests/load/ingest-throughput.js` |
| API key maps request to tenant/project | `services/ingest-api/src/middleware/auth.ts`, `services/ingest-api/tests/integration/ingest.test.ts` |
| GraphQL rejects cross-tenant reads | `services/graphql-api/src/resolvers.ts`, `tests/integration/tenant-isolation.test.ts`, `tests/integration/graphql-authz.test.ts` |
| Worker inserts idempotently and updates aggregates | `services/worker/src/processing.ts`, `services/worker/src/aggregators/daily.ts`, `tests/integration/idempotency.test.ts` |
| Worker restart/retry does not double-count in covered window | `tests/integration/worker-restart.test.ts`, `scripts/prove-worker-retry-offsets.ts`, `docs/benchmarks/evidence/worker-retry-offsets-2026-06-16-worker-retry-proof-3.json` |
| Late events update event-time bucket | `tests/integration/late-events.test.ts`, `services/worker/src/aggregators/daily.ts` |
| Cache keys include tenant/project/version and TTL | `services/graphql-api/src/resolvers.ts`, `services/worker/src/processing.ts`, `tests/integration/cache-correctness.test.ts`, `scripts/measure-dashboard-cache.ts` |
| Events are partitioned by timestamp | `scripts/init-db.sql`, `migrations/006_performance_optimizations.sql`, `docs/query-plans/2026-06-16-clean-full-benchmark-partition-pruning-24h.md`, `docs/query-plans/2026-06-16-clean-full-benchmark-partition-pruning-30d.md` |
| Index choices are query-plan-backed | `docs/query-plans/2026-06-16-clean-full-benchmark-tenant-dashboard-chosen-index.md`, `docs/query-plans/2026-06-16-clean-full-benchmark-aggregate-daily-dashboard.md` |
| Hot-tenant skew was measured locally | `tests/load/hot-tenant.js`, `scripts/seed-benchmark-tenants.ts`, `scripts/measure-hot-tenant-db.ts`, `docs/benchmarks/evidence/hot-tenant-db-2026-06-16-clean-full-benchmark.json` |
| Worker catch-up was measured locally | `scripts/measure-worker-catchup.ts`, `docs/benchmarks/evidence/worker-catchup-2026-06-16-clean-full-benchmark.json` |
| Ingest-scale stress showed backlog | `docs/benchmarks/2026-06-16-ingest-scale-pulseops-benchmark.md`, `docs/benchmarks/evidence/ingest-scale-snapshot-2026-06-16.json` |
| Observability questions and current gaps | `docs/observability.md` |
| Fresh migration path proof | `docs/migrations/safe-migration-example.md`, `docs/migrations/evidence/fresh-migration-2026-06-16-final-fresh-migration.txt` |

## E. Tenant Terminology

PulseOps uses the following tenant model:

| Term | Meaning in PulseOps |
| --- | --- |
| `org_id` | Organization boundary from API-key auth. This is the primary tenant boundary. |
| `project_id` | Project/workspace boundary under an organization. Project-scoped API keys cannot query or ingest into another project. |
| `tenant_id` generated column | Compatibility/generated column equal to `org_id` in several schema objects. It is not independently authenticated. |
| `properties.tenant_id` | Synthetic benchmark label used by load tests and reports. It is not trusted for authorization. |

Use `tenant` in article prose only as the conceptual label. When discussing implementation, say PulseOps enforces `org_id` and `project_id`.

## F. PostgreSQL Evidence

Confirmed:

- `events` is partitioned by `timestamp`.
- Local partitions are monthly for the benchmark window.
- Main raw-event lookup indexes include `idx_events_org_project_time`, `idx_events_org_time`, `idx_events_project_time`, and generated-column tenant indexes.
- Aggregate lookup indexes include `idx_aggregates_lookup`, `idx_daily_aggregates_org_project_date`, and the uniqueness constraint on `(org_id, project_id, metric_name, date, dimensions)`.
- Query plans are saved under `docs/query-plans/`.

Important caveat:

- `docs/query-plans/2026-06-16-clean-full-benchmark-tenant-dashboard-chosen-index.md` shows PostgreSQL used timestamp-oriented child-partition indexes for the raw `ORDER BY timestamp DESC LIMIT 100` plan, not always the parent `idx_events_org_project_time` name. Do not claim a specific index was used unless the saved `EXPLAIN ANALYZE` file shows it.
- The 24-hour and 30-day partition-pruning plans show child partitions removed and should be cited for partition pruning, not for broad scaling claims.
- The materialized-view plan is not the current GraphQL runtime path.

## G. Kafka And Worker Evidence

Confirmed:

- HTTP acceptance happens after Kafka publish, before PostgreSQL write.
- The worker consumes `events-raw`, calls `processEvent`, and then commits Kafka offsets.
- `processEvent` writes the dedupe key, raw event, daily aggregates, and cache-version bump.
- `scripts/measure-worker-catchup.ts` measures accepted events, persisted rows, polling samples, and Kafka lag after the bounded run.
- `scripts/prove-worker-retry-offsets.ts` covers one real Kafka replay boundary by crashing after `processEvent` and before offset commit.

Do not claim:

- That every possible worker crash/rebalance/network/broker/database failure mode is exactly-once.
- That Kafka lag will stay at 0 under arbitrary load.
- That HTTP acceptance latency equals analytics visibility latency.

## H. Cache Evidence

Confirmed:

- Cache keys include `orgId`, `projectId`, version, query family, date range, event name where relevant, and normalized filters.
- Cache TTL is 300 seconds.
- The worker invalidates by incrementing `cache_version:{org_id}:{project_id}`.
- Old cache keys remain until TTL expiry; the integration test proves this by checking the old `v0` key after a `v1` namespace is created.
- The cache benchmark measures one cold request after local cache clearing, then repeated warm requests.

Do not claim:

- Realistic production cache-hit ratio.
- Global cache invalidation.
- Cache correctness for query families not covered by tests.

## I. Correctness Tests

The following integration tests exist:

- `tests/integration/idempotency.test.ts`
- `tests/integration/late-events.test.ts`
- `tests/integration/worker-restart.test.ts`
- `tests/integration/tenant-isolation.test.ts`
- `tests/integration/graphql-authz.test.ts`
- `tests/integration/cache-correctness.test.ts`

The direct integration tests mostly exercise `processEvent` and resolver behavior. The stronger Kafka replay proof is the manual script `scripts/prove-worker-retry-offsets.ts` plus its saved evidence JSON.

## J. Clean Benchmark Flow

Before a final publishable benchmark, check:

```bash
git status --short
```

If anything is dirty because implementation or docs changed, stop and commit first. Do not call a dirty-tree run final article evidence.

Clean local flow:

```bash
docker compose down -v
docker compose up -d --build
pnpm db:migrate
pnpm db:seed
pnpm health
pnpm test
pnpm test:integration
pnpm typecheck
pnpm lint
```

Seed benchmark tenants:

```bash
pnpm benchmark:seed-tenants -- --tenants 100 --hot-tenants 1 --medium-tenants 10 --manifest tmp/clean-benchmark-tenants.json
```

Run the conservative full benchmark:

```bash
RUN_ID=YYYY-MM-DD-clean-full-benchmark \
TENANT_KEYS_FILE=tmp/clean-benchmark-tenants.json \
API_URL=http://localhost:3001 \
GRAPHQL_URL=http://localhost:3002/graphql \
RATE=20 \
DURATION=20s \
BATCH_SIZE=20 \
START_RATE=5 \
PEAK_RATE=20 \
RAMP_DURATION=5s \
HOLD_DURATION=15s \
RAMP_DOWN_DURATION=5s \
VUS=10 \
SLEEP_SECONDS=0 \
BURST_RATE=20 \
BURST_RAMP=5s \
BURST_HOLD=15s \
RECOVERY_RATE=5 \
RECOVERY=10s \
PREALLOCATED_VUS=30 \
MAX_VUS=100 \
EVENTS=200 \
TIMEOUT_MS=120000 \
POLL_MS=500 \
WARM_ITERATIONS=10 \
pnpm benchmark
```

Generate the report and query plans:

```bash
RUN_ID=YYYY-MM-DD-clean-full-benchmark pnpm benchmark:report -- --run-id YYYY-MM-DD-clean-full-benchmark --force
RUN_ID=YYYY-MM-DD-clean-full-benchmark ./scripts/capture-query-plans.sh
```

The resulting report must say:

```text
Dirty tree | no
```

## K. Article Paragraph

Current checked-in evidence supports a no-number paragraph. Do not paste measured performance numbers into the article until a fresh report records `Dirty tree | no`.

Safe paragraph today:

While building PulseOps, I saw a smaller project-scale version of the coordination problem. A single incoming event was not just one database write. It entered through a Fastify ingest API, was accepted after Kafka publish, consumed by a worker, written idempotently into partitioned PostgreSQL, aggregated into daily buckets, and later served through Redis-versioned GraphQL dashboard cache paths. The point was not that PulseOps operated at massive scale. It did not. The useful lesson was that HTTP acceptance, queue lag, database visibility, tenant-aware metrics, cache freshness, and dashboard latency are different stages, and each one needs to be coordinated. Postgres did not become less important; it became too important to leave alone, because the surrounding platform decides how truth is routed, cached, migrated, observed, and recovered.

After a clean-tree benchmark exists, add exactly one sentence with numbers from that one report, for example:

```text
In a clean local Docker benchmark on <date>, <single-run measured result from docs/benchmarks/...>.
```
