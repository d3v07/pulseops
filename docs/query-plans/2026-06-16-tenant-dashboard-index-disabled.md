# Tenant Dashboard Raw Event Query With Index Scans Disabled

Captured: 2026-06-16T18:46:49Z

## Table Row Counts

```text
events=130300
daily_aggregates=14
hourly_aggregates=0
mv_dashboard_metrics=0
```

## Relevant Indexes

```text
daily_aggregates: daily_aggregates_pkey => CREATE UNIQUE INDEX daily_aggregates_pkey ON public.daily_aggregates USING btree (id)
daily_aggregates: idx_aggregates_lookup => CREATE INDEX idx_aggregates_lookup ON public.daily_aggregates USING btree (org_id, project_id, date)
daily_aggregates: idx_aggregates_metric => CREATE INDEX idx_aggregates_metric ON public.daily_aggregates USING btree (metric_name, date)
daily_aggregates: idx_aggregates_tenant_metric_date => CREATE INDEX idx_aggregates_tenant_metric_date ON public.daily_aggregates USING btree (tenant_id, metric_name, date DESC)
daily_aggregates: idx_daily_aggregates_date => CREATE INDEX idx_daily_aggregates_date ON public.daily_aggregates USING btree (date DESC)
daily_aggregates: idx_daily_aggregates_metric_name => CREATE INDEX idx_daily_aggregates_metric_name ON public.daily_aggregates USING btree (metric_name, date DESC)
daily_aggregates: idx_daily_aggregates_org_project_date => CREATE INDEX idx_daily_aggregates_org_project_date ON public.daily_aggregates USING btree (org_id, project_id, date DESC)
daily_aggregates: unique_aggregate => CREATE UNIQUE INDEX unique_aggregate ON public.daily_aggregates USING btree (org_id, project_id, metric_name, date, dimensions)
events: events_event_id_timestamp_key => CREATE UNIQUE INDEX events_event_id_timestamp_key ON ONLY public.events USING btree (event_id, "timestamp")
events: events_org_project_event_id_timestamp_key => CREATE UNIQUE INDEX events_org_project_event_id_timestamp_key ON ONLY public.events USING btree (org_id, project_id, event_id, "timestamp")
events: events_pkey => CREATE UNIQUE INDEX events_pkey ON ONLY public.events USING btree (id, "timestamp")
events: idx_events_event_id => CREATE INDEX idx_events_event_id ON ONLY public.events USING btree (org_id, project_id, event_id)
events: idx_events_event_id_time => CREATE INDEX idx_events_event_id_time ON ONLY public.events USING btree (event_id, "timestamp")
events: idx_events_event_name_time => CREATE INDEX idx_events_event_name_time ON ONLY public.events USING btree (event_name, "timestamp" DESC)
events: idx_events_org_project => CREATE INDEX idx_events_org_project ON ONLY public.events USING btree (org_id, project_id)
events: idx_events_org_project_time => CREATE INDEX idx_events_org_project_time ON ONLY public.events USING btree (org_id, project_id, "timestamp" DESC)
events: idx_events_org_time => CREATE INDEX idx_events_org_time ON ONLY public.events USING btree (org_id, "timestamp" DESC)
events: idx_events_project_time => CREATE INDEX idx_events_project_time ON ONLY public.events USING btree (project_id, "timestamp" DESC)
events: idx_events_properties_gin => CREATE INDEX idx_events_properties_gin ON ONLY public.events USING gin (properties)
events: idx_events_session => CREATE INDEX idx_events_session ON ONLY public.events USING btree (session_id) WHERE (session_id IS NOT NULL)
events: idx_events_session_id => CREATE INDEX idx_events_session_id ON ONLY public.events USING btree (session_id) WHERE (session_id IS NOT NULL)
events: idx_events_tenant_metric_time => CREATE INDEX idx_events_tenant_metric_time ON ONLY public.events USING btree (tenant_id, event_name, "timestamp" DESC)
events: idx_events_tenant_time => CREATE INDEX idx_events_tenant_time ON ONLY public.events USING btree (tenant_id, "timestamp" DESC)
events: idx_events_timestamp => CREATE INDEX idx_events_timestamp ON ONLY public.events USING btree ("timestamp" DESC)
events: idx_events_user_id_time => CREATE INDEX idx_events_user_id_time ON ONLY public.events USING btree (org_id, project_id, user_id, "timestamp" DESC) WHERE (user_id IS NOT NULL)
events: idx_events_user_time => CREATE INDEX idx_events_user_time ON ONLY public.events USING btree (org_id, project_id, user_id, "timestamp" DESC) WHERE (user_id IS NOT NULL)
hourly_aggregates: hourly_aggregates_pkey => CREATE UNIQUE INDEX hourly_aggregates_pkey ON public.hourly_aggregates USING btree (id)
hourly_aggregates: idx_hourly_aggregates_lookup => CREATE INDEX idx_hourly_aggregates_lookup ON public.hourly_aggregates USING btree (org_id, project_id, hour DESC)
hourly_aggregates: idx_hourly_aggregates_metric => CREATE INDEX idx_hourly_aggregates_metric ON public.hourly_aggregates USING btree (metric_name, hour DESC)
hourly_aggregates: idx_hourly_aggregates_tenant_metric_hour => CREATE INDEX idx_hourly_aggregates_tenant_metric_hour ON public.hourly_aggregates USING btree (tenant_id, metric_name, hour DESC)
hourly_aggregates: unique_hourly_aggregate => CREATE UNIQUE INDEX unique_hourly_aggregate ON public.hourly_aggregates USING btree (org_id, project_id, metric_name, hour, dimensions)
mv_dashboard_metrics: idx_mv_dashboard_org_project_date => CREATE INDEX idx_mv_dashboard_org_project_date ON public.mv_dashboard_metrics USING btree (org_id, project_id, date DESC)
mv_dashboard_metrics: idx_mv_dashboard_unique => CREATE UNIQUE INDEX idx_mv_dashboard_unique ON public.mv_dashboard_metrics USING btree (org_id, project_id, date)
```

