# Tenant Dashboard Raw Event Query With Chosen Indexes

Captured: 2026-06-16T20:47:31Z
Run ID: 2026-06-16-clean-full-benchmark
Git commit: 112ba0414fa55bb431e814441e85ebd925107347
Command: RUN_ID=2026-06-16-clean-full-benchmark ./scripts/capture-query-plans.sh
Target org_id: 00000000-0000-4000-8000-0000000f4241
Target project_id: 00000000-0000-4000-8000-0000001e8481

## PostgreSQL Version

```text
16.13
```

## Benchmark Run Counts

```text
events_for_run_id=18364
target_tenant_events_for_run_id=5309
```

## Table Row Counts

```text
events=18364
daily_aggregates=628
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
events: idx_events_tenant_metric_time => CREATE INDEX idx_events_tenant_metric_time ON ONLY public.events USING btree (tenant_id, event_name, "timestamp" DESC)
events: idx_events_tenant_time => CREATE INDEX idx_events_tenant_time ON ONLY public.events USING btree (tenant_id, "timestamp" DESC)
events: idx_events_timestamp => CREATE INDEX idx_events_timestamp ON ONLY public.events USING btree ("timestamp" DESC)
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
EXPLAIN (ANALYZE, BUFFERS)
SELECT id, event_id, event_name, user_id, session_id, timestamp, properties
FROM events
WHERE org_id = '00000000-0000-4000-8000-0000000f4241'
  AND project_id = '00000000-0000-4000-8000-0000001e8481'
  AND timestamp >= NOW() - INTERVAL '7 days'
ORDER BY timestamp DESC
LIMIT 100;
```

## EXPLAIN ANALYZE

```text
                                                                                 QUERY PLAN
----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Limit  (cost=1.07..183.45 rows=100 width=302) (actual time=0.039..0.096 rows=100 loops=1)
   Buffers: shared hit=35
   ->  Append  (cost=1.07..2749.50 rows=1507 width=302) (actual time=0.039..0.091 rows=100 loops=1)
         Buffers: shared hit=35
         Subplans Removed: 3
         ->  Index Scan using events_2026_09_timestamp_idx on events_2026_09 events_4  (cost=0.13..8.15 rows=1 width=1112) (actual time=0.004..0.004 rows=0 loops=1)
               Index Cond: ("timestamp" >= (now() - '7 days'::interval))
               Filter: ((org_id = '00000000-0000-4000-8000-0000000f4241'::uuid) AND (project_id = '00000000-0000-4000-8000-0000001e8481'::uuid))
               Buffers: shared hit=2
         ->  Index Scan using events_2026_08_timestamp_idx on events_2026_08 events_3  (cost=0.13..8.15 rows=1 width=1112) (actual time=0.004..0.004 rows=0 loops=1)
               Index Cond: ("timestamp" >= (now() - '7 days'::interval))
               Filter: ((org_id = '00000000-0000-4000-8000-0000000f4241'::uuid) AND (project_id = '00000000-0000-4000-8000-0000001e8481'::uuid))
               Buffers: shared hit=2
         ->  Index Scan using events_2026_07_timestamp_idx on events_2026_07 events_2  (cost=0.13..8.15 rows=1 width=1112) (actual time=0.003..0.003 rows=0 loops=1)
               Index Cond: ("timestamp" >= (now() - '7 days'::interval))
               Filter: ((org_id = '00000000-0000-4000-8000-0000000f4241'::uuid) AND (project_id = '00000000-0000-4000-8000-0000001e8481'::uuid))
               Buffers: shared hit=2
         ->  Index Scan using events_2026_06_timestamp_idx on events_2026_06 events_1  (cost=0.29..2693.05 rows=1501 width=299) (actual time=0.027..0.075 rows=100 loops=1)
               Index Cond: ("timestamp" >= (now() - '7 days'::interval))
               Filter: ((org_id = '00000000-0000-4000-8000-0000000f4241'::uuid) AND (project_id = '00000000-0000-4000-8000-0000001e8481'::uuid))
               Rows Removed by Filter: 95
               Buffers: shared hit=29
 Planning:
   Buffers: shared hit=2441
 Planning Time: 4.871 ms
 Execution Time: 0.146 ms
(26 rows)

```

## Interpretation

This is the normal tenant dashboard raw-event access path for this run. Use this plan to verify whether PostgreSQL chooses the tenant/project/timestamp index or another timestamp-oriented partition index, and how many partition children are touched.
