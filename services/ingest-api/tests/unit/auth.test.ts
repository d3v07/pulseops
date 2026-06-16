import { describe, it, expect, jest } from '@jest/globals';
import { apiKeyAuth } from '../../src/middleware/auth';

describe('apiKeyAuth', () => {
    it('short-circuits missing API keys', async () => {
        const db = { query: jest.fn() } as any;
        const redis = { get: jest.fn() } as any;
        const reply = {
            code: jest.fn().mockReturnThis(),
            send: jest.fn(),
        } as any;
        const req = {
            headers: {},
            log: { error: jest.fn() },
        } as any;

        const authenticated = await apiKeyAuth(db, redis)(req, reply);

        expect(authenticated).toBe(false);
        expect(reply.code).toHaveBeenCalledWith(401);
        expect(reply.send).toHaveBeenCalledWith({ error: 'Missing API key' });
        expect(db.query).not.toHaveBeenCalled();
    });

    it('hydrates tenant from cached API key auth', async () => {
        const db = { query: jest.fn() } as any;
        const redis = {
            get: jest.fn(async () => JSON.stringify({
                org_id: 'org_1',
                project_id: 'project_1',
            })),
        } as any;
        const reply = {
            code: jest.fn().mockReturnThis(),
            send: jest.fn(),
        } as any;
        const req = {
            headers: { 'x-api-key': 'test_key' },
            log: { error: jest.fn() },
        } as any;

        const authenticated = await apiKeyAuth(db, redis)(req, reply);

        expect(authenticated).toBe(true);
        expect(req.orgId).toBe('org_1');
        expect(req.projectId).toBe('project_1');
        expect(db.query).not.toHaveBeenCalled();
    });
});
