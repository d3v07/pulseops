-- Raw event query plan.
-- Usage:
--   psql "$DATABASE_URL" -f scripts/bench/raw-events-plan.sql

EXPLAIN (ANALYZE, BUFFERS)
SELECT
    id,
    event_id,
    event_name,
    user_id,
    session_id,
    timestamp,
    properties
FROM events
WHERE org_id = '00000000-0000-0000-0000-000000000001'
  AND project_id = '00000000-0000-0000-0000-000000000002'
  AND timestamp >= NOW() - INTERVAL '7 days'
ORDER BY timestamp DESC
LIMIT 100;
