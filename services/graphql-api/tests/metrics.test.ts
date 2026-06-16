import { beforeEach, describe, expect, it } from 'vitest';
import {
    cacheNamespace,
    recordCache,
    recordGraphqlQuery,
    register,
} from '../src/metrics';

describe('GraphQL metrics', () => {
    beforeEach(() => {
        register.resetMetrics();
    });

    it('derives low-cardinality cache namespaces from scoped cache keys', () => {
        expect(cacheNamespace('total:org:project:v1:2026-06-01')).toBe('total');
        expect(cacheNamespace('events-series:org:project:v1:2026-06-01')).toBe('events-series');
    });

    it('records cache and resolver metrics', async () => {
        recordCache('total:org:project:v1:2026-06-01', true);
        recordCache('events:org:project:v1:2026-06-01', false);
        recordGraphqlQuery('totalEvents', 12);

        const output = await register.metrics();

        expect(output).toContain('graphql_redis_cache_hits_total{query_type="total"} 1');
        expect(output).toContain('graphql_redis_cache_misses_total{query_type="events"} 1');
        expect(output).toContain('graphql_queries_total{operation="totalEvents"} 1');
        expect(output).toContain('graphql_query_duration_seconds_count{operation="totalEvents"} 1');
    });
});
