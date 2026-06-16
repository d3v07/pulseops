#!/usr/bin/env node

import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

type OutputMode = 'jsonl' | 'direct';
type TenantClass = 'hot' | 'medium' | 'quiet';

interface Options {
  tenants: number;
  events: number;
  days: number;
  hotTenantRatio: number;
  lateArrivalRatio: number;
  duplicateRatio: number;
  output: OutputMode;
  apiUrl: string;
  apiKey: string;
  batchSize: number;
  burstRatio: number;
  evidenceFile?: string;
}

interface Tenant {
  tenantId: string;
  orgId: string;
  projectId: string;
  class: TenantClass;
  weight: number;
}

interface GeneratedEvent {
  event_name: string;
  user_id: string;
  session_id: string;
  project_id: string;
  properties: Record<string, unknown>;
  timestamp: string;
}

const EVENT_NAMES = [
  'page_view',
  'button_click',
  'form_submit',
  'signup',
  'login',
  'purchase',
  'subscription_started',
  'report_exported',
];

const PAGES = ['/home', '/pricing', '/docs', '/dashboard', '/settings', '/reports'];
const SEGMENTS = ['free', 'pro', 'team', 'enterprise'];
const REGIONS = ['na', 'eu', 'apac', 'latam'];
const DEVICES = ['web', 'mobile', 'desktop'];
const PRODUCTS = ['core', 'insights', 'automation'];

function usage(): never {
  console.error(`Usage:
  pnpm benchmark:generate -- --tenants 100 --events 100000 --days 30 --hot-tenant-ratio 0.6 --late-arrival-ratio 0.05 --duplicate-ratio 0.01 --output jsonl

Options:
  --tenants <n>              Number of synthetic tenants. Default: 100
  --events <n>               Number of events to generate before duplicates. Default: 10000
  --days <7|30|90|n>         Timestamp spread in days. Default: 30
  --hot-tenant-ratio <0..1>  Share of events assigned to hot tenants. Default: 0.6
  --late-arrival-ratio <0..1> Share of events shifted earlier to simulate late arrivals. Default: 0.05
  --duplicate-ratio <0..1>   Share of generated events duplicated. Default: 0.01
  --output <jsonl|direct>    Print JSONL to stdout or send to ingest API. Default: jsonl
  --batch-size <n>           Direct ingest batch size. Default: 100
  --burst-ratio <0..1>       Share of events concentrated into burst windows. Default: 0.15
  --evidence-file <path>     Optional metadata JSON output path.

Environment for --output direct:
  API_URL=http://localhost:3001
  API_KEY=demo_key_change_this`);
  process.exit(1);
}

function parseNumber(value: string | undefined, name: string): number {
  if (!value) usage();
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`${name} must be a number`);
  }
  return parsed;
}

