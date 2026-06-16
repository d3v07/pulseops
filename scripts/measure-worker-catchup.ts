#!/usr/bin/env node

import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { performance } from 'node:perf_hooks';
import { config } from 'dotenv';
import { Pool } from 'pg';

interface Options {
  apiUrl: string;
  apiKey: string;
  databaseUrl: string;
  runId: string;
  events: number;
  batchSize: number;
  pollMs: number;
  timeoutMs: number;
  output: string;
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

interface PollSample {
  elapsed_ms: number;
  persisted_events: number;
  kafka_lag: number | null;
  active_db_connections: number | null;
}

const execFileAsync = promisify(execFile);
const repoRoot = resolve(__dirname, '..');
config({ path: resolve(repoRoot, '.env') });

function argValue(argv: string[], name: string, fallback: string) {
  const index = argv.indexOf(name);
  return index === -1 ? fallback : argv[index + 1];
}

function parseOptions(argv: string[]): Options {
  const runId = argValue(argv, '--run-id', process.env.RUN_ID || new Date().toISOString().replace(/[:.]/g, '-'));
  return {
    apiUrl: argValue(argv, '--api-url', process.env.API_URL || 'http://localhost:3001'),
    apiKey: argValue(argv, '--api-key', process.env.API_KEY || 'demo_key_change_this'),
    databaseUrl: argValue(argv, '--database-url', process.env.DATABASE_URL || 'postgresql://pulseops:dev_password_change_in_production@localhost:5432/pulseops_dev'),
    runId,
    events: Number(argValue(argv, '--events', process.env.EVENTS || '1000')),
    batchSize: Number(argValue(argv, '--batch-size', process.env.BATCH_SIZE || '100')),
    pollMs: Number(argValue(argv, '--poll-ms', process.env.POLL_MS || '500')),
    timeoutMs: Number(argValue(argv, '--timeout-ms', process.env.TIMEOUT_MS || '60000')),
    output: argValue(argv, '--output', `docs/benchmarks/evidence/worker-catchup-${runId}.json`),
  };
}

function sleep(ms: number) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

function eventPayload(runId: string, index: number) {
  return {
    event_name: index % 5 === 0 ? 'worker_catchup_purchase' : 'worker_catchup_page_view',
    user_id: `worker_catchup_user_${index % 250}`,
    session_id: randomUUID(),
    properties: {
      benchmark: 'worker-catchup',
      run_id: runId,
      sequence: index,
      segment: ['free', 'pro', 'team', 'enterprise'][index % 4],
      region: ['na', 'eu', 'apac'][index % 3],
      device: ['web', 'mobile', 'desktop'][index % 3],
      product: ['core', 'insights', 'automation'][index % 3],
    },
    timestamp: new Date().toISOString(),
  };
}

async function sendBatch(options: Options, events: ReturnType<typeof eventPayload>[]) {
  const response = await fetch(`${options.apiUrl}/api/v1/events/batch`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': options.apiKey,
    },
    body: JSON.stringify({ events }),
  });

  const body = await response.json().catch(() => ({}));
  return {
    status: response.status,
    accepted: response.status === 202 ? body.count || events.length : 0,
    body,
  };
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
      .filter((partition) => Number.isFinite(partition.lag));

    return {
      captured_at: new Date().toISOString(),
      partitions,
      total_lag: partitions.reduce((sum, partition) => sum + partition.lag, 0),
    };
  } catch (_error) {
    return null;
  }
}

async function persistedCount(db: Pool, runId: string) {
  const result = await db.query(
    `SELECT count(*)::int AS count
     FROM events
     WHERE properties->>'run_id' = $1
       AND properties->>'benchmark' = 'worker-catchup'`,
    [runId]
  );
  return result.rows[0]?.count || 0;
}

async function activeConnections(db: Pool) {
  const result = await db.query(
    `SELECT count(*)::int AS count
     FROM pg_stat_activity
     WHERE datname = current_database()
       AND state = 'active'`
  );
  return result.rows[0]?.count ?? null;
}

