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

describe('late and out-of-order event evidence', () => {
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

  it('updates the bucket for the event timestamp, not processing time', async () => {
    const timestamp = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const eventName = `late_${randomUUID()}`;

    await processEvent(db, redis, {
      id: randomUUID(),
      org_id: orgId,
      project_id: projectId,
      event_name: eventName,
      user_id: `late_user_${randomUUID()}`,
      session_id: randomUUID(),
      properties: { test: 'late-event' },
      timestamp,
    });

    const result = await db.query(
      `SELECT date, metric_value::int AS value
       FROM daily_aggregates
       WHERE org_id = $1
         AND project_id = $2
         AND metric_name = 'event_count'
         AND dimensions = $3::jsonb`,
      [orgId, projectId, JSON.stringify({ event_name: eventName })]
    );

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].date.toISOString().split('T')[0]).toBe(dateOnly(timestamp));
    expect(result.rows[0].value).toBe(1);
  });
});
