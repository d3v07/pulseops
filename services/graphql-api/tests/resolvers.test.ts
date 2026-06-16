import { describe, expect, it, vi } from 'vitest';
import { resolvers } from '../src/resolvers';

const orgId = '00000000-0000-0000-0000-000000000001';
const projectId = '00000000-0000-0000-0000-000000000002';
const otherOrgId = '00000000-0000-0000-0000-000000000003';
const otherProjectId = '00000000-0000-0000-0000-000000000004';

function createContext(overrides: Record<string, unknown> = {}) {
    return {
        auth: { orgId, projectId },
        requestId: 'req_1',
        db: {
            query: vi.fn().mockResolvedValue({ rows: [{ total: 3 }] }),
        },
        redis: {
            get: vi.fn().mockImplementation(async (key: string) => {
                if (key === `cache_version:${orgId}:${projectId}`) return '7';
                return null;
            }),
            setex: vi.fn().mockResolvedValue('OK'),
        },
        ...overrides,
    } as any;
}

describe('GraphQL resolver authz and cache keys', () => {
    it('rejects cross-org arguments', async () => {
        const context = createContext();

        await expect(resolvers.Query.totalEvents(null, {
            orgId: otherOrgId,
            projectId,
            startDate: '2026-06-01',
            endDate: '2026-06-16',
        }, context)).rejects.toThrow('Forbidden');
    });

    it('rejects cross-project arguments for project-scoped keys', async () => {
        const context = createContext();

        await expect(resolvers.Query.totalEvents(null, {
            orgId,
            projectId: otherProjectId,
            startDate: '2026-06-01',
            endDate: '2026-06-16',
        }, context)).rejects.toThrow('Forbidden');
    });

    it('uses authenticated tenant and cache version in cache keys', async () => {
        const context = createContext();

        const total = await resolvers.Query.totalEvents(null, {
            orgId,
            projectId,
            startDate: '2026-06-01',
            endDate: '2026-06-16',
        }, context);

        expect(total).toBe(3);
        expect(context.db.query).toHaveBeenCalledWith(expect.stringContaining('daily_aggregates'), [
            orgId,
            projectId,
            '2026-06-01',
            '2026-06-16',
        ]);
        expect(context.redis.setex).toHaveBeenCalledWith(
            `total:${orgId}:${projectId}:v7:2026-06-01:2026-06-16:{}`,
            300,
            '3'
        );
    });
});
