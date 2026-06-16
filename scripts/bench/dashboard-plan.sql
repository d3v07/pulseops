-- Dashboard query plan.
-- Usage:
--   psql "$DATABASE_URL" -f scripts/bench/dashboard-plan.sql

EXPLAIN (ANALYZE, BUFFERS)
SELECT
    date,
    event_count,
    unique_users,
    unique_sessions,
    events_by_name
FROM mv_dashboard_metrics
WHERE org_id = '00000000-0000-0000-0000-000000000001'
  AND project_id = '00000000-0000-0000-0000-000000000002'
  AND date >= CURRENT_DATE - INTERVAL '30 days'
ORDER BY date DESC;
