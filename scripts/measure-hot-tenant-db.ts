#!/usr/bin/env node

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from 'dotenv';
import { Pool } from 'pg';

interface Options {
  runId: string;
  databaseUrl: string;
  output: string;
  manifest?: string;
  k6Summary: string;
  waitForLagZero: boolean;
  requireComplete: boolean;
  pollMs: number;
  timeoutMs: number;
}

interface PlanSummary {
  node_types: Record<string, number>;
  relations: string[];
  actual_rows_sum: number;
  plan_rows_sum: number;
  shared_hit_blocks: number;
  shared_read_blocks: number;
}

interface LagSnapshot {
  captured_at: string;
  partitions: Array<{
    topic: string;
    partition: number;
    current_offset: number;
    log_end_offset: number;
    lag: number;
  }>;
  total_lag: number;
}

const repoRoot = resolve(__dirname, '..');
const execFileAsync = promisify(execFile);
config({ path: resolve(repoRoot, '.env') });

function argValue(argv: string[], name: string, fallback?: string) {
  const index = argv.indexOf(name);
  return index === -1 ? fallback : argv[index + 1];
}

function argFlag(argv: string[], name: string) {
  return argv.includes(name);
}

function parseOptions(argv: string[]): Options {
  const runId = argValue(argv, '--run-id', process.env.RUN_ID);
  if (!runId) {
    throw new Error('Provide --run-id or RUN_ID');
  }

  return {
    runId,
    databaseUrl: argValue(
      argv,
      '--database-url',
      process.env.DATABASE_URL || 'postgresql://pulseops:dev_password_change_in_production@localhost:5432/pulseops_dev'
    )!,
    manifest: argValue(argv, '--manifest', process.env.TENANT_KEYS_FILE),
    k6Summary: argValue(argv, '--k6-summary', `docs/benchmarks/evidence/hot-tenant-${runId}.json`)!,
    waitForLagZero: !argFlag(argv, '--no-wait-for-lag-zero'),
    requireComplete: argFlag(argv, '--require-complete'),
    pollMs: Number(argValue(argv, '--poll-ms', process.env.POLL_MS || '500')),
    timeoutMs: Number(argValue(argv, '--timeout-ms', process.env.TIMEOUT_MS || '60000')),
    output: argValue(argv, '--output', `docs/benchmarks/evidence/hot-tenant-db-${runId}.json`)!,
  };
}

function numberValue(value: unknown) {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeRows(rows: any[]) {
  return rows.map((row) => Object.fromEntries(
    Object.entries(row).map(([key, value]) => [key, typeof value === 'bigint' ? Number(value) : value])
  ));
}

function summarizePlan(node: any, summary: PlanSummary) {
  if (!node) return summary;

  const nodeType = node['Node Type'] || 'unknown';
  summary.node_types[nodeType] = (summary.node_types[nodeType] || 0) + 1;

  if (node['Relation Name'] && !summary.relations.includes(node['Relation Name'])) {
    summary.relations.push(node['Relation Name']);
  }

  summary.actual_rows_sum += numberValue(node['Actual Rows']) || 0;
  summary.plan_rows_sum += numberValue(node['Plan Rows']) || 0;
  summary.shared_hit_blocks += numberValue(node['Shared Hit Blocks']) || 0;
  summary.shared_read_blocks += numberValue(node['Shared Read Blocks']) || 0;

  for (const child of node.Plans || []) {
    summarizePlan(child, summary);
  }

  return summary;
}

async function explain(
  db: Pool,
  label: string,
  sql: string,
  params: unknown[]
) {
  const result = await db.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, params);
  const json = result.rows[0]['QUERY PLAN'][0];
  const summary = summarizePlan(json.Plan, {
    node_types: {},
    relations: [],
    actual_rows_sum: 0,
    plan_rows_sum: 0,
    shared_hit_blocks: 0,
    shared_read_blocks: 0,
  });

  return {
    label,
    planning_ms: Number(json['Planning Time'].toFixed(3)),
    execution_ms: Number(json['Execution Time'].toFixed(3)),
    plan_summary: summary,
  };
}

