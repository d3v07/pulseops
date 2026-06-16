#!/usr/bin/env node

import { randomUUID } from 'node:crypto';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { dirname, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { config } from 'dotenv';
import { Pool } from 'pg';

interface Options {
  apiUrl: string;
  apiKey: string;
  databaseUrl: string;
  redisUrl: string;
  kafkaBrokers: string;
  kafkaGroup: string;
  runId: string;
  pollMs: number;
  timeoutMs: number;
  workerMetricsPort: number;
  output: string;
}

interface LagSnapshot {
  partitions: Array<{
    topic: string;
    partition: number;
    current_offset: number;
    log_end_offset: number;
    lag: number;
  }>;
  total_lag: number;
}

interface ManagedWorker {
  child: ChildProcess;
  logs: string[];
  exit: { code: number | null; signal: NodeJS.Signals | null } | null;
  exitPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

const execFileAsync = promisify(execFile);
const repoRoot = resolve(__dirname, '..');
config({ path: resolve(repoRoot, '.env') });

function argValue(argv: string[], name: string, fallback: string) {
  const index = argv.indexOf(name);
  return index === -1 ? fallback : argv[index + 1];
}

function safeRunId(value: string) {
  return value.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80);
}

function parseOptions(argv: string[]): Options {
  const defaultRunId = `retry-proof-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const runId = safeRunId(argValue(argv, '--run-id', process.env.RUN_ID || defaultRunId)) || defaultRunId;

  return {
    apiUrl: argValue(argv, '--api-url', process.env.API_URL || 'http://localhost:3001'),
    apiKey: argValue(argv, '--api-key', process.env.API_KEY || 'demo_key_change_this'),
    databaseUrl: argValue(argv, '--database-url', process.env.DATABASE_URL || 'postgresql://pulseops:dev_password_change_in_production@localhost:5432/pulseops_dev'),
    redisUrl: argValue(argv, '--redis-url', process.env.REDIS_URL || 'redis://localhost:6379'),
    kafkaBrokers: argValue(argv, '--kafka-brokers', process.env.KAFKA_BROKERS || 'localhost:9092'),
    kafkaGroup: argValue(argv, '--kafka-group', process.env.PROOF_KAFKA_GROUP || `pulseops-retry-proof-${runId}`),
    runId,
    pollMs: Number(argValue(argv, '--poll-ms', process.env.POLL_MS || '500')),
    timeoutMs: Number(argValue(argv, '--timeout-ms', process.env.TIMEOUT_MS || '120000')),
    workerMetricsPort: Number(argValue(argv, '--worker-metrics-port', process.env.PROOF_WORKER_METRICS_PORT || '0')),
    output: argValue(argv, '--output', `docs/benchmarks/evidence/worker-retry-offsets-${runId}.json`),
  };
}

function sleep(ms: number) {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms);
  });
}

function dateOnly(timestamp: string) {
  return new Date(timestamp).toISOString().split('T')[0];
}

async function waitFor<T>(
  description: string,
  poll: () => Promise<T | null>,
  timeoutMs: number,
  pollMs: number
) {
  const deadline = Date.now() + timeoutMs;
  let lastValue: T | null = null;

  while (Date.now() < deadline) {
    lastValue = await poll();
    if (lastValue) {
      return lastValue;
    }
    await sleep(pollMs);
  }

  throw new Error(`Timed out waiting for ${description}. Last value: ${JSON.stringify(lastValue)}`);
}

async function assertNoManagedWorkerContainer() {
  const { stdout } = await execFileAsync('docker', [
    'ps',
    '--filter',
    'name=pulseops-worker',
    '--format',
    '{{.Names}}',
  ]);

  const runningWorkers = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  if (runningWorkers.length > 0) {
    throw new Error(
      `Refusing to run with existing worker container(s): ${runningWorkers.join(', ')}. ` +
      'Run this proof with only Postgres, Redis, Kafka, and ingest-api active so the controlled worker owns the DB side effects.'
    );
  }
}

async function assertIngestHealthy(apiUrl: string) {
  const response = await fetch(`${apiUrl}/health`);
  if (!response.ok) {
    throw new Error(`Ingest API health check failed with HTTP ${response.status}`);
  }
}

async function kafkaLag(groupId: string): Promise<LagSnapshot | null> {
  try {
    const { stdout } = await execFileAsync('docker', [
      'exec',
      'pulseops-kafka',
      '/opt/kafka/bin/kafka-consumer-groups.sh',
      '--bootstrap-server',
      'localhost:9092',
      '--describe',
      '--group',
      groupId,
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
      partitions,
      total_lag: partitions.reduce((sum, partition) => sum + partition.lag, 0),
    };
  } catch (_error) {
    return null;
  }
}

function startWorker(options: Options, failRunId?: string): ManagedWorker {
  const logs: string[] = [];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development',
    DATABASE_URL: options.databaseUrl,
    REDIS_URL: options.redisUrl,
    KAFKA_BROKERS: options.kafkaBrokers,
    KAFKA_GROUP_ID: options.kafkaGroup,
    WORKER_METRICS_HOST: '127.0.0.1',
    WORKER_METRICS_PORT: String(options.workerMetricsPort),
  };

  if (failRunId) {
    env.WORKER_FAIL_AFTER_PROCESSING_ONCE_RUN_ID = failRunId;
  } else {
    delete env.WORKER_FAIL_AFTER_PROCESSING_ONCE_RUN_ID;
  }

  const child = spawn('pnpm', ['exec', 'tsx', 'services/worker/src/index.ts'], {
    cwd: repoRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout?.on('data', (chunk) => {
    logs.push(chunk.toString());
  });
  child.stderr?.on('data', (chunk) => {
    logs.push(chunk.toString());
  });

  const worker: ManagedWorker = {
    child,
    logs,
    exit: null,
    exitPromise: new Promise((resolveExit) => {
      child.on('exit', (code, signal) => {
        worker.exit = { code, signal };
        resolveExit(worker.exit);
      });
    }),
  };

  return worker;
}

async function waitForWorkerReady(worker: ManagedWorker, timeoutMs: number, pollMs: number) {
  await waitFor('worker subscription', async () => {
    if (worker.exit) {
      throw new Error(`Worker exited before subscribing: ${JSON.stringify(worker.exit)}\n${worker.logs.join('')}`);
    }
    return worker.logs.join('').includes('Subscribed to events-raw topic') ? true : null;
  }, timeoutMs, pollMs);
}

async function waitForWorkerExit(worker: ManagedWorker, timeoutMs: number) {
  if (worker.exit) {
    return worker.exit;
  }

  let timeout: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      worker.exitPromise,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error(`Timed out waiting for worker exit\n${worker.logs.join('')}`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

async function stopWorker(worker: ManagedWorker) {
  if (worker.exit) {
    return worker.exit;
  }

  worker.child.kill('SIGTERM');

  try {
    return await waitForWorkerExit(worker, 10000);
  } catch (error) {
    worker.child.kill('SIGKILL');
    throw error;
  }
}

async function sendEvent(options: Options, role: 'warmup' | 'probe') {
  const timestamp = new Date().toISOString();
  const eventName = `retry_proof_${role}_${options.runId}`;
  const response = await fetch(`${options.apiUrl}/api/v1/events`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': options.apiKey,
    },
    body: JSON.stringify({
      event_name: eventName,
      user_id: `retry-proof-user-${options.runId}`,
      session_id: randomUUID(),
      properties: {
        retry_probe_run_id: options.runId,
        retry_probe_role: role,
        proof: 'worker-retry-offsets',
      },
      timestamp,
    }),
  });

  const body = await response.json().catch(() => ({}));
  if (response.status !== 202) {
    throw new Error(`Ingest ${role} event failed with HTTP ${response.status}: ${JSON.stringify(body)}`);
  }

  return {
    eventId: body.event_id as string,
    eventName,
    timestamp,
  };
}

async function eventState(db: Pool, eventId: string, eventName: string, timestamp: string) {
  const [events, dedupe, aggregate] = await Promise.all([
    db.query(
      `SELECT count(*)::int AS count
       FROM events
       WHERE event_id = $1`,
      [eventId]
    ),
    db.query(
      `SELECT count(*)::int AS count
       FROM event_dedup_keys
       WHERE event_id = $1`,
      [eventId]
    ),
    db.query(
      `SELECT COALESCE(sum(metric_value), 0)::int AS value
       FROM daily_aggregates
       WHERE metric_name = 'event_count'
         AND date = $1
         AND dimensions = $2::jsonb`,
      [dateOnly(timestamp), JSON.stringify({ event_name: eventName })]
    ),
  ]);

  return {
    events: events.rows[0]?.count ?? 0,
    dedupe_keys: dedupe.rows[0]?.count ?? 0,
    event_count_aggregate: aggregate.rows[0]?.value ?? 0,
  };
}

async function waitForEventState(
  db: Pool,
  eventId: string,
  eventName: string,
  timestamp: string,
  timeoutMs: number,
  pollMs: number
) {
  return waitFor('Postgres event side effects', async () => {
    const state = await eventState(db, eventId, eventName, timestamp);
    return state.events === 1 && state.dedupe_keys === 1 && state.event_count_aggregate === 1 ? state : null;
  }, timeoutMs, pollMs);
}

async function waitForLagZero(groupId: string, timeoutMs: number, pollMs: number) {
  return waitFor('Kafka lag to reach zero', async () => {
    const lag = await kafkaLag(groupId);
    return lag && lag.partitions.length > 0 && lag.total_lag === 0 ? lag : null;
  }, timeoutMs, pollMs);
}

async function main() {
  const options = parseOptions(process.argv.slice(2).filter((arg) => arg !== '--'));

  if (!Number.isFinite(options.pollMs) || options.pollMs < 100) {
    throw new Error('--poll-ms must be at least 100');
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs < 1000) {
    throw new Error('--timeout-ms must be at least 1000');
  }

  await assertNoManagedWorkerContainer();
  await assertIngestHealthy(options.apiUrl);

  const db = new Pool({ connectionString: options.databaseUrl });
  let worker: ManagedWorker | null = null;

  try {
    worker = startWorker(options);
    await waitForWorkerReady(worker, options.timeoutMs, options.pollMs);

    const warmup = await sendEvent(options, 'warmup');
    const warmupState = await waitForEventState(
      db,
      warmup.eventId,
      warmup.eventName,
      warmup.timestamp,
      options.timeoutMs,
      options.pollMs
    );
    const warmupLag = await waitForLagZero(options.kafkaGroup, options.timeoutMs, options.pollMs);
    await stopWorker(worker);
    worker = null;

    worker = startWorker(options, options.runId);
    await waitForWorkerReady(worker, options.timeoutMs, options.pollMs);

    const probe = await sendEvent(options, 'probe');
    const crashExit = await waitForWorkerExit(worker, options.timeoutMs);
    if (crashExit.code !== 86) {
      throw new Error(`Expected worker exit code 86, got ${JSON.stringify(crashExit)}\n${worker.logs.join('')}`);
    }
    const afterCrashState = await waitForEventState(
      db,
      probe.eventId,
      probe.eventName,
      probe.timestamp,
      options.timeoutMs,
      options.pollMs
    );
    const lagAfterCrash = await kafkaLag(options.kafkaGroup);
    worker = null;

    worker = startWorker(options);
    await waitForWorkerReady(worker, options.timeoutMs, options.pollMs);
    const replayLag = await waitForLagZero(options.kafkaGroup, options.timeoutMs, options.pollMs);
    const afterReplayState = await eventState(db, probe.eventId, probe.eventName, probe.timestamp);

    if (
      afterReplayState.events !== 1 ||
      afterReplayState.dedupe_keys !== 1 ||
      afterReplayState.event_count_aggregate !== 1
    ) {
      throw new Error(`Replay double-count check failed: ${JSON.stringify(afterReplayState)}`);
    }

    const proof = {
      run_id: options.runId,
      kafka_group_id: options.kafkaGroup,
      warmup_event_id: warmup.eventId,
      probe_event_id: probe.eventId,
      crash_exit_code: crashExit.code,
      warmup_state: warmupState,
      after_crash_state: afterCrashState,
      after_replay_state: afterReplayState,
      kafka_lag_after_warmup: warmupLag.total_lag,
      kafka_lag_after_crash: lagAfterCrash?.total_lag ?? null,
      kafka_lag_after_replay: replayLag.total_lag,
      output: options.output,
      proof_note: 'HTTP ingest reached Kafka; controlled worker exited after processEvent and before commit; restart replayed the message without double-counting and committed lag to zero.',
    };

    const outputPath = resolve(repoRoot, options.output);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(proof, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify(proof, null, 2));
  } finally {
    if (worker) {
      await stopWorker(worker).catch((error) => {
        console.error(`Failed to stop worker: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    await db.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
