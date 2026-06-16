import { config } from 'dotenv';
import { resolve } from 'node:path';
import { readdir, readFile } from 'node:fs/promises';
import { Pool } from 'pg';

const repoRoot = resolve(__dirname, '../../..');
config({ path: resolve(repoRoot, '.env') });

const db = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgresql://pulseops:dev_password_change_in_production@localhost:5432/pulseops_dev',
});

async function runSqlFile(path: string) {
    const sql = await readFile(path, 'utf8');
    if (!sql.trim()) return;

    console.log(`Applying ${path.replace(repoRoot + '/', '')}`);
    await db.query(sql);
}

async function main() {
    await db.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            filename TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ DEFAULT NOW()
        )
    `);

    await runSqlFile(resolve(repoRoot, 'scripts/init-db.sql'));

    const migrationsDir = resolve(repoRoot, 'migrations');
    const files = (await readdir(migrationsDir))
        .filter((file) => file.endsWith('.sql'))
        .sort();

    for (const file of files) {
        const applied = await db.query(
            'SELECT 1 FROM schema_migrations WHERE filename = $1',
            [file]
        );

        if (applied.rowCount) {
            console.log(`Skipping ${file}; already applied`);
            continue;
        }

        await runSqlFile(resolve(migrationsDir, file));
        await db.query(
            'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING',
            [file]
        );
    }
}

main()
    .catch((error) => {
        console.error(error);
        process.exitCode = 1;
    })
    .finally(async () => {
        await db.end();
    });
