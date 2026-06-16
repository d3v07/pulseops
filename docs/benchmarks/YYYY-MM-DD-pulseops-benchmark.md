# PulseOps Benchmark Report: YYYY-MM-DD

Status: TBD / not run

Publishability: not publishable until this report has a run ID, run metadata, `Dirty tree | no`, exact commands, raw evidence files, and query plans for every cited claim.

## Environment

| Field | Value |
| --- | --- |
| Git commit | TBD |
| Dirty tree | TBD |
| Dirty tree details | TBD |
| Machine/container limits | TBD |
| Node.js version | TBD |
| PostgreSQL version | TBD |
| Redis version | TBD |
| Kafka version | TBD |
| k6 version | TBD |
| Dataset | TBD |

## Run Provenance

| Field | Value |
| --- | --- |
| Metadata file | TBD |
| Run started | TBD |
| Run completed | TBD |
| Run status | TBD |
| Branch at run start | TBD |
| Suites requested | TBD |
| Suites completed | TBD |

### Recorded Environment Overrides

| Name | Value |
| --- | --- |
| TBD | TBD |

### Validation Gates

| Gate | Result | Evidence |
| --- | --- | --- |
| `git status --short` before benchmark | TBD | Must be empty for final article evidence |
| Docker reset | TBD | Command output or report note |
| Migrate and seed | TBD | Command output or report note |
| `pnpm health` | TBD | Command output or report note |
| `pnpm test` | TBD | Command output or report note |
| `pnpm test:integration` | TBD | Command output or report note |
| `pnpm typecheck` | TBD | Command output or report note |
| `pnpm lint` | TBD | Command output or report note |

## Workload

| Parameter | Value |
| --- | --- |
| Tenants | TBD |
| Events | TBD |
| Days | TBD |
| Hot tenant ratio | TBD |
| Late arrival ratio | TBD |
| Duplicate ratio | TBD |
| Burst pattern | TBD |
| Generator command | TBD |

## Results

| Test | Command | Throughput | p50 latency | p95 latency | p99 latency | Error rate | Kafka lag | DB notes | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Ingest throughput | `pnpm benchmark:ingest` | TBD | TBD | TBD | TBD | TBD | TBD | TBD | Not run |
| Hot tenant | `pnpm benchmark:hot-tenant` | TBD | TBD | TBD | TBD | TBD | TBD | TBD | Not run |
| Hot tenant DB evidence | `pnpm benchmark:hot-db -- --require-complete` | TBD | n/a | n/a | n/a | TBD | TBD | TBD | Not run |
| Dashboard query | `pnpm benchmark:dashboard` | TBD | TBD | TBD | TBD | TBD | TBD | TBD | Not run |
| Dashboard cache | `pnpm benchmark:cache` | n/a | TBD | TBD | TBD | TBD | n/a | TBD | Not run |
| Worker catch-up | `pnpm benchmark:worker` | TBD | n/a | n/a | n/a | TBD | TBD | TBD | Not run |
| Backpressure | `pnpm benchmark:backpressure` | TBD | TBD | TBD | TBD | TBD | TBD | TBD | Not run |

## Tenant Skew

| Tenant class | Tenant count | Event share | Observed throughput | p95 ingest latency | p95 dashboard latency | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| Hot | TBD | TBD | TBD | TBD | TBD | TBD |
| Medium | TBD | TBD | TBD | TBD | TBD | TBD |
| Quiet | TBD | TBD | TBD | TBD | TBD | TBD |

## Query Plans

| Query | Plan file | Dataset notes | Observation |
| --- | --- | --- | --- |
| `metrics` | TBD | TBD | TBD |
| `eventCountsOverTime` | TBD | TBD | TBD |
| `recentEvents` | TBD | TBD | TBD |

## Evidence Files

| File | Description |
| --- | --- |
| TBD | Raw k6 summary JSON |
| TBD | Pre-run benchmark metadata JSON |
| TBD | Generator metadata |
| TBD | PostgreSQL query plan |
| TBD | Kafka lag snapshot |

## Notes

- TBD

## Claims Allowed From This Run

- Only claims tied to this run ID, this commit, this machine/container setup, and the exact evidence files listed above.
- Request-acceptance latency is not database visibility latency.
- Cache timing is cold-vs-warm local timing unless a separate cache-hit-ratio workload is measured.

## Claims Not Supported By This Run

- Production scale, production readiness, Supabase-scale comparisons, horizontal scalability, global exactly-once processing, fixed throughput capacity, stable Kafka lag SLOs, and realistic production cache-hit ratio.
