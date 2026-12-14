/** Read-only prod query helper (via cloud-sql-proxy on 5433).
 *  Usage: node scripts/query-prod.mjs "SELECT ..."
 *  Credentials: DATABASE_URL, else the password secret DB_PASSWORD_SECRET in the project FIREBASE_PROJECT_ID (both from
 *  scripts/lib/site-settings.mjs). */
import { execSync } from 'node:child_process';
import { dbPasswordCommand } from './lib/site-settings.mjs';
import pg from 'pg';

const sql = process.argv[2];
if (!sql || !/^\s*(select|with)\b/i.test(sql)) {
  console.error('Usage: node scripts/query-prod.mjs "SELECT ..." (read-only; WITH allowed)');
  process.exit(1);
}

function connString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const pw = execSync(dbPasswordCommand('query-prod'), { encoding: 'utf8' }).trim();
  return `postgresql://heroic4e_app:${encodeURIComponent(pw)}@127.0.0.1:5433/heroic4e`;
}

const client = new pg.Client({ connectionString: connString() });
await client.connect();
const { rows } = await client.query(sql);
console.log(JSON.stringify(rows, null, 1).slice(0, 6000));
await client.end();
