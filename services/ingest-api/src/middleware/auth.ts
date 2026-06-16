import { FastifyRequest, FastifyReply } from 'fastify';
import { Pool } from 'pg';
import Redis from 'ioredis';
import bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';

export function apiKeyAuth(db: Pool, redis: Redis) {
    return async (req: FastifyRequest, reply: FastifyReply): Promise<boolean> => {
        const header = req.headers['x-api-key'];
        const apiKey = Array.isArray(header) ? header[0] : header;

        if (!apiKey) {
            reply.code(401).send({ error: 'Missing API key' });
            return false;
        }

        try {
            // Check cache first
            const fingerprint = createHash('sha256').update(apiKey).digest('hex');
            const cacheKey = `apikey:${fingerprint}`;
            const cached = await redis.get(cacheKey);

            if (cached) {
                const { org_id, project_id } = JSON.parse(cached);
                req.orgId = org_id;
                req.projectId = project_id || undefined;
                return true;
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
                    req.orgId = row.org_id;
                    req.projectId = row.project_id || undefined;

                    // Update last_used_at
                    await db.query(
                        'UPDATE api_keys SET last_used_at = NOW() WHERE id = $1',
                        [row.id]
                    );

                    // Cache for 5 minutes without storing the raw key
                    await redis.setex(cacheKey, 300, JSON.stringify({
                        org_id: row.org_id,
                        project_id: row.project_id || null,
                    }));

                    return true;
                }
            }

            reply.code(403).send({ error: 'Invalid API key' });
            return false;
        } catch (error) {
            req.log.error({ error }, 'API key validation failed');
            reply.code(500).send({ error: 'Internal server error' });
            return false;
        }
    };
}
