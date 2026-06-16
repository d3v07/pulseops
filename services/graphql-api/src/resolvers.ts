import { Pool } from 'pg';
import Redis from 'ioredis';
import { GraphQLError, GraphQLScalarType, Kind } from 'graphql';
import { logger } from './utils/logger';
import { type AuthenticatedTenant } from './auth';
import { recordCache, recordGraphqlQuery } from './metrics';

interface Context {
    db: Pool;
    redis: Redis;
    auth: AuthenticatedTenant;
    requestId?: string;
}

interface TenantScope {
    orgId: string;
    projectId: string;
}

// Date scalar
const dateScalar = new GraphQLScalarType({
    name: 'Date',
    description: 'Date in YYYY-MM-DD format',
    serialize(value: any) {
        return value instanceof Date ? value.toISOString().split('T')[0] : value;
    },
    parseValue(value: any) {
        return new Date(value);
    },
    parseLiteral(ast) {
        if (ast.kind === Kind.STRING) {
            return new Date(ast.value);
        }
        return null;
    },
});

const jsonScalar = new GraphQLScalarType({
    name: 'JSON',
    description: 'Arbitrary JSON value',
    serialize(value: any) {
        return value;
    },
    parseValue(value: any) {
        return value;
    },
    parseLiteral(ast) {
        const parseAst = (node: any): any => {
            switch (node.kind) {
                case Kind.STRING:
                case Kind.BOOLEAN:
                    return node.value;
                case Kind.INT:
                    return parseInt(node.value, 10);
                case Kind.FLOAT:
                    return parseFloat(node.value);
                case Kind.OBJECT: {
                    const value: Record<string, any> = {};
                    node.fields.forEach((field: any) => {
                        value[field.name.value] = parseAst(field.value);
                    });
                    return value;
                }
                case Kind.LIST:
                    return node.values.map(parseAst);
                case Kind.NULL:
                    return null;
                default:
                    return null;
            }
        };
        return parseAst(ast);
    },
});

const allowedFilterKeys = new Set(['segment', 'region', 'device', 'product']);

function normalizeFilters(filters: any): Record<string, string> {
    if (!filters || typeof filters !== 'object') return {};
    const normalized: Record<string, string> = {};
    Object.entries(filters).forEach(([key, value]) => {
        if (allowedFilterKeys.has(key) && typeof value === 'string' && value.trim().length > 0) {
            normalized[key] = value.trim();
        }
    });
    return normalized;
}

function buildPropertyClauses(filters: Record<string, string>, params: any[]) {
    const clauses: string[] = [];
    Object.entries(filters).forEach(([key, value]) => {
        params.push(value);
        clauses.push(`properties->>'${key}' = $${params.length}`);
    });
    return clauses.length ? ` AND ${clauses.join(' AND ')}` : '';
}

function assertTenantScope(args: { orgId: string; projectId: string }, context: Context): TenantScope {
    if (context.auth.orgId !== args.orgId) {
        throw new GraphQLError('Forbidden', {
            extensions: { code: 'FORBIDDEN' },
        });
    }

    if (context.auth.projectId && context.auth.projectId !== args.projectId) {
        throw new GraphQLError('Forbidden', {
            extensions: { code: 'FORBIDDEN' },
        });
    }

    return {
        orgId: context.auth.orgId,
        projectId: context.auth.projectId || args.projectId,
    };
}

async function cacheVersion(redis: Redis, tenant: TenantScope) {
    return (await redis.get(`cache_version:${tenant.orgId}:${tenant.projectId}`)) || '0';
}

function scopedCacheKey(
    namespace: string,
    tenant: TenantScope,
    version: string,
    parts: Array<string | number | null | undefined>
) {
    return [
        namespace,
        tenant.orgId,
        tenant.projectId,
        `v${version}`,
        ...parts.map((part) => part ?? 'all'),
    ].join(':');
}

function logCache(context: Context, tenant: TenantScope, cacheKey: string, hit: boolean) {
    recordCache(cacheKey, hit);

    logger.info({
        request_id: context.requestId,
        trace_id: context.requestId,
        org_id: tenant.orgId,
        project_id: tenant.projectId,
        tenant: `${tenant.orgId}:${tenant.projectId}`,
        cache_key: cacheKey,
        cache_result: hit ? 'hit' : 'miss',
    }, hit ? 'GraphQL cache hit' : 'GraphQL cache miss');
}

function logQuery(context: Context, tenant: TenantScope, operation: string, startedAt: number) {
    const durationMs = Date.now() - startedAt;
    recordGraphqlQuery(operation, durationMs);

    logger.info({
        request_id: context.requestId,
        trace_id: context.requestId,
        org_id: tenant.orgId,
        project_id: tenant.projectId,
        tenant: `${tenant.orgId}:${tenant.projectId}`,
        graphql_operation: operation,
        graphql_query_duration_ms: durationMs,
    }, 'GraphQL query resolved');
}

