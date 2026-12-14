/**
 * The local PostgreSQL for `npm run setup` and `npm run local`: the same embedded server as scripts/dev-db.js (a real
 * PostgreSQL downloaded into node_modules, data in .pg-data/ unless LOCAL_DB_DIR says otherwise), started and stopped
 * from inside the calling script so nothing is left running.
 *
 * When something already answers on the port as this database (the developer's own `npm run db:start`), it is used
 * as it is and never stopped.
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { localDatabaseUrl } from './config.mjs';

const DB_NAME = 'heroic4e';

async function pgPool(port, database) {
  const { default: pg } = await import('pg');
  return new pg.Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/${database}`, max: 1, connectionTimeoutMillis: 4000 });
}

/** True when a PostgreSQL with the development credentials answers on the port. */
export async function databaseAnswers(port) {
  const pool = await pgPool(port, 'postgres');
  try { await pool.query('SELECT 1'); return true; } catch { return false; } finally { await pool.end().catch(() => {}); }
}

/** Create the heroic4e database (UTF-8) when it is missing. */
async function ensureDatabase(port, log) {
  const pool = await pgPool(port, 'postgres');
  try {
    const { rows } = await pool.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB_NAME]);
    if (rows.length) return false;
    try {
      await pool.query(`CREATE DATABASE ${DB_NAME} ENCODING 'UTF8' TEMPLATE template0 LC_COLLATE 'en_US.UTF-8' LC_CTYPE 'en_US.UTF-8'`);
    } catch {
      // The locale is not on every machine (Windows): UTF-8 with the default locale is enough.
      await pool.query(`CREATE DATABASE ${DB_NAME} ENCODING 'UTF8' TEMPLATE template0`);
    }
    log?.(`database "${DB_NAME}" created (UTF-8)`);
    return true;
  } finally {
    await pool.end().catch(() => {});
  }
}

/**
 * Whether the database holds the compendium. Migrations alone add a few entries of their own, so the test is
 * whether there are classes and races to build a character with. { entries, classes, races, loaded, ok }.
 *
 * `ok` is false when the database could not be read (it did not answer, or the query failed); `error` then says
 * why, and the counts mean nothing. A caller that is about to change the database must check `ok`: "could not
 * read" is not "empty".
 */
export async function compendiumStatus(url) {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 8000 });
  try {
    await client.connect();
    const { rows } = await client.query(`SELECT to_regclass('public.entries') IS NOT NULL AS t`);
    if (!rows[0].t) return { entries: 0, classes: 0, races: 0, loaded: false, ok: true };
    const { rows: [r] } = await client.query(`SELECT COUNT(*)::int AS entries,
      COUNT(*) FILTER (WHERE lower(category) = 'class')::int AS classes,
      COUNT(*) FILTER (WHERE lower(category) = 'race')::int AS races FROM entries`);
    return { ...r, loaded: r.classes > 0 && r.races > 0, ok: true };
  } catch (e) {
    return { entries: 0, classes: 0, races: 0, loaded: false, ok: false, error: e?.message ?? String(e) };
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Drop the heroic4e database and make it again, empty. Setup does this only before loading a data pack into a
 * database whose compendium is empty (rows that migrations add, or migrations newer than the pack, would make the
 * restore refuse it); nobody's data lives in it (people's data is in Firestore).
 *
 * It looks for itself first and refuses unless it can see that the compendium is empty: a database it cannot read,
 * or one that holds classes or races, is never dropped, whatever the caller believed.
 */
export async function recreateDatabase(port, log) {
  const status = await compendiumStatus(localDatabaseUrl(port));
  if (!status.ok) throw new Error(`the database on port ${port} could not be read (${status.error}), so it was left as it is`);
  if (status.classes > 0 || status.races > 0) {
    throw new Error(`the database on port ${port} holds a compendium (${status.entries} entries), so it was left as it is`);
  }
  const pool = await pgPool(port, 'postgres');
  try {
    await pool.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  } finally {
    await pool.end().catch(() => {});
  }
  await ensureDatabase(port, log);
}

/**
 * Start the database on `port` with its data in `dir` (made on first use). Returns { url, stop, started }:
 * `started` is false when a database was already running there, and then `stop` does nothing.
 */
export async function startLocalDb({ port, dir, log = console.log, quiet = true }) {
  const dataDir = resolve(dir);
  if (await databaseAnswers(port)) {
    log(`a database already answers on port ${port}: using it as it is (it is left running)`);
    await ensureDatabase(port, log);
    return { url: localDatabaseUrl(port), stop: async () => {}, started: false };
  }
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir, user: 'postgres', password: 'postgres', port, persistent: true,
    // UTF-8 everywhere: a Windows cluster would otherwise default to the system code page, which cannot hold the data.
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: quiet ? () => {} : (m) => log(String(m).trim()),
    onError: quiet ? () => {} : (m) => log(String(m).trim()),
  });
  if (!existsSync(join(dataDir, 'PG_VERSION'))) {
    log(`creating a new database cluster in ${dataDir}`);
    await pg.initialise();
  }
  try {
    await pg.start();
  } catch (e) {
    throw new Error(`PostgreSQL did not start on port ${port} with data in ${dataDir}${e ? `: ${e.message ?? e}` : ''}. `
      + 'Another program may hold the port, or the folder belongs to another PostgreSQL version.');
  }
  await ensureDatabase(port, log);
  let stopped = false;
  return {
    url: localDatabaseUrl(port),
    started: true,
    stop: async () => {
      if (stopped) return;
      stopped = true;
      await pg.stop().catch(() => {});
    },
  };
}