function parseOptions(argv: string[]): Options {
  const options: Options = {
    tenants: 100,
    events: 10000,
    days: 30,
    hotTenantRatio: 0.6,
    lateArrivalRatio: 0.05,
    duplicateRatio: 0.01,
    output: 'jsonl',
    apiUrl: process.env.API_URL || 'http://localhost:3001',
    apiKey: process.env.API_KEY || 'demo_key_change_this',
    batchSize: 100,
    burstRatio: 0.15,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '--':
        break;
      case '--help':
      case '-h':
        usage();
        break;
      case '--tenants':
        options.tenants = parseNumber(argv[++i], arg);
        break;
      case '--events':
        options.events = parseNumber(argv[++i], arg);
        break;
      case '--days':
        options.days = parseNumber(argv[++i], arg);
        break;
      case '--hot-tenant-ratio':
        options.hotTenantRatio = parseNumber(argv[++i], arg);
        break;
      case '--late-arrival-ratio':
        options.lateArrivalRatio = parseNumber(argv[++i], arg);
        break;
      case '--duplicate-ratio':
        options.duplicateRatio = parseNumber(argv[++i], arg);
        break;
      case '--output': {
        const value = argv[++i] as OutputMode;
        if (value !== 'jsonl' && value !== 'direct') {
          throw new Error('--output must be jsonl or direct');
        }
        options.output = value;
        break;
      }
      case '--batch-size':
        options.batchSize = parseNumber(argv[++i], arg);
        break;
      case '--burst-ratio':
        options.burstRatio = parseNumber(argv[++i], arg);
        break;
      case '--evidence-file':
        options.evidenceFile = argv[++i];
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (options.tenants < 1) throw new Error('--tenants must be at least 1');
  if (options.events < 1) throw new Error('--events must be at least 1');
  if (options.days < 1) throw new Error('--days must be at least 1');
  if (options.batchSize < 1 || options.batchSize > 1000) {
    throw new Error('--batch-size must be between 1 and 1000');
  }
  for (const [name, value] of [
    ['--hot-tenant-ratio', options.hotTenantRatio],
    ['--late-arrival-ratio', options.lateArrivalRatio],
    ['--duplicate-ratio', options.duplicateRatio],
    ['--burst-ratio', options.burstRatio],
  ] as const) {
    if (value < 0 || value > 1) throw new Error(`${name} must be between 0 and 1`);
  }

  return options;
}

function stableUuid(prefix: number, offset: number): string {
  const hex = (prefix * 100000 + offset).toString(16).padStart(12, '0').slice(-12);
  return `00000000-0000-4000-8000-${hex}`;
}

function buildTenants(count: number): Tenant[] {
  const hotCount = Math.max(1, Math.ceil(count * 0.05));
  const mediumCount = Math.max(1, Math.ceil(count * 0.20));

  return Array.from({ length: count }, (_, index) => {
    let tenantClass: TenantClass = 'quiet';
    let weight = 1;
    if (index < hotCount) {
      tenantClass = 'hot';
      weight = 100;
    } else if (index < hotCount + mediumCount) {
      tenantClass = 'medium';
      weight = 15;
    }

    return {
      tenantId: `tenant_${String(index + 1).padStart(3, '0')}`,
      orgId: stableUuid(10, index + 1),
      projectId: stableUuid(20, index + 1),
      class: tenantClass,
      weight,
    };
  });
}

function weightedPick<T extends { weight: number }>(items: T[]): T {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let cursor = Math.random() * total;
  for (const item of items) {
    cursor -= item.weight;
    if (cursor <= 0) return item;
  }
  return items[items.length - 1];
}

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function randomTimestamp(options: Options): { timestamp: string; lateArrival: boolean; burst: boolean } {
  const now = Date.now();
  const windowMs = options.days * 24 * 60 * 60 * 1000;
  let offset = Math.random() * windowMs;
  const burst = Math.random() < options.burstRatio;

  if (burst) {
    const burstWindowMs = Math.min(60 * 60 * 1000, windowMs);
    const burstAnchor = Math.floor(Math.random() * Math.max(1, options.days)) * 24 * 60 * 60 * 1000;
    offset = Math.min(windowMs, burstAnchor + Math.random() * burstWindowMs);
  }

  const lateArrival = Math.random() < options.lateArrivalRatio;
  if (lateArrival) {
    offset = Math.min(windowMs, offset + (1 + Math.random() * 6) * 24 * 60 * 60 * 1000);
  }

  return {
    timestamp: new Date(now - offset).toISOString(),
    lateArrival,
    burst,
  };
}

function generateBaseEvent(tenant: Tenant, options: Options, sequence: number): GeneratedEvent {
  const eventName = pick(EVENT_NAMES);
  const timing = randomTimestamp(options);
  const value = eventName === 'purchase' ? Math.round((20 + Math.random() * 500) * 100) / 100 : 1;

  return {
    event_name: eventName,
    user_id: `${tenant.tenantId}_user_${Math.floor(Math.random() * 5000)}`,
    session_id: randomUUID(),
    project_id: tenant.projectId,
    properties: {
      tenant_id: tenant.tenantId,
      synthetic_org_id: tenant.orgId,
      synthetic_project_id: tenant.projectId,
      tenant_class: tenant.class,
      sequence,
      value,
      page: pick(PAGES),
      segment: pick(SEGMENTS),
      region: pick(REGIONS),
      device: pick(DEVICES),
      product: pick(PRODUCTS),
      late_arrival: timing.lateArrival,
      burst: timing.burst,
      generated_at: new Date().toISOString(),
    },
    timestamp: timing.timestamp,
  };
}

function generateEvents(options: Options): GeneratedEvent[] {
  const tenants = buildTenants(options.tenants);
  const hotTenants = tenants.filter((tenant) => tenant.class === 'hot');
  const nonHotTenants = tenants.filter((tenant) => tenant.class !== 'hot');
  const events: GeneratedEvent[] = [];

  for (let i = 0; i < options.events; i += 1) {
    const tenantPool = Math.random() < options.hotTenantRatio ? hotTenants : nonHotTenants;
    const tenant = weightedPick(tenantPool.length ? tenantPool : tenants);
    events.push(generateBaseEvent(tenant, options, i + 1));
  }

  const duplicateCount = Math.floor(options.events * options.duplicateRatio);
  for (let i = 0; i < duplicateCount; i += 1) {
    const source = pick(events);
    events.push({
      ...source,
      properties: {
        ...source.properties,
        duplicate: true,
        duplicate_source_sequence: source.properties.sequence,
      },
    });
  }

  return events;
}

async function sendDirect(events: GeneratedEvent[], options: Options) {
  let accepted = 0;
  let failed = 0;

  for (let i = 0; i < events.length; i += options.batchSize) {
    const batch = events.slice(i, i + options.batchSize);
    const response = await fetch(`${options.apiUrl}/api/v1/events/batch`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': options.apiKey,
      },
      body: JSON.stringify({ events: batch }),
    });

    if (response.ok) {
      accepted += batch.length;
    } else {
      failed += batch.length;
      console.error(`Batch ${i / options.batchSize + 1} failed: ${response.status} ${response.statusText}`);
    }
  }

  console.error(`Direct ingest complete: ${accepted} accepted, ${failed} failed`);
}