async function main() {
  const options = parseOptions(process.argv.slice(2).filter((arg) => arg !== '--'));

  if (!Number.isInteger(options.events) || options.events < 1) {
    throw new Error('--events must be a positive integer');
  }
  if (!Number.isInteger(options.batchSize) || options.batchSize < 1 || options.batchSize > 1000) {
    throw new Error('--batch-size must be an integer between 1 and 1000');
  }

  const db = new Pool({ connectionString: options.databaseUrl });
  const beforeLag = await kafkaLag();
  const acceptedStatuses: Record<string, number> = {};
  let acceptedEvents = 0;
  const batches: Array<{ status: number; accepted: number; duration_ms: number }> = [];
  const startedAt = performance.now();

  try {
    for (let offset = 0; offset < options.events; offset += options.batchSize) {
      const batch = Array.from(
        { length: Math.min(options.batchSize, options.events - offset) },
        (_, index) => eventPayload(options.runId, offset + index)
      );
      const batchStart = performance.now();
      const response = await sendBatch(options, batch);
      const durationMs = performance.now() - batchStart;

      acceptedStatuses[String(response.status)] = (acceptedStatuses[String(response.status)] || 0) + 1;
      acceptedEvents += response.accepted;
      batches.push({
        status: response.status,
        accepted: response.accepted,
        duration_ms: Number(durationMs.toFixed(3)),
      });
    }

    const acceptedAtMs = performance.now() - startedAt;
    const samples: PollSample[] = [];
    let persisted = await persistedCount(db, options.runId);

    while (persisted < acceptedEvents && performance.now() - startedAt < options.timeoutMs) {
      const lag = await kafkaLag();
      samples.push({
        elapsed_ms: Number((performance.now() - startedAt).toFixed(3)),
        persisted_events: persisted,
        kafka_lag: lag?.total_lag ?? null,
        active_db_connections: await activeConnections(db),
      });

      await sleep(options.pollMs);
      persisted = await persistedCount(db, options.runId);
    }

    const caughtUpAtMs = performance.now() - startedAt;
    const afterLag = await kafkaLag();
    samples.push({
      elapsed_ms: Number(caughtUpAtMs.toFixed(3)),
      persisted_events: persisted,
      kafka_lag: afterLag?.total_lag ?? null,
      active_db_connections: await activeConnections(db),
    });

    const output = {
      run_id: options.runId,
      captured_at: new Date().toISOString(),
      requested_events: options.events,
      accepted_events: acceptedEvents,
      persisted_events: persisted,
      batch_size: options.batchSize,
      batch_statuses: acceptedStatuses,
      acceptance_duration_ms: Number(acceptedAtMs.toFixed(3)),
      catchup_duration_ms: Number(caughtUpAtMs.toFixed(3)),
      accepted_events_per_second: Number((acceptedEvents / (acceptedAtMs / 1000)).toFixed(2)),
      persisted_events_per_second_until_caught_up: Number((persisted / (caughtUpAtMs / 1000)).toFixed(2)),
      kafka_lag_before: beforeLag,
      kafka_lag_after: afterLag,
      batches,
      samples,
      safe_claim_note: 'Local worker catch-up smoke measurement from HTTP acceptance through Kafka to persisted PostgreSQL rows.',
    };

    const outputPath = resolve(repoRoot, options.output);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      output: options.output,
      accepted_events: acceptedEvents,
      persisted_events: persisted,
      acceptance_duration_ms: output.acceptance_duration_ms,
      catchup_duration_ms: output.catchup_duration_ms,
      accepted_events_per_second: output.accepted_events_per_second,
      persisted_events_per_second_until_caught_up: output.persisted_events_per_second_until_caught_up,
      kafka_lag_after: afterLag?.total_lag ?? null,
    }, null, 2));

    if (persisted < acceptedEvents) {
      process.exitCode = 1;
    }
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
