#!/usr/bin/env node

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { config } from 'dotenv';
import Redis from 'ioredis';

interface Options {
  graphqlUrl: string;
  redisUrl: string;
  apiKey: string;
  orgId: string;
  projectId: string;
  startDate: string;
  endDate: string;
  warmIterations: number;
  runId: string;
  output: string;
}

interface Measurement {
  label: string;
  duration_ms: number;
  status: number;
  graphql_errors: number;
  total_events: number | null;
}

const repoRoot = resolve(__dirname, '..');
config({ path: resolve(repoRoot, '.env') });

function argValue(argv: string[], name: string, fallback: string) {
  const index = argv.indexOf(name);
  return index === -1 ? fallback : argv[index + 1];
}

function parseOptions(argv: string[]): Options {
  const runId = argValue(
    argv,
    '--run-id',
    process.env.RUN_ID || new Date().toISOString().replace(/[:.]/g, '-')
  );

  return {
    graphqlUrl: argValue(argv, '--graphql-url', process.env.GRAPHQL_URL || 'http://localhost:3002/graphql'),
    redisUrl: argValue(argv, '--redis-url', process.env.REDIS_URL || 'redis://localhost:6379'),
    apiKey: argValue(argv, '--api-key', process.env.API_KEY || 'demo_key_change_this'),
    orgId: argValue(argv, '--org-id', process.env.ORG_ID || '00000000-0000-0000-0000-000000000001'),
    projectId: argValue(argv, '--project-id', process.env.PROJECT_ID || '00000000-0000-0000-0000-000000000002'),
    startDate: argValue(argv, '--start-date', process.env.START_DATE || '2026-06-01'),
    endDate: argValue(argv, '--end-date', process.env.END_DATE || '2026-06-30'),
    warmIterations: Number(argValue(argv, '--warm-iterations', process.env.WARM_ITERATIONS || '10')),
    runId,
    output: argValue(argv, '--output', `docs/benchmarks/evidence/dashboard-cache-${runId}.json`),
  };
}

const query = `
query DashboardCacheBenchmark($orgId: ID!, $projectId: ID!, $startDate: Date!, $endDate: Date!) {
  metrics(orgId: $orgId, projectId: $projectId, startDate: $startDate, endDate: $endDate) {
    totalEvents
    dailyActiveUsers { date value }
    topEvents { eventName count }
    dateRange { start end }
  }
}`;

async function matchingKeys(redis: Redis, pattern: string) {
  let cursor = '0';
  const keys: string[] = [];

  do {
    const [nextCursor, batch] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', '100');
    cursor = nextCursor;
    keys.push(...batch);
  } while (cursor !== '0');

  return keys;
}

async function clearDashboardCache(redis: Redis, options: Options) {
  const version = (await redis.get(`cache_version:${options.orgId}:${options.projectId}`)) || '0';
  const pattern = `*:${options.orgId}:${options.projectId}:v${version}:*`;
  const keys = await matchingKeys(redis, pattern);

  if (keys.length > 0) {
    await redis.del(...keys);
  }

  return { version, deletedKeys: keys };
}

async function measure(options: Options, label: string): Promise<Measurement> {
  const startedAt = performance.now();
  const response = await fetch(options.graphqlUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': options.apiKey,
    },
    body: JSON.stringify({
      query,
      variables: {
        orgId: options.orgId,
        projectId: options.projectId,
        startDate: options.startDate,
        endDate: options.endDate,
      },
    }),
  });
  const durationMs = performance.now() - startedAt;
  const body = await response.json() as any;

  return {
    label,
    duration_ms: Number(durationMs.toFixed(3)),
    status: response.status,
    graphql_errors: Array.isArray(body.errors) ? body.errors.length : 0,
    total_events: body.data?.metrics?.totalEvents ?? null,
  };
}

function percentile(values: number[], percentileValue: number) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((percentileValue / 100) * sorted.length) - 1);
  return Number(sorted[index].toFixed(3));
}

async function main() {
  const options = parseOptions(process.argv.slice(2).filter((arg) => arg !== '--'));

  if (!Number.isInteger(options.warmIterations) || options.warmIterations < 1) {
    throw new Error('--warm-iterations must be a positive integer');
  }

  const redis = new Redis(options.redisUrl);

  try {
    const before = await clearDashboardCache(redis, options);
    const cold = await measure(options, 'cold-cache-miss');
    const keysAfterCold = await matchingKeys(
      redis,
      `*:${options.orgId}:${options.projectId}:v${before.version}:*`
    );

    const warm: Measurement[] = [];
    for (let i = 0; i < options.warmIterations; i += 1) {
      warm.push(await measure(options, `warm-cache-hit-${i + 1}`));
    }

    const warmDurations = warm.map((item) => item.duration_ms);
    const output = {
      run_id: options.runId,
      captured_at: new Date().toISOString(),
      graphql_url: options.graphqlUrl,
      org_id: options.orgId,
      project_id: options.projectId,
      date_range: {
        start: options.startDate,
        end: options.endDate,
      },
      cache_namespace: {
        version: before.version,
        deleted_keys_before_cold_run: before.deletedKeys,
        keys_after_cold_run: keysAfterCold,
      },
      cold,
      warm,
      summary: {
        warm_iterations: options.warmIterations,
        warm_min_ms: Number(Math.min(...warmDurations).toFixed(3)),
        warm_median_ms: percentile(warmDurations, 50),
        warm_p95_ms: percentile(warmDurations, 95),
        warm_max_ms: Number(Math.max(...warmDurations).toFixed(3)),
        cold_to_warm_median_ratio: percentile(warmDurations, 50)
          ? Number((cold.duration_ms / (percentile(warmDurations, 50) || 1)).toFixed(2))
          : null,
      },
      safe_claim_note: 'This is a local cold-vs-warm GraphQL dashboard cache measurement. It is not a production cache-hit-ratio benchmark.',
    };

    const outputPath = resolve(repoRoot, options.output);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({
      output: options.output,
      cold_ms: output.cold.duration_ms,
      warm_median_ms: output.summary.warm_median_ms,
      warm_p95_ms: output.summary.warm_p95_ms,
      cache_keys_after_cold_run: keysAfterCold.length,
    }, null, 2));
  } finally {
    await redis.quit();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
