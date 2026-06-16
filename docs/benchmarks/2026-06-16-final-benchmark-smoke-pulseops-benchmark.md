# PulseOps Benchmark Report: 2026-06-16

Status: evidence-backed local report for run ID `2026-06-16-final-benchmark-smoke`; not production-scale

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
| PostgreSQL row count | 623997 raw events |
| Daily aggregate row count | 620 rows |
| Event partitions | 7 child partitions |
| k6 version | k6 v2.0.0+dirty (commit/8c3be52cc1-dirty, go1.26.3, linux/arm64) (Docker fallback image grafana/k6:2.0.0) |
| Dataset | local Docker dataset at report generation time |

## Commands

```bash
# Command matching the run-specific evidence files currently present in this report:
RUN_ID=2026-06-16-final-benchmark-smoke pnpm benchmark
RUN_ID=2026-06-16-final-benchmark-smoke pnpm benchmark:report -- --run-id 2026-06-16-final-benchmark-smoke --force

# Full-suite command, if you want every row populated:
RUN_ID=2026-06-16-final-benchmark-smoke pnpm benchmark
```

Run-specific evidence files found for this report: ingest, hot, hotDb, dashboard, cache, worker, backpressure.
If only part of the suite was run, missing evidence stays marked as `not found` below.

## Results

| Test | Command | Throughput | p50 latency | p95 latency | p99 latency | Error rate | Kafka lag | DB notes | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ingest throughput | `pnpm benchmark:ingest` | 14.96 req/s | 3.44 ms | 7.17 ms | 22.09 ms | 0.00% | not measured by this k6 row | 226 requests | Measured; docs/benchmarks/evidence/ingest-throughput-2026-06-16-final-benchmark-smoke.json |
| Hot tenant | `pnpm benchmark:hot-tenant` | 12.45 req/s | 4.52 ms | 7.81 ms | 9.60 ms | 0.00% | not measured by this k6 row | 249 requests | Measured; docs/benchmarks/evidence/hot-tenant-2026-06-16-final-benchmark-smoke.json |
| Hot tenant DB evidence | `pnpm benchmark:hot-db` | 249 persisted hot-test events | n/a | n/a | n/a | 0 unmatched requests | 0 | hot raw count 0.58 ms; quiet raw count 0.12 ms; 0 waiting locks at snapshot; hot 201/249; max hot events/key 157 | Measured; docs/benchmarks/evidence/hot-tenant-db-2026-06-16-final-benchmark-smoke.json |
| Dashboard query | `pnpm benchmark:dashboard` | 44.88 req/s | 7.67 ms | 16.43 ms | 30.17 ms | 0.00% | not measured by this k6 row | 675 requests | Measured; docs/benchmarks/evidence/dashboard-query-2026-06-16-final-benchmark-smoke.json |
| Dashboard cache | `pnpm benchmark:cache` | n/a | 1.53 ms | 2.31 ms | not captured | 0 GraphQL errors | n/a | cold 32.34 ms, 5 warm iterations | Measured; docs/benchmarks/evidence/dashboard-cache-2026-06-16-final-benchmark-smoke.json |
| Worker catch-up | `pnpm benchmark:worker` | 92.72 persisted events/s | n/a | n/a | n/a | 0 lost in run | 0 | 200 accepted / 200 persisted | Measured; docs/benchmarks/evidence/worker-catchup-2026-06-16-final-benchmark-smoke.json |
| Backpressure | `pnpm benchmark:backpressure` | 23.79 req/s | 3.36 ms | 18.40 ms | 47.65 ms | 0.00% | not measured by this k6 row | 474 requests | Measured; docs/benchmarks/evidence/backpressure-2026-06-16-final-benchmark-smoke.json |

## Run-Scoped Query Plans

