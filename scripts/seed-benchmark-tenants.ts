#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { config } from 'dotenv';
import bcrypt from 'bcryptjs';
import { Pool } from 'pg';

type TenantClass = 'hot' | 'medium' | 'quiet';

interface Options {
  tenants: number;
  hotTenants: number;
  mediumTenants: number;
  manifest: string;
  saltRounds: number;
}

interface BenchmarkTenant {
  tenant_id: string;
  tenant_class: TenantClass;
  org_id: string;
  project_id: string;
  api_key: string;
}

const repoRoot = resolve(__dirname, '..');
config({ path: resolve(repoRoot, '.env') });

function usage(): never {
  console.error(`Usage:
  pnpm benchmark:seed-tenants -- --tenants 100 --hot-tenants 1 --medium-tenants 10 --manifest tmp/benchmark-tenants.json

Options:
  --tenants <n>         Total benchmark tenants to seed. Default: 100
  --hot-tenants <n>     Number of hot tenants. Default: 1
  --medium-tenants <n>  Number of medium tenants. Default: 10
  --manifest <path>     Local manifest for k6 TENANT_KEYS_FILE. Default: tmp/benchmark-tenants.json
  --salt-rounds <n>     bcryptjs cost for local benchmark keys. Default: 4`);
  process.exit(1);
}

function parseNumber(value: string | undefined, name: string): number {
  if (!value) usage();
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
  return parsed;
}

function parseOptions(argv: string[]): Options {
  const options: Options = {
    tenants: 100,
    hotTenants: 1,
    mediumTenants: 10,
    manifest: 'tmp/benchmark-tenants.json',
    saltRounds: 4,
  };

  for (let i = 0; i < argv.length; i += 1) {
    switch (argv[i]) {
      case '--':
        break;
      case '--help':
      case '-h':
        usage();
        break;
      case '--tenants':
        options.tenants = parseNumber(argv[++i], '--tenants');
        break;
      case '--hot-tenants':
        options.hotTenants = parseNumber(argv[++i], '--hot-tenants');
        break;
      case '--medium-tenants':
        options.mediumTenants = parseNumber(argv[++i], '--medium-tenants');
        break;
      case '--manifest':
        options.manifest = argv[++i];
        break;
      case '--salt-rounds':
        options.saltRounds = parseNumber(argv[++i], '--salt-rounds');
        break;
      default:
        throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }

  if (options.tenants < 1) throw new Error('--tenants must be at least 1');
  if (options.hotTenants < 1) throw new Error('--hot-tenants must be at least 1');
  if (options.hotTenants + options.mediumTenants > options.tenants) {
    throw new Error('--hot-tenants + --medium-tenants cannot exceed --tenants');
  }
  if (options.saltRounds < 4) throw new Error('--salt-rounds must be at least 4');

  return options;
}

function stableUuid(prefix: number, offset: number): string {
  const hex = (prefix * 100000 + offset).toString(16).padStart(12, '0').slice(-12);
  return `00000000-0000-4000-8000-${hex}`;
}

function benchmarkTenants(options: Options): BenchmarkTenant[] {
  return Array.from({ length: options.tenants }, (_, index) => {
    let tenantClass: TenantClass = 'quiet';
    if (index < options.hotTenants) {
      tenantClass = 'hot';
    } else if (index < options.hotTenants + options.mediumTenants) {
      tenantClass = 'medium';
    }

    const number = index + 1;
    const tenantId = `tenant_${String(number).padStart(3, '0')}`;

    return {
      tenant_id: tenantId,
      tenant_class: tenantClass,
      org_id: stableUuid(10, number),
      project_id: stableUuid(20, number),
      api_key: `pulseops_benchmark_key_${tenantId}`,
    };
  });
}

async function seedTenant(db: Pool, tenant: BenchmarkTenant, saltRounds: number) {
  const keyHash = await bcrypt.hash(tenant.api_key, saltRounds);
  const fingerprint = createHash('sha256').update(tenant.api_key).digest('hex');
  const number = Number(tenant.tenant_id.slice(-3));
  const apiKeyId = stableUuid(30, number);

  await db.query(
    `INSERT INTO organizations (id, name, created_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (id) DO UPDATE SET
       name = EXCLUDED.name,
       updated_at = NOW()`,
    [tenant.org_id, `Benchmark ${tenant.tenant_class} org ${tenant.tenant_id}`]
  );

  await db.query(
    `INSERT INTO projects (id, org_id, name, created_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (id) DO UPDATE SET
       org_id = EXCLUDED.org_id,
       name = EXCLUDED.name,
       updated_at = NOW()`,
    [tenant.project_id, tenant.org_id, `Benchmark project ${tenant.tenant_id}`]
  );

  await db.query(
    `INSERT INTO api_keys (
       id,
       org_id,
       project_id,
       key_hash,
       key_fingerprint,
       name,
       active,
       created_at,
       last_used_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, TRUE, NOW(), NOW())
     ON CONFLICT (key_fingerprint) DO UPDATE SET
       org_id = EXCLUDED.org_id,
       project_id = EXCLUDED.project_id,
       key_hash = EXCLUDED.key_hash,
       name = EXCLUDED.name,
       active = TRUE,
       last_used_at = NOW()`,
    [
      apiKeyId,
      tenant.org_id,
      tenant.project_id,
      keyHash,
      fingerprint,
      `Benchmark API key ${tenant.tenant_id}`,
    ]
  );
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const tenants = benchmarkTenants(options);
  const db = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgresql://pulseops:dev_password_change_in_production@localhost:5432/pulseops_dev',
  });

  try {
    for (const tenant of tenants) {
      await seedTenant(db, tenant, options.saltRounds);
    }

    const manifestPath = resolve(repoRoot, options.manifest);
    await mkdir(dirname(manifestPath), { recursive: true });
    await writeFile(
      manifestPath,
      `${JSON.stringify({
        generated_at: new Date().toISOString(),
        note: 'Local benchmark credentials only. Do not use for production.',
        tenants,
        counts: {
          total: tenants.length,
          hot: tenants.filter((tenant) => tenant.tenant_class === 'hot').length,
          medium: tenants.filter((tenant) => tenant.tenant_class === 'medium').length,
          quiet: tenants.filter((tenant) => tenant.tenant_class === 'quiet').length,
        },
      }, null, 2)}\n`,
      'utf8'
    );

    console.log(JSON.stringify({
      seeded: tenants.length,
      hot: tenants.filter((tenant) => tenant.tenant_class === 'hot').length,
      medium: tenants.filter((tenant) => tenant.tenant_class === 'medium').length,
      quiet: tenants.filter((tenant) => tenant.tenant_class === 'quiet').length,
      manifest: options.manifest,
    }, null, 2));
  } finally {
    await db.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
