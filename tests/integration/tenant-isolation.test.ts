import { describe, expect, it, vi } from 'vitest';
import { resolvers } from '../../services/graphql-api/src/resolvers';

const orgId = '00000000-0000-0000-0000-000000000001';
const projectId = '00000000-0000-0000-0000-000000000002';
const otherOrgId = '00000000-0000-0000-0000-000000000003';
const otherProjectId = '00000000-0000-0000-0000-000000000004';

function context() {
  return {
    auth: { orgId, projectId },
    requestId: 'tenant-isolation-test',
    db: {
      query: vi.fn().mockResolvedValue({ rows: [{ total: 1 }] }),
    },
    redis: {
      get: vi.fn(async (key: string) => (key === `cache_version:${orgId}:${projectId}` ? '0' : null)),
      setex: vi.fn(async () => 'OK'),
    },
  } as any;
}

describe('tenant isolation resolver evidence', () => {
  it('rejects cross-organization dashboard reads', async () => {
    await expect(resolvers.Query.totalEvents(null, {
      orgId: otherOrgId,
      projectId,
      startDate: '2026-06-01',
      endDate: '2026-06-16',
    }, context())).rejects.toThrow('Forbidden');
  });

  it('rejects cross-project dashboard reads for project-scoped API keys', async () => {
    await expect(resolvers.Query.totalEvents(null, {
      orgId,
      projectId: otherProjectId,
      startDate: '2026-06-01',
      endDate: '2026-06-16',
    }, context())).rejects.toThrow('Forbidden');
  });

  it('passes authenticated tenant scope into SQL parameters', async () => {
    const testContext = context();

    await resolvers.Query.totalEvents(null, {
      orgId,
      projectId,
      startDate: '2026-06-01',
      endDate: '2026-06-16',
    }, testContext);

    expect(testContext.db.query).toHaveBeenCalledWith(expect.stringContaining('WHERE org_id = $1'), [
      orgId,
      projectId,
      '2026-06-01',
      '2026-06-16',
    ]);
  });
});
