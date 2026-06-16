#!/usr/bin/env node

const { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { execSync } = require('node:child_process');
const os = require('node:os');

const repoRoot = resolve(__dirname, '..');
const evidenceDir = resolve(repoRoot, 'docs/benchmarks/evidence');
const queryPlansDir = resolve(repoRoot, 'docs/query-plans');

function argValue(name, fallback) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1];
}

function safeCommand(command) {
  try {
    return execSync(command, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (_error) {
    return 'TBD';
  }
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function latestRunId() {
  const fromArgs = argValue('--run-id', process.env.RUN_ID || '');
  if (fromArgs) return fromArgs;

  const latestPath = resolve(evidenceDir, 'latest-run-id.txt');
  if (existsSync(latestPath)) {
    return readFileSync(latestPath, 'utf8').trim();
  }

  return '';
}

function readJsonIfExists(path) {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function evidencePath(prefix, runId) {
  return resolve(evidenceDir, `${prefix}-${runId}.json`);
}

function metadataPath(runId) {
  return evidencePath('run-metadata', runId);
}

function relative(path) {
  return path.replace(`${repoRoot}/`, '');
}

function formatNumber(value, digits = 2) {
  return Number.isFinite(value) ? value.toFixed(digits) : 'not found';
}

function formatMs(value) {
  return Number.isFinite(value) ? `${value.toFixed(2)} ms` : 'not found';
}

function formatPercent(value) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : 'not found';
}

function metricValue(summary, metric, value) {
  return summary?.metrics?.[metric]?.values?.[value];
}

function k6Row(label, command, summary, evidenceFile) {
  if (!summary) {
    return `| ${label} | \`${command}\` | not found | not found | not found | not found | not found | not measured by this k6 row | not found | Missing evidence file |`;
  }

  return [
    `| ${label}`,
    `\`${command}\``,
    `${formatNumber(metricValue(summary, 'http_reqs', 'rate'))} req/s`,
    formatMs(metricValue(summary, 'http_req_duration', 'med')),
    formatMs(metricValue(summary, 'http_req_duration', 'p(95)')),
    formatMs(metricValue(summary, 'http_req_duration', 'p(99)')),
    formatPercent(metricValue(summary, 'http_req_failed', 'rate')),
    'not measured by this k6 row',
    `${formatNumber(metricValue(summary, 'http_reqs', 'count'), 0)} requests`,
    `Measured; ${relative(evidenceFile)}`,
  ].join(' | ') + ' |';
}

function cacheRow(cache, evidenceFile) {
  if (!cache) {
    return '| Dashboard cache | `pnpm benchmark:cache` | not found | not found | not found | not found | not found | not found | not found | Missing evidence file |';
  }

  return [
    '| Dashboard cache',
    '`pnpm benchmark:cache`',
    'n/a',
    formatMs(cache.summary?.warm_median_ms),
    formatMs(cache.summary?.warm_p95_ms),
    'not captured',
    cache.cold?.graphql_errors === 0 ? '0 GraphQL errors' : `${cache.cold?.graphql_errors ?? 'not found'} GraphQL errors`,
    'n/a',
    `cold ${formatMs(cache.cold?.duration_ms)}, ${cache.summary?.warm_iterations ?? 'not found'} warm iterations`,
    `Measured; ${relative(evidenceFile)}`,
  ].join(' | ') + ' |';
}

function workerRow(worker, evidenceFile) {
  if (!worker) {
    return '| Worker catch-up | `pnpm benchmark:worker` | not found | not found | not found | not found | not found | not found | not found | Missing evidence file |';
  }

  return [
    '| Worker catch-up',
    '`pnpm benchmark:worker`',
    `${formatNumber(worker.persisted_events_per_second_until_caught_up)} persisted events/s`,
    'n/a',
    'n/a',
    'n/a',
    `${worker.accepted_events === worker.persisted_events ? '0 lost in run' : 'mismatch'}`,
    `${worker.kafka_lag_after?.total_lag ?? 'not found'}`,
    `${worker.accepted_events ?? 'not found'} accepted / ${worker.persisted_events ?? 'not found'} persisted`,
    `Measured; ${relative(evidenceFile)}`,
  ].join(' | ') + ' |';
}

function hotDbRow(hotDb, evidenceFile) {
  if (!hotDb) {
    return '| Hot tenant DB evidence | `pnpm benchmark:hot-db` | not found | n/a | n/a | n/a | not found | not found | not found | Missing evidence file |';
  }

  const hotClass = hotDb.tenant_distribution?.find((row) => row.tenant_class === 'hot');
  const hotPlan = hotDb.representative_query_plans?.find((plan) => plan.label === 'hot-raw-event-count');
  const quietPlan = hotDb.representative_query_plans?.find((plan) => plan.label === 'quiet-raw-event-count');
  const waitingLocks = hotDb.postgres_snapshot?.locks?.waiting_locks;
  const aggregatePressure = hotDb.aggregate_pressure?.find((row) => row.tenant_class === 'hot');
  const reconciliation = hotDb.reconciliation;

  return [
    '| Hot tenant DB evidence',
    '`pnpm benchmark:hot-db`',
    `${hotDb.total_events ?? 'not found'} persisted hot-test events`,
    'n/a',
    'n/a',
    'n/a',
    reconciliation?.status === 'complete' ? '0 unmatched requests' : (reconciliation?.status ?? 'not checked'),
    reconciliation?.kafka_lag_after?.total_lag ?? 'not checked',
    [
      hotPlan ? `hot raw count ${formatNumber(hotPlan.execution_ms)} ms` : 'hot raw count not found',
      quietPlan ? `quiet raw count ${formatNumber(quietPlan.execution_ms)} ms` : 'quiet raw count not found',
      `${waitingLocks ?? 'not found'} waiting locks at snapshot`,
      hotClass
        ? `hot ${hotClass.events}/${hotDb.total_events}; max hot events/key ${aggregatePressure?.max_events_per_event_count_key ?? 'not found'}`
        : 'hot tenant class not found',
    ].join('; '),
    `Measured; ${relative(evidenceFile)}`,
  ].join(' | ') + ' |';
}

function queryPlanFiles() {
  if (!existsSync(queryPlansDir)) {
    return [];
  }

  return readdirSync(queryPlansDir)
    .filter((file) => file.endsWith('.md') && file !== 'README.md')
    .sort();
}

function isRunScopedQueryPlan(file, runId) {
  if (!runId) return false;
  if (file.includes(runId)) return true;

  const path = resolve(queryPlansDir, file);
  const content = readFileSync(path, 'utf8');
  return content.includes(`run ID \`${runId}\``)
    || content.includes(`run_id: ${runId}`)
    || content.includes(`RUN_ID=${runId}`)
    || content.includes(runId);
}

function queryPlanRows(files, observation) {
  if (files.length === 0) {
    return '| not found | not found | not found |';
  }

  return files.map((file) => {
    const path = `docs/query-plans/${file}`;
    const name = file.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, '');
    return `| ${name} | \`${path}\` | ${observation} |`;
  }).join('\n');
}

function commandRows(runId, summaries) {
  const suiteArgs = {
    ingest: 'ingest',
    hot: 'hot',
    hotDb: 'hotDb',
    dashboard: 'dashboard',
    cache: 'cache',
    worker: 'worker',
    backpressure: 'backpressure',
  };
  const found = Object.keys(suiteArgs).filter((key) => summaries[key]);
  const allSuites = Object.keys(suiteArgs);
  const currentReportCommand = found.length === allSuites.length
    ? `RUN_ID=${runId} pnpm benchmark`
    : found.length > 0
      ? `RUN_ID=${runId} node scripts/run-benchmark.js ${found.map((key) => suiteArgs[key]).join(' ')}`
      : `RUN_ID=${runId} pnpm benchmark`;

  return {
    found,
    text: [
      '# Command matching the run-specific evidence files currently present in this report:',
      currentReportCommand,
      `RUN_ID=${runId} pnpm benchmark:report -- --run-id ${runId} --force`,
      '',
      '# Full-suite command, if you want every row populated:',
      `RUN_ID=${runId} pnpm benchmark`,
    ].join('\n'),
  };
}

function evidenceRows(files) {
  const rows = files
    .filter(({ path }) => existsSync(path))
    .map(({ label, path }) => `| \`${relative(path)}\` | ${label} |`);

  return rows.length ? rows.join('\n') : '| not found | No evidence files found for this run ID |';
}

function dockerResources() {
  const cpus = safeCommand("docker info --format '{{.NCPU}} CPUs' 2>/dev/null");
  const memoryBytes = safeCommand("docker info --format '{{.MemTotal}}' 2>/dev/null");
  const memory = Number(memoryBytes);
  const memoryLabel = Number.isFinite(memory) && memory > 0
    ? `${(memory / 1024 / 1024 / 1024).toFixed(2)} GiB`
    : memoryBytes;
  return `${cpus}, ${memoryLabel}`;
}

function currentDirtyStatus() {
  return safeCommand('git status --short').split('\n').filter(Boolean).join('\n');
}

function dirtyTreeLabel(metadata) {
  if (metadata?.git && typeof metadata.git.dirty_tree === 'boolean') {
    return metadata.git.dirty_tree ? 'yes' : 'no';
  }

  return currentDirtyStatus().length ? 'yes' : 'no';
}

function dirtyTreeDetails(metadata) {
  if (metadata?.git && typeof metadata.git.dirty_status === 'string') {
    return metadata.git.dirty_status || 'none';
  }

  return currentDirtyStatus() || 'none';
}

function gitCommit(metadata) {
  return metadata?.git?.commit || safeCommand('git rev-parse HEAD');
}

function metadataRows(metadata) {
  if (!metadata) {
    return [
      '| Metadata file | not found |',
      '| Metadata note | This report fell back to current working-tree state. For publishable evidence, rerun `pnpm benchmark` so `run-metadata-<run-id>.json` records pre-run provenance. |',
    ].join('\n');
  }

  return [
    `| Metadata file | \`${relative(metadataPath(metadata.run_id))}\` |`,
    `| Run started | ${metadata.started_at || 'not found'} |`,
    `| Run completed | ${metadata.completed_at || 'not found'} |`,
    `| Run status | ${metadata.status || 'not found'} |`,
    `| Branch at run start | \`${metadata.git?.branch || 'not found'}\` |`,
    `| Suites requested | ${(metadata.suites_requested || []).join(', ') || 'not found'} |`,
    `| Suites completed | ${(metadata.suites_completed || []).join(', ') || 'not found'} |`,
  ].join('\n');
}

function envOverrideRows(metadata) {
  const overrides = metadata?.environment?.overrides;
  if (!overrides || Object.keys(overrides).length === 0) {
    return '| not recorded | not recorded |';
  }

  return Object.entries(overrides)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `| \`${key}\` | \`${value}\` |`)
    .join('\n');
}

function commandMetadataRows(metadata) {
  const commands = metadata?.commands || [];
  if (commands.length === 0) {
    return '| not recorded | not recorded |';
  }

  return commands
    .map((item) => `| ${item.suite || 'unknown'} | \`${item.command || 'not recorded'}\` |`)
    .join('\n');
}

function completedSuites(metadata) {
  return Array.isArray(metadata?.suites_completed) ? metadata.suites_completed : [];
}

function requestedSuites(metadata) {
  return Array.isArray(metadata?.suites_requested) ? metadata.suites_requested : [];
}

function missingSuites(metadata) {
  const requested = requestedSuites(metadata);
  const completed = new Set(completedSuites(metadata));
  return requested.filter((suite) => !completed.has(suite));
}

function publishability(metadata, commands, runScopedQueryPlans) {
  const issues = [];
  if (!metadata) {
    issues.push('run metadata missing');
  } else {
    if (metadata.git?.dirty_tree) {
      issues.push('pre-run working tree was dirty');
    }
    if (metadata.status !== 'completed') {
      issues.push(`benchmark metadata status is ${metadata.status || 'missing'}`);
    }
    const missing = missingSuites(metadata);
    if (missing.length > 0) {
      issues.push(`metadata missing completed suite(s): ${missing.join(', ')}`);
    }
  }
  if (commands.found.length !== 7) {
    issues.push('not every benchmark suite produced evidence');
  }
  if (runScopedQueryPlans.length === 0) {
    issues.push('run-scoped query plans missing');
  }

  return issues.length === 0
    ? 'candidate publishable local evidence; still not production-scale'
    : `not final publishable evidence: ${issues.join('; ')}`;
}

function metadataDockerResources(metadata) {
  const resources = metadata?.environment?.docker_resources;
  if (!resources) return dockerResources();

  const memory = Number(resources.memory_bytes);
  const memoryLabel = Number.isFinite(memory) && memory > 0
    ? `${(memory / 1024 / 1024 / 1024).toFixed(2)} GiB`
    : resources.memory_bytes;

  return `${resources.cpus || 'TBD'} CPUs, ${memoryLabel}`;
}

function metadataServiceVersion(metadata, name, fallback) {
  return metadata?.environment?.service_versions?.[name] || fallback;
}

function dbCount(sql) {
  const value = safeCommand(`docker exec pulseops-postgres psql -U pulseops -d pulseops_dev -tAc "${sql}"`);
  return value === 'TBD' ? 'TBD' : value;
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

const date = argValue('--date', today());
const output = resolve(repoRoot, argValue('--output', `docs/benchmarks/${date}-pulseops-benchmark.md`));
const templatePath = resolve(repoRoot, argValue('--template', 'docs/benchmarks/YYYY-MM-DD-pulseops-benchmark.md'));
const dataset = argValue('--dataset', 'local Docker dataset at report generation time');
const force = process.argv.includes('--force');
const runId = latestRunId();

if (existsSync(output) && !force) {
  console.log(`${output} already exists; pass --force to regenerate from evidence or the template.`);
  process.exit(0);
}

if (!runId) {
  let report = readFileSync(templatePath, 'utf8');
  const replacements = new Map([
    ['# PulseOps Benchmark Report: YYYY-MM-DD', `# PulseOps Benchmark Report: ${date}`],
    ['Status: TBD / not run', 'Status: draft / no run ID supplied; fill with measured results before publishing'],
    ['| Git commit | TBD |', `| Git commit | ${safeCommand('git rev-parse --short HEAD')} |`],
    ['| Dirty tree | TBD |', `| Dirty tree | ${safeCommand('git status --short').split('\n').filter(Boolean).length ? 'yes' : 'no'} |`],
    ['| Node.js version | TBD |', `| Node.js version | ${process.version} |`],
    ['| k6 version | TBD |', `| k6 version | ${serviceVersions().k6} |`],
    ['| Dataset | TBD |', `| Dataset | ${dataset} |`],
  ]);

  for (const [needle, value] of replacements) {
    report = report.replace(needle, value);
  }

  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, report);
  console.log(output);
  process.exit(0);
}

const files = {
  metadata: metadataPath(runId),
  ingest: evidencePath('ingest-throughput', runId),
  hot: evidencePath('hot-tenant', runId),
  hotDb: evidencePath('hot-tenant-db', runId),
  dashboard: evidencePath('dashboard-query', runId),
  cache: evidencePath('dashboard-cache', runId),
  worker: evidencePath('worker-catchup', runId),
  backpressure: evidencePath('backpressure', runId),
};

const summaries = {
  metadata: readJsonIfExists(files.metadata),
  ingest: readJsonIfExists(files.ingest),
  hot: readJsonIfExists(files.hot),
  hotDb: readJsonIfExists(files.hotDb),
  dashboard: readJsonIfExists(files.dashboard),
  cache: readJsonIfExists(files.cache),
  worker: readJsonIfExists(files.worker),
  backpressure: readJsonIfExists(files.backpressure),
};

const rawEvents = dbCount('SELECT count(*) FROM events;');
const dailyAggregates = dbCount('SELECT count(*) FROM daily_aggregates;');
const partitionCount = dbCount("SELECT count(*) FROM pg_inherits WHERE inhparent = 'events'::regclass;");
const workerLag = summaries.worker?.kafka_lag_after?.total_lag;
const commands = commandRows(runId, summaries);
const allQueryPlans = queryPlanFiles();
const runScopedQueryPlans = allQueryPlans.filter((file) => isRunScopedQueryPlan(file, runId));
const referenceQueryPlans = allQueryPlans.filter((file) => !isRunScopedQueryPlan(file, runId));
const versions = serviceVersions();

const resultRows = [
  k6Row('Ingest throughput', 'pnpm benchmark:ingest', summaries.ingest, files.ingest),
  k6Row('Hot tenant', 'pnpm benchmark:hot-tenant', summaries.hot, files.hot),
  hotDbRow(summaries.hotDb, files.hotDb),
  k6Row('Dashboard query', 'pnpm benchmark:dashboard', summaries.dashboard, files.dashboard),
  cacheRow(summaries.cache, files.cache),
  workerRow(summaries.worker, files.worker),
  k6Row('Backpressure', 'pnpm benchmark:backpressure', summaries.backpressure, files.backpressure),
].join('\n');

const report = `# PulseOps Benchmark Report: ${date}

Status: evidence-backed local report for run ID \`${runId}\`; not production-scale

Publishability: ${publishability(summaries.metadata, commands, runScopedQueryPlans)}

## Environment

| Field | Value |
| --- | --- |
| Git commit | \`${gitCommit(summaries.metadata)}\` |
| Dirty tree | ${dirtyTreeLabel(summaries.metadata)} |
| Dirty tree details | ${dirtyTreeDetails(summaries.metadata) === 'none' ? 'none' : 'see Run Provenance'} |
| Machine | ${os.cpus()[0]?.model || 'TBD'}, ${os.cpus().length} logical CPUs, ${(os.totalmem() / 1024 / 1024 / 1024).toFixed(2)} GiB host memory |
| Docker resources | ${metadataDockerResources(summaries.metadata)} |
| OS | ${summaries.metadata?.environment?.os || `${os.type()} ${os.release()} ${os.arch()}`} |
| Node.js version | ${summaries.metadata?.environment?.node || process.version} |
| PostgreSQL version | ${metadataServiceVersion(summaries.metadata, 'postgres', versions.postgres)} |
| Redis version | ${metadataServiceVersion(summaries.metadata, 'redis', versions.redis)} |
| Kafka version | ${metadataServiceVersion(summaries.metadata, 'kafka', versions.kafka)} |
| PostgreSQL row count at report capture | ${rawEvents} raw events |
| Daily aggregate row count at report capture | ${dailyAggregates} rows |
| Event partitions at report capture | ${partitionCount} child partitions |
| k6 version | ${metadataServiceVersion(summaries.metadata, 'k6', versions.k6)} |
| Dataset | ${dataset} |

Environment values come from pre-run metadata when available. PostgreSQL row counts are captured when this report is generated, after the benchmark and query-plan capture.

## Run Provenance

| Field | Value |
| --- | --- |
${metadataRows(summaries.metadata)}

### Dirty Tree Details

\`\`\`text
${dirtyTreeDetails(summaries.metadata)}
\`\`\`

### Recorded Environment Overrides

| Name | Value |
| --- | --- |
${envOverrideRows(summaries.metadata)}

### Recorded Suite Commands

| Suite | Command |
| --- | --- |
${commandMetadataRows(summaries.metadata)}

## Commands

\`\`\`bash
${commands.text}
\`\`\`

Run-specific evidence files found for this report: ${commands.found.length ? commands.found.join(', ') : 'none'}.
If only part of the suite was run, missing evidence stays marked as \`not found\` below.

## Results

| Test | Command | Throughput | p50 latency | p95 latency | p99 latency | Error rate | Kafka lag | DB notes | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${resultRows}

## Run-Scoped Query Plans

| Query | Plan file | Observation |
| --- | --- | --- |
${queryPlanRows(runScopedQueryPlans, `Captured for run ID ${runId}; read file for row counts and interpretation`)}

## Reference Query Plans

These saved EXPLAIN ANALYZE files are repository evidence, not generated by this benchmark report unless they explicitly mention run ID \`${runId}\`.

| Query | Plan file | Observation |
| --- | --- | --- |
${queryPlanRows(referenceQueryPlans, 'Reference EXPLAIN ANALYZE evidence; cite separately from this benchmark run')}

## Evidence Files

| File | Description |
| --- | --- |
${evidenceRows([
  { label: 'Pre-run benchmark metadata JSON', path: files.metadata },
  { label: 'Raw k6 ingest summary JSON', path: files.ingest },
  { label: 'Raw k6 hot-tenant summary JSON', path: files.hot },
  { label: 'Hot-tenant PostgreSQL evidence JSON', path: files.hotDb },
  { label: 'Raw k6 dashboard-query summary JSON', path: files.dashboard },
  { label: 'Cold/warm GraphQL cache JSON measurement', path: files.cache },
  { label: 'Worker catch-up JSON measurement', path: files.worker },
  { label: 'Raw k6 backpressure summary JSON', path: files.backpressure },
])}

## Claims Allowed From This Run

- The numbers in the table are local measurements for run ID \`${runId}\` only.
- Kafka decoupling can be discussed when ingest acceptance and worker catch-up or lag evidence are both present.
- Cache claims are limited to the cold/warm GraphQL measurement if the dashboard cache evidence file exists.
- Worker throughput claims are limited to the bounded worker catch-up workload if the worker evidence file exists.
- Hot-tenant database claims are limited to the aggregate-key pressure, representative EXPLAIN timings, reconciliation status, and after-run PostgreSQL snapshot in the hot-tenant DB evidence file if present.
- Query plan claims from this run require run-scoped files above. Otherwise cite the reference query-plan files separately.
- Treat this report as article-ready only if \`Dirty tree\` is \`no\`, run metadata status is \`completed\`, every requested suite is completed, run-scoped query plans are listed, and every cited number comes from this run ID.

## Claims Not Supported By This Run

- Do not claim production scale, production readiness, or a fixed capacity limit.
- Do not extrapolate beyond the exact workload, machine, Docker resources, and dataset above.
- Do not claim long-duration or million-event tenant-skew behavior unless that evidence file is present.
- Do not claim realistic cache hit ratio from a cold/warm smoke measurement.
- Do not claim Kafka lag limits beyond the captured lag evidence${Number.isFinite(workerLag) ? `; this run's worker final lag was ${workerLag}` : ''}.
- Do not claim final publishable benchmark evidence from this report if \`Dirty tree\` is \`yes\`, run metadata is missing/incomplete, or run-scoped query plans are missing.
- The fallback k6 runner is pinned to \`${process.env.K6_DOCKER_IMAGE || 'grafana/k6:2.0.0'}\`; record a new exact version if you override it or use a local k6 binary.
`;

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, report);
console.log(output);