function summarize(events: GeneratedEvent[], options: Options) {
  const tenantCounts = new Map<string, number>();
  const classCounts = new Map<string, number>();
  let lateArrivals = 0;
  let duplicates = 0;
  let bursts = 0;

  for (const event of events) {
    const tenantId = String(event.properties.tenant_id);
    const tenantClass = String(event.properties.tenant_class);
    tenantCounts.set(tenantId, (tenantCounts.get(tenantId) || 0) + 1);
    classCounts.set(tenantClass, (classCounts.get(tenantClass) || 0) + 1);
    if (event.properties.late_arrival) lateArrivals += 1;
    if (event.properties.duplicate) duplicates += 1;
    if (event.properties.burst) bursts += 1;
  }

  const hottestTenant = [...tenantCounts.entries()].sort((a, b) => b[1] - a[1])[0];

  return {
    generated_at: new Date().toISOString(),
    options: {
      tenants: options.tenants,
      events_requested: options.events,
      days: options.days,
      hot_tenant_ratio: options.hotTenantRatio,
      late_arrival_ratio: options.lateArrivalRatio,
      duplicate_ratio: options.duplicateRatio,
      burst_ratio: options.burstRatio,
      output: options.output,
    },
    events_emitted: events.length,
    late_arrivals: lateArrivals,
    duplicates,
    bursts,
    class_counts: Object.fromEntries(classCounts),
    hottest_tenant: hottestTenant ? { tenant_id: hottestTenant[0], events: hottestTenant[1] } : null,
  };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const events = generateEvents(options);
  const summary = summarize(events, options);

  if (options.evidenceFile) {
    writeFileSync(options.evidenceFile, `${JSON.stringify(summary, null, 2)}\n`);
  }

  if (options.output === 'jsonl') {
    for (const event of events) {
      process.stdout.write(`${JSON.stringify(event)}\n`);
    }
    process.stderr.write(`${JSON.stringify(summary, null, 2)}\n`);
    return;
  }

  await sendDirect(events, options);
  process.stderr.write(`${JSON.stringify(summary, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
