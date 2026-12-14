/**
 * Server entry point.
 * Loads config, initializes DB pool, starts Fastify.
 *
 * Cloud Run compatibility:
 * - Listens on PORT from env (Cloud Run sets this)
 * - Binds to 0.0.0.0 (required for Cloud Run)
 * - Graceful shutdown on SIGTERM (Cloud Run sends this)
 * - No local filesystem assumptions
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { initPool, closePool } from './db.js';
import { buildApp } from './app.js';
import { site } from './site.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(__dirname, '../../db/migrations');

async function runMigrations(pool: ReturnType<typeof initPool>) {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const { rows } = await client.query('SELECT name FROM _migrations ORDER BY name');
    const applied = new Set(rows.map((r: { name: string }) => r.name));
    const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort();
    let count = 0;
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      console.log(`Migration applied: ${file}`);
      count++;
    }
    if (count === 0) console.log('Migrations: all up to date.');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function main() {
  // The site's address and name (site.ts): throws on Cloud Run or in production when SITE_ORIGIN is missing, so a
  // server that would write links to the wrong address never takes traffic.
  site();
  const config = loadConfig();
  const pool = initPool(config.databaseUrl);

  // Run pending migrations before accepting traffic
  try {
    await runMigrations(pool);
  } catch (err) {
    console.error('Migration failed:', err);
    process.exit(1);
  }

  // Verify DB connection before accepting traffic
  try {
    const client = await pool.connect();
    const { rows } = await client.query('SELECT COUNT(*)::int as count FROM entries');
    client.release();
    console.log(`Database connected. ${rows[0].count} entries available.`);
  } catch (err) {
    console.error('Failed to connect to database:', err);
    process.exit(1);
  }

  const app = await buildApp(config);

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    console.log(`${signal} received. Shutting down...`);
    await app.close();
    await closePool();
    process.exit(0);
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  // Start listening
  await app.listen({ port: config.port, host: config.host });
  console.log(`Heroic 4e API listening on http://${config.host}:${config.port}`);
}

main().catch(err => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
