/**
 * Simple migration runner. Applies all SQL files in migrations/ in order.
 * Tracks applied migrations in a _migrations table.
 *
 * Usage: node packages/db/migrate.js [--to <file name>]
 *   --to  apply migrations up to and including that file, then stop
 *         (the data pack restore uses it to match the pack's schema).
 * Env: DATABASE_URL=postgresql://localhost:5432/heroic4e
 */

import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, 'migrations');

const dbUrl = process.env.DATABASE_URL || 'postgresql://localhost:5432/heroic4e';
const client = new pg.Client({ connectionString: dbUrl });

// Find and sort migration files
const allFiles = fs.readdirSync(migrationsDir)
  .filter(f => f.endsWith('.sql'))
  .sort();

// Optional upper bound, checked before connecting so a wrong name applies nothing.
const toIndex = process.argv.findIndex(a => a === '--to' || a.startsWith('--to='));
let stopAt = null;
if (toIndex !== -1) {
  const arg = process.argv[toIndex];
  stopAt = arg.startsWith('--to=') ? arg.slice('--to='.length) : process.argv[toIndex + 1];
  if (!stopAt || !allFiles.includes(stopAt)) {
    console.error(`--to: no migration file named "${stopAt ?? ''}" in ${migrationsDir}. Nothing was applied.`);
    process.exit(1);
  }
}
const files = stopAt ? allFiles.slice(0, allFiles.indexOf(stopAt) + 1) : allFiles;

async function run() {
  await client.connect();
  console.log(`Connected to ${dbUrl.replace(/:[^:@]+@/, ':****@')}`);

  // Ensure migrations tracking table exists
  await client.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  // Get already-applied migrations
  const { rows } = await client.query('SELECT name FROM _migrations ORDER BY name');
  const applied = new Set(rows.map(r => r.name));

  let count = 0;
  for (const file of files) {
    if (applied.has(file)) {
      console.log(`  skip: ${file} (already applied)`);
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
    console.log(`  applying: ${file}`);
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      count++;
    } catch (err) {
      await client.query('ROLLBACK');
      console.error(`  FAILED: ${file}`, err.message);
      process.exit(1);
    }
  }

  console.log(`Done. ${count} migration(s) applied, ${applied.size} already up to date.`);
  if (stopAt) {
    const later = allFiles.length - files.length;
    console.log(`Stopped after ${stopAt} (--to); ${later} later migration file(s) not applied.`);
  }
  await client.end();
}

run().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
