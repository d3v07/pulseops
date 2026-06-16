import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';

const apiUrl = __ENV.API_URL || 'http://localhost:3001';
const apiKey = __ENV.API_KEY || 'demo_key_change_this';
const runId = __ENV.RUN_ID || new Date().toISOString().replace(/[:.]/g, '-');
const batchSize = Number(__ENV.BATCH_SIZE || 50);
const tenantKeysFile = __ENV.TENANT_KEYS_FILE;
const seededTenants = tenantKeysFile ? JSON.parse(open(tenantKeysFile)).tenants : [];

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    ingest_throughput: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE || 100),
      timeUnit: '1s',
      duration: __ENV.DURATION || '2m',
      preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || 50),
      maxVUs: Number(__ENV.MAX_VUS || 200),
      tags: { benchmark: 'ingest-throughput', run_id: runId },
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
  },
};

function tenantForBatch(iteration) {
  if (seededTenants.length > 0) {
    return seededTenants[iteration % seededTenants.length];
  }

  return {
    tenant_id: `tenant_${String((iteration % 100) + 1).padStart(3, '0')}`,
    tenant_class: iteration % 10 === 0 ? 'hot' : iteration % 3 === 0 ? 'medium' : 'quiet',
    api_key: apiKey,
  };
}

function eventPayload(index, tenant) {
  const tenantClass = index % 10 === 0 ? 'hot' : index % 3 === 0 ? 'medium' : 'quiet';
  return {
    event_name: ['page_view', 'button_click', 'signup', 'purchase'][index % 4],
    project_id: tenant.project_id,
    user_id: `load_user_${index % 10000}`,
    properties: {
      tenant_id: tenant.tenant_id,
      tenant_class: tenant.tenant_class || tenantClass,
      segment: ['free', 'pro', 'team', 'enterprise'][index % 4],
      region: ['na', 'eu', 'apac'][index % 3],
      device: ['web', 'mobile', 'desktop'][index % 3],
      product: ['core', 'insights', 'automation'][index % 3],
      run_id: runId,
      benchmark: 'ingest-throughput',
    },
    timestamp: new Date(Date.now() - (index % 86400) * 1000).toISOString(),
  };
}

export default function () {
  const base = exec.scenario.iterationInTest * batchSize;
  const tenant = tenantForBatch(exec.scenario.iterationInTest);
  const events = Array.from({ length: batchSize }, (_, offset) => eventPayload(base + offset, tenant));
  const response = http.post(`${apiUrl}/api/v1/events/batch`, JSON.stringify({ events }), {
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': tenant.api_key || apiKey,
    },
    tags: {
      benchmark: 'ingest-throughput',
      endpoint: 'batch',
      tenant_class: tenant.tenant_class,
      tenant_id: tenant.tenant_id,
      run_id: runId,
    },
  });

  check(response, {
    'accepted or rate limited': (res) => res.status === 202 || res.status === 429,
  });

  sleep(Number(__ENV.SLEEP_SECONDS || 0));
}

export function handleSummary(data) {
  const path = __ENV.SUMMARY_PATH || `docs/benchmarks/evidence/ingest-throughput-${runId}.json`;
  return {
    stdout: JSON.stringify({
      benchmark: 'ingest-throughput',
      run_id: runId,
      summary_path: path,
      note: 'Raw k6 summary only; do not publish claims until reviewed with environment details.',
    }, null, 2),
    [path]: JSON.stringify(data, null, 2),
  };
}
