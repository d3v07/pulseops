import { describe, it, expect, jest } from '@jest/globals';
import { processEvent } from '../../src/processing';

function createEvent(overrides: Record<string, unknown> = {}) {
    return {
        id: 'event_1',
        org_id: '00000000-0000-0000-0000-000000000001',
        project_id: '00000000-0000-0000-0000-000000000002',
        event_name: 'signup',
        user_id: 'user_1',
        session_id: '00000000-0000-0000-0000-000000000003',
        properties: {},
        timestamp: '2026-06-16T10:00:00.000Z',
        ...overrides,
    };
}

function createDb(responses: Array<{ rowCount: number; rows: any[] }>) {
    const client = {
        query: jest.fn(async (sql: string, _params?: any[]) => {
            if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
                return { rowCount: 0, rows: [] };
            }
            return responses.shift() || { rowCount: 1, rows: [] };
        }),
        release: jest.fn(),
    };

    return {
        db: {
            connect: jest.fn(async () => client),
        } as any,
        client,
    };
}

describe('worker event processing', () => {
    it('skips aggregation and cache invalidation for duplicate raw events', async () => {
        const { db, client } = createDb([{ rowCount: 0, rows: [] }]);
        const redis = {
            incr: jest.fn(),
        } as any;

        const result = await processEvent(db, redis, createEvent(), 'trace_1');

        expect(result).toEqual({ inserted: false, cacheInvalidated: false });
        expect(client.query).toHaveBeenCalledWith('ROLLBACK');
        expect(redis.incr).not.toHaveBeenCalled();
        expect(client.release).toHaveBeenCalled();
    });

    it('aggregates late events for the event timestamp date and invalidates tenant cache', async () => {
        const { db, client } = createDb([
            { rowCount: 1, rows: [{ event_id: 'event_1' }] },
            { rowCount: 1, rows: [] },
            { rowCount: 1, rows: [{ user_id: 'user_1' }] },
            { rowCount: 1, rows: [] },
            { rowCount: 1, rows: [] },
            { rowCount: 1, rows: [] },
        ]);
        const redis = {
            incr: jest.fn(async () => 2),
        } as any;

        const result = await processEvent(db, redis, createEvent({
            timestamp: '2026-05-10T23:30:00.000Z',
        }), 'trace_1');

        expect(result).toEqual({ inserted: true, cacheInvalidated: true });
        expect(client.query).toHaveBeenCalledWith('COMMIT');
        expect(client.query.mock.calls[3][1]).toEqual([
            '00000000-0000-0000-0000-000000000001',
            '00000000-0000-0000-0000-000000000002',
            '2026-05-10',
            'user_1',
        ]);
        expect(redis.incr).toHaveBeenCalledWith(
            'cache_version:00000000-0000-0000-0000-000000000001:00000000-0000-0000-0000-000000000002'
        );
    });

    it('does not increment DAU when the user is already active for the day', async () => {
        const { db, client } = createDb([
            { rowCount: 1, rows: [{ event_id: 'event_1' }] },
            { rowCount: 1, rows: [] },
            { rowCount: 0, rows: [] },
            { rowCount: 1, rows: [] },
            { rowCount: 1, rows: [] },
        ]);
        const redis = {
            incr: jest.fn(async () => 2),
        } as any;

        await processEvent(db, redis, createEvent(), 'trace_1');

        expect(client.query.mock.calls.some((call: unknown[]) => String(call[0]).includes("VALUES ($1, $2, 'dau'"))).toBe(false);
    });
});
