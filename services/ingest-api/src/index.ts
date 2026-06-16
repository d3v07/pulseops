import { config } from 'dotenv';
import { resolve } from 'path';

// Load environment variables from project root
config({ path: resolve(__dirname, '../../../.env') });

import Fastify from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Redis from 'ioredis';
import { Kafka } from 'kafkajs';
import { Pool } from 'pg';
import { createHash, randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { type Event } from './schemas/event';
import { apiKeyAuth } from './middleware/auth';
import {
  bindEventToTenant,
  kafkaKeyForEvent,
  MissingProjectError,
  ProjectMismatchError,
} from './events';
import {
  metrics,
  metricsHandler,
  observeHttpRequest,
  recordDbPoolGauges,
  register as metricsRegister,
} from './metrics';

const PORT = parseInt(process.env.PORT || '3001', 10);
const KAFKA_BROKERS = (process.env.KAFKA_BROKERS || 'localhost:9092').split(',');

// Initialize database connection
const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
});

// Initialize Redis
const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

// Initialize Kafka producer
const kafka = new Kafka({
  clientId: 'pulseops-ingest-api',
  brokers: KAFKA_BROKERS,
});

const producer = kafka.producer();

// Initialize Fastify
const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL || 'info',
    transport: process.env.NODE_ENV === 'development' ? {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'HH:MM:ss Z',
        ignore: 'pid,hostname',
      },
    } : undefined,
  },
  requestIdLogLabel: 'trace_id',
});

