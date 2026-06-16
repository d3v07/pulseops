#!/usr/bin/env node

const { spawnSync } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');

const suites = {
  ingest: ['node', 'scripts/run-k6.js', 'tests/load/ingest-throughput.js'],
  hot: ['node', 'scripts/run-k6.js', 'tests/load/hot-tenant.js'],
  hotDb: ['pnpm', 'exec', 'tsx', 'scripts/measure-hot-tenant-db.ts'],
  dashboard: ['node', 'scripts/run-k6.js', 'tests/load/dashboard-query.js'],
  cache: ['pnpm', 'exec', 'tsx', 'scripts/measure-dashboard-cache.ts'],
  worker: ['pnpm', 'exec', 'tsx', 'scripts/measure-worker-catchup.ts'],
  backpressure: ['node', 'scripts/run-k6.js', 'tests/load/backpressure.js'],
};

const requested = process.argv.slice(2);
const names = requested.length ? requested : Object.keys(suites);
const runId = process.env.RUN_ID || new Date().toISOString().replace(/[:.]/g, '-');

mkdirSync('docs/benchmarks/evidence', { recursive: true });
writeFileSync('docs/benchmarks/evidence/latest-run-id.txt', `${runId}\n`, 'utf8');

for (const name of names) {
  const command = suites[name];
  if (!command) {
    console.error(`Unknown benchmark suite: ${name}`);
    console.error(`Available suites: ${Object.keys(suites).join(', ')}`);
    process.exit(1);
  }

  console.log(`Running ${name} with RUN_ID=${runId}: ${command.join(' ')}`);
  const result = spawnSync(command[0], command.slice(1), {
    stdio: 'inherit',
    env: {
      ...process.env,
      RUN_ID: runId,
    },
  });

  if (result.status !== 0) {
    process.exit(result.status || 1);
  }
}
