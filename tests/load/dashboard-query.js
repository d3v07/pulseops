import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';

const graphqlUrl = __ENV.GRAPHQL_URL || 'http://localhost:3002/graphql';
const apiKey = __ENV.API_KEY || 'demo_key_change_this';
const orgId = __ENV.ORG_ID || '00000000-0000-0000-0000-000000000001';
const projectId = __ENV.PROJECT_ID || '00000000-0000-0000-0000-000000000002';
const runId = __ENV.RUN_ID || new Date().toISOString().replace(/[:.]/g, '-');
const startDate = __ENV.START_DATE || '2026-06-01';
const endDate = __ENV.END_DATE || '2026-06-30';
const tenantKeysFile = __ENV.TENANT_KEYS_FILE;
const dashboardTenantClass = __ENV.DASHBOARD_TENANT_CLASS;
const seededTenants = tenantKeysFile ? JSON.parse(open(tenantKeysFile)).tenants : [];
const dashboardTenants = dashboardTenantClass
  ? seededTenants.filter((tenant) => tenant.tenant_class === dashboardTenantClass)
  : seededTenants;

export const options = {
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  scenarios: {
    dashboard_query: {
      executor: 'constant-vus',
      vus: Number(__ENV.VUS || 20),
      duration: __ENV.DURATION || '2m',
      tags: { benchmark: 'dashboard-query', run_id: runId },
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.05'],
  },
};

const query = `
query DashboardMetrics($orgId: ID!, $projectId: ID!, $startDate: Date!, $endDate: Date!, $filters: JSON) {
  metrics(orgId: $orgId, projectId: $projectId, startDate: $startDate, endDate: $endDate, filters: $filters) {
    totalEvents
    dailyActiveUsers { date value }
    topEvents { eventName count trend }
    dateRange { start end }
  }
  eventCountsOverTime(orgId: $orgId, projectId: $projectId, startDate: $startDate, endDate: $endDate, filters: $filters) {
    date
    value
  }
  recentEvents(orgId: $orgId, projectId: $projectId, limit: 10, filters: $filters) {
    id
    eventName
    timestamp
  }
}`;

function tenantForIteration(iteration) {
  if (dashboardTenants.length > 0) {
    return dashboardTenants[iteration % dashboardTenants.length];
  }

  return {
    org_id: orgId,
    project_id: projectId,
    api_key: apiKey,
    tenant_id: 'demo',
    tenant_class: 'demo',
  };
}

export default function () {
  const useFilter = Math.random() < Number(__ENV.FILTER_RATIO || 0.25);
  const tenant = tenantForIteration(exec.scenario.iterationInTest);
  const payload = {
    query,
    variables: {
      orgId: tenant.org_id,
      projectId: tenant.project_id,
      startDate,
      endDate,
      filters: useFilter ? { segment: 'pro' } : null,
    },
  };

  const response = http.post(graphqlUrl, JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json',
      'X-API-Key': tenant.api_key || apiKey,
    },
    tags: {
      benchmark: 'dashboard-query',
      endpoint: 'graphql',
      cache_path: useFilter ? 'filtered' : 'aggregate',
      tenant_class: tenant.tenant_class,
      tenant_id: tenant.tenant_id,
      run_id: runId,
    },
  });

  check(response, {
    'graphql status ok': (res) => res.status === 200,
    'graphql has no errors': (res) => {
      try {
        return !JSON.parse(res.body).errors;
      } catch (_error) {
        return false;
      }
    },
  });

  sleep(Number(__ENV.SLEEP_SECONDS || 1));
}

export function handleSummary(data) {
  const path = __ENV.SUMMARY_PATH || `docs/benchmarks/evidence/dashboard-query-${runId}.json`;
  return {
    stdout: JSON.stringify({
      benchmark: 'dashboard-query',
      run_id: runId,
      summary_path: path,
      note: 'Raw k6 summary only; cache state and query plans are required for article claims.',
    }, null, 2),
    [path]: JSON.stringify(data, null, 2),
  };
}
