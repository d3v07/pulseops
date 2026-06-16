#!/usr/bin/env node

const { spawnSync, execSync } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');
const os = require('node:os');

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
const evidenceDir = 'docs/benchmarks/evidence';
const metadataPath = `${evidenceDir}/run-metadata-${runId}.json`;

const unknownSuites = names.filter((name) => !suites[name]);
if (unknownSuites.length > 0) {
  console.error(`Unknown benchmark suite(s): ${unknownSuites.join(', ')}`);
  console.error(`Available suites: ${Object.keys(suites).join(', ')}`);
  process.exit(1);
}

function safeCommand(command) {
  try {
    return execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch (_error) {
    return 'TBD';
  }
}

function selectedEnvironment() {
  const allowed = [
    'API_URL',
    'GRAPHQL_URL',
    'RATE',
    'DURATION',
    'BATCH_SIZE',
    'START_RATE',
    'PEAK_RATE',
    'RAMP_DURATION',
    'HOLD_DURATION',
    'RAMP_DOWN_DURATION',
    'VUS',
    'SLEEP_SECONDS',
    'BURST_RATE',
    'BURST_RAMP',
    'BURST_HOLD',
    'RECOVERY_RATE',
    'RECOVERY',
    'PREALLOCATED_VUS',
    'MAX_VUS',
    'EVENTS',
    'TIMEOUT_MS',
    'POLL_MS',
    'WARM_ITERATIONS',
    'TENANT_KEYS_FILE',
    'ORG_ID',
    'PROJECT_ID',
    'START_DATE',
    'END_DATE',
    'FILTER_RATIO',
    'HOT_TENANT_RATIO',
    'HOT_TENANT_COUNT',
  ];

  return Object.fromEntries(
    allowed
      .filter((name) => process.env[name] !== undefined)
      .map((name) => [name, process.env[name]])
  );
}

function serviceVersions() {
  const localK6 = safeCommand('k6 version');
  const k6DockerImage = process.env.K6_DOCKER_IMAGE || 'grafana/k6:2.0.0';
  const dockerK6 = localK6 === 'TBD'
    ? safeCommand(`docker run --rm ${k6DockerImage} version 2>/dev/null | head -1`)
    : localK6;

  return {
    postgres: safeCommand("docker exec pulseops-postgres psql -U pulseops -d pulseops_dev -tAc 'SHOW server_version;'"),
    redis: safeCommand("docker exec pulseops-redis redis-server --version | awk '{print $3}'"),
    kafka: safeCommand("docker exec pulseops-kafka /opt/kafka/bin/kafka-topics.sh --version 2>/dev/null | head -1"),
    k6: localK6 === 'TBD' ? `${dockerK6} (Docker fallback image ${k6DockerImage})` : localK6,
  };
}

function dbCounts() {
  return {
    raw_events: safeCommand('docker exec pulseops-postgres psql -U pulseops -d pulseops_dev -tAc "SELECT count(*) FROM events;"'),
    daily_aggregates: safeCommand('docker exec pulseops-postgres psql -U pulseops -d pulseops_dev -tAc "SELECT count(*) FROM daily_aggregates;"'),
    event_partitions: safeCommand('docker exec pulseops-postgres psql -U pulseops -d pulseops_dev -tAc "SELECT count(*) FROM pg_inherits WHERE inhparent = \'events\'::regclass;"'),
  };
}

const startedAt = new Date().toISOString();
const preRunStatus = safeCommand('git status --short');
const metadata = {
  run_id: runId,
  started_at: startedAt,
  completed_at: null,
  status: 'running',
  suites_requested: names,
  suites_completed: [],
  git: {
    commit: safeCommand('git rev-parse HEAD'),
    branch: safeCommand('git rev-parse --abbrev-ref HEAD'),
    dirty_tree: preRunStatus.length > 0,
    dirty_status: preRunStatus,
  },
  environment: {
    os: `${os.type()} ${os.release()} ${os.arch()}`,
    node: process.version,
    docker_resources: {
      cpus: safeCommand("docker info --format '{{.NCPU}}' 2>/dev/null"),
      memory_bytes: safeCommand("docker info --format '{{.MemTotal}}' 2>/dev/null"),
    },
    service_versions: serviceVersions(),
    db_counts_before: dbCounts(),
    overrides: selectedEnvironment(),
  },
  commands: names.map((name) => ({
    suite: name,
    command: suites[name] ? suites[name].join(' ') : null,
  })),
};

function writeMetadata() {
  writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
}

mkdirSync(evidenceDir, { recursive: true });
writeFileSync(`${evidenceDir}/latest-run-id.txt`, `${runId}\n`, 'utf8');
writeMetadata();

for (const name of names) {
  const command = suites[name];

  console.log(`Running ${name} with RUN_ID=${runId}: ${command.join(' ')}`);
  const result = spawnSync(command[0], command.slice(1), {
    stdio: 'inherit',
    env: {
      ...process.env,
      RUN_ID: runId,
    },
  });

  if (result.status !== 0) {
    metadata.status = 'failed';
    metadata.failed_suite = name;
    metadata.completed_at = new Date().toISOString();
    writeMetadata();
    process.exit(result.status || 1);
  }

  metadata.suites_completed.push(name);
  writeMetadata();
}

metadata.status = 'completed';
metadata.completed_at = new Date().toISOString();
writeMetadata();
