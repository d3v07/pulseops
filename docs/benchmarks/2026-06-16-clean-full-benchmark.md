# PulseOps Benchmark Report: 2026-06-16

Status: evidence-backed local report for run ID `2026-06-16-clean-full-benchmark`; dirty-tree evidence; not production-scale

Publishability: not final publishable article evidence because this report records `Dirty tree | yes`. Use it for review and methodology, then rerun from a clean commit before citing final numbers publicly.

## Environment

| Field | Value |
| --- | --- |
| Git commit | `112ba0414fa55bb431e814441e85ebd925107347` |
| Dirty tree | yes |
| Machine | Apple M4 Pro, 12 logical CPUs, 24.00 GiB host memory |
| Docker resources | 12 CPUs, 7.65 GiB |
| OS | Darwin 25.5.0 arm64 |
| Node.js version | v25.3.0 |
| PostgreSQL version | 16.13 |
| Redis version | v=7.4.8 |
| Kafka version | 4.2.0 |
| PostgreSQL row count | 18364 raw events |
| Daily aggregate row count | 628 rows |
| Event partitions | 7 child partitions |
| k6 version | k6 v2.0.0+dirty (commit/8c3be52cc1-dirty, go1.26.3, linux/arm64) (Docker fallback image grafana/k6:2.0.0) |
| Dataset | local Docker dataset at report generation time |

The dashboard cache measurement in this run used the default demo org/project, while the hot-tenant and run-scoped raw-event query plans target a seeded benchmark org/project. Treat the cache row as same-run local cache-path evidence, not as the hot tenant's cache latency.

## Commands

```bash
# Command matching the run-specific evidence files currently present in this report:
RUN_ID=2026-06-16-clean-full-benchmark pnpm benchmark
RUN_ID=2026-06-16-clean-full-benchmark pnpm benchmark:report -- --run-id 2026-06-16-clean-full-benchmark --force

# Full-suite command, if you want every row populated:
RUN_ID=2026-06-16-clean-full-benchmark pnpm benchmark
```

The actual clean full benchmark run used conservative local settings to avoid recreating the previous multi-million-message Kafka backlog:

