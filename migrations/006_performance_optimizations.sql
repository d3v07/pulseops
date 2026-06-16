-- Database optimization and evidence foundation migration.
-- Keep event-time queries on events.timestamp. Do not partition or index raw
-- event dashboards by created_at.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'projects'::regclass
          AND conname = 'projects_id_org_id_key'
    ) THEN
        ALTER TABLE projects ADD CONSTRAINT projects_id_org_id_key UNIQUE (id, org_id);
    END IF;
END $$;

ALTER TABLE api_keys
    ADD COLUMN IF NOT EXISTS project_id UUID,
    ADD COLUMN IF NOT EXISTS key_fingerprint CHAR(64),
    ADD COLUMN IF NOT EXISTS name VARCHAR(255);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'api_keys'::regclass
          AND conname = 'api_keys_project_org_fk'
    ) THEN
        ALTER TABLE api_keys
            ADD CONSTRAINT api_keys_project_org_fk
            FOREIGN KEY (project_id, org_id)
            REFERENCES projects(id, org_id)
            ON DELETE CASCADE
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'api_keys'::regclass
          AND conname = 'api_keys_fingerprint_hex'
    ) THEN
        ALTER TABLE api_keys
            ADD CONSTRAINT api_keys_fingerprint_hex
            CHECK (key_fingerprint IS NULL OR key_fingerprint ~ '^[0-9a-f]{64}$')
            NOT VALID;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_api_keys_project ON api_keys(project_id) WHERE project_id IS NOT NULL;

ALTER TABLE events
    ADD COLUMN IF NOT EXISTS event_id UUID,
    ADD COLUMN IF NOT EXISTS properties JSONB DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();

UPDATE events
SET event_id = gen_random_uuid()
WHERE event_id IS NULL;

ALTER TABLE events
    ALTER COLUMN event_id SET DEFAULT gen_random_uuid(),
    ALTER COLUMN event_id SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'events'::regclass
          AND conname = 'events_project_org_fk'
    ) THEN
        ALTER TABLE events
            ADD CONSTRAINT events_project_org_fk
            FOREIGN KEY (project_id, org_id)
            REFERENCES projects(id, org_id)
            ON DELETE CASCADE
            NOT VALID;
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'events'::regclass
          AND conname = 'events_org_project_event_id_timestamp_key'
    ) THEN
        ALTER TABLE events
            ADD CONSTRAINT events_org_project_event_id_timestamp_key
            UNIQUE (org_id, project_id, event_id, timestamp);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION create_events_monthly_partitions(window_start DATE, window_end DATE)
RETURNS void AS $$
DECLARE
    partition_start DATE := DATE_TRUNC('month', window_start)::DATE;
    partition_end DATE;
    partition_name TEXT;
BEGIN
    IF window_end <= window_start THEN
        RAISE EXCEPTION 'window_end must be after window_start';
    END IF;

    WHILE partition_start < window_end LOOP
        partition_end := (partition_start + INTERVAL '1 month')::DATE;
        partition_name := 'events_' || TO_CHAR(partition_start, 'YYYY_MM');

        EXECUTE format(
            'CREATE TABLE IF NOT EXISTS %I PARTITION OF events FOR VALUES FROM (%L) TO (%L)',
            partition_name,
            partition_start::TIMESTAMPTZ,
            partition_end::TIMESTAMPTZ
        );

        partition_start := partition_end;
    END LOOP;
END;
$$ LANGUAGE plpgsql;

-- Supports 7/30/90 day benchmark windows on event timestamp.
SELECT create_events_monthly_partitions(
    (CURRENT_DATE - INTERVAL '90 days')::DATE,
    (CURRENT_DATE + INTERVAL '90 days')::DATE
);

