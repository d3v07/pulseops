import { logger } from '../utils/logger';

interface Queryable {
    query: (text: string, params?: any[]) => Promise<any>;
}

interface Event {
    org_id: string;
    project_id: string;
    event_name: string;
    user_id?: string;
    timestamp: string;
    properties: Record<string, any>;
}

export async function computeDailyAggregates(db: Queryable, event: Event) {
    const date = new Date(event.timestamp).toISOString().split('T')[0];
    const start = Date.now();

    // DAU (Daily Active Users)
    if (event.user_id) {
        const activeUserResult = await db.query(
            `INSERT INTO daily_active_users (org_id, project_id, date, user_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (org_id, project_id, date, user_id) DO NOTHING
       RETURNING user_id`,
            [event.org_id, event.project_id, date, event.user_id]
        );

        if ((activeUserResult.rowCount || 0) > 0) {
            await db.query(
                `INSERT INTO daily_aggregates (org_id, project_id, metric_name, metric_value, date, dimensions)
         VALUES ($1, $2, 'dau', 1, $3, '{}')
         ON CONFLICT (org_id, project_id, metric_name, date, dimensions)
         DO UPDATE SET metric_value = daily_aggregates.metric_value + 1`,
                [event.org_id, event.project_id, date]
            );
        }
    }

    // Event count by name
    await db.query(
        `INSERT INTO daily_aggregates (org_id, project_id, metric_name, metric_value, date, dimensions)
     VALUES ($1, $2, 'event_count', 1, $3, $4::jsonb)
     ON CONFLICT (org_id, project_id, metric_name, date, dimensions)
     DO UPDATE SET metric_value = daily_aggregates.metric_value + 1`,
        [event.org_id, event.project_id, date, JSON.stringify({ event_name: event.event_name })]
    );

    // Total events
    await db.query(
        `INSERT INTO daily_aggregates (org_id, project_id, metric_name, metric_value, date, dimensions)
     VALUES ($1, $2, 'total_events', 1, $3, '{}')
     ON CONFLICT (org_id, project_id, metric_name, date, dimensions)
     DO UPDATE SET metric_value = daily_aggregates.metric_value + 1`,
        [event.org_id, event.project_id, date]
    );

    logger.info({
        org_id: event.org_id,
        project_id: event.project_id,
        tenant: `${event.org_id}:${event.project_id}`,
        event_name: event.event_name,
        db_write_duration_ms: Date.now() - start,
    }, 'Daily aggregates updated');
}