## Event Partitions

```text
events_2026_03
events_2026_04
events_2026_05
events_2026_06
events_2026_07
events_2026_08
events_2026_09
```

## Query

```sql
BEGIN;
SET LOCAL enable_indexscan = off;
SET LOCAL enable_bitmapscan = off;
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, event_id, event_name, user_id, session_id, timestamp, properties
FROM events
WHERE org_id = '00000000-0000-0000-0000-000000000001'
  AND project_id = '00000000-0000-0000-0000-000000000002'
  AND timestamp >= NOW() - INTERVAL '7 days'
ORDER BY timestamp DESC
LIMIT 100;
ROLLBACK;
```

## EXPLAIN ANALYZE

```text
BEGIN
SET
SET
                                                                                                  QUERY PLAN
---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Limit  (cost=10779.92..10791.59 rows=100 width=281) (actual time=58.400..59.811 rows=100 loops=1)
   Buffers: shared hit=1467 read=4816 written=4
   ->  Gather Merge  (cost=10779.92..23459.67 rows=108676 width=281) (actual time=58.399..59.805 rows=100 loops=1)
         Workers Planned: 2
         Workers Launched: 2
         Buffers: shared hit=1467 read=4816 written=4
         ->  Sort  (cost=9779.90..9915.74 rows=54338 width=281) (actual time=56.105..56.114 rows=76 loops=3)
               Sort Key: events."timestamp" DESC
               Sort Method: top-N heapsort  Memory: 75kB
               Buffers: shared hit=1467 read=4816 written=4
               Worker 0:  Sort Method: top-N heapsort  Memory: 92kB
               Worker 1:  Sort Method: top-N heapsort  Memory: 92kB
               ->  Parallel Append  (cost=0.00..7703.14 rows=54338 width=281) (actual time=0.046..51.028 rows=43458 loops=3)
                     Buffers: shared hit=1393 read=4816 written=4
                     Subplans Removed: 3
                     ->  Seq Scan on events_2026_07 events_2  (cost=0.00..0.00 rows=1 width=1112) (actual time=0.005..0.005 rows=0 loops=1)
                           Filter: ((org_id = '00000000-0000-0000-0000-000000000001'::uuid) AND (project_id = '00000000-0000-0000-0000-000000000002'::uuid) AND ("timestamp" >= (now() - '7 days'::interval)))
                     ->  Seq Scan on events_2026_08 events_3  (cost=0.00..0.00 rows=1 width=1112) (actual time=0.002..0.002 rows=0 loops=1)
                           Filter: ((org_id = '00000000-0000-0000-0000-000000000001'::uuid) AND (project_id = '00000000-0000-0000-0000-000000000002'::uuid) AND ("timestamp" >= (now() - '7 days'::interval)))
                     ->  Seq Scan on events_2026_09 events_4  (cost=0.00..0.00 rows=1 width=1112) (actual time=0.002..0.002 rows=0 loops=1)
                           Filter: ((org_id = '00000000-0000-0000-0000-000000000001'::uuid) AND (project_id = '00000000-0000-0000-0000-000000000002'::uuid) AND ("timestamp" >= (now() - '7 days'::interval)))
                     ->  Parallel Seq Scan on events_2026_06 events_1  (cost=0.00..7431.47 rows=54332 width=281) (actual time=0.042..49.157 rows=43458 loops=3)
                           Filter: ((org_id = '00000000-0000-0000-0000-000000000001'::uuid) AND (project_id = '00000000-0000-0000-0000-000000000002'::uuid) AND ("timestamp" >= (now() - '7 days'::interval)))
                           Buffers: shared hit=1393 read=4816 written=4
 Planning:
   Buffers: shared hit=2892 read=6
 Planning Time: 6.316 ms
 Execution Time: 59.879 ms
(28 rows)

ROLLBACK
```

## Interpretation

Index and bitmap scans are disabled in this session to show the cost shape when PostgreSQL cannot use the tenant/time access path. This is not a dropped-index benchmark; it is planner-controlled evidence for comparison.
