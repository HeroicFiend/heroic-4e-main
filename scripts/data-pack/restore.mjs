#!/usr/bin/env node
/**
 * Restores a data pack into a database.
 *
 *   node scripts/data-pack/restore.mjs --file <file> [--database-url <url>] [--force]
 *
 * Default database: the local development server's `heroic4e` (scripts/dev-db.js). The
 * DATABASE_URL environment variable is deliberately not read, so a restore never lands on a
 * database that variable happens to point at.
 *
 * Steps:
 *   1. Read the pack's header.
 *   2. Refuse a database whose compendium or user tables already hold rows, unless --force
 *      (a developer may have local data). User tables are never emptied, even with --force.
 *   3. Apply the migrations up to the pack's last one (packages/db/migrate.js --to), so the
 *      schema is the one the pack was made from.
 *   4. In one transaction: empty the pack tables, load the rows, recompute every table's count
 *      and hash from the database, and compare them with the header. Any difference rolls the
 *      whole load back.
 *
 * How rows are loaded, and why:
 *   - Postgres converts the JSON back to column types (jsonb_populate_recordset), the reverse of
 *     the row_to_json that wrote it, so no type is converted in JavaScript.
 *   - Every stored column is inserted explicitly, so column defaults (new ids, now()) never fire.
 *     Generated columns are not in the pack; Postgres computes them on insert.
 *   - User triggers on the pack tables are switched off for the load (ALTER TABLE ... DISABLE
 *     TRIGGER USER, inside the transaction, so a rollback switches them back). The entries
 *     trigger rewrites search_vector and sets updated_at to now(); left on, it would make the
 *     copy differ from the source. The pack carries both values as they were.
 *   - Foreign keys stay on. Tables load parents first (PACK_TABLES order), so every reference is
 *     checked as it lands.
 *
 * Exit codes: 0 restored; 1 failed (nothing changed by the load); 2 refused (see the message).
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import {
  LOCAL_DATABASE_URL, MIGRATE_SCRIPT, MIGRATIONS_DIR, connect, describeTable, hasRows,
  listForeignKeys, maskUrl, migrationNames, parseArgs, tableDigest, tableExists,
} from './db.mjs';
import { createTableHasher, packLines, readHeader } from './format.mjs';
import { quoteIdent } from './scrub.mjs';
import { NEVER_TABLES, PACK_TABLES, checkForeignKeys } from './tables.mjs';

const USAGE = 'Usage: node scripts/data-pack/restore.mjs --file <file> [--database-url <url>] [--force]';
const BATCH_BYTES = 4 * 1024 * 1024;
const BATCH_ROWS = 2000;

class Refusal extends Error {}

const seconds = t0 => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

/** Checks the pack's migrations against this checkout's migration files. */
function checkMigrationFiles(header) {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort();
  const fileSet = new Set(files);
  const missing = header.migrations.filter(m => !fileSet.has(m));
  if (missing.length) {
    throw new Refusal(
      `The pack was made with migration(s) this checkout does not have: ${missing.join(', ')}.\n` +
      'Update your checkout (git pull) and try again.');
  }
  const inPack = new Set(header.migrations);
  const last = header.lastMigration;
  const between = files.filter(f => f <= last && !inPack.has(f));
  if (between.length) {
    throw new Refusal(
      `This checkout has migration(s) numbered before the pack's last one that the pack's database never ran: ${between.join(', ')}.\n` +
      'Restoring would record them as applied while the data lacks their changes. Use the checkout the pack was made from,\n' +
      `or a pack made after those migrations (this pack ends at ${last}).`);
  }
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2), { values: ['file', 'database-url'], flags: ['force'] });
  } catch (err) {
    throw new Refusal(`${err.message}\n${USAGE}`);
  }
  if (!args.file) throw new Refusal(USAGE);
  if (!fs.existsSync(args.file)) throw new Refusal(`No such file: ${args.file}`);
  const url = args['database-url'] ?? LOCAL_DATABASE_URL;
  const started = Date.now();

  // 1. The header.
  const header = await readHeader(args.file);
  const packNames = header.tables.map(t => t.name);
  const unexpected = packNames.filter(n => !PACK_TABLES.includes(n));
  if (unexpected.length) throw new Refusal(`The pack carries table(s) this checkout does not load: ${unexpected.join(', ')}.`);
  console.log(`Pack: made ${header.createdAt}, ${header.tables.reduce((n, t) => n + t.rows, 0)} rows in ${header.tables.length} tables, last migration ${header.lastMigration}`);
  checkMigrationFiles(header);

  let client;
  try {
    client = await connect(url);
  } catch (err) {
    if (err.code === '3D000') {
      throw new Refusal(`The database in ${maskUrl(url)} does not exist. Create it first (for the local server, npm run db:start creates heroic4e).`);
    }
    throw err;
  }
  console.log(`Target: ${maskUrl(url)} (Postgres ${client.serverVersion})`);

  try {
    // 2. Refuse a database that already holds data, unless told to replace the compendium.
    const before = await migrationNames(client);
    const newer = (before ?? []).filter(m => !header.migrations.includes(m));
    if (newer.length) {
      throw new Refusal(
        `This database has migration(s) the pack does not: ${newer.join(', ')}.\n` +
        "Loading the pack would put back data from before them while they stay recorded as applied. Restore into an empty database, or use a newer pack.");
    }
    const withRows = [];
    for (const name of [...PACK_TABLES, ...NEVER_TABLES]) if (await hasRows(client, name)) withRows.push(name);
    const userRows = withRows.filter(n => NEVER_TABLES.includes(n));
    if (withRows.length && !args.force) {
      throw new Refusal(
        `The database already holds rows in: ${withRows.join(', ')}.\n` +
        'Restore into an empty database, or pass --force to replace the compendium tables. ' +
        'User tables are never emptied, even with --force.');
    }
    // Rows that point at compendium rows would block emptying the compendium; say so before migrating.
    const pointing = new Set((await listForeignKeys(client))
      .filter(fk => PACK_TABLES.includes(fk.references) && !PACK_TABLES.includes(fk.table))
      .map(fk => fk.table));
    const blocking = withRows.filter(n => pointing.has(n));
    if (blocking.length) {
      throw new Refusal(`${blocking.join(', ')} hold(s) rows that point at compendium rows; a restore will not empty them. Empty them yourself first if you mean to, or restore into an empty database.`);
    }
    if (userRows.length) console.log(`Note: user tables with rows are left as they are: ${userRows.join(', ')}.`);

    // 3. The schema the pack was made from.
    let t0 = Date.now();
    const run = spawnSync(process.execPath, [MIGRATE_SCRIPT, '--to', header.lastMigration], {
      env: { ...process.env, DATABASE_URL: url },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (run.status !== 0) {
      process.stdout.write(run.stdout ?? '');
      process.stderr.write(run.stderr ?? '');
      throw new Error(`Migrations up to ${header.lastMigration} did not apply; nothing was loaded.`);
    }
    const doneLine = (run.stdout ?? '').trim().split('\n').filter(l => l.startsWith('Done.')).pop();
    console.log(`Migrations up to ${header.lastMigration}: ${doneLine ?? 'done'} (${seconds(t0)})`);

    const after = await migrationNames(client);
    const notApplied = header.migrations.filter(m => !after?.includes(m));
    if (notApplied.length) throw new Error(`After migrating, the database still lacks: ${notApplied.join(', ')}.`);

    // The pack tables this database has at the pack's migration. A table added to PACK_TABLES by a later
    // migration does not exist yet: that migration creates it, after the restore, and it starts empty.
    const present = [];
    for (const name of PACK_TABLES) if (await tableExists(client, name)) present.push(name);
    const notCarried = present.filter(n => !packNames.includes(n));
    const notHere = packNames.filter(n => !present.includes(n));
    if (notCarried.length || notHere.length) {
      throw new Error(
        'The pack and the database disagree on the compendium tables at this migration.' +
        (notCarried.length ? `\n  in the database, not in the pack: ${notCarried.join(', ')}` : '') +
        (notHere.length ? `\n  in the pack, not in the database: ${notHere.join(', ')}` : ''));
    }

    // The table shapes must match the pack's exactly.
    const targets = [];
    for (const t of header.tables) {
      const live = await describeTable(client, t.name);
      const want = t.columns.map(c => `${c.name} ${c.type}`).join(', ');
      const have = live.columns.map(c => `${c.name} ${c.type}`).join(', ');
      if (want !== have) throw new Error(`${t.name} does not have the columns the pack has.\n  pack:     ${want}\n  database: ${have}`);
      if (live.primaryKey.join(',') !== t.primaryKey.join(',')) throw new Error(`${t.name} has a different primary key from the pack's.`);
      targets.push({ ...live, expected: t });
    }
    const { referencingOutside } = checkForeignKeys(present, await listForeignKeys(client));

    // 4. One transaction: empty, load, check, commit.
    t0 = Date.now();
    await client.query('BEGIN');
    try {
      const allTables = [...present, ...referencingOutside].map(n => `public.${quoteIdent(n)}`).join(', ');
      await client.query(`LOCK TABLE ${allTables} IN ACCESS EXCLUSIVE MODE`);
      for (const name of referencingOutside) {
        if (await hasRows(client, name)) {
          throw new Refusal(`${name} holds rows that point at compendium rows; a restore will not empty it. Empty it yourself first if you mean to.`);
        }
      }
      // The referencing tables are empty (checked above, under lock); TRUNCATE needs them named.
      await client.query(`TRUNCATE ${allTables}`);
      for (const name of present) await client.query(`ALTER TABLE public.${quoteIdent(name)} DISABLE TRIGGER USER`);

      const fileDigests = await loadRows(client, args.file, header, targets);
      for (const name of present) await client.query(`ALTER TABLE public.${quoteIdent(name)} ENABLE TRIGGER USER`);
      console.log(`Loaded ${header.tables.reduce((n, t) => n + t.rows, 0)} rows (${seconds(t0)})`);

      const t1 = Date.now();
      const problems = [];
      for (const t of targets) {
        const file = fileDigests.get(t.name);
        if (file.rows !== t.expected.rows || file.sha256 !== t.expected.sha256) {
          problems.push(`${t.name}: the file's rows do not match its header (file ${file.rows} rows, header ${t.expected.rows}); the file is damaged`);
          continue;
        }
        const db = await tableDigest(client, t);
        if (db.rows !== t.expected.rows) problems.push(`${t.name}: ${db.rows} rows in the database, ${t.expected.rows} in the pack`);
        else if (db.sha256 !== t.expected.sha256) problems.push(`${t.name}: the rows differ from the pack's (hash mismatch)`);
      }
      if (problems.length) throw new Error(`The copy does not match the pack; nothing was kept:\n  ${problems.join('\n  ')}`);
      await client.query('COMMIT');
      console.log(`Counts and hashes match the pack for all ${targets.length} tables (${seconds(t1)})`);
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    }

    t0 = Date.now();
    for (const name of present) await client.query(`ANALYZE public.${quoteIdent(name)}`);
    console.log(`Statistics refreshed (${seconds(t0)})`);
    console.log(`Restored in ${seconds(started)}. The database is at migration ${header.lastMigration}; npm run db:migrate applies any newer migrations.`);
  } finally {
    await client.end();
  }
}

/**
 * Streams the pack's rows into the tables, batch by batch, and hashes the file's lines on the
 * way so a damaged file is caught even where the database would accept it.
 */
async function loadRows(client, file, header, targets) {
  const digests = new Map();
  const byName = new Map(targets.map(t => [t.name, t]));
  const order = header.tables;
  let index = -1;
  let ti = 0;
  let left = 0;
  let hasher = null;
  let batch = [];
  let batchBytes = 0;

  const flush = async () => {
    if (!batch.length) return;
    const t = byName.get(order[ti].name);
    const cols = t.columns.map(c => quoteIdent(c.name)).join(', ');
    const rel = `public.${quoteIdent(t.name)}`;
    await client.query(
      `INSERT INTO ${rel} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${rel}, $1::jsonb)`,
      [`[${batch.join(',')}]`],
    );
    batch = [];
    batchBytes = 0;
  };
  const startTable = i => {
    ti = i;
    left = order[i]?.rows ?? 0;
    hasher = createTableHasher();
  };
  const closeTable = () => digests.set(order[ti].name, hasher.result());

  for await (const line of packLines(file)) {
    if (index === -1) { // line 1: the header, already read
      index = 0;
      startTable(0);
      continue;
    }
    while (left === 0) {
      await flush();
      closeTable();
      if (ti + 1 >= order.length) throw new Error('The pack has more lines than its header lists; the file is damaged.');
      startTable(ti + 1);
    }
    hasher.add(line);
    const text = line.toString('utf8');
    batch.push(text);
    batchBytes += line.length;
    left--;
    if (batch.length >= BATCH_ROWS || batchBytes >= BATCH_BYTES) await flush();
  }
  await flush();
  if (order.length) {
    closeTable();
    while (ti + 1 < order.length) {
      startTable(ti + 1);
      closeTable();
    }
  }
  return digests;
}

main().catch(err => {
  if (err instanceof Refusal) {
    console.error(`restore refused: ${err.message}`);
    process.exit(2);
  }
  console.error(`restore failed: ${err.message}`);
  process.exit(1);
});
