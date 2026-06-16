-- Partition pruning query plan.
-- Usage:
--   psql "$DATABASE_URL" -f scripts/bench/partition-pruning-plan.sql

EXPLAIN (ANALYZE, BUFFERS)
SELECT COUNT(*) AS events_in_window
FROM events
WHERE org_id = '00000000-0000-0000-0000-000000000001'
  AND project_id = '00000000-0000-0000-0000-000000000002'
  AND timestamp >= CURRENT_DATE - INTERVAL '90 days'
  AND timestamp < CURRENT_DATE + INTERVAL '1 day';