async function readManifest(path?: string) {
  if (!path) return null;
  const absolute = resolve(repoRoot, path);
  if (!existsSync(absolute)) return null;
  return JSON.parse(await readFile(absolute, 'utf8'));
}

async function readJsonIfExists(path: string) {
  const absolute = resolve(repoRoot, path);
  if (!existsSync(absolute)) return null;
  return JSON.parse(await readFile(absolute, 'utf8'));
}

function sleep(ms: number) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

async function kafkaLag(): Promise<LagSnapshot | null> {
  try {
    const { stdout } = await execFileAsync('docker', [
      'exec',
      'pulseops-kafka',
      '/opt/kafka/bin/kafka-consumer-groups.sh',
      '--bootstrap-server',
      'localhost:9092',
      '--describe',
      '--group',
      'pulseops-aggregators',
    ]);

    const partitions = stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.includes('events-raw'))
      .map((line) => {
        const columns = line.split(/\s+/);
        return {
          topic: columns[1],
          partition: Number(columns[2]),
          current_offset: Number(columns[3]),
          log_end_offset: Number(columns[4]),
          lag: Number(columns[5]),
        };
      })
      .filter((partition) => Number.isFinite(partition.partition) && Number.isFinite(partition.lag));

    return {
      captured_at: new Date().toISOString(),
      partitions,
      total_lag: partitions.reduce((sum, partition) => sum + partition.lag, 0),
    };
  } catch (_error) {
    return null;
  }
}

async function waitForKafkaLagZero(options: Options) {
  if (!options.waitForLagZero) {
    return kafkaLag();
  }

  const deadline = Date.now() + options.timeoutMs;
  let lastLag: LagSnapshot | null = null;

  while (Date.now() < deadline) {
    lastLag = await kafkaLag();
    if (lastLag && lastLag.partitions.length > 0 && lastLag.total_lag === 0) {
      return lastLag;
    }
    await sleep(options.pollMs);
  }

  throw new Error(`Timed out waiting for Kafka lag to reach zero before hot-tenant DB measurement. Last lag: ${JSON.stringify(lastLag)}`);
}

function buildReconciliation(params: {
  k6Summary: any;
  k6SummaryPath: string;
  totalEvents: number;
  kafkaLagAfter: LagSnapshot | null;
}) {
  const k6RequestCount = numberValue(params.k6Summary?.metrics?.http_reqs?.values?.count);
  const k6FailedRate = numberValue(params.k6Summary?.metrics?.http_req_failed?.values?.rate);
  const notes: string[] = [];

  if (!params.k6Summary) {
    notes.push('k6 hot-tenant summary was not found; persisted-count reconciliation was not checked.');
  }
  if (params.k6Summary && k6RequestCount === null) {
    notes.push('k6 summary did not include http_reqs count.');
  }
  if (params.k6Summary && k6FailedRate !== 0) {
    notes.push('k6 http_req_failed rate was not zero, so request count cannot be treated as accepted event count.');
  }
  if (!params.kafkaLagAfter || params.kafkaLagAfter.partitions.length === 0) {
    notes.push('Kafka consumer-group lag was not available.');
  } else if (params.kafkaLagAfter.total_lag !== 0) {
    notes.push(`Kafka lag after measurement was ${params.kafkaLagAfter.total_lag}.`);
  }
  if (k6RequestCount !== null && k6FailedRate === 0 && params.totalEvents !== k6RequestCount) {
    notes.push(`Persisted hot-tenant events (${params.totalEvents}) did not match successful k6 requests (${k6RequestCount}).`);
  }

  const complete = Boolean(
    params.k6Summary &&
    k6RequestCount !== null &&
    k6FailedRate === 0 &&
    params.kafkaLagAfter &&
    params.kafkaLagAfter.partitions.length > 0 &&
    params.kafkaLagAfter.total_lag === 0 &&
    params.totalEvents === k6RequestCount
  );

  return {
    status: complete ? 'complete' : params.k6Summary ? 'incomplete' : 'not_checked',
    k6_summary_path: params.k6SummaryPath,
    k6_request_count: k6RequestCount,
    k6_http_req_failed_rate: k6FailedRate,
    persisted_events: params.totalEvents,
    kafka_lag_after: params.kafkaLagAfter,
    notes,
  };
}

