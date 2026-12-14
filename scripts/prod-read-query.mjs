/**
 * Read-only production query through the Cloud SQL proxy — SELECT statements only.
 *
 * Usage:
 *   cloud-sql-proxy <CLOUD_SQL_INSTANCE> --port 5434     (the instance connection name in the site settings)
 *   node scripts/prod-read-query.mjs --port 5434 "SELECT count(*) FROM entries"
 *
 * Credentials: DATABASE_URL if set, else the app password from Secret Manager (gcloud; the secret DB_PASSWORD_SECRET in
 * the project FIREBASE_PROJECT_ID, both from scripts/lib/site-settings.mjs), like prod-apply-migration.mjs. The connection is opened READ ONLY and the statement must start with
 * SELECT or WITH; anything else is refused before it is sent.
 */
import pg from 'pg';
import { execSync } from 'node:child_process';
import { dbPasswordCommand } from './lib/site-settings.mjs';

const args = process.argv.slice(2);
const portIdx = args.indexOf('--port');
const proxyPort = portIdx >= 0 ? args[portIdx + 1] : '5433';
const sql = args.filter((a, i) => !a.startsWith('--') && (portIdx < 0 || i !== portIdx + 1)).join(' ').trim();
if (!/^(select|with)\b/i.test(sql)) { console.error('Refusing: only SELECT/WITH statements.'); process.exit(2); }

function connectionString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const pw = execSync(dbPasswordCommand('prod-read-query'), { encoding: 'utf8' }).trim();
  return `postgresql://heroic4e_app:${encodeURIComponent(pw)}@127.0.0.1:${proxyPort}/heroic4e`;
}

const client = new pg.Client({ connectionString: connectionString() });
await client.connect();
try {
  await client.query('BEGIN READ ONLY');
  const { rows } = await client.query(sql);
  console.log(JSON.stringify(rows, null, 1));
  await client.query('ROLLBACK');
} finally {
  await client.end();
}
