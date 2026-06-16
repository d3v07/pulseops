-- Aggregate query plan.
-- Usage:
--   psql "$DATABASE_URL" -f scripts/bench/aggregate-plan.sql

EXPLAIN (ANALYZE, BUFFERS)
SELECT
    date,
    metric_name,
    SUM(metric_value) AS metric_value
FROM daily_aggregates
WHERE org_id = '00000000-0000-0000-0000-000000000001'
  AND project_id = '00000000-0000-0000-0000-000000000002'
  AND metric_name IN ('dau', 'event_count', 'total_events')
  AND date >= CURRENT_DATE - INTERVAL '90 days'
GROUP BY date, metric_name
ORDER BY date ASC, metric_name ASC;
