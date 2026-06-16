import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';

const apiUrl = __ENV.API_URL || 'http://localhost:3001';
const apiKey = __ENV.API_KEY || 'demo_key_change_this';
const runId = __ENV.RUN_ID || new Date().toISOString().replace(/[:.]/g, '-');
const hotTenantRatio = Number(__ENV.HOT_TENANT_RATIO || 0.8);
const hotTenantCount = Number(__ENV.HOT_TENANT_COUNT || 5);
const tenantCount = Number(__ENV.TENANTS || 100);
const tenantKeysFile = __ENV.TENANT_KEYS_FILE;
const seededTenants = tenantKeysFile ? JSON.parse(open(tenantKeysFile)).tenants : [];
const hotTenants = seededTenants.filter((tenant) => tenant.tenant_class === 'hot');
const mediumTenants = seededTenants.filter((tenant) => tenant.tenant_class === 'medium');
const quietTenants = seededTenants.filter((tenant) => tenant.tenant_class === 'quiet');

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    hot_tenant: {
      executor: 'ramping-arrival-rate',
      startRate: Number(__ENV.START_RATE || 25),
      timeUnit: '1s',
      preAllocatedVUs: Number(__ENV.PREALLOCATED_VUS || 50),
      maxVUs: Number(__ENV.MAX_VUS || 250),
      stages: [
        { target: Number(__ENV.PEAK_RATE || 250), duration: __ENV.RAMP_DURATION || '1m' },
        { target: Number(__ENV.PEAK_RATE || 250), duration: __ENV.HOLD_DURATION || '2m' },
        { target: Number(__ENV.START_RATE || 25), duration: __ENV.RAMP_DOWN_DURATION || '30s' },
      ],
      tags: { benchmark: 'hot-tenant', run_id: runId },
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.10'],
  },
};

function tenantForIteration(iteration) {
  if (seededTenants.length > 0) {
    const isHot = Math.random() < hotTenantRatio;
    if (isHot && hotTenants.length > 0) {
      return hotTenants[iteration % hotTenants.length];
    }

    if (Math.random() < 0.25 && mediumTenants.length > 0) {
      return mediumTenants[iteration % mediumTenants.length];
    }

    return quietTenants.length > 0
      ? quietTenants[iteration % quietTenants.length]
      : seededTenants[iteration % seededTenants.length];
  }

  const isHot = Math.random() < hotTenantRatio;
  const tenantNumber = isHot
    ? (iteration % hotTenantCount) + 1
    : hotTenantCount + ((iteration % Math.max(1, tenantCount - hotTenantCount)) + 1);
  return {
    tenant_id: `tenant_${String(tenantNumber).padStart(3, '0')}`,
    tenant_class: isHot ? 'hot' : tenantNumber % 4 === 0 ? 'medium' : 'quiet',
    api_key: apiKey,
  };
}

export default function () {
  const iteration = exec.scenario.iterationInTest;
  const tenant = tenantForIteration(iteration);
  const event = {
    event_name: iteration % 5 === 0 ? 'purchase' : 'page_view',
    project_id: tenant.project_id,
    user_id: `${tenant.tenant_id}_user_${iteration % 5000}`,
    properties: {
      tenant_id: tenant.tenant_id,
      tenant_class: tenant.tenant_class,
      segment: tenant.tenant_class === 'hot' ? 'enterprise' : 'pro',
      region: ['na', 'eu', 'apac'][iteration % 3],
      device: ['web', 'mobile', 'desktop'][iteration % 3],
      product: ['core', 'insights', 'automation'][iteration % 3],
      run_id: runId,
      benchmark: 'hot-tenant',
    },
    timestamp: new Date().toISOString(),
  };

  const response = http.post(`${apiUrl}/api/v1/events`, JSON.stringify(event), {
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': tenant.api_key || apiKey,
    },
    tags: {
      benchmark: 'hot-tenant',
      endpoint: 'single',
      tenant_class: tenant.tenant_class,
      tenant_id: tenant.tenant_id,
      run_id: runId,
    },
  });

  check(response, {
    'accepted or rate limited': (res) => res.status === 202 || res.status === 429,
  });
}

export function handleSummary(data) {
  const path = __ENV.SUMMARY_PATH || `docs/benchmarks/evidence/hot-tenant-${runId}.json`;
  return {
    stdout: JSON.stringify({
      benchmark: 'hot-tenant',
      run_id: runId,
      summary_path: path,
      note: 'Raw k6 summary only; compare with Kafka and PostgreSQL evidence before publishing.',
    }, null, 2),
    [path]: JSON.stringify(data, null, 2),
  };
}