| Query | Plan file | Observation |
| --- | --- | --- |
| final-benchmark-smoke-aggregate-daily-dashboard | `docs/query-plans/2026-06-16-final-benchmark-smoke-aggregate-daily-dashboard.md` | Captured for run ID 2026-06-16-final-benchmark-smoke; read file for row counts and interpretation |
| final-benchmark-smoke-graphql-cache-path | `docs/query-plans/2026-06-16-final-benchmark-smoke-graphql-cache-path.md` | Captured for run ID 2026-06-16-final-benchmark-smoke; read file for row counts and interpretation |
| final-benchmark-smoke-materialized-dashboard | `docs/query-plans/2026-06-16-final-benchmark-smoke-materialized-dashboard.md` | Captured for run ID 2026-06-16-final-benchmark-smoke; read file for row counts and interpretation |
| final-benchmark-smoke-partition-pruning-24h | `docs/query-plans/2026-06-16-final-benchmark-smoke-partition-pruning-24h.md` | Captured for run ID 2026-06-16-final-benchmark-smoke; read file for row counts and interpretation |
| final-benchmark-smoke-partition-pruning-30d | `docs/query-plans/2026-06-16-final-benchmark-smoke-partition-pruning-30d.md` | Captured for run ID 2026-06-16-final-benchmark-smoke; read file for row counts and interpretation |
| final-benchmark-smoke-tenant-dashboard-chosen-index | `docs/query-plans/2026-06-16-final-benchmark-smoke-tenant-dashboard-chosen-index.md` | Captured for run ID 2026-06-16-final-benchmark-smoke; read file for row counts and interpretation |
| final-benchmark-smoke-tenant-dashboard-index-disabled | `docs/query-plans/2026-06-16-final-benchmark-smoke-tenant-dashboard-index-disabled.md` | Captured for run ID 2026-06-16-final-benchmark-smoke; read file for row counts and interpretation |

## Reference Query Plans

These saved EXPLAIN ANALYZE files are repository evidence, not generated by this benchmark report unless they explicitly mention run ID `2026-06-16-final-benchmark-smoke`.

| Query | Plan file | Observation |
| --- | --- | --- |
| aggregate-daily-dashboard | `docs/query-plans/2026-06-16-aggregate-daily-dashboard.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| materialized-dashboard | `docs/query-plans/2026-06-16-materialized-dashboard.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| partition-pruning-24h | `docs/query-plans/2026-06-16-partition-pruning-24h.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| partition-pruning-30d | `docs/query-plans/2026-06-16-partition-pruning-30d.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| tenant-dashboard-chosen-index | `docs/query-plans/2026-06-16-tenant-dashboard-chosen-index.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |
| tenant-dashboard-index-disabled | `docs/query-plans/2026-06-16-tenant-dashboard-index-disabled.md` | Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run |

## Evidence Files

| File | Description |
| --- | --- |
| `docs/benchmarks/evidence/ingest-throughput-2026-06-16-final-benchmark-smoke.json` | Raw k6 ingest summary JSON |
| `docs/benchmarks/evidence/hot-tenant-2026-06-16-final-benchmark-smoke.json` | Raw k6 hot-tenant summary JSON |
| `docs/benchmarks/evidence/hot-tenant-db-2026-06-16-final-benchmark-smoke.json` | Hot-tenant PostgreSQL evidence JSON |
| `docs/benchmarks/evidence/dashboard-query-2026-06-16-final-benchmark-smoke.json` | Raw k6 dashboard-query summary JSON |
| `docs/benchmarks/evidence/dashboard-cache-2026-06-16-final-benchmark-smoke.json` | Cold/warm GraphQL cache JSON measurement |
| `docs/benchmarks/evidence/worker-catchup-2026-06-16-final-benchmark-smoke.json` | Worker catch-up JSON measurement |
| `docs/benchmarks/evidence/backpressure-2026-06-16-final-benchmark-smoke.json` | Raw k6 backpressure summary JSON |

## Claims Allowed From This Run

- The numbers in the table are local measurements for run ID `2026-06-16-final-benchmark-smoke` only.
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
