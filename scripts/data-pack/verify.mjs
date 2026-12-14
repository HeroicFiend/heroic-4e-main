#!/usr/bin/env node
/**
 * Checks a database against a data pack's header: every pack table's row count and hash,
 * recomputed from the database the same way dump.mjs computed them.
 *
 *   node scripts/data-pack/verify.mjs --file <file> [--database-url <url>]
 *
 * Default database: the local development server's `heroic4e`. Reads only.
 * Exit 0 when every table matches; 1 on any difference (each table is named); 2 on bad usage.
 */
import fs from 'node:fs';
import { LOCAL_DATABASE_URL, connect, describeTable, maskUrl, parseArgs, tableDigest } from './db.mjs';
import { readHeader } from './format.mjs';

const USAGE = 'Usage: node scripts/data-pack/verify.mjs --file <file> [--database-url <url>]';

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2), { values: ['file', 'database-url'] });
  } catch (err) {
    console.error(`${err.message}\n${USAGE}`);
    process.exit(2);
  }
  if (!args.file || !fs.existsSync(args.file)) {
    console.error(args.file ? `No such file: ${args.file}` : USAGE);
    process.exit(2);
  }
  const url = args['database-url'] ?? LOCAL_DATABASE_URL;
  const started = Date.now();
  const header = await readHeader(args.file);
  const client = await connect(url);
  console.log(`Verifying ${maskUrl(url)} against the pack made ${header.createdAt} (last migration ${header.lastMigration})`);
  const differences = [];
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const t of header.tables) {
      let live;
      try {
        live = await describeTable(client, t.name);
      } catch {
        differences.push(`${t.name}: missing from the database`);
        continue;
      }
      const want = t.columns.map(c => `${c.name} ${c.type}`).join(', ');
      const have = live.columns.map(c => `${c.name} ${c.type}`).join(', ');
      if (want !== have) {
        differences.push(`${t.name}: columns differ from the pack's`);
        continue;
      }
      // Hash the columns the pack lists, in its order and with its primary key.
      const digest = await tableDigest(client, { ...live, columns: t.columns, primaryKey: t.primaryKey });
      const ok = digest.rows === t.rows && digest.sha256 === t.sha256;
      console.log(`  ${ok ? 'ok  ' : 'DIFF'} ${t.name.padEnd(24)} ${String(digest.rows).padStart(7)} rows${digest.rows !== t.rows ? ` (pack ${t.rows})` : ''}${ok || digest.rows !== t.rows ? '' : ' hash differs'}`);
      if (!ok) differences.push(`${t.name}: ${digest.rows !== t.rows ? `${digest.rows} rows, pack has ${t.rows}` : 'same count, different rows (hash mismatch)'}`);
    }
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
  if (differences.length) {
    console.error(`The database differs from the pack in ${differences.length} table(s):\n  ${differences.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`All ${header.tables.length} tables match the pack (${((Date.now() - started) / 1000).toFixed(1)}s).`);
}

main().catch(err => {
  console.error(`verify failed: ${err.message}`);
  process.exit(1);
});
