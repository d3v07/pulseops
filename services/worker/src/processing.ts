import Redis from 'ioredis';
import { Pool } from 'pg';
import { computeDailyAggregates } from './aggregators/daily';
import { logger } from './utils/logger';

export interface RawEvent {
    id?: string;
    event_id?: string;
    org_id: string;
    project_id: string;
    event_name: string;
    user_id?: string;
    session_id?: string;
    properties?: Record<string, unknown>;
    timestamp: string;
}

export async function insertRawEventIfNew(db: Pool, event: RawEvent) {
    const eventId = event.id || event.event_id;

    if (!eventId) {
        throw new Error('Missing event_id');
    }

    const start = Date.now();
    const client = await db.connect();

    try {
        await client.query('BEGIN');

        const dedupeResult = await client.query(
            `INSERT INTO event_dedup_keys (org_id, project_id, event_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (org_id, project_id, event_id) DO NOTHING
             RETURNING event_id`,
            [event.org_id, event.project_id, eventId]
        );

        if ((dedupeResult.rowCount || 0) === 0) {
            await client.query('ROLLBACK');
            return {
                inserted: false,
                durationMs: Date.now() - start,
            };
        }

        await client.query(
            `INSERT INTO events (event_id, org_id, project_id, event_name, user_id, session_id, properties, timestamp)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (org_id, project_id, event_id, timestamp) DO NOTHING`,
            [
                eventId,
                event.org_id,
                event.project_id,
                event.event_name,
                event.user_id,
                event.session_id,
                event.properties || {},
                event.timestamp,
            ]
        );

        await computeDailyAggregates(client, {
            org_id: event.org_id,
            project_id: event.project_id,
            event_name: event.event_name,
            user_id: event.user_id,
            timestamp: event.timestamp,
            properties: event.properties || {},
        });

        await client.query('COMMIT');

        return {
            inserted: true,
            durationMs: Date.now() - start,
        };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

export async function invalidateTenantCache(redis: Redis, event: RawEvent) {
    const key = `cache_version:${event.org_id}:${event.project_id}`;
    const version = await redis.incr(key);
    return { key, version };
}

export async function processEvent(db: Pool, redis: Redis, event: RawEvent, traceId?: string) {
    const eventId = event.id || event.event_id;
    const rawInsert = await insertRawEventIfNew(db, event);

    logger.info({
        trace_id: traceId,
        event_id: eventId,
        org_id: event.org_id,
        project_id: event.project_id,
        tenant: `${event.org_id}:${event.project_id}`,
        db_write_duration_ms: rawInsert.durationMs,
        inserted: rawInsert.inserted,
    }, 'Raw event insert complete');

    if (!rawInsert.inserted) {
        return { inserted: false, cacheInvalidated: false };
    }

    const aggregateStart = Date.now();
    const cache = await invalidateTenantCache(redis, event);

    logger.info({
        trace_id: traceId,
        event_id: eventId,
        org_id: event.org_id,
        project_id: event.project_id,
        tenant: `${event.org_id}:${event.project_id}`,
        db_write_duration_ms: Date.now() - aggregateStart,
        cache_version_key: cache.key,
        cache_version: cache.version,
    }, 'Aggregates updated and cache invalidated');

    return { inserted: true, cacheInvalidated: true };
}
