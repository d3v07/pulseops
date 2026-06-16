import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processEvent } from '../../services/worker/src/processing';
import {
  cleanupTestTenant,
  createDb,
  createRedis,
  createTestTenant,
  dateOnly,
} from './helpers';

describe('worker idempotency evidence', () => {
  const db = createDb();
  const redis = createRedis();
  let orgId: string;
  let projectId: string;

  beforeAll(async () => {
    ({ orgId, projectId } = await createTestTenant(db));
  });

  afterAll(async () => {
    await cleanupTestTenant(db, orgId, projectId);
    await redis.quit();
    await db.end();
  });

  it('does not double-count duplicate event_id messages', async () => {
    const timestamp = new Date().toISOString();
    const event = {
      id: randomUUID(),
      org_id: orgId,
      project_id: projectId,
      event_name: `idempotency_${randomUUID()}`,
      user_id: `user_${randomUUID()}`,
      session_id: randomUUID(),
      properties: { test: 'idempotency' },
      timestamp,
    };

    const first = await processEvent(db, redis, event, 'first-attempt');
    const second = await processEvent(db, redis, event, 'retry-attempt');

    const raw = await db.query(
      `SELECT count(*)::int AS count
       FROM events
       WHERE org_id = $1 AND project_id = $2 AND event_id = $3`,
      [orgId, projectId, event.id]
    );
    const aggregate = await db.query(
      `SELECT metric_value::int AS value
       FROM daily_aggregates
       WHERE org_id = $1
         AND project_id = $2
         AND metric_name = 'event_count'
         AND date = $3
         AND dimensions = $4::jsonb`,
      [orgId, projectId, dateOnly(timestamp), JSON.stringify({ event_name: event.event_name })]
    );

    expect(first).toEqual({ inserted: true, cacheInvalidated: true });
    expect(second).toEqual({ inserted: false, cacheInvalidated: false });
    expect(raw.rows[0].count).toBe(1);
    expect(aggregate.rows[0].value).toBe(1);
  });
});