// Initialize and start server
(async () => {
  // Register plugins
  await app.register(cors, {
    origin: process.env.NODE_ENV === 'production' ? false : '*',
  });

  await app.register(rateLimit, {
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100', 10),
    timeWindow: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '60000', 10),
    redis,
    keyGenerator: (req) => {
      const header = req.headers['x-api-key'];
      const apiKey = Array.isArray(header) ? header[0] : header;
      return apiKey ? createHash('sha256').update(apiKey).digest('hex') : req.ip;
    },
  });

  app.addHook('onRequest', async (request) => {
    (request as any).metricsStartedAt = process.hrtime.bigint();
  });

  app.addHook('onResponse', async (request, reply) => {
    observeHttpRequest(request, reply);
  });

  // Health check endpoint
  app.get('/health', async () => {
    recordDbPoolGauges(db);

    return {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      services: {
        database: db.totalCount > 0 ? 'connected' : 'disconnected',
        redis: redis.status === 'ready' ? 'connected' : 'disconnected',
        kafka: 'connected', // Producer connects lazily
      },
    };
  });

  app.get('/metrics', async (_req, reply) => {
    recordDbPoolGauges(db);
    return reply
      .header('Content-Type', metricsRegister.contentType)
      .send(await metricsHandler());
  });

  // Event ingestion endpoint
  app.post<{ Body: Event }>('/api/v1/events', async (req, reply) => {
    // Auth check
    const authenticated = await apiKeyAuth(db, redis)(req, reply);
    if (!authenticated) {
      return reply;
    }

    const startTime = Date.now();

    try {
      const event = bindEventToTenant(req.body, {
        orgId: req.orgId,
        projectId: req.projectId,
      });

      // Publish to Kafka topic
      const metadata = await producer.send({
        topic: 'events-raw',
        messages: [
          {
            key: kafkaKeyForEvent(event),
            value: JSON.stringify(event),
            headers: {
              trace_id: req.id,
              request_id: req.id,
            },
          },
        ],
      });

      const latency = Date.now() - startTime;
      metrics.eventsIngested.inc({ org_id: event.org_id, project_id: event.project_id });
      metrics.eventIngestionDuration.observe({ type: 'single' }, latency / 1000);
      metrics.kafkaMessagesProduced.inc({ topic: 'events-raw' });

      req.log.info({
        event_id: event.id,
        org_id: event.org_id,
        project_id: event.project_id,
        tenant: `${event.org_id}:${event.project_id}`,
        event_name: event.event_name,
        request_id: req.id,
        trace_id: req.id,
        kafka_topic: metadata[0]?.topicName || 'events-raw',
        kafka_partition: metadata[0]?.partition,
        latency_ms: latency,
      }, 'Event ingested');

      // Return 202 Accepted immediately
      return reply.code(202).send({
        status: 'accepted',
        event_id: event.id,
      });
    } catch (error) {
      const errorType = error instanceof Error ? error.name : 'UnknownError';
      metrics.eventIngestionErrors.inc({ error_type: errorType });
      if (!(error instanceof ZodError) &&
        !(error instanceof ProjectMismatchError) &&
        !(error instanceof MissingProjectError)) {
        metrics.kafkaProduceErrors.inc({ topic: 'events-raw', error_type: errorType });
      }
      req.log.error({ error }, 'Event ingestion failed');

      if (error instanceof ZodError) {
        return reply.code(400).send({
          error: 'Validation failed',
          details: error.issues,
        });
      }

      if (error instanceof ProjectMismatchError) {
        return reply.code(403).send({ error: error.message });
      }

      if (error instanceof MissingProjectError) {
        return reply.code(400).send({ error: error.message });
      }

      return reply.code(500).send({
        error: 'Internal server error',
      });
    }
  });

  // Batch event ingestion endpoint
  app.post<{ Body: { events: Event[] } }>('/api/v1/events/batch', async (req, reply) => {
    // Auth check
    const authenticated = await apiKeyAuth(db, redis)(req, reply);
    if (!authenticated) {
      return reply;
    }

    const { events } = req.body;
    const batchId = randomUUID();
    const startTime = Date.now();

    if (!Array.isArray(events) || events.length === 0) {
      return reply.code(400).send({
        error: 'Invalid batch: events must be a non-empty array',
      });
    }

    if (events.length > 1000) {
      return reply.code(400).send({
        error: 'Batch too large: maximum 1000 events per request',
      });
    }

    try {
      const messages = events.map((eventData) => {
        const event = bindEventToTenant(eventData, {
          orgId: req.orgId,
          projectId: req.projectId,
        });

        return {
          key: kafkaKeyForEvent(event),
          value: JSON.stringify(event),
          headers: {
            trace_id: req.id,
            request_id: req.id,
            batch_id: batchId,
          },
        };
      });

      const metadata = await producer.send({
        topic: 'events-raw',
        messages,
      });

      const latency = Date.now() - startTime;
      metrics.eventsIngestedBatch.inc(
        { org_id: req.orgId, project_id: req.projectId || 'none', batch_size: String(events.length) },
        events.length
      );
      metrics.eventIngestionDuration.observe({ type: 'batch' }, latency / 1000);
      metrics.kafkaMessagesProduced.inc({ topic: 'events-raw' }, events.length);

      req.log.info({
        org_id: req.orgId,
        project_id: req.projectId,
        tenant: req.projectId ? `${req.orgId}:${req.projectId}` : req.orgId,
        request_id: req.id,
        trace_id: req.id,
        batch_id: batchId,
        batch_size: events.length,
        kafka_topic: metadata[0]?.topicName || 'events-raw',
        kafka_partition: metadata[0]?.partition,
      }, 'Batch ingested');

      return reply.code(202).send({
        status: 'accepted',
        count: events.length,
      });
    } catch (error) {
      const errorType = error instanceof Error ? error.name : 'UnknownError';
      metrics.eventIngestionErrors.inc({ error_type: errorType });
      if (!(error instanceof ZodError) &&
        !(error instanceof ProjectMismatchError) &&
        !(error instanceof MissingProjectError)) {
        metrics.kafkaProduceErrors.inc({ topic: 'events-raw', error_type: errorType });
      }
      req.log.error({ error }, 'Batch ingestion failed');

      if (error instanceof ZodError) {
        return reply.code(400).send({
          error: 'Validation failed',
          details: error.issues,
        });
      }

      if (error instanceof ProjectMismatchError) {
        return reply.code(403).send({ error: error.message });
      }

      if (error instanceof MissingProjectError) {
        return reply.code(400).send({ error: error.message });
      }

      return reply.code(500).send({ error: 'Internal server error' });
    }
  });

  // Graceful shutdown
  async function shutdown() {
    app.log.info('Shutting down gracefully...');

    await app.close();
    await producer.disconnect();
    await redis.quit();
    await db.end();

    process.exit(0);
  }

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  // Start server
  try {
    // Connect Kafka producer
    await producer.connect();
    app.log.info('Kafka producer connected');

    await app.listen({ port: PORT, host: '0.0.0.0' });
    app.log.info(`Ingest API listening on port ${PORT}`);
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
})();

// Type augmentation for request
declare module 'fastify' {
  interface FastifyRequest {
    orgId: string;
    projectId?: string;
  }
}
