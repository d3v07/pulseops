import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';

const apiUrl = __ENV.API_URL || 'http://localhost:3001';
const apiKey = __ENV.API_KEY || 'demo_key_change_this';
const runId = __ENV.RUN_ID || new Date().toISOString().replace(/[:.]/g, '-');
const batchSize = Number(__ENV.BATCH_SIZE || 250);
const tenantKeysFile = __ENV.TENANT_KEYS_FILE;
const seededTenants = tenantKeysFile ? JSON.parse(open(tenantKeysFile)).tenants : [];
const hotTenants = seededTenants.filter((tenant) => tenant.tenant_class === 'hot');
const mediumTenants = seededTenants.filter((tenant) => tenant.tenant_class === 'medium');

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    burst: {
      executor: 'ramping-arrival-rate',
      startRate: Number(__ENV.START_RATE || 50),
      timeUnit: '1s',
      preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || 100),
      maxVUs: Number(__ENV.MAX_VUS || 500),
      stages: [
        { target: Number(__ENV.BURST_RATE || 500), duration: __ENV.BURST_RAMP || '30s' },
        { target: Number(__ENV.BURST_RATE || 500), duration: __ENV.BURST_HOLD || '1m' },
        { target: Number(__ENV.RECOVERY_RATE || 50), duration: __ENV.RECOVERY || '1m' },
      ],
      tags: { benchmark: 'backpressure', scenario_part: 'burst', run_id: runId },
    },
  },
  thresholds: {
    checks: ['rate>0.80'],
  },
};

function tenantForBatch(iteration) {
  if (seededTenants.length > 0) {
    if (iteration % 2 === 0 && hotTenants.length > 0) {
      return hotTenants[iteration % hotTenants.length];
    }
    if (mediumTenants.length > 0) {
      return mediumTenants[iteration % mediumTenants.length];
    }
    return seededTenants[iteration % seededTenants.length];
  }

  return {
    tenant_id: `tenant_${String((iteration % 10) + 1).padStart(3, '0')}`,
    tenant_class: iteration % 10 === 0 ? 'hot' : 'medium',
    api_key: apiKey,
  };
}

function eventPayload(index, tenant) {
  const late = index % 20 === 0;
  const timestamp = late
    ? new Date(Date.now() - 14 * 24 * 60 * 60 * 1000 - index * 1000).toISOString()
    : new Date().toISOString();

  return {
    event_name: index % 7 === 0 ? 'purchase' : 'page_view',
    project_id: tenant.project_id,
    user_id: `pressure_user_${index % 20000}`,
    properties: {
      tenant_id: tenant.tenant_id,
      tenant_class: tenant.tenant_class,
      segment: ['pro', 'team', 'enterprise'][index % 3],
      region: ['na', 'eu', 'apac'][index % 3],
      device: ['web', 'mobile', 'desktop'][index % 3],
      product: ['core', 'insights', 'automation'][index % 3],
      late_arrival: late,
      run_id: runId,
      benchmark: 'backpressure',
    },
    timestamp,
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
      benchmark: 'backpressure',
      endpoint: 'batch',
      tenant_class: tenant.tenant_class,
      tenant_id: tenant.tenant_id,
      run_id: runId,
    },
    timeout: __ENV.HTTP_TIMEOUT || '30s',
  });

  check(response, {
    'accepted, limited, or saturated': (res) => [202, 429, 500, 502, 503, 504].includes(res.status),
    'not a validation failure': (res) => res.status !== 400,
  });

  sleep(Number(__ENV.SLEEP_SECONDS || 0));
}

export function handleSummary(data) {
  const path = __ENV.SUMMARY_PATH || `docs/benchmarks/evidence/backpressure-${runId}.json`;
  return {
    stdout: JSON.stringify({
      benchmark: 'backpressure',
      run_id: runId,
      summary_path: path,
      note: 'Backpressure evidence should be reviewed with service logs, Kafka lag, and database metrics.',
    }, null, 2),
    [path]: JSON.stringify(data, null, 2),
  };
}
