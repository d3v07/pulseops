import { createServer, type Server } from 'node:http';
import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';
import type { Pool } from 'pg';
import { logger } from './utils/logger';

export const register = new Registry();

collectDefaultMetrics({ register });

export const metrics = {
    eventsProcessed: new Counter({
        name: 'worker_events_processed_total',
        help: 'Total number of Kafka events processed by the worker',
        labelNames: ['topic', 'partition', 'result'],
        registers: [register],
    }),

    processingErrors: new Counter({
        name: 'worker_processing_errors_total',
        help: 'Total number of worker event processing errors',
        labelNames: ['topic', 'partition', 'error_type'],
        registers: [register],
    }),

    eventProcessingDuration: new Histogram({
        name: 'worker_event_processing_duration_seconds',
        help: 'Duration of worker event processing in seconds',
        labelNames: ['topic', 'partition', 'result'],
        buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10],
        registers: [register],
    }),

    cacheInvalidations: new Counter({
        name: 'worker_cache_invalidations_total',
        help: 'Total number of tenant cache invalidations completed by the worker',
        registers: [register],
    }),

    dbConnectionsActive: new Gauge({
        name: 'worker_db_connections_active',
        help: 'Active PostgreSQL connections in the worker pool',
        registers: [register],
    }),

    dbConnectionsIdle: new Gauge({
        name: 'worker_db_connections_idle',
        help: 'Idle PostgreSQL connections in the worker pool',
        registers: [register],
    }),
};

function partitionLabel(partition: number) {
    return String(partition);
}

function secondsFromMs(durationMs: number) {
    return Math.max(0, durationMs) / 1000;
}

export function errorType(error: unknown) {
    return error instanceof Error ? error.name : 'UnknownError';
}

export function recordProcessedEvent(params: {
    topic: string;
    partition: number;
    result: 'inserted' | 'duplicate';
    durationMs: number;
    cacheInvalidated: boolean;
}) {
    const labels = {
        topic: params.topic,
        partition: partitionLabel(params.partition),
        result: params.result,
    };

    metrics.eventsProcessed.inc(labels);
    metrics.eventProcessingDuration.observe(labels, secondsFromMs(params.durationMs));

    if (params.cacheInvalidated) {
        metrics.cacheInvalidations.inc();
    }
}

export function recordProcessingError(params: {
    topic: string;
    partition: number;
    error: unknown;
    durationMs: number;
}) {
    const labels = {
        topic: params.topic,
        partition: partitionLabel(params.partition),
    };

    metrics.processingErrors.inc({
        ...labels,
        error_type: errorType(params.error),
    });
    metrics.eventProcessingDuration.observe({
        ...labels,
        result: 'error',
    }, secondsFromMs(params.durationMs));
}

export function recordDbPoolGauges(db: Pool) {
    metrics.dbConnectionsActive.set(db.totalCount - db.idleCount);
    metrics.dbConnectionsIdle.set(db.idleCount);
}

export async function metricsHandler() {
    return register.metrics();
}

export async function startMetricsServer(params: {
    host: string;
    port: number;
    db: Pool;
}) {
    const server = createServer(async (request, response) => {
        try {
            const path = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`).pathname;

            if (request.method === 'GET' && path === '/metrics') {
                recordDbPoolGauges(params.db);
                response.writeHead(200, { 'Content-Type': register.contentType });
                response.end(await metricsHandler());
                return;
            }

            response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end('Not found\n');
        } catch (error) {
            logger.error({ error }, 'Worker metrics request failed');
            response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
            response.end('Internal server error\n');
        }
    });

    await listen(server, params.host, params.port);

    server.on('error', (error) => {
        logger.error({ error }, 'Worker metrics server error');
    });

    logger.info({
        host: params.host,
        port: params.port,
    }, 'Worker metrics server listening');

    return server;
}

export async function stopMetricsServer(server: Server) {
    await new Promise<void>((resolve, reject) => {
        server.close((error) => {
            if (error) {
                reject(error);
                return;
            }

            resolve();
        });
    });
}

async function listen(server: Server, host: string, port: number) {
    await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => {
            server.off('listening', onListening);
            reject(error);
        };
        const onListening = () => {
            server.off('error', onError);
            resolve();
        };

        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(port, host);
    });
}
