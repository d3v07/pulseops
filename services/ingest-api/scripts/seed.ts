import { config } from 'dotenv';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';

const repoRoot = resolve(__dirname, '../../..');
config({ path: resolve(repoRoot, '.env') });

const db = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgresql://pulseops:dev_password_change_in_production@localhost:5432/pulseops_dev',
});

async function main() {
    const sql = await readFile(resolve(repoRoot, 'scripts/seed-demo-data.sql'), 'utf8');
    await db.query(sql);
    console.log('Seed data inserted successfully');
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await db.end();
    });
