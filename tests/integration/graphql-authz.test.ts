import { describe, expect, it } from 'vitest';

const graphqlUrl = process.env.GRAPHQL_URL || 'http://localhost:3002/graphql';
const apiKey = process.env.TEST_API_KEY || process.env.API_KEY || 'demo_key_change_this';
const orgId = '00000000-0000-0000-0000-000000000001';
const projectId = '00000000-0000-0000-0000-000000000002';

const query = `
query Total($orgId: ID!, $projectId: ID!, $startDate: Date!, $endDate: Date!) {
  totalEvents(orgId: $orgId, projectId: $projectId, startDate: $startDate, endDate: $endDate)
}`;

async function postGraphql(headers: Record<string, string>, variables: Record<string, string>) {
  return fetch(graphqlUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: JSON.stringify({ query, variables }),
  });
}

describe('GraphQL API authz evidence', () => {
  it('requires tenant context from X-API-Key', async () => {
    const response = await postGraphql({}, {
      orgId,
      projectId,
      startDate: '2026-06-01',
      endDate: '2026-06-16',
    });
    const body = await response.json();

    expect(body.errors?.[0]?.extensions?.code).toBe('UNAUTHENTICATED');
  });

  it('prevents tenant A from querying tenant B arguments', async () => {
    const response = await postGraphql({ 'X-API-Key': apiKey }, {
      orgId: '00000000-0000-0000-0000-000000000003',
      projectId,
      startDate: '2026-06-01',
      endDate: '2026-06-16',
    });
    const body = await response.json();

    expect(body.errors?.[0]?.extensions?.code).toBe('FORBIDDEN');
  });
});
