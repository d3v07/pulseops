CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS tenant_id UUID GENERATED ALWAYS AS (org_id) STORED;

ALTER TABLE api_keys
    ADD COLUMN IF NOT EXISTS tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS key_fingerprint CHAR(64);

UPDATE api_keys
SET project_id = '00000000-0000-0000-0000-000000000002'
WHERE project_id IS NULL
  AND org_id = '00000000-0000-0000-0000-000000000001';

UPDATE api_keys
SET
    key_fingerprint = '3543274f3d56b4b5860dd25cfb944d60e953fbe9c67f3de2d1deaf2befae1b7f',
    key_hash = '$2b$10$NQbr7kAR4n9lQ1/JwS0jn.sEhYgR4Pi5VejnFudNV/LNpk9DIHSOy',
    name = COALESCE(name, 'Demo API Key')
WHERE org_id = '00000000-0000-0000-0000-000000000001';

UPDATE api_keys
SET key_fingerprint = encode(digest(key_hash, 'sha256'), 'hex')
WHERE key_fingerprint IS NULL;

ALTER TABLE api_keys
    ALTER COLUMN key_fingerprint SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_api_keys_tenant_project
    ON api_keys(tenant_id, project_id);

ALTER TABLE events
    ADD COLUMN IF NOT EXISTS event_id UUID,
    ADD COLUMN IF NOT EXISTS tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ DEFAULT NOW();

UPDATE events
SET event_id = gen_random_uuid()
WHERE event_id IS NULL;

ALTER TABLE events
    ALTER COLUMN event_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_events_tenant_time ON events(tenant_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_org_project_time ON events(org_id, project_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_tenant_metric_time ON events(tenant_id, event_name, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_events_event_id_time ON events(event_id, timestamp);
CREATE INDEX IF NOT EXISTS idx_events_properties_gin ON events USING GIN (properties);

CREATE TABLE IF NOT EXISTS event_dedup_keys (
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    event_id UUID NOT NULL,
    first_seen_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY(org_id, project_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_event_dedup_tenant_seen
    ON event_dedup_keys(tenant_id, first_seen_at DESC);

CREATE TABLE IF NOT EXISTS hourly_aggregates (
    id BIGSERIAL PRIMARY KEY,
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID NOT NULL,
    metric_name VARCHAR(100) NOT NULL,
    metric_value NUMERIC NOT NULL DEFAULT 0,
    hour TIMESTAMPTZ NOT NULL,
    dimensions JSONB DEFAULT '{}',
    computed_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT hourly_aggregates_project_org_fk
        FOREIGN KEY (project_id, org_id) REFERENCES projects(id, org_id) ON DELETE CASCADE,
    CONSTRAINT unique_hourly_aggregate UNIQUE(org_id, project_id, metric_name, hour, dimensions)
);

CREATE INDEX IF NOT EXISTS idx_hourly_aggregates_tenant_metric_hour
    ON hourly_aggregates(tenant_id, metric_name, hour DESC);
CREATE INDEX IF NOT EXISTS idx_hourly_aggregates_lookup
    ON hourly_aggregates(org_id, project_id, hour DESC);

DROP VIEW IF EXISTS hourly_metrics;
CREATE VIEW hourly_metrics AS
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

ALTER TABLE daily_aggregates
    ADD COLUMN IF NOT EXISTS tenant_id UUID GENERATED ALWAYS AS (org_id) STORED;

CREATE INDEX IF NOT EXISTS idx_aggregates_tenant_metric_date
    ON daily_aggregates(tenant_id, metric_name, date DESC);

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
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    user_id VARCHAR(255) NOT NULL,
    first_seen_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY(org_id, project_id, date, user_id)
);

CREATE INDEX IF NOT EXISTS idx_daily_active_users_tenant_date
    ON daily_active_users(tenant_id, project_id, date);

CREATE TABLE IF NOT EXISTS ingest_batches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    event_count INT NOT NULL DEFAULT 0,
    accepted_count INT NOT NULL DEFAULT 0,
    rejected_count INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS processing_state (
    consumer_group VARCHAR(255) NOT NULL,
    topic VARCHAR(255) NOT NULL,
    partition_id INT NOT NULL,
    last_committed_offset BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY(consumer_group, topic, partition_id)
);

CREATE TABLE IF NOT EXISTS benchmark_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(255) NOT NULL,
    commit_sha VARCHAR(64),
    dataset JSONB DEFAULT '{}',
    results JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tenant_usage_snapshots (
    id BIGSERIAL PRIMARY KEY,
    org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tenant_id UUID GENERATED ALWAYS AS (org_id) STORED,
    project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
    captured_at TIMESTAMPTZ DEFAULT NOW(),
    event_count BIGINT NOT NULL DEFAULT 0,
    raw_bytes BIGINT NOT NULL DEFAULT 0,
    dashboard_query_count BIGINT NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_tenant_usage_tenant_time
    ON tenant_usage_snapshots(tenant_id, captured_at DESC);