CREATE INDEX IF NOT EXISTS idx_events_org_project ON events(org_id, project_id);
CREATE INDEX IF NOT EXISTS idx_events_timestamp ON events(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_org_project_time ON events(org_id, project_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_event_name_time ON events(event_name, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_event_id ON events(org_id, project_id, event_id);

ALTER TABLE daily_aggregates
    ADD COLUMN IF NOT EXISTS computed_at TIMESTAMPTZ DEFAULT NOW();

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conrelid = 'daily_aggregates'::regclass
          AND conname = 'daily_aggregates_project_org_fk'
    ) THEN
        ALTER TABLE daily_aggregates
            ADD CONSTRAINT daily_aggregates_project_org_fk
            FOREIGN KEY (project_id, org_id)
            REFERENCES projects(id, org_id)
            ON DELETE CASCADE
            NOT VALID;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_daily_aggregates_date ON daily_aggregates(date DESC);
CREATE INDEX IF NOT EXISTS idx_daily_aggregates_org_project_date
    ON daily_aggregates(org_id, project_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_daily_aggregates_metric_name
    ON daily_aggregates(metric_name, date DESC);

CREATE TABLE IF NOT EXISTS daily_active_users (
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    project_id UUID NOT NULL,
    date DATE NOT NULL,
    user_id VARCHAR(255) NOT NULL,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    event_count INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (org_id, project_id, date, user_id),
    CONSTRAINT daily_active_users_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_daily_active_users_project_date
    ON daily_active_users(org_id, project_id, date);

CREATE TABLE IF NOT EXISTS hourly_aggregates (
    id BIGSERIAL PRIMARY KEY,
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    project_id UUID NOT NULL,
    metric_name VARCHAR(100) NOT NULL,
    metric_value NUMERIC NOT NULL DEFAULT 0,
    dimensions JSONB DEFAULT '{}',
    hour TIMESTAMPTZ NOT NULL,
    computed_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT hourly_aggregates_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE,
    CONSTRAINT unique_hourly_aggregate UNIQUE(org_id, project_id, metric_name, hour, dimensions)
);

CREATE INDEX IF NOT EXISTS idx_hourly_aggregates_lookup
    ON hourly_aggregates(org_id, project_id, hour DESC);
CREATE INDEX IF NOT EXISTS idx_hourly_aggregates_metric
    ON hourly_aggregates(metric_name, hour DESC);

CREATE TABLE IF NOT EXISTS ingest_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    project_id UUID,
    batch_id VARCHAR(255),
    status VARCHAR(50) NOT NULL DEFAULT 'accepted',
    accepted_count INTEGER NOT NULL DEFAULT 0,
    rejected_count INTEGER NOT NULL DEFAULT 0,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    metadata JSONB DEFAULT '{}',
    CONSTRAINT ingest_batches_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_ingest_batches_tenant_time
    ON ingest_batches(org_id, project_id, started_at DESC);

CREATE TABLE IF NOT EXISTS processing_state (
    name VARCHAR(255) PRIMARY KEY,
    state JSONB NOT NULL DEFAULT '{}',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS worker_offsets (
    consumer_group VARCHAR(255) NOT NULL,
    topic VARCHAR(255) NOT NULL,
    partition_id INTEGER NOT NULL,
    offset_value BIGINT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (consumer_group, topic, partition_id)
);

CREATE TABLE IF NOT EXISTS benchmark_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
    project_id UUID,
    name VARCHAR(255) NOT NULL,
    window_days INTEGER NOT NULL CHECK (window_days IN (7, 30, 90)),
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    parameters JSONB DEFAULT '{}',
    results JSONB DEFAULT '{}',
    notes TEXT,
    CONSTRAINT benchmark_runs_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS articles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    project_id UUID NOT NULL,
    external_id VARCHAR(255),
    url TEXT,
    title TEXT NOT NULL,
    source VARCHAR(255),
    author VARCHAR(255),
    published_at TIMESTAMPTZ,
    content_hash CHAR(64),
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (id, org_id, project_id),
    UNIQUE (org_id, project_id, external_id),
    CONSTRAINT articles_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE,
    CONSTRAINT articles_content_hash_hex
        CHECK (content_hash IS NULL OR content_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS idx_articles_tenant_published
    ON articles(org_id, project_id, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_articles_content_hash
    ON articles(content_hash) WHERE content_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS article_evidence (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    project_id UUID NOT NULL,
    article_id UUID NOT NULL,
    event_id UUID,
    evidence_type VARCHAR(100) NOT NULL,
    metric_name VARCHAR(100),
    metric_value NUMERIC,
    dimensions JSONB DEFAULT '{}',
    observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source_event_timestamp TIMESTAMPTZ,
    properties JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT article_evidence_article_tenant_fk
        FOREIGN KEY (article_id, org_id, project_id) REFERENCES articles(id, org_id, project_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_article_evidence_tenant_observed
    ON article_evidence(org_id, project_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_article_evidence_article
    ON article_evidence(article_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS idx_article_evidence_event
    ON article_evidence(org_id, project_id, event_id) WHERE event_id IS NOT NULL;

DROP MATERIALIZED VIEW IF EXISTS mv_dashboard_metrics;

CREATE MATERIALIZED VIEW mv_dashboard_metrics AS
WITH event_counts AS (
    SELECT
        org_id,
        project_id,
        DATE_TRUNC('day', timestamp)::DATE AS date,
        event_name,
        COUNT(*) AS event_count
    FROM events
    WHERE timestamp >= CURRENT_DATE - INTERVAL '90 days'
    GROUP BY org_id, project_id, DATE_TRUNC('day', timestamp)::DATE, event_name
),
daily_totals AS (
    SELECT
        org_id,
        project_id,
        date,
        SUM(event_count) AS event_count,
        jsonb_object_agg(event_name, event_count ORDER BY event_name) AS events_by_name
    FROM event_counts
    GROUP BY org_id, project_id, date
),
daily_users AS (
    SELECT
        org_id,
        project_id,
        DATE_TRUNC('day', timestamp)::DATE AS date,
        COUNT(DISTINCT user_id) FILTER (WHERE user_id IS NOT NULL) AS unique_users,
        COUNT(DISTINCT session_id) FILTER (WHERE session_id IS NOT NULL) AS unique_sessions
    FROM events
    WHERE timestamp >= CURRENT_DATE - INTERVAL '90 days'
    GROUP BY org_id, project_id, DATE_TRUNC('day', timestamp)::DATE
)
SELECT
    daily_totals.org_id,
    daily_totals.project_id,
    daily_totals.date,
    daily_totals.event_count,
    COALESCE(daily_users.unique_users, 0) AS unique_users,
    COALESCE(daily_users.unique_sessions, 0) AS unique_sessions,
    daily_totals.events_by_name
FROM daily_totals
LEFT JOIN daily_users
    ON daily_users.org_id = daily_totals.org_id
   AND daily_users.project_id = daily_totals.project_id
   AND daily_users.date = daily_totals.date;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_dashboard_unique
    ON mv_dashboard_metrics(org_id, project_id, date);
CREATE INDEX IF NOT EXISTS idx_mv_dashboard_org_project_date
    ON mv_dashboard_metrics(org_id, project_id, date DESC);

CREATE OR REPLACE FUNCTION refresh_dashboard_metrics()
RETURNS void AS $$
BEGIN
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_dashboard_metrics;
END;
$$ LANGUAGE plpgsql;

ANALYZE events;
ANALYZE daily_aggregates;
ANALYZE api_keys;

DO $$
BEGIN
    EXECUTE format('ALTER DATABASE %I SET statement_timeout = %L', current_database(), '30s');
    EXECUTE format(
        'COMMENT ON DATABASE %I IS %L',
        current_database(),
        'Recommended settings: max_connections=200, shared_buffers=2GB, effective_cache_size=6GB'
    );
END $$;
