/**
 * Canonical prod DB migration applier — applies ONE migration file against
 * the production Cloud SQL database, in a transaction, with verification.
 *
 * This is the supported way to apply data-patch migrations (011+ style) to
 * prod. Do NOT use packages/db/migrate.js against prod — it bulk-applies every
 * .sql file it doesn't have tracking rows for, and prod predates its
 * _migrations table (001-010 would fail or worse).
 *
 * Usage:
 *   1. Start the Cloud SQL proxy (leave it running):
 *        cloud-sql-proxy <CLOUD_SQL_INSTANCE> --port 5433
 *      (CLOUD_SQL_INSTANCE: the instance connection name in the site settings, scripts/lib/site-settings.mjs)
 *   2. Apply, showing before/after rules for the target entry:
 *        node scripts/prod-apply-migration.mjs packages/db/migrations/017_foo.sql --verify ID_FMP_CLASS_FEATURE_3874
 *
 * Credentials: uses DATABASE_URL if set; otherwise fetches the app password
 * from Secret Manager via gcloud (requires `gcloud auth login` as the project
 * owner) and connects through the local proxy on 127.0.0.1:5433. The secret's
 * name and the project come from the site settings: DB_PASSWORD_SECRET and
 * FIREBASE_PROJECT_ID (without them it stops and says how to set them).
 *
 * Safety properties:
 *   - Single file only, applied inside BEGIN/COMMIT; any error → ROLLBACK.
 *   - Prints per-statement row counts so a silent no-op is visible.
 *   - Migration files themselves must be guarded/idempotent (see 011/017).
 */

import pg from 'pg';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { dbPasswordCommand } from './lib/site-settings.mjs';

const args = process.argv.slice(2);
const sqlPath = args.find(a => !a.startsWith('--'));
const verifyIdx = args.indexOf('--verify');
const verifyId = verifyIdx >= 0 ? args[verifyIdx + 1] : null;
// Local docker postgres often occupies 5433 — run the proxy on another port
// (e.g. cloud-sql-proxy ... --port 5434) and pass --port 5434 here.
const portIdx = args.indexOf('--port');
const proxyPort = portIdx >= 0 ? args[portIdx + 1] : '5433';

if (!sqlPath) {
  console.error('Usage: node scripts/prod-apply-migration.mjs <migration.sql> [--verify <internal_id>]');
  process.exit(1);
}

const sql = readFileSync(sqlPath, 'utf8');

function connectionString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const pw = execSync(dbPasswordCommand('prod-apply-migration'), { encoding: 'utf8' }).trim();
  return `postgresql://heroic4e_app:${encodeURIComponent(pw)}@127.0.0.1:${proxyPort}/heroic4e`;
}

const client = new pg.Client({ connectionString: connectionString() });

const summarize = (rules) => (rules || [])
  .filter(r => r.tag === 'statadd')
  .map(r => `${r.attrs.name}=${r.attrs.value}`)
  .join(', ') || '(no statadds)';

async function showEntry(label) {
  if (!verifyId) return;
  const { rows } = await client.query(
    'SELECT rules FROM raw_elements WHERE internal_id = $1', [verifyId]);
  console.log(`${label} raw_elements[${verifyId}]:`, rows[0] ? summarize(rows[0].rules) : 'NOT FOUND');
  const ent = await client.query(
    'SELECT rules_text FROM entries WHERE internal_id = $1', [verifyId]);
  if (ent.rows[0]) console.log(`${label} entries.rules_text:`, JSON.stringify(ent.rows[0].rules_text));
}

try {
  await client.connect();
  console.log(`Applying ${sqlPath} to prod (via 127.0.0.1:${proxyPort})...`);
  await client.query('BEGIN');
  await showEntry('BEFORE');

  const result = await client.query(sql);
  const results = Array.isArray(result) ? result : [result];
  results.forEach((r, i) => {
    if (r.command) console.log(`  stmt ${i + 1}: ${r.command} → ${r.rowCount} row(s)`);
  });

  await showEntry('AFTER ');
  await client.query('COMMIT');
  console.log('COMMITTED.');

  // 0.8.360: the record the static-data export reads (scripts/export-static-data.js). Applying a migration makes
  // the tracked export stale — `npm run deploy:hosting` refuses to go out until it is exported again, which is what
  // moves the dataVersion and clears the bundles returning browsers have stored.
  try {
    const recordPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'packages', 'db', 'migrations', 'applied-prod.json');
    const record = JSON.parse(readFileSync(recordPath, 'utf8'));
    record.applied.push({
      file: basename(sqlPath),
      appliedAt: new Date().toISOString(),
      rows: results.filter(r => r.command && !/^(BEGIN|COMMIT)$/.test(r.command)).map(r => r.rowCount).join(' / '),
    });
    writeFileSync(recordPath, JSON.stringify(record, null, 2) + '\n');
    console.log(`Recorded in packages/db/migrations/applied-prod.json — commit it, then: npm run export:static-data`);
  } catch (e) {
    console.warn('Applied, but NOT recorded in applied-prod.json — add it by hand:', e.message);
  }
} catch (e) {
  try { await client.query('ROLLBACK'); } catch { /* already closed */ }
  console.error('FAILED — ROLLED BACK:', e.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
