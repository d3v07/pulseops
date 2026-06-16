import { randomUUID } from 'node:crypto';
import Redis from 'ioredis';
import { Pool } from 'pg';

export const databaseUrl = process.env.TEST_DATABASE_URL
  || process.env.DATABASE_URL
  || 'postgresql://pulseops:dev_password_change_in_production@localhost:5432/pulseops_dev';

export const redisUrl = process.env.TEST_REDIS_URL
  || process.env.REDIS_URL
  || 'redis://localhost:6379';

export function createDb() {
  return new Pool({ connectionString: databaseUrl });
}

export function createRedis() {
  return new Redis(redisUrl);
}

export async function createTestTenant(db: Pool) {
  const orgId = randomUUID();
  const projectId = randomUUID();

  await db.query(
    `INSERT INTO organizations (id, name)
     VALUES ($1, $2)`,
    [orgId, `Test Org ${orgId}`]
  );

  await db.query(
    `INSERT INTO projects (id, org_id, name)
     VALUES ($1, $2, $3)`,
    [projectId, orgId, `Test Project ${projectId}`]
  );

  return { orgId, projectId };
}

export async function cleanupTestTenant(db: Pool, orgId: string, projectId: string) {
  await db.query('DELETE FROM daily_active_users WHERE org_id = $1 AND project_id = $2', [orgId, projectId]);
  await db.query('DELETE FROM daily_aggregates WHERE org_id = $1 AND project_id = $2', [orgId, projectId]);
  await db.query('DELETE FROM hourly_aggregates WHERE org_id = $1 AND project_id = $2', [orgId, projectId]);
  await db.query('DELETE FROM event_dedup_keys WHERE org_id = $1 AND project_id = $2', [orgId, projectId]);
  await db.query('DELETE FROM events WHERE org_id = $1 AND project_id = $2', [orgId, projectId]);
  await db.query('DELETE FROM api_keys WHERE org_id = $1 AND project_id = $2', [orgId, projectId]);
  await db.query('DELETE FROM projects WHERE id = $1 AND org_id = $2', [projectId, orgId]);
  await db.query('DELETE FROM organizations WHERE id = $1', [orgId]);
}

export function dateOnly(timestamp: string) {
  return new Date(timestamp).toISOString().split('T')[0];
}