```bash
RUN_ID=2026-06-16-clean-full-benchmark \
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

Run-specific evidence files found for this report: ingest, hot, hotDb, dashboard, cache, worker, backpressure.
If only part of the suite was run, missing evidence stays marked as `not found` below.

## Final Validation Gates

| Gate | Result | Evidence |
| --- | --- | --- |
| Pre-reset evidence preservation | passed | `docs/benchmarks/evidence/pre-reset-state-2026-06-16-final-validation.json` |
| Clean reset | passed | `docker compose down -v`, then `docker compose up -d --build` |
| Migration and seed | passed | `pnpm db:migrate && pnpm db:seed` |
| Health check | passed | `pnpm health`; PostgreSQL, Redis, Kafka, ingest API, GraphQL API, and worker healthy |
| Unit tests | passed | `pnpm test` |
| Integration tests | passed | `pnpm test:integration` |
| Load test | passed | `RUN_ID=2026-06-16-clean-test-load RATE=20 DURATION=10s BATCH_SIZE=20 pnpm test:load`; 201 requests, 0% HTTP failures, p95 4.42 ms |
| Typecheck | passed | `pnpm typecheck` |
| Lint | passed with warnings | `pnpm lint`; 0 errors, existing warnings remain |
| Full benchmark | passed | `RUN_ID=2026-06-16-clean-full-benchmark ... pnpm benchmark`; all suites produced evidence files |
| Query plans | passed | `RUN_ID=2026-06-16-clean-full-benchmark ./scripts/capture-query-plans.sh`; run-scoped files saved under `docs/query-plans/` |
| Final Kafka lag | passed | `pulseops-aggregators` lag was 0 across 3 `events-raw` partitions after validation |

## Results

| Test | Command | Throughput | p50 latency | p95 latency | p99 latency | Error rate | Kafka lag | DB notes | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ingest throughput | `pnpm benchmark:ingest` | 20.00 req/s | 3.39 ms | 8.02 ms | 10.54 ms | 0.00% | not measured by this k6 row | 400 requests | Measured; docs/benchmarks/evidence/ingest-throughput-2026-06-16-clean-full-benchmark.json |
| Hot tenant | `pnpm benchmark:hot-tenant` | 16.96 req/s | 4.12 ms | 6.83 ms | 8.21 ms | 0.00% | not measured by this k6 row | 424 requests | Measured; docs/benchmarks/evidence/hot-tenant-2026-06-16-clean-full-benchmark.json |
| Hot tenant DB evidence | `pnpm benchmark:hot-db` | 424 persisted hot-test events | n/a | n/a | n/a | 0 unmatched requests | 0 | hot raw count 0.17 ms; quiet raw count 0.06 ms; 0 waiting locks at snapshot; hot 349/424; max hot events/key 282 | Measured; docs/benchmarks/evidence/hot-tenant-db-2026-06-16-clean-full-benchmark.json |
| Dashboard query | `pnpm benchmark:dashboard` | 2115.89 req/s | 4.15 ms | 6.79 ms | 13.49 ms | 0.00% | not measured by this k6 row | 42324 requests | Measured; docs/benchmarks/evidence/dashboard-query-2026-06-16-clean-full-benchmark.json |
| Dashboard cache | `pnpm benchmark:cache` | n/a | 1.29 ms | 3.85 ms | not captured | 0 GraphQL errors | n/a | cold 115.26 ms, 10 warm iterations | Measured; docs/benchmarks/evidence/dashboard-cache-2026-06-16-clean-full-benchmark.json |
| Worker catch-up | `pnpm benchmark:worker` | 107.48 persisted events/s | n/a | n/a | n/a | 0 lost in run | 0 | 200 accepted / 200 persisted | Measured; docs/benchmarks/evidence/worker-catchup-2026-06-16-clean-full-benchmark.json |
| Backpressure | `pnpm benchmark:backpressure` | 16.28 req/s | 2.93 ms | 4.31 ms | 7.53 ms | 0.00% | not measured by this k6 row | 487 requests | Measured; docs/benchmarks/evidence/backpressure-2026-06-16-clean-full-benchmark.json |

## Run-Scoped Query Plans

| Query | Plan file | Observation |
| --- | --- | --- |
| clean-full-benchmark-aggregate-daily-dashboard | `docs/query-plans/2026-06-16-clean-full-benchmark-aggregate-daily-dashboard.md` | Captured for run ID 2026-06-16-clean-full-benchmark; read file for row counts and interpretation |
| clean-full-benchmark-graphql-cache-path | `docs/query-plans/2026-06-16-clean-full-benchmark-graphql-cache-path.md` | Captured for run ID 2026-06-16-clean-full-benchmark; read file for row counts and interpretation |
| clean-full-benchmark-materialized-dashboard | `docs/query-plans/2026-06-16-clean-full-benchmark-materialized-dashboard.md` | Captured for run ID 2026-06-16-clean-full-benchmark; read file for row counts and interpretation |
| clean-full-benchmark-partition-pruning-24h | `docs/query-plans/2026-06-16-clean-full-benchmark-partition-pruning-24h.md` | Captured for run ID 2026-06-16-clean-full-benchmark; read file for row counts and interpretation |
| clean-full-benchmark-partition-pruning-30d | `docs/query-plans/2026-06-16-clean-full-benchmark-partition-pruning-30d.md` | Captured for run ID 2026-06-16-clean-full-benchmark; read file for row counts and interpretation |
| clean-full-benchmark-tenant-dashboard-chosen-index | `docs/query-plans/2026-06-16-clean-full-benchmark-tenant-dashboard-chosen-index.md` | Captured for run ID 2026-06-16-clean-full-benchmark; read file for row counts and interpretation |
| clean-full-benchmark-tenant-dashboard-index-disabled | `docs/query-plans/2026-06-16-clean-full-benchmark-tenant-dashboard-index-disabled.md` | Captured for run ID 2026-06-16-clean-full-benchmark; read file for row counts and interpretation |

## Reference Query Plans

These saved EXPLAIN ANALYZE files are repository evidence, not generated by this benchmark report unless they explicitly mention run ID `2026-06-16-clean-full-benchmark`.

| Query | Plan file | Observation |
| --- | --- | --- |
| aggregate-daily-dashboard | `docs/query-plans/2026-06-16-aggregate-daily-dashboard.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| final-benchmark-smoke-aggregate-daily-dashboard | `docs/query-plans/2026-06-16-final-benchmark-smoke-aggregate-daily-dashboard.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| final-benchmark-smoke-graphql-cache-path | `docs/query-plans/2026-06-16-final-benchmark-smoke-graphql-cache-path.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| final-benchmark-smoke-materialized-dashboard | `docs/query-plans/2026-06-16-final-benchmark-smoke-materialized-dashboard.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| final-benchmark-smoke-partition-pruning-24h | `docs/query-plans/2026-06-16-final-benchmark-smoke-partition-pruning-24h.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| final-benchmark-smoke-partition-pruning-30d | `docs/query-plans/2026-06-16-final-benchmark-smoke-partition-pruning-30d.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| final-benchmark-smoke-tenant-dashboard-chosen-index | `docs/query-plans/2026-06-16-final-benchmark-smoke-tenant-dashboard-chosen-index.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| final-benchmark-smoke-tenant-dashboard-index-disabled | `docs/query-plans/2026-06-16-final-benchmark-smoke-tenant-dashboard-index-disabled.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| materialized-dashboard | `docs/query-plans/2026-06-16-materialized-dashboard.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| partition-pruning-24h | `docs/query-plans/2026-06-16-partition-pruning-24h.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| partition-pruning-30d | `docs/query-plans/2026-06-16-partition-pruning-30d.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| tenant-dashboard-chosen-index | `docs/query-plans/2026-06-16-tenant-dashboard-chosen-index.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| tenant-dashboard-index-disabled | `docs/query-plans/2026-06-16-tenant-dashboard-index-disabled.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |

