import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { processEvent } from '../../services/worker/src/processing';
import {
  cleanupTestTenant,
  createDb,
  createRedis,
  createTestTenant,
  databaseUrl,
  dateOnly,
} from './helpers';

describe('worker restart retry evidence', () => {
  const setupDb = createDb();
  const redis = createRedis();
  let orgId: string;
  let projectId: string;

  beforeAll(async () => {
    ({ orgId, projectId } = await createTestTenant(setupDb));
  });

  afterAll(async () => {
    await cleanupTestTenant(setupDb, orgId, projectId);
    await redis.quit();
    await setupDb.end();
  });

  it('continues safely when the same Kafka message is retried after a new worker pool starts', async () => {
    const timestamp = new Date().toISOString();
    const event = {
      id: randomUUID(),
      org_id: orgId,
      project_id: projectId,
      event_name: `restart_${randomUUID()}`,
      user_id: `restart_user_${randomUUID()}`,
      session_id: randomUUID(),
      properties: { test: 'worker-restart' },
      timestamp,
    };

    const firstPool = new Pool({ connectionString: databaseUrl });
    const first = await processEvent(firstPool, redis, event, 'before-restart');
    await firstPool.end();

    const restartedPool = new Pool({ connectionString: databaseUrl });
    const retry = await processEvent(restartedPool, redis, event, 'after-restart');
    await restartedPool.end();

    const aggregate = await setupDb.query(
      `SELECT metric_value::int AS value
       FROM daily_aggregates
       WHERE org_id = $1
         AND project_id = $2
         AND metric_name = 'event_count'
         AND date = $3
         AND dimensions = $4::jsonb`,
      [orgId, projectId, dateOnly(timestamp), JSON.stringify({ event_name: event.event_name })]
    );

    expect(first.inserted).toBe(true);
    expect(retry).toEqual({ inserted: false, cacheInvalidated: false });
    expect(aggregate.rows[0].value).toBe(1);
  });
});
