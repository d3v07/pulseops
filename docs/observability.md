# PulseOps Observability Map

This document maps operational questions to metrics, logs, and traces that should be collected while running PulseOps benchmarks or production-like tests.

The ingest API and GraphQL API expose Prometheus text metrics at `GET /metrics`. A checked GraphQL scrape is saved at `docs/benchmarks/evidence/graphql-metrics-2026-06-16.txt`. The worker exposes Prometheus text metrics at `GET /metrics` on `WORKER_METRICS_PORT` or `METRICS_PORT`, defaulting to port `3003`; a checked scrape is saved at `docs/benchmarks/evidence/worker-metrics-2026-06-16.txt`.

## Ingest API

| Question | Evidence | Current names or source |
| --- | --- | --- |
| Are clients getting accepted, rejected, or rate-limited? | HTTP status counts by route and API key/org. | `http_requests_total`, Fastify access logs. |
| How long does request acceptance take? | HTTP duration histogram by route/status. | `http_request_duration_seconds`, k6 `http_req_duration`. |
| Are single and batch paths behaving differently? | Ingestion duration by type and batch size. | `event_ingestion_duration_seconds`, `events_ingested_batch_total`. |
| Is Kafka publish failing? | Produce error counts and logs containing topic/error. | `kafka_produce_errors_total`, ingest error logs. |
| Which tenant is driving load? | Events accepted by org/project. | `events_ingested_total{org_id,project_id}` and benchmark labels. |
| Are clients hitting limits before backend saturation? | Rate-limit hit rate. | HTTP `429` responses. `rate_limit_hits_total` is defined but not yet wired to the Fastify rate-limit callback. |

## Kafka And Worker

| Question | Evidence | Current names or source |
| --- | --- | --- |
| Is the queue absorbing bursts? | Produced messages, consumed messages, consumer lag. | Kafka broker metrics, `kafka_messages_produced_total`, `worker_events_processed_total`. |
| Is one tenant creating partition skew? | Messages per partition and lag per partition. | Kafka consumer group lag by partition, `worker_events_processed_total{partition=...}`, benchmark hot tenant labels. |
| Is the worker keeping up? | Processed count, error count, processing rate, processing duration. | `worker_events_processed_total`, `worker_processing_errors_total`, `worker_event_processing_duration_seconds`, worker logs with `processed`, `errors`, `error_rate`. |
| Are retries occurring? | Failed processing logs, error counters, and uncommitted offsets. | `worker_processing_errors_total`, worker `Event processing failed, will retry` logs. |
| Are aggregate cache versions moving? | Cache invalidation count after successful aggregate updates. | `worker_cache_invalidations_total`, worker `Aggregates updated and cache invalidated` logs. |
| Is data freshness acceptable? | Time between event timestamp/ingest and aggregate visibility. | Benchmark dashboard probes. `data_lag_seconds` is defined but not yet wired. |

## PostgreSQL

| Question | Evidence | Current names or source |
| --- | --- | --- |
| Are raw event writes slow? | Insert duration and error logs. | Worker structured logs include `db_write_duration_ms`; Prometheus currently covers full worker processing duration via `worker_event_processing_duration_seconds`. |
| Are aggregate updates contended? | `ON CONFLICT DO UPDATE` latency, lock waits, deadlocks. | PostgreSQL `pg_stat_activity`, `pg_locks`, `pg_stat_database`, app query timing. |
| Are dashboard queries using the intended indexes? | `EXPLAIN (ANALYZE, BUFFERS)` plans. | Store plans under `docs/query-plans/`. |
| Are partitions being pruned? | Query plan scans only relevant monthly partitions. | `EXPLAIN` partition scan nodes. |
| Is connection pool pressure visible? | Active/idle connections and wait time. | `db_connections_active`, `db_connections_idle`, PostgreSQL connection stats. |

## Redis And GraphQL

| Question | Evidence | Current names or source |
| --- | --- | --- |
| Are dashboard queries cache hits or misses? | Cache hit/miss counters by query family. | `graphql_redis_cache_hits_total`, `graphql_redis_cache_misses_total`, GraphQL structured logs with `cache_result`. |
| Does cache improve latency? | Compare cold run after cache clear with warm repeated run. | `graphql_query_duration_seconds`, k6 `dashboard-query.js`, `scripts/measure-dashboard-cache.ts`. |
| Are filtered queries bypassing aggregates? | Resolver path and SQL query timing. | GraphQL resolver logs and database timing. |
| Are hot tenant dashboards slower than quiet tenant dashboards? | Latency grouped by org/project labels. | k6 tags, benchmark report table. |

## Benchmark Labels

Use consistent labels so results can be compared across runs:

| Label | Purpose |
| --- | --- |
| `benchmark` | Script name, such as `ingest-throughput` or `hot-tenant`. |
| `scenario` | k6 scenario name. |
| `tenant_class` | `hot`, `medium`, or `quiet`. |
| `event_name` | Synthetic event type. |
| `endpoint` | `single`, `batch`, or `graphql`. |
| `run_id` | Timestamp or manually supplied run identifier. |

## Minimum Evidence For Public Claims

Before publishing a performance claim, capture:

- Git commit SHA and dirty tree status.
- Hardware or container limits.
- Service versions for Node.js, PostgreSQL, Redis, Kafka, and k6.
- Dataset shape: tenants, events, days, hot tenant ratio, late arrival ratio, duplicate ratio.
- k6 command and environment variables.
- Raw k6 summary JSON.
- PostgreSQL query plans for dashboard queries.
- Kafka consumer lag during the run.
- Notes about failures, retries, rate limits, or backpressure.