async function main() {
  const options = parseOptions(process.argv.slice(2).filter((arg) => arg !== '--'));
  if (!Number.isFinite(options.pollMs) || options.pollMs < 100) {
    throw new Error('--poll-ms must be at least 100');
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 1000) {
    throw new Error('--timeout-ms must be at least 1000');
  }

  const db = new Pool({ connectionString: options.databaseUrl });

  try {
    const manifest = await readManifest(options.manifest);
    const lagBeforeMeasurement = await waitForKafkaLagZero(options);
    const k6Summary = await readJsonIfExists(options.k6Summary);

    const distribution = await db.query(
      `SELECT
         COALESCE(properties->>'tenant_class', 'unknown') AS tenant_class,
         COUNT(*)::int AS events,
         COUNT(DISTINCT org_id)::int AS orgs,
         COUNT(DISTINCT project_id)::int AS projects,
         COUNT(DISTINCT properties->>'tenant_id')::int AS synthetic_tenants,
         MIN(timestamp) AS first_event_timestamp,
         MAX(timestamp) AS last_event_timestamp,
         MIN(received_at) AS first_received_at,
         MAX(received_at) AS last_received_at
       FROM events
       WHERE properties->>'run_id' = $1
         AND properties->>'benchmark' = 'hot-tenant'
       GROUP BY COALESCE(properties->>'tenant_class', 'unknown')
       ORDER BY events DESC`,
      [options.runId]
    );

    const totalEvents = distribution.rows.reduce((sum, row) => sum + Number(row.events), 0);

    const tenants = await db.query(
      `SELECT
         COALESCE(properties->>'tenant_class', 'unknown') AS tenant_class,
         properties->>'tenant_id' AS tenant_id,
         org_id::text,
         project_id::text,
         COUNT(*)::int AS events,
         COUNT(DISTINCT user_id)::int AS users,
         COUNT(DISTINCT event_name)::int AS event_names,
         MIN(timestamp) AS first_event_timestamp,
         MAX(timestamp) AS last_event_timestamp
       FROM events
       WHERE properties->>'run_id' = $1
         AND properties->>'benchmark' = 'hot-tenant'
       GROUP BY COALESCE(properties->>'tenant_class', 'unknown'), properties->>'tenant_id', org_id, project_id
       ORDER BY events DESC
       LIMIT 20`,
      [options.runId]
    );

    const aggregatePressure = await db.query(
      `WITH aggregate_keys AS (
         SELECT
           COALESCE(properties->>'tenant_class', 'unknown') AS tenant_class,
           org_id,
           project_id,
           event_name,
           timestamp::date AS event_date,
           COUNT(*)::int AS events_per_key
         FROM events
         WHERE properties->>'run_id' = $1
           AND properties->>'benchmark' = 'hot-tenant'
         GROUP BY COALESCE(properties->>'tenant_class', 'unknown'), org_id, project_id, event_name, timestamp::date
       )
       SELECT
         tenant_class,
         COUNT(*)::int AS event_count_aggregate_keys,
         SUM(events_per_key)::int AS events,
         ROUND(AVG(events_per_key)::numeric, 2)::float AS avg_events_per_event_count_key,
         MAX(events_per_key)::int AS max_events_per_event_count_key,
         percentile_cont(0.95) WITHIN GROUP (ORDER BY events_per_key)::float AS p95_events_per_event_count_key
       FROM aggregate_keys
       GROUP BY tenant_class
       ORDER BY events DESC`,
      [options.runId]
    );

    const activeUserPressure = await db.query(
      `WITH user_day_keys AS (
         SELECT
           COALESCE(properties->>'tenant_class', 'unknown') AS tenant_class,
           org_id,
           project_id,
           timestamp::date AS event_date,
           user_id,
           COUNT(*)::int AS events_per_user_day
         FROM events
         WHERE properties->>'run_id' = $1
           AND properties->>'benchmark' = 'hot-tenant'
           AND user_id IS NOT NULL
         GROUP BY COALESCE(properties->>'tenant_class', 'unknown'), org_id, project_id, timestamp::date, user_id
       )
       SELECT
         tenant_class,
         COUNT(*)::int AS active_user_keys,
         SUM(events_per_user_day)::int AS events_with_user,
         ROUND(AVG(events_per_user_day)::numeric, 2)::float AS avg_events_per_user_day_key,
         MAX(events_per_user_day)::int AS max_events_per_user_day_key
       FROM user_day_keys
       GROUP BY tenant_class
       ORDER BY events_with_user DESC`,
      [options.runId]
    );

    const burstSeconds = await db.query(
      `SELECT
         date_trunc('second', received_at) AS second,
         COUNT(*)::int AS events
       FROM events
       WHERE properties->>'run_id' = $1
         AND properties->>'benchmark' = 'hot-tenant'
       GROUP BY date_trunc('second', received_at)
       ORDER BY events DESC, second ASC
       LIMIT 10`,
      [options.runId]
    );

    const partitions = await db.query(
      `SELECT
         tableoid::regclass::text AS partition,
         COUNT(*)::int AS events
       FROM events
       WHERE properties->>'run_id' = $1
         AND properties->>'benchmark' = 'hot-tenant'
       GROUP BY tableoid::regclass::text
       ORDER BY events DESC`,
      [options.runId]
    );

    const locks = await db.query(
      `SELECT
         COUNT(*)::int AS locks_total,
         COUNT(*) FILTER (WHERE NOT granted)::int AS waiting_locks,
         COUNT(DISTINCT pid) FILTER (WHERE NOT granted)::int AS waiting_pids
       FROM pg_locks
       WHERE database = (SELECT oid FROM pg_database WHERE datname = current_database())
          OR database IS NULL`
    );

    const activity = await db.query(
      `SELECT
         COUNT(*)::int AS connections,
         COUNT(*) FILTER (WHERE state = 'active')::int AS active_connections,
         COUNT(*) FILTER (WHERE wait_event_type IS NOT NULL)::int AS waiting_connections,
         COUNT(*) FILTER (WHERE wait_event_type = 'Lock')::int AS lock_wait_connections
       FROM pg_stat_activity
       WHERE datname = current_database()`
    );

    const dbStats = await db.query(
      `SELECT
         xact_commit,
         xact_rollback,
         deadlocks,
         conflicts,
         temp_files,
         temp_bytes,
         blk_read_time,
         blk_write_time
       FROM pg_stat_database
       WHERE datname = current_database()`
    );

    const tableStats = await db.query(
      `SELECT
         relname,
         n_tup_ins,
         n_tup_upd,
         n_tup_del,
         n_dead_tup,
         seq_scan,
         idx_scan
       FROM pg_stat_user_tables
       WHERE relname IN ('events', 'daily_aggregates', 'daily_active_users', 'event_dedup_keys')
      ORDER BY relname`
    );
    const lagAfterMeasurement = await kafkaLag();
    const reconciliation = buildReconciliation({
      k6Summary,
      k6SummaryPath: options.k6Summary,
      totalEvents,
      kafkaLagAfter: lagAfterMeasurement || lagBeforeMeasurement,
    });

    const hotTenant = tenants.rows.find((row) => row.tenant_class === 'hot') || tenants.rows[0];
    const quietTenant = tenants.rows.find((row) => row.tenant_class === 'quiet');
    const firstRange = distribution.rows.reduce((min: string | null, row) => {
      if (!row.first_event_timestamp) return min;
      const value = new Date(row.first_event_timestamp).toISOString();
      return !min || value < min ? value : min;
    }, null);
    const lastRange = distribution.rows.reduce((max: string | null, row) => {
      if (!row.last_event_timestamp) return max;
      const value = new Date(row.last_event_timestamp).toISOString();
      return !max || value > max ? value : max;
    }, null);
    const rangeStart = firstRange || new Date(Date.now() - 60_000).toISOString();
    const rangeEnd = lastRange || new Date().toISOString();

    const explainPlans = [];
    for (const tenant of [hotTenant, quietTenant].filter(Boolean)) {
      explainPlans.push(await explain(
        db,
        `${tenant.tenant_class}-raw-event-count`,
        `SELECT COUNT(*)::int
         FROM events
         WHERE org_id = $1
           AND project_id = $2
           AND timestamp >= $3
           AND timestamp <= $4`,
        [tenant.org_id, tenant.project_id, rangeStart, rangeEnd]
      ));

      explainPlans.push(await explain(
        db,
        `${tenant.tenant_class}-aggregate-total-events`,
        `SELECT COALESCE(SUM(metric_value), 0)::int
         FROM daily_aggregates
         WHERE org_id = $1
           AND project_id = $2
           AND metric_name = 'total_events'
           AND date >= $3::date
           AND date <= $4::date`,
        [tenant.org_id, tenant.project_id, rangeStart, rangeEnd]
      ));
    }

    const output = {
      run_id: options.runId,
      captured_at: new Date().toISOString(),
      manifest: manifest ? {
        path: options.manifest,
        counts: manifest.counts,
      } : null,
      total_events: totalEvents,
      tenant_distribution: normalizeRows(distribution.rows),
      top_tenants: normalizeRows(tenants.rows),
      aggregate_pressure: normalizeRows(aggregatePressure.rows),
      active_user_pressure: normalizeRows(activeUserPressure.rows),
      burst_seconds: normalizeRows(burstSeconds.rows),
      partitions: normalizeRows(partitions.rows),
      reconciliation,
      postgres_snapshot: {
        locks: normalizeRows(locks.rows)[0],
        activity: normalizeRows(activity.rows)[0],
        database: normalizeRows(dbStats.rows)[0],
        table_stats: normalizeRows(tableStats.rows),
        note: 'PostgreSQL lock/activity/stat snapshots are captured after the run, not sampled continuously during load.',
      },
      representative_query_plans: explainPlans,
      safe_claim_note: 'Local hot-tenant PostgreSQL evidence for one run_id. Aggregate pressure is derived from raw events per aggregate key, not from a Postgres ON CONFLICT counter.',
      unsafe_claim_note: 'Do not claim production lock behavior or long-duration contention from this after-run snapshot.',
    };

    const outputPath = resolve(repoRoot, options.output);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

    console.log(JSON.stringify({
      output: options.output,
      run_id: options.runId,
      total_events: totalEvents,
      tenant_classes: output.tenant_distribution.map((row: any) => `${row.tenant_class}:${row.events}`),
      reconciliation_status: output.reconciliation.status,
      waiting_locks: output.postgres_snapshot.locks?.waiting_locks,
      representative_plans: explainPlans.map((plan) => ({
        label: plan.label,
        execution_ms: plan.execution_ms,
      })),
    }, null, 2));

    if (options.requireComplete && reconciliation.status !== 'complete') {
      throw new Error(`Hot-tenant DB evidence is not complete: ${JSON.stringify(reconciliation)}`);
    }
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
