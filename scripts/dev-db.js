/**
 * Local development database using embedded-postgres.
 *
 * Downloads and runs a real PostgreSQL instance in .pg-data/.
 * No system install needed. Compatible with Cloud SQL behavior.
 *
 * Usage:
 *   node scripts/dev-db.js start    — start Postgres (stays running)
 *   node scripts/dev-db.js stop     — stop Postgres
 *   node scripts/dev-db.js reset    — delete data and restart fresh
 *   node scripts/dev-db.js url      — print connection URL
 */

import EmbeddedPostgres from 'embedded-postgres';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

// LOCAL_DB_DIR and LOCAL_DB_PORT move it (the same names npm run setup and npm run local read).
const DATA_DIR = resolve(process.env.LOCAL_DB_DIR || '.pg-data');
const DB_NAME = 'heroic4e';
const PORT = Number(process.env.LOCAL_DB_PORT) || 5433; // Non-default to avoid conflicts with any system Postgres
const CONNECTION_URL = `postgresql://postgres:postgres@localhost:${PORT}/${DB_NAME}`;

async function start() {
  const pg = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: 'postgres',
    password: 'postgres',
    port: PORT,
    persistent: true,
  });

  console.log(`Starting embedded Postgres on port ${PORT}...`);
  // Skip initialise() when the data dir is already a valid Postgres cluster
  // (PG_VERSION file present). embedded-postgres's initialise() runs initdb
  // unconditionally and fails when the directory is already populated.
  const alreadyInitialized = existsSync(resolve(DATA_DIR, 'PG_VERSION'));
  if (!alreadyInitialized) {
    await pg.initialise();
  } else {
    console.log('(data directory already initialized — skipping initdb)');
  }
  await pg.start();

  // Ensure UTF-8 encoding on the template database so new DBs inherit it.
  // The default on Windows can be WIN1252 which breaks UTF-8 content.
  try {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: `postgresql://postgres:postgres@localhost:${PORT}/postgres` });
    await pool.query("UPDATE pg_database SET encoding = pg_char_to_encoding('UTF8') WHERE datname = 'template1'");
    await pool.end();
  } catch { /* best effort */ }

  // Create database with explicit UTF-8 encoding.
  // Windows embedded Postgres defaults to WIN1252 which breaks Unicode content.
  try {
    const { default: pgLib } = await import('pg');
    const pool = new pgLib.Pool({ connectionString: `postgresql://postgres:postgres@localhost:${PORT}/postgres` });
    await pool.query(`CREATE DATABASE ${DB_NAME} ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'en_US.UTF-8' LC_CTYPE 'en_US.UTF-8'`);
    await pool.end();
    console.log(`Database "${DB_NAME}" created with UTF-8 encoding.`);
  } catch (err) {
    if (!String(err).includes('already exists')) {
      // Try simpler creation if locale isn't available
      try {
        const { default: pgLib } = await import('pg');
        const pool = new pgLib.Pool({ connectionString: `postgresql://postgres:postgres@localhost:${PORT}/postgres` });
        await pool.query(`CREATE DATABASE ${DB_NAME} ENCODING 'UTF8' TEMPLATE template0`);
        await pool.end();
        console.log(`Database "${DB_NAME}" created with UTF-8 encoding (default locale).`);
      } catch (err2) {
        if (!String(err2).includes('already exists')) throw err2;
        console.log(`Database "${DB_NAME}" already exists.`);
      }
    } else {
      console.log(`Database "${DB_NAME}" already exists.`);
    }
  }

  console.log(`\nPostgres is running.`);
  console.log(`Connection URL: ${CONNECTION_URL}`);
  console.log(`\nSet this in your environment:`);
  console.log(`  export DATABASE_URL="${CONNECTION_URL}"`);
  console.log(`  $env:DATABASE_URL="${CONNECTION_URL}"  # PowerShell`);
  console.log(`\nPress Ctrl+C to stop.`);

  // Keep process alive
  process.on('SIGINT', async () => {
    console.log('\nStopping Postgres...');
    await pg.stop();
    console.log('Stopped.');
    process.exit(0);
  });
  process.on('SIGTERM', async () => {
    await pg.stop();
    process.exit(0);
  });

  // Stay alive
  await new Promise(() => {});
}

async function stop() {
  const pg = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: 'postgres',
    password: 'postgres',
    port: PORT,
    persistent: true,
  });
  try {
    await pg.stop();
    console.log('Postgres stopped.');
  } catch {
    console.log('Postgres was not running.');
  }
}

async function reset() {
  await stop();
  if (existsSync(DATA_DIR)) {
    console.log(`Deleting ${DATA_DIR}...`);
    rmSync(DATA_DIR, { recursive: true, force: true });
    console.log('Data directory removed.');
  }
  console.log('Run "node scripts/dev-db.js start" to start fresh.');
}

function url() {
  console.log(CONNECTION_URL);
}

const command = process.argv[2] || 'start';
switch (command) {
  case 'start': start().catch(err => { console.error('Failed:', err); process.exit(1); }); break;
  case 'stop': stop().catch(err => { console.error('Failed:', err); process.exit(1); }); break;
  case 'reset': reset().catch(err => { console.error('Failed:', err); process.exit(1); }); break;
  case 'url': url(); break;
  default:
    console.error(`Unknown command: ${command}`);
    console.error('Usage: node scripts/dev-db.js [start|stop|reset|url]');
    process.exit(1);
}
