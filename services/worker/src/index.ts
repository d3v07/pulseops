import { config } from 'dotenv';
import { resolve } from 'path';
import type { Server } from 'node:http';

// Load environment variables from project root
config({ path: resolve(__dirname, '../../../.env') });

import { Kafka } from 'kafkajs';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { logger } from './utils/logger';
import { processEvent } from './processing';
import {
    recordProcessedEvent,
    recordProcessingError,
    startMetricsServer,
    stopMetricsServer,
} from './metrics';

const KAFKA_BROKERS = (process.env.KAFKA_BROKERS || 'localhost:9092').split(',');
const KAFKA_GROUP_ID = process.env.KAFKA_GROUP_ID || 'pulseops-aggregators';
const WORKER_METRICS_HOST = process.env.WORKER_METRICS_HOST || '0.0.0.0';
const WORKER_METRICS_PORT = parseInt(process.env.WORKER_METRICS_PORT || process.env.METRICS_PORT || '3003', 10);

// Initialize database
const db = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
});

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

// Initialize Kafka consumer
const kafka = new Kafka({
    clientId: 'pulseops-worker',
    brokers: KAFKA_BROKERS,
});

const consumer = kafka.consumer({
    groupId: KAFKA_GROUP_ID,
    sessionTimeout: 30000,
    heartbeatInterval: 3000,
});

// Track processing stats
let processedCount = 0;
let errorCount = 0;
let metricsServer: Server | undefined;

async function failAfterProcessingOnceIfRequested(params: {
    event: any;
    topic: string;
    partition: number;
    offset: string;
    traceId?: string;
    requestId?: string;
    batchId?: string;
}) {
    const runId = process.env.WORKER_FAIL_AFTER_PROCESSING_ONCE_RUN_ID;

    if (!runId || runId !== params.event.properties?.retry_probe_run_id) {
        return;
    }

    const proofKey = `retry-proof:${KAFKA_GROUP_ID}:${runId}`;

    let setResult: string | null;
    try {
        setResult = await redis.set(proofKey, '1', 'EX', 3600, 'NX');
    } catch (error) {
        logger.warn({
            error,
            proof_key: proofKey,
            retry_probe_run_id: runId,
        }, 'Retry proof hook Redis guard failed; continuing to commit offset');
        return;
    }

    if (setResult !== 'OK') {
        return;
    }

    logger.warn({
        proof_key: proofKey,
        retry_probe_run_id: runId,
        kafka_group_id: KAFKA_GROUP_ID,
        kafka_topic: params.topic,
        kafka_partition: params.partition,
        offset: params.offset,
        event_id: params.event.id || params.event.event_id,
        org_id: params.event.org_id,
        project_id: params.event.project_id,
        tenant: `${params.event.org_id}:${params.event.project_id}`,
        trace_id: params.traceId,
        request_id: params.requestId,
        batch_id: params.batchId,
        exit_code: 86,
    }, 'Retry proof hook exiting after processing and before offset commit');

    process.exit(86);
}

async function start() {
    try {
        metricsServer = await startMetricsServer({
            host: WORKER_METRICS_HOST,
            port: WORKER_METRICS_PORT,
            db,
        });

        // Connect to Kafka
        await consumer.connect();
        logger.info('Kafka consumer connected');

        // Subscribe to topic
        await consumer.subscribe({
            topic: 'events-raw',
            fromBeginning: false,
        });

        logger.info('Subscribed to events-raw topic');

        // Run consumer
        await consumer.run({
            autoCommit: false,
            eachMessage: async ({ topic, partition, message }) => {
                const startedAt = Date.now();
                let event: any = {};
                const traceId = message.headers?.trace_id?.toString();
                const requestId = message.headers?.request_id?.toString();
                const batchId = message.headers?.batch_id?.toString();

                try {
                    event = JSON.parse(message.value?.toString() || '{}');

                    logger.info({
                        trace_id: traceId,
                        request_id: requestId,
                        batch_id: batchId,
                        event_id: event.id,
                        org_id: event.org_id,
                        project_id: event.project_id,
                        tenant: `${event.org_id}:${event.project_id}`,
                        event_name: event.event_name,
                        kafka_topic: topic,
                        kafka_partition: partition,
                        offset: message.offset,
                    }, 'Processing event');

                    const result = await processEvent(db, redis, event, traceId);

                    await failAfterProcessingOnceIfRequested({
                        event,
                        topic,
                        partition,
                        offset: message.offset,
                        traceId,
                        requestId,
                        batchId,
                    });

                    // Commit offset after successful processing
                    await consumer.commitOffsets([{
                        topic,
                        partition,
                        offset: (parseInt(message.offset) + 1).toString(),
                    }]);

                    processedCount++;
                    recordProcessedEvent({
                        topic,
                        partition,
                        result: result.inserted ? 'inserted' : 'duplicate',
                        durationMs: Date.now() - startedAt,
                        cacheInvalidated: result.cacheInvalidated,
                    });

                    if (processedCount % 100 === 0) {
                        logger.info({
                            processed: processedCount,
                            errors: errorCount,
                            duplicates_skipped: result.inserted ? 0 : 1,
                            error_rate: (errorCount / processedCount * 100).toFixed(2) + '%',
                        }, 'Processing stats');
                    }
                } catch (error) {
                    errorCount++;
                    recordProcessingError({
                        topic,
                        partition,
                        error,
                        durationMs: Date.now() - startedAt,
                    });
                    logger.error({
                        error,
                        trace_id: traceId,
                        request_id: requestId,
                        batch_id: batchId,
                        event_id: event.id,
                        org_id: event.org_id,
                        project_id: event.project_id,
                        tenant: `${event.org_id}:${event.project_id}`,
                        kafka_topic: topic,
                        kafka_partition: partition,
                    }, 'Event processing failed, will retry');
                    // Do not commit offset, allowing retry
                }
            },
        });
    } catch (error) {
        logger.error({ error }, 'Worker failed to start');
        if (metricsServer) {
            await stopMetricsServer(metricsServer).catch((shutdownError) => {
                logger.error({ error: shutdownError }, 'Failed to stop worker metrics server after startup failure');
            });
        }
        process.exit(1);
    }
}

// Graceful shutdown
async function shutdown() {
    logger.info('Shutting down worker...');

    await consumer.disconnect();
    if (metricsServer) {
        await stopMetricsServer(metricsServer);
    }
    await redis.quit();
    await db.end();

    logger.info({
        total_processed: processedCount,
        total_errors: errorCount,
    }, 'Worker shutdown complete');

    process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

start();
