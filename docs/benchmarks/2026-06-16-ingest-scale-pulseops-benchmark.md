# PulseOps Ingest-Scale Benchmark Report: 2026-06-16

Status: local fixed-rate ingest evidence; not production-scale

This report records the heavier ingest runs executed after the canonical end-to-end smoke benchmark. It should be read together with:

- `docs/benchmarks/2026-06-16-final-benchmark-smoke-pulseops-benchmark.md`
- `docs/benchmarks/evidence/ingest-scale-snapshot-2026-06-16.json`

## Environment

| Field | Value |
| --- | --- |
| Git commit | `112ba0414fa55bb431e814441e85ebd925107347` |
| Dirty tree | yes |
| Machine | local macOS arm64 host |
| OS | Darwin 25.5.0 arm64 |
| Node.js version | v25.3.0 |
| Docker resources | 12 CPUs, 7.65 GiB |
| Services | Postgres, Redis, Kafka, ingest API, GraphQL API, and worker were running healthy before inspection |
| PostgreSQL rows at snapshot | 918,158 raw events |
| Kafka lag at snapshot | 10,254,305 messages for consumer group `pulseops-aggregators` |
| Snapshot evidence | `docs/benchmarks/evidence/ingest-scale-snapshot-2026-06-16.json` |

## Commands Run

```bash
pnpm benchmark:seed-tenants -- --tenants 100 --hot-tenants 1 --medium-tenants 10 --manifest tmp/bench-tenants-load.json

RUN_ID=2026-06-16-ingest-100rps TENANT_KEYS_FILE=tmp/bench-tenants-load.json API_URL=http://localhost:3001 RATE=100 DURATION=2m PREALLOCATED_VUS=100 MAX_VUS=200 pnpm benchmark:ingest

RUN_ID=2026-06-16-ingest-500rps TENANT_KEYS_FILE=tmp/bench-tenants-load.json API_URL=http://localhost:3001 RATE=500 DURATION=2m PREALLOCATED_VUS=200 MAX_VUS=600 pnpm benchmark:ingest

RUN_ID=2026-06-16-ingest-1000rps TENANT_KEYS_FILE=tmp/bench-tenants-load.json API_URL=http://localhost:3001 RATE=1000 DURATION=5m PREALLOCATED_VUS=500 MAX_VUS=1400 pnpm benchmark:ingest
```

Each request used the batch ingest endpoint with 50 events per request.

## Results

| Test | Target | Actual request rate | Requests | Attempted events from completed requests | HTTP failed rate | Dropped iterations | p50 | p95 | p99 | Evidence file |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Ingest 100 RPS | 100 req/s for 2m | 100.00 req/s | 12,000 | 600,000 | 0.000% | 0 | 3.17 ms | 10.95 ms | 86.58 ms | `docs/benchmarks/evidence/ingest-throughput-2026-06-16-ingest-100rps.json` |
| Ingest 500 RPS | 500 req/s for 2m | 490.36 req/s | 58,882 | 2,944,100 | 0.000% | 1,119 | 7.74 ms | 716.94 ms | 1491.47 ms | `docs/benchmarks/evidence/ingest-throughput-2026-06-16-ingest-500rps.json` |
| Ingest 1000 RPS | 1000 req/s for 5m | 469.37 req/s | 141,102 | 7,055,100 | 0.739% | 158,898 | 2684.79 ms | 4511.56 ms | 15000.34 ms | `docs/benchmarks/evidence/ingest-throughput-2026-06-16-ingest-1000rps.json` |

## Persistence And Lag Snapshot

At `2026-06-16T20:30:46Z`, PostgreSQL contained 918,158 total raw event rows. Of the three fixed-rate ingest run IDs, only `2026-06-16-ingest-100rps` had visible rows at that point: 293,630 persisted events. The 500 RPS and 1000 RPS run IDs had not appeared in PostgreSQL yet.

Kafka lag for `pulseops-aggregators` on `events-raw` was 10,254,305 messages across 3 partitions. This means these runs are evidence of HTTP ingest pressure and queue backpressure, not evidence that every attempted event had already been written to PostgreSQL or rolled into aggregates.

## Interpretation

The 100 RPS run was clean at the HTTP layer: no dropped iterations, no k6 HTTP failures, and p95 under 11 ms.

The 500 RPS run completed without k6 HTTP failures, but it missed 1,119 scheduled iterations and p95 climbed to about 717 ms. That is a useful local saturation signal, not a capacity claim.

The 1000 RPS run did not sustain the requested rate. It averaged about 469 req/s, dropped 158,898 scheduled iterations, and had a 0.739% HTTP failure rate. p99 reached about 15 seconds. This is evidence that local coordination broke down before the requested 1000 req/s target.

The important article-relevant observation is that accepting events through HTTP is only the first stage. Under high batch load, the bottleneck moved into Kafka lag and worker/database catch-up. A single incoming event still had to be published, consumed, written, aggregated, and eventually served through dashboard paths.

## Safe Claims

- In this local run, PulseOps handled the 100 RPS batch-ingest test cleanly at the HTTP layer: 12,000 requests over 2 minutes, 0 k6 HTTP failures, p95 10.95 ms.
- In this local run, the 500 RPS batch-ingest test showed stress: 58,882 completed requests, 1,119 dropped iterations, and p95 716.94 ms.
- In this local run, the 1000 RPS target was not sustained: actual request rate was 469.37 req/s, dropped iterations were 158,898, HTTP failure rate was 0.739%, and p99 was 15000.34 ms.
- The benchmark demonstrates coordination pressure between HTTP ingest, Kafka, worker processing, and PostgreSQL persistence. Kafka lag reached 10,254,305 messages at the captured snapshot.
- These results are project-scale, local Docker measurements on the recorded machine and commit.

## Unsafe Claims

- Do not claim PulseOps supports 1000 RPS end-to-end. This run did not sustain that target.
- Do not claim all attempted events were persisted or aggregated. The snapshot shows a large Kafka backlog.
- Do not claim production readiness, production scale, or a universal Postgres capacity limit.
- Do not use the HTTP request rate as database write throughput. The worker and PostgreSQL path was still catching up.
- Do not extrapolate these numbers to other machines, cloud environments, or longer durations.
