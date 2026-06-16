import bcrypt from 'bcryptjs';
import { describe, expect, it, vi } from 'vitest';
import { authenticateApiKey } from '../src/auth';

describe('GraphQL API key auth', () => {
    it('authenticates active keys and caches the tenant scope', async () => {
        const keyHash = await bcrypt.hash('test_key', 4);
        const db = {
            query: vi.fn()
                .mockResolvedValueOnce({
                    rows: [{
                        id: 'key_1',
                        org_id: 'org_1',
                        project_id: 'project_1',
                        key_hash: keyHash,
                        active: true,
                    }],
                })
                .mockResolvedValueOnce({ rows: [] }),
        } as any;
        const redis = {
            get: vi.fn().mockResolvedValue(null),
            setex: vi.fn().mockResolvedValue('OK'),
        } as any;

        const auth = await authenticateApiKey(db, redis, 'test_key');

        expect(auth).toEqual({ orgId: 'org_1', projectId: 'project_1' });
        expect(db.query).toHaveBeenCalledTimes(2);
        expect(redis.setex).toHaveBeenCalledWith(
            expect.stringMatching(/^apikey:/),
            300,
            JSON.stringify({ org_id: 'org_1', project_id: 'project_1' })
        );
    });

    it('uses cached tenant scope without scanning API keys', async () => {
        const db = {
            query: vi.fn(),
        } as any;
        const redis = {
            get: vi.fn().mockResolvedValue(JSON.stringify({
                org_id: 'org_1',
                project_id: 'project_1',
            })),
        } as any;

        const auth = await authenticateApiKey(db, redis, 'test_key');

        expect(auth).toEqual({ orgId: 'org_1', projectId: 'project_1' });
        expect(db.query).not.toHaveBeenCalled();
    });
});
