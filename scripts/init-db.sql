-- Initialize PulseOps database foundation.
-- Raw events are partitioned by event timestamp because dashboard, retention,
-- and benchmark queries operate on event time, not ingest time.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    name VARCHAR(255) NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT projects_id_org_id_key UNIQUE (id, org_id)
);

CREATE INDEX IF NOT EXISTS idx_projects_org ON projects(org_id);
CREATE INDEX IF NOT EXISTS idx_projects_tenant ON projects(tenant_id);

CREATE TABLE IF NOT EXISTS api_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID,
    key_hash VARCHAR(255) NOT NULL UNIQUE,
    key_fingerprint CHAR(64) NOT NULL UNIQUE,
    name VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_used_at TIMESTAMPTZ,
    active BOOLEAN DEFAULT TRUE,
    CONSTRAINT api_keys_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE,
    CONSTRAINT api_keys_fingerprint_hex
        CHECK (key_fingerprint ~ '^[0-9a-f]{64}$')
);

CREATE INDEX IF NOT EXISTS idx_api_keys_org ON api_keys(org_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_project ON api_keys(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_api_keys_active_fingerprint ON api_keys(key_fingerprint) WHERE active = true;
CREATE INDEX IF NOT EXISTS idx_api_keys_tenant_project ON api_keys(tenant_id, project_id);

CREATE TABLE IF NOT EXISTS events (
    id BIGSERIAL,
    event_id UUID NOT NULL DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID NOT NULL,
    event_name VARCHAR(255) NOT NULL,
    user_id VARCHAR(255),
    session_id UUID,
    properties JSONB DEFAULT '{}',
    timestamp TIMESTAMPTZ NOT NULL,
    received_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (id, timestamp),
    CONSTRAINT events_org_project_event_id_timestamp_key UNIQUE (org_id, project_id, event_id, timestamp),
    CONSTRAINT events_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE
) PARTITION BY RANGE (timestamp);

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

-- Covers the 7/30/90 day benchmark windows plus near-future ingestion.
SELECT create_events_monthly_partitions(
    (CURRENT_DATE - INTERVAL '90 days')::DATE,
    (CURRENT_DATE + INTERVAL '90 days')::DATE
);

CREATE INDEX IF NOT EXISTS idx_events_org_time ON events(org_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_project_time ON events(project_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_org_project_time ON events(org_id, project_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_event_name_time ON events(event_name, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_user_time ON events(org_id, project_id, user_id, timestamp DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_session ON events(session_id) WHERE session_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_event_id ON events(org_id, project_id, event_id);
CREATE INDEX IF NOT EXISTS idx_events_properties_gin ON events USING GIN (properties);

CREATE TABLE IF NOT EXISTS event_dedup_keys (
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID NOT NULL,
    event_id UUID NOT NULL,
    first_seen_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (org_id, project_id, event_id),
    CONSTRAINT event_dedup_keys_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_event_dedup_tenant_seen
    ON event_dedup_keys(tenant_id, first_seen_at DESC);

CREATE TABLE IF NOT EXISTS daily_aggregates (
    id BIGSERIAL PRIMARY KEY,
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID NOT NULL,
    metric_name VARCHAR(100) NOT NULL,
    metric_value NUMERIC NOT NULL DEFAULT 0,
    dimensions JSONB DEFAULT '{}',
    date DATE NOT NULL,
    computed_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT daily_aggregates_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE,
    CONSTRAINT unique_aggregate UNIQUE(org_id, project_id, metric_name, date, dimensions)
);

CREATE INDEX IF NOT EXISTS idx_aggregates_lookup ON daily_aggregates(org_id, project_id, date);
CREATE INDEX IF NOT EXISTS idx_aggregates_metric ON daily_aggregates(metric_name, date);
CREATE INDEX IF NOT EXISTS idx_aggregates_tenant_metric_date ON daily_aggregates(tenant_id, metric_name, date DESC);

CREATE OR REPLACE VIEW daily_metrics AS
SELECT
    id,
    org_id,
    tenant_id,
    project_id,
    metric_name,
    metric_value,
    date::timestamptz AS bucket_start,
    dimensions,
    computed_at
FROM daily_aggregates;

CREATE TABLE IF NOT EXISTS daily_active_users (
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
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
CREATE INDEX IF NOT EXISTS idx_daily_active_users_tenant_date
    ON daily_active_users(tenant_id, project_id, date);

CREATE TABLE IF NOT EXISTS hourly_aggregates (
    id BIGSERIAL PRIMARY KEY,
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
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

CREATE OR REPLACE VIEW hourly_metrics AS
SELECT
    id,
    org_id,
    tenant_id,
    project_id,
    metric_name,
    metric_value,
    hour AS bucket_start,
    dimensions,
    computed_at
FROM hourly_aggregates;

CREATE TABLE IF NOT EXISTS ingest_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID,
    batch_id VARCHAR(255),
    status VARCHAR(50) NOT NULL DEFAULT 'accepted',
    event_count INTEGER NOT NULL DEFAULT 0,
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
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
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
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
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

CREATE TABLE IF NOT EXISTS tenant_usage_snapshots (
    id BIGSERIAL PRIMARY KEY,
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID,
    captured_at TIMESTAMPTZ DEFAULT NOW(),
    event_count BIGINT NOT NULL DEFAULT 0,
    raw_bytes BIGINT NOT NULL DEFAULT 0,
    dashboard_query_count BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT tenant_usage_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_tenant_usage_tenant_time
    ON tenant_usage_snapshots(tenant_id, captured_at DESC);

INSERT INTO organizations (id, name)
VALUES ('00000000-0000-0000-0000-000000000001', 'Demo Organization')
ON CONFLICT (id) DO NOTHING;

INSERT INTO projects (id, org_id, name)
VALUES ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'Demo Project')
ON CONFLICT (id) DO NOTHING;

-- Actual key: demo_key_change_this
-- key_hash verified by scripts/test-hash.js.
INSERT INTO api_keys (id, org_id, project_id, key_hash, key_fingerprint, name, active)
VALUES (
    '00000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000002',
    '$2b$10$NQbr7kAR4n9lQ1/JwS0jn.sEhYgR4Pi5VejnFudNV/LNpk9DIHSOy',
    '3543274f3d56b4b5860dd25cfb944d60e953fbe9c67f3de2d1deaf2befae1b7f',
    'Demo API Key',
    TRUE
)
ON CONFLICT (key_fingerprint) DO UPDATE SET
    org_id = EXCLUDED.org_id,
    project_id = EXCLUDED.project_id,
    key_hash = EXCLUDED.key_hash,
    name = EXCLUDED.name,
    active = EXCLUDED.active;