## Evidence Files

| File | Description |
| --- | --- |
| `docs/benchmarks/evidence/ingest-throughput-2026-06-16-clean-full-benchmark.json` | Raw k6 ingest summary JSON |
| `docs/benchmarks/evidence/hot-tenant-2026-06-16-clean-full-benchmark.json` | Raw k6 hot-tenant summary JSON |
| `docs/benchmarks/evidence/hot-tenant-db-2026-06-16-clean-full-benchmark.json` | Hot-tenant PostgreSQL evidence JSON |
| `docs/benchmarks/evidence/dashboard-query-2026-06-16-clean-full-benchmark.json` | Raw k6 dashboard-query summary JSON |
| `docs/benchmarks/evidence/dashboard-cache-2026-06-16-clean-full-benchmark.json` | Cold/warm GraphQL cache JSON measurement |
| `docs/benchmarks/evidence/worker-catchup-2026-06-16-clean-full-benchmark.json` | Worker catch-up JSON measurement |
| `docs/benchmarks/evidence/backpressure-2026-06-16-clean-full-benchmark.json` | Raw k6 backpressure summary JSON |

## Claims Allowed From This Run

- The numbers in the table are local measurements for run ID `2026-06-16-clean-full-benchmark` only.
- Kafka decoupling can be discussed when ingest acceptance and worker catch-up or lag evidence are both present.
- Cache claims are limited to the cold/warm GraphQL measurement if the dashboard cache evidence file exists.
- Worker throughput claims are limited to the bounded worker catch-up workload if the worker evidence file exists.
- Hot-tenant database claims are limited to the aggregate-key pressure, representative EXPLAIN timings, reconciliation status, and after-run PostgreSQL snapshot in the hot-tenant DB evidence file if present.
- Query plan claims from this run require run-scoped files above. Otherwise cite the reference query-plan files separately.

## Claims Not Supported By This Run

- Do not claim production scale, production readiness, or a fixed capacity limit.
- Do not extrapolate beyond the exact workload, machine, Docker resources, and dataset above.
- Do not claim long-duration or million-event tenant-skew behavior unless that evidence file is present.
- Do not claim realistic cache hit ratio from a cold/warm smoke measurement.
- Do not claim Kafka lag limits beyond the captured lag evidence; this run's worker final lag was 0.
- The fallback k6 runner is pinned to `grafana/k6:2.0.0`; record a new exact version if you override it or use a local k6 binary.
