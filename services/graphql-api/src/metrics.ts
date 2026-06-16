import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import type { Pool } from 'pg';

export const register = new Registry();

collectDefaultMetrics({ register });

export const metrics = {
    graphqlQueryDuration: new Histogram({
        name: 'graphql_query_duration_seconds',
        help: 'GraphQL resolver duration in seconds',
        labelNames: ['operation'],
        buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5],
        registers: [register],
    }),

    graphqlQueriesTotal: new Counter({
        name: 'graphql_queries_total',
        help: 'Total GraphQL resolver executions',
        labelNames: ['operation'],
        registers: [register],
    }),

    graphqlAuthFailures: new Counter({
        name: 'graphql_auth_failures_total',
        help: 'Total GraphQL API key authentication failures',
        registers: [register],
    }),

    redisCacheHits: new Counter({
        name: 'graphql_redis_cache_hits_total',
        help: 'Total Redis cache hits from GraphQL resolvers',
        labelNames: ['query_type'],
        registers: [register],
    }),

    redisCacheMisses: new Counter({
        name: 'graphql_redis_cache_misses_total',
        help: 'Total Redis cache misses from GraphQL resolvers',
        labelNames: ['query_type'],
        registers: [register],
    }),

    dbConnectionsActive: new Gauge({
        name: 'graphql_db_connections_active',
        help: 'Active PostgreSQL connections in the GraphQL API pool',
        registers: [register],
    }),

    dbConnectionsIdle: new Gauge({
        name: 'graphql_db_connections_idle',
        help: 'Idle PostgreSQL connections in the GraphQL API pool',
        registers: [register],
    }),
};

export function cacheNamespace(cacheKey: string) {
    return cacheKey.split(':', 1)[0] || 'unknown';
}

export function recordCache(cacheKey: string, hit: boolean) {
    const queryType = cacheNamespace(cacheKey);

    if (hit) {
        metrics.redisCacheHits.inc({ query_type: queryType });
    } else {
        metrics.redisCacheMisses.inc({ query_type: queryType });
    }
}

export function recordGraphqlQuery(operation: string, durationMs: number) {
    metrics.graphqlQueriesTotal.inc({ operation });
    metrics.graphqlQueryDuration.observe({ operation }, Math.max(0, durationMs) / 1000);
}

export function recordDbPoolGauges(db: Pool) {
    metrics.dbConnectionsActive.set(db.totalCount - db.idleCount);
    metrics.dbConnectionsIdle.set(db.idleCount);
}

export async function metricsHandler() {
    return register.metrics();
}
