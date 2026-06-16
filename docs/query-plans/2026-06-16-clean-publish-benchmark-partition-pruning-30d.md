# Partition Pruning Over Last 30 Days

Captured: 2026-06-16T21:25:50Z
Run ID: 2026-06-16-clean-publish-benchmark
Git commit: 63f9556cefad9548774c0eca17b01e558eda3d87
Command: RUN_ID=2026-06-16-clean-publish-benchmark ./scripts/capture-query-plans.sh
Target org_id: 00000000-0000-4000-8000-0000000f4241
Target project_id: 00000000-0000-4000-8000-0000001e8481

## PostgreSQL Version

```text
16.13
```

## Benchmark Run Counts

```text
events_for_run_id=18365
target_tenant_events_for_run_id=5482
```

## Table Row Counts

```text
events=18376
daily_aggregates=630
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
SELECT COUNT(*) AS events_in_window
FROM events
WHERE org_id = '00000000-0000-4000-8000-0000000f4241'
  AND project_id = '00000000-0000-4000-8000-0000001e8481'
  AND timestamp >= NOW() - INTERVAL '30 days'
  AND timestamp < NOW();
```

## EXPLAIN ANALYZE

```text
                                                                                                            QUERY PLAN
----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
 Aggregate  (cost=104.72..104.73 rows=1 width=8) (actual time=0.675..0.676 rows=1 loops=1)
   Buffers: shared hit=22
   ->  Append  (cost=0.00..100.62 rows=1641 width=0) (actual time=0.018..0.536 rows=5482 loops=1)
         Buffers: shared hit=22
         Subplans Removed: 5
         ->  Seq Scan on events_2026_05 events_1  (cost=0.00..0.00 rows=1 width=0) (actual time=0.001..0.001 rows=0 loops=1)
               Filter: ((org_id = '00000000-0000-4000-8000-0000000f4241'::uuid) AND (project_id = '00000000-0000-4000-8000-0000001e8481'::uuid) AND ("timestamp" < now()) AND ("timestamp" >= (now() - '30 days'::interval)))
         ->  Index Only Scan using events_2026_06_org_id_project_id_timestamp_idx on events_2026_06 events_2  (cost=0.29..92.41 rows=1635 width=0) (actual time=0.016..0.341 rows=5482 loops=1)
               Index Cond: ((org_id = '00000000-0000-4000-8000-0000000f4241'::uuid) AND (project_id = '00000000-0000-4000-8000-0000001e8481'::uuid) AND ("timestamp" >= (now() - '30 days'::interval)) AND ("timestamp" < now()))
               Heap Fetches: 14
               Buffers: shared hit=22
 Planning:
   Buffers: shared hit=2359
 Planning Time: 4.313 ms
 Execution Time: 0.704 ms
(15 rows)

```

## Interpretation

This 30-day query is the broader scan/pruning comparison for the 24-hour plan from the same run. With monthly local partitions, it can touch more than one child partition depending on the date and available benchmark rows.
