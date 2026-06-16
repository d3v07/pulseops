#!/usr/bin/env node

const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync } = require('node:fs');
const { isAbsolute, relative, resolve } = require('node:path');

const script = process.argv[2];

if (!script) {
  console.error('Usage: node scripts/run-k6.js <tests/load/file.js> [k6 args...]');
  process.exit(1);
}

if (!existsSync(script)) {
  console.error(`k6 test file not found: ${script}`);
  process.exit(1);
}

mkdirSync('docs/benchmarks/evidence', { recursive: true });

const extraArgs = process.argv.slice(3);
const k6DockerImage = process.env.K6_DOCKER_IMAGE || 'grafana/k6:2.0.0';

function commandExists(command) {
  const result = spawnSync('sh', ['-c', `command -v ${command}`], {
    stdio: 'ignore',
  });
  return result.status === 0;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: process.env,
    ...options,
  });

  if (result.error) {
    console.error(result.error.message);
    return 1;
  }

  return result.status || 0;
}

if (commandExists('k6')) {
  process.exit(run('k6', ['run', script, ...extraArgs]));
}

if (!commandExists('docker')) {
  console.error('k6 is not installed and Docker is not available for the fallback runner.');
  console.error('Install k6 or run Docker before executing PulseOps load tests.');
  process.exit(127);
}

function dockerTargetUrl(value, fallback) {
  return (value || fallback)
    .replace('http://localhost:', 'http://host.docker.internal:')
    .replace('https://localhost:', 'https://host.docker.internal:')
    .replace('http://127.0.0.1:', 'http://host.docker.internal:')
    .replace('https://127.0.0.1:', 'https://host.docker.internal:');
}

function dockerMountedPath(value) {
  if (!value) return value;
  if (isAbsolute(value)) {
    const relativeToCwd = relative(process.cwd(), value);
    return relativeToCwd.startsWith('..') ? value : `/work/${relativeToCwd}`;
  }
  return `/work/${value}`;
}

const dockerEnv = {
  ...process.env,
  API_URL: dockerTargetUrl(process.env.API_URL, 'http://host.docker.internal:3001'),
  GRAPHQL_URL: dockerTargetUrl(process.env.GRAPHQL_URL, 'http://host.docker.internal:3002/graphql'),
  TENANT_KEYS_FILE: dockerMountedPath(process.env.TENANT_KEYS_FILE),
  API_KEY: process.env.API_KEY || 'demo_key_change_this',
};

const envArgs = Object.entries(dockerEnv)
  .filter(([name, value]) => value !== undefined && [
    'API_URL',
    'GRAPHQL_URL',
    'API_KEY',
    'RUN_ID',
    'SUMMARY_PATH',
    'RATE',
    'DURATION',
    'BATCH_SIZE',
    'SLEEP_SECONDS',
    'PREALLOCATED_VUS',
    'MAX_VUS',
    'START_RATE',
    'PEAK_RATE',
    'RAMP_DURATION',
    'HOLD_DURATION',
    'RAMP_DOWN_DURATION',
    'TENANTS',
    'HOT_TENANT_RATIO',
    'HOT_TENANT_COUNT',
    'VUS',
    'FILTER_RATIO',
    'START_DATE',
    'END_DATE',
    'ORG_ID',
    'PROJECT_ID',
    'TENANT_KEYS_FILE',
    'DASHBOARD_TENANT_CLASS',
    'BURST_RATE',
    'BURST_RAMP',
    'BURST_HOLD',
    'RECOVERY_RATE',
    'RECOVERY',
    'HTTP_TIMEOUT',
  ].includes(name))
  .flatMap(([name, value]) => ['-e', `${name}=${value}`]);

const args = [
  'run',
  '--rm',
  '--add-host',
  'host.docker.internal:host-gateway',
  '-v',
  `${resolve(process.cwd())}:/work`,
  '-w',
  '/work',
  ...envArgs,
  k6DockerImage,
  'run',
  script,
  ...extraArgs,
];

process.exit(run('docker', args, { env: dockerEnv }));
