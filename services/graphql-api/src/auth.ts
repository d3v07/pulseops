import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import Redis from 'ioredis';
import { Pool } from 'pg';

export interface AuthenticatedTenant {
    orgId: string;
    projectId?: string;
}

export async function authenticateApiKey(db: Pool, redis: Redis, apiKey?: string): Promise<AuthenticatedTenant | null> {
    if (!apiKey) {
        return null;
    }

    const fingerprint = createHash('sha256').update(apiKey).digest('hex');
    const cacheKey = `apikey:${fingerprint}`;
    const cached = await redis.get(cacheKey);

    if (cached) {
        const { org_id, project_id } = JSON.parse(cached);
        return {
            orgId: org_id,
            projectId: project_id || undefined,
        };
    }

    const result = await db.query(
        `SELECT id, org_id, project_id, key_hash, active
       FROM api_keys
       WHERE active = true
         AND key_fingerprint = $1
       LIMIT 1`,
        [fingerprint]
    );

    for (const row of result.rows) {
        const isValid = await bcrypt.compare(apiKey, row.key_hash);
        if (isValid && row.active) {
            await db.query(
                'UPDATE api_keys SET last_used_at = NOW() WHERE id = $1',
                [row.id]
            );

            await redis.setex(cacheKey, 300, JSON.stringify({
                org_id: row.org_id,
                project_id: row.project_id || null,
            }));

            return {
                orgId: row.org_id,
                projectId: row.project_id || undefined,
            };
        }
    }

    return null;
}
