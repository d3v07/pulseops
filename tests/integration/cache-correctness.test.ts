import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolvers } from '../../services/graphql-api/src/resolvers';
import { processEvent } from '../../services/worker/src/processing';
import {
  cleanupTestTenant,
  createDb,
  createRedis,
  createTestTenant,
  dateOnly,
} from './helpers';

const orgA = '00000000-0000-0000-0000-000000000001';
const projectA = '00000000-0000-0000-0000-000000000002';
const orgB = '00000000-0000-0000-0000-000000000003';
const projectB = '00000000-0000-0000-0000-000000000004';

function contextFor(orgId: string, projectId: string) {
  const cache = new Map<string, string>();
  return {
    auth: { orgId, projectId },
    requestId: `cache-${orgId}`,
    db: {
      query: vi.fn().mockResolvedValue({ rows: [{ total: 42 }] }),
    },
    redis: {
      get: vi.fn(async (key: string) => cache.get(key) ?? null),
      setex: vi.fn(async (key: string, _ttl: number, value: string) => {
        cache.set(key, value);
        return 'OK';
      }),
    },
  } as any;
}

describe('GraphQL cache correctness evidence', () => {
  it('uses cache keys that include tenant and project scope plus a TTL', async () => {
    const context = contextFor(orgA, projectA);

    await resolvers.Query.totalEvents(null, {
      orgId: orgA,
      projectId: projectA,
      startDate: '2026-06-01',
      endDate: '2026-06-16',
    }, context);

    expect(context.redis.setex).toHaveBeenCalledWith(
      `total:${orgA}:${projectA}:v0:2026-06-01:2026-06-16:{}`,
      300,
      '42'
    );
  });

  it('does not reuse tenant A cached data for tenant B', async () => {
    const contextA = contextFor(orgA, projectA);
    const contextB = contextFor(orgB, projectB);

    await resolvers.Query.totalEvents(null, {
      orgId: orgA,
      projectId: projectA,
      startDate: '2026-06-01',
      endDate: '2026-06-16',
    }, contextA);
    await resolvers.Query.totalEvents(null, {
      orgId: orgB,
      projectId: projectB,
      startDate: '2026-06-01',
      endDate: '2026-06-16',
    }, contextB);

    expect(contextA.redis.setex.mock.calls[0][0]).toContain(`${orgA}:${projectA}`);
    expect(contextB.redis.setex.mock.calls[0][0]).toContain(`${orgB}:${projectB}`);
    expect(contextA.redis.setex.mock.calls[0][0]).not.toBe(contextB.redis.setex.mock.calls[0][0]);
  });

  it('serves a cache hit without another database query', async () => {
    const context = contextFor(orgA, projectA);
    const args = {
      orgId: orgA,
      projectId: projectA,
      startDate: '2026-06-01',
      endDate: '2026-06-16',
    };

    await resolvers.Query.totalEvents(null, args, context);
    await resolvers.Query.totalEvents(null, args, context);

    expect(context.db.query).toHaveBeenCalledTimes(1);
  });
});

describe('GraphQL cache invalidation integration evidence', () => {
  const db = createDb();
  const redis = createRedis();
  let orgId: string;
  let projectId: string;

  beforeAll(async () => {
    ({ orgId, projectId } = await createTestTenant(db));
    await redis.del(`cache_version:${orgId}:${projectId}`);
  });

  afterAll(async () => {
    await redis.del(`cache_version:${orgId}:${projectId}`);
    await cleanupTestTenant(db, orgId, projectId);
    await redis.quit();
    await db.end();
  });

  it('uses a fresh cache namespace after a worker aggregate write', async () => {
    const timestamp = new Date().toISOString();
    const date = dateOnly(timestamp);
    const args = {
      orgId,
      projectId,
      startDate: date,
      endDate: date,
    };
    const context = {
      auth: { orgId, projectId },
      requestId: `cache-invalidation-${randomUUID()}`,
      db,
      redis,
    } as any;

    const coldTotal = await resolvers.Query.totalEvents(null, args, context);
    const v0Key = `total:${orgId}:${projectId}:v0:${date}:${date}:{}`;

    await processEvent(db, redis, {
      id: randomUUID(),
      org_id: orgId,
      project_id: projectId,
      event_name: `cache_invalidation_${randomUUID()}`,
      user_id: `user_${randomUUID()}`,
      session_id: randomUUID(),
      properties: { test: 'cache-invalidation' },
      timestamp,
    }, 'cache-invalidation-test');

    const version = await redis.get(`cache_version:${orgId}:${projectId}`);
    const freshTotal = await resolvers.Query.totalEvents(null, args, context);
    const v1Key = `total:${orgId}:${projectId}:v${version}:${date}:${date}:{}`;

    expect(coldTotal).toBe(0);
    expect(version).toBe('1');
    expect(freshTotal).toBe(1);
    expect(await redis.get(v0Key)).toBe('0');
    expect(await redis.get(v1Key)).toBe('1');
  });
});