export const resolvers = {
    Date: dateScalar,
    JSON: jsonScalar,

    Query: {
        async dailyActiveUsers(
            _: any,
            args: any,
            context: Context
        ) {
            const { db, redis } = context;
            const { startDate, endDate, filters } = args;
            const tenant = assertTenantScope(args, context);
            const startedAt = Date.now();
            const normalizedFilters = normalizeFilters(filters);
            const filtersKey = JSON.stringify(normalizedFilters);

            const version = await cacheVersion(redis, tenant);
            const cacheKey = scopedCacheKey('dau', tenant, version, [startDate, endDate, filtersKey]);
            const cached = await redis.get(cacheKey);

            if (cached) {
                logCache(context, tenant, cacheKey, true);
                logQuery(context, tenant, 'dailyActiveUsers', startedAt);
                return JSON.parse(cached);
            }
            logCache(context, tenant, cacheKey, false);

            let result;
            if (Object.keys(normalizedFilters).length > 0) {
                const params: any[] = [tenant.orgId, tenant.projectId, startDate, endDate];
                const filterClause = buildPropertyClauses(normalizedFilters, params);
                result = await db.query(
                    `SELECT DATE(timestamp) as date, COUNT(DISTINCT user_id)::float as value
         FROM events
         WHERE org_id = $1
           AND project_id = $2
           AND timestamp::date >= $3
           AND timestamp::date <= $4
           AND user_id IS NOT NULL${filterClause}
         GROUP BY DATE(timestamp)
         ORDER BY DATE(timestamp) ASC`,
                    params
                );
            } else {
                result = await db.query(
                    `SELECT date, metric_value as value
         FROM daily_aggregates
         WHERE org_id = $1
           AND project_id = $2
           AND metric_name = 'dau'
           AND date >= $3
           AND date <= $4
         ORDER BY date ASC`,
                    [tenant.orgId, tenant.projectId, startDate, endDate]
                );
            }

            const data = result.rows;

            // Cache for 5 minutes
            await redis.setex(cacheKey, 300, JSON.stringify(data));

            logQuery(context, tenant, 'dailyActiveUsers', startedAt);
            return data;
        },

        async eventCounts(
            _: any,
            args: any,
            context: Context
        ) {
            const { db, redis } = context;
            const { startDate, endDate, eventName, filters } = args;
            const tenant = assertTenantScope(args, context);
            const startedAt = Date.now();
            const normalizedFilters = normalizeFilters(filters);
            const filtersKey = JSON.stringify(normalizedFilters);
            const version = await cacheVersion(redis, tenant);
            const cacheKey = scopedCacheKey('events', tenant, version, [startDate, endDate, eventName, filtersKey]);
            const cached = await redis.get(cacheKey);

            if (cached) {
                logCache(context, tenant, cacheKey, true);
                logQuery(context, tenant, 'eventCounts', startedAt);
                return JSON.parse(cached);
            }
            logCache(context, tenant, cacheKey, false);

            let result;
            if (Object.keys(normalizedFilters).length > 0) {
                let query = `
        SELECT event_name as "eventName", COUNT(*)::int as count
        FROM events
        WHERE org_id = $1
          AND project_id = $2
          AND timestamp::date >= $3
          AND timestamp::date <= $4
      `;
                const params: any[] = [tenant.orgId, tenant.projectId, startDate, endDate];

                if (eventName) {
                    params.push(eventName);
                    query += ` AND event_name = $${params.length}`;
                }

                query += buildPropertyClauses(normalizedFilters, params);
                query += ` GROUP BY event_name ORDER BY count DESC LIMIT 20`;

                result = await db.query(query, params);
            } else {
                let query = `
        SELECT
          dimensions->>'event_name' as "eventName",
          SUM(metric_value)::int as count
        FROM daily_aggregates
        WHERE org_id = $1
          AND project_id = $2
          AND metric_name = 'event_count'
          AND date >= $3
          AND date <= $4
      `;

                const params: any[] = [tenant.orgId, tenant.projectId, startDate, endDate];

                if (eventName) {
                    query += ` AND dimensions->>'event_name' = $5`;
                    params.push(eventName);
                }

                query += ` GROUP BY dimensions->>'event_name' ORDER BY count DESC LIMIT 20`;

                result = await db.query(query, params);
            }
            const data = result.rows;

            await redis.setex(cacheKey, 300, JSON.stringify(data));

            logQuery(context, tenant, 'eventCounts', startedAt);
            return data;
        },

        async totalEvents(
            _: any,
            args: any,
            context: Context
        ) {
            const { db, redis } = context;
            const { startDate, endDate, filters } = args;
            const tenant = assertTenantScope(args, context);
            const startedAt = Date.now();
            const normalizedFilters = normalizeFilters(filters);
            const filtersKey = JSON.stringify(normalizedFilters);
            const version = await cacheVersion(redis, tenant);
            const cacheKey = scopedCacheKey('total', tenant, version, [startDate, endDate, filtersKey]);
            const cached = await redis.get(cacheKey);

            if (cached) {
                logCache(context, tenant, cacheKey, true);
                logQuery(context, tenant, 'totalEvents', startedAt);
                return parseInt(cached, 10);
            }
            logCache(context, tenant, cacheKey, false);

            let total = 0;
            if (Object.keys(normalizedFilters).length > 0) {
                const params: any[] = [tenant.orgId, tenant.projectId, startDate, endDate];
                const filterClause = buildPropertyClauses(normalizedFilters, params);
                const result = await db.query(
                    `SELECT COUNT(*)::int as total
         FROM events
         WHERE org_id = $1
           AND project_id = $2
           AND timestamp::date >= $3
           AND timestamp::date <= $4${filterClause}`,
                    params
                );
                total = result.rows[0]?.total || 0;
            } else {
                const result = await db.query(
                    `SELECT SUM(metric_value)::int as total
         FROM daily_aggregates
         WHERE org_id = $1
           AND project_id = $2
           AND metric_name = 'total_events'
           AND date >= $3
           AND date <= $4`,
                    [tenant.orgId, tenant.projectId, startDate, endDate]
                );
                total = result.rows[0]?.total || 0;
            }

            await redis.setex(cacheKey, 300, total.toString());

            logQuery(context, tenant, 'totalEvents', startedAt);
            return total;
        },

        async metrics(
            _: any,
            args: any,
            context: Context
        ) {
            const tenant = assertTenantScope(args, context);
            const startedAt = Date.now();
            const [totalEvents, dailyActiveUsers, topEvents] = await Promise.all([
                resolvers.Query.totalEvents(_, args, context),
                resolvers.Query.dailyActiveUsers(_, args, context),
                resolvers.Query.eventCounts(_, args, context),
            ]);

            const data = {
                totalEvents,
                dailyActiveUsers,
                topEvents: topEvents.slice(0, 10),
                dateRange: {
                    start: args.startDate,
                    end: args.endDate,
                },
            };

            logQuery(context, tenant, 'metrics', startedAt);
            return data;
        },

        async eventCountsOverTime(
            _: any,
            args: any,
            context: Context
        ) {
            const { db, redis } = context;
            const { startDate, endDate, eventName, filters } = args;
            const tenant = assertTenantScope(args, context);
            const startedAt = Date.now();
            const normalizedFilters = normalizeFilters(filters);
            const filtersKey = JSON.stringify(normalizedFilters);
            const version = await cacheVersion(redis, tenant);
            const cacheKey = scopedCacheKey('events-series', tenant, version, [startDate, endDate, eventName, filtersKey]);
            const cached = await redis.get(cacheKey);

            if (cached) {
                logCache(context, tenant, cacheKey, true);
                logQuery(context, tenant, 'eventCountsOverTime', startedAt);
                return JSON.parse(cached);
            }
            logCache(context, tenant, cacheKey, false);

            let result;
            if (Object.keys(normalizedFilters).length > 0) {
                let query = `
        SELECT DATE(timestamp) as date, COUNT(*)::float as value
        FROM events
        WHERE org_id = $1
          AND project_id = $2
          AND timestamp::date >= $3
          AND timestamp::date <= $4
      `;
                const params: any[] = [tenant.orgId, tenant.projectId, startDate, endDate];

                if (eventName) {
                    params.push(eventName);
                    query += ` AND event_name = $${params.length}`;
                }

                query += buildPropertyClauses(normalizedFilters, params);
                query += ` GROUP BY DATE(timestamp) ORDER BY DATE(timestamp) ASC`;

                result = await db.query(query, params);
            } else {
                let query = `
        SELECT date, SUM(metric_value)::float as value
        FROM daily_aggregates
        WHERE org_id = $1
          AND project_id = $2
          AND metric_name = 'event_count'
          AND date >= $3
          AND date <= $4
      `;

                const params: any[] = [tenant.orgId, tenant.projectId, startDate, endDate];

                if (eventName) {
                    query += ` AND dimensions->>'event_name' = $5`;
                    params.push(eventName);
                }

                query += ` GROUP BY date ORDER BY date ASC`;

                result = await db.query(query, params);
            }
            const data = result.rows;

            await redis.setex(cacheKey, 300, JSON.stringify(data));

            logQuery(context, tenant, 'eventCountsOverTime', startedAt);
            return data;
        },

        async recentEvents(
            _: any,
            args: any,
            context: Context
        ) {
            const { db } = context;
            const { limit, filters } = args;
            const tenant = assertTenantScope(args, context);
            const startedAt = Date.now();
            const normalizedFilters = normalizeFilters(filters);
            const params: any[] = [tenant.orgId, tenant.projectId];
            let query = `
        SELECT id::text as id, event_name as "eventName", user_id as "userId", timestamp, properties
        FROM events
        WHERE org_id = $1
          AND project_id = $2
      `;

            if (Object.keys(normalizedFilters).length > 0) {
                query += buildPropertyClauses(normalizedFilters, params);
            }

            params.push(limit || 10);
            query += ` ORDER BY timestamp DESC LIMIT $${params.length}`;

            const result = await db.query(
                query,
                params
            );

            logQuery(context, tenant, 'recentEvents', startedAt);
            return result.rows;
        },
    },
};
