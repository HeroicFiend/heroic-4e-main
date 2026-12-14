#!/usr/bin/env node
/**
 * Round trip of the data pack tools against the local development server (scripts/dev-db.js).
 *
 *   node scripts/check-data-pack.mjs [--keep]
 *
 * 1. Dumps the local `heroic4e` database to a pack in a temporary folder outside the repository.
 * 2. Restores it into a fresh scratch database, then verifies the copy against the pack.
 * 3. Restoring again without --force must be refused.
 * 4. Compares every pack table between source and copy, with counts and hashes computed from
 *    both databases directly; checks that no user table in the copy holds a row.
 * 5. A pack whose header disagrees with its rows must be rolled back, leaving the copy as it was.
 * 6. An empty database must take every migration; `migrate.js --to` with an unknown name must
 *    apply nothing.
 * 7. A pack made before a later pack table existed (site_content, migration 106) must restore into
 *    this checkout, and the migrations must then add that table, holding what the migrations alone
 *    give an empty database. The table's rows are not in a migration (107 is a stub): the current
 *    pack, restored over that database with --force, must bring them.
 * Scratch databases are named h4e_pack_* and are dropped at the end. The source database is
 * only read. --source <name> reads another local database instead of heroic4e (it must have
 * every migration this checkout has, or the dump stops and says so).
 *
 * When the local server is not reachable or holds no compendium, this says so loudly and exits
 * 0 with "skipped", so it never blocks anyone who has no local database.
 * --keep leaves the temporary folder (with the pack) in place.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { createGzip } from 'node:zlib';
import pg from 'pg';
import {
  MIGRATE_SCRIPT, MIGRATIONS_DIR, REPO_ROOT, connect, describeTable, hasRows, isInside, tableDigest,
} from './data-pack/db.mjs';
import { headerLine, packLines, readHeader } from './data-pack/format.mjs';
import { SCRUB_RULES } from './data-pack/scrub.mjs';
import { INTERNAL_TABLES, NEVER_TABLES, PACK_TABLES } from './data-pack/tables.mjs';

const SERVER = 'postgresql://postgres:postgres@localhost:5433';
const sourceAt = process.argv.indexOf('--source');
const SOURCE_DB = sourceAt === -1 ? 'heroic4e' : process.argv[sourceAt + 1];
if (!/^[a-z0-9_]+$/.test(SOURCE_DB ?? '')) throw new Error(`--source needs a database name (letters, digits, _): ${SOURCE_DB}`);
const urlFor = db => `${SERVER}/${db}`;
const KEEP = process.argv.includes('--keep');
const tag = `${process.pid}`;
const COPY_DB = `h4e_pack_copy_${tag}`;
const EMPTY_DB = `h4e_pack_empty_${tag}`;
const OLDER_DB = `h4e_pack_older_${tag}`;
// The pack table added after the first packs were made, and the migration that creates it (step 7).
const LATE_TABLE = 'site_content';
const LATE_MIGRATION = '106_site_content.sql';

const timings = [];
let failures = 0;

function report(ok, label, detail = '') {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
}

async function timed(label, fn) {
  const t0 = Date.now();
  try {
    return await fn();
  } finally {
    timings.push([label, (Date.now() - t0) / 1000]);
  }
}

function runNode(script, args, env = {}) {
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`.trimEnd();
  return { status: r.status, output };
}

function indent(text, max = 40) {
  const lines = text.split('\n');
  const shown = lines.length > max ? [...lines.slice(0, 5), `... (${lines.length - 10} lines)`, ...lines.slice(-5)] : lines;
  return shown.map(l => `       ${l}`).join('\n');
}

function skip(reason) {
  console.log('');
  console.log('==================================================================');
  console.log(`DATA PACK CHECK SKIPPED: ${reason}`);
  console.log('Start the local database (npm run db:start) and load it, then run this again.');
  console.log('==================================================================');
  console.log('skipped');
  process.exit(0);
}

async function admin(sql) {
  const c = new pg.Client({ connectionString: urlFor('postgres') });
  await c.connect();
  try {
    return await c.query(sql);
  } finally {
    await c.end();
  }
}

async function createScratch(name) {
  if (!/^h4e_pack_[a-z0-9_]+$/.test(name)) throw new Error(`refusing a scratch name that does not start with h4e_pack_: ${name}`);
  await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin(`CREATE DATABASE ${name} ENCODING 'UTF8' TEMPLATE template0`);
}

async function dropScratch(name) {
  if (!/^h4e_pack_[a-z0-9_]+$/.test(name)) return;
  await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(err => report(false, `drop ${name}`, err.message));
}

/** Count and hash of every pack table in one database, read in one snapshot. */
async function digests(url, { scrub }) {
  const client = await connect(url);
  const out = new Map();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const name of PACK_TABLES) out.set(name, await tableDigest(client, await describeTable(client, name), { scrub }));
    await client.query('COMMIT');
  } finally {
    await client.end();
  }
  return out;
}

/** A copy of the pack whose header claims a different hash for one table. */
async function writeTamperedPack(from, to, table) {
  const header = await readHeader(from);
  const entry = header.tables.find(t => t.name === table);
  entry.sha256 = entry.sha256.replace(/^./, c => (c === '0' ? '1' : '0'));
  async function* lines() {
    let first = true;
    for await (const line of packLines(from)) {
      if (first) {
        first = false;
        yield headerLine(header);
      } else {
        yield Buffer.concat([line, Buffer.from('\n')]);
      }
    }
  }
  await pipeline(Readable.from(lines()), createGzip({ level: 1 }), fs.createWriteStream(to));
}

/**
 * A copy of the pack as an older checkout would have made it: without `table` (the last table in the
 * load order, so its rows are the file's last lines) and without the migrations from `firstMigration` on.
 */
async function writeOlderPack(from, to, table, firstMigration) {
  const header = await readHeader(from);
  if (header.tables[header.tables.length - 1]?.name !== table) throw new Error(`${table} is not the pack's last table`);
  const dropRows = header.tables[header.tables.length - 1].rows;
  const keepRows = header.tables.reduce((n, t) => n + t.rows, 0) - dropRows;
  const older = {
    ...header,
    tables: header.tables.slice(0, -1),
    migrations: header.migrations.filter(m => m < firstMigration),
  };
  older.lastMigration = older.migrations[older.migrations.length - 1];
  async function* lines() {
    let n = -1;
    for await (const line of packLines(from)) {
      n++;
      if (n === 0) yield headerLine(older);
      else if (n <= keepRows) yield Buffer.concat([line, Buffer.from('\n')]);
    }
  }
  await pipeline(Readable.from(lines()), createGzip({ level: 1 }), fs.createWriteStream(to));
  return { dropRows };
}

async function main() {
  // Is there a local server with a compendium?
  try {
    const r = await admin(`SELECT 1 FROM pg_database WHERE datname = '${SOURCE_DB}'`);
    if (!r.rows.length) skip(`the local server has no ${SOURCE_DB} database`);
  } catch (err) {
    skip(`the local server at localhost:5433 is not reachable (${err.code ?? err.message})`);
  }
  {
    const c = new pg.Client({ connectionString: urlFor(SOURCE_DB) });
    await c.connect();
    const r = await c.query(`SELECT to_regclass('public.entries') IS NOT NULL AS ok`);
    const n = r.rows[0].ok ? (await c.query('SELECT count(*)::int AS n FROM public.entries')).rows[0].n : 0;
    await c.end();
    if (!n) skip(`the local ${SOURCE_DB} database holds no compendium rows`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'h4e-data-pack-'));
  if (isInside(fs.realpathSync.native(tmp), fs.realpathSync.native(REPO_ROOT))) throw new Error(`the temporary folder ${tmp} is inside the repository`);
  const pack = path.join(tmp, 'heroic4e-data-pack.jsonl.gz');
  console.log(`Temporary folder: ${tmp}`);

  try {
    // 1. Dump.
    const dump = await timed('dump', () => runNode('scripts/data-pack/dump.mjs', ['--out', pack, '--database-url', urlFor(SOURCE_DB)]));
    console.log(indent(dump.output));
    report(dump.status === 0 && fs.existsSync(pack), 'dump wrote a pack');
    if (dump.status !== 0) return;
    const size = fs.statSync(pack).size;
    console.log(`     pack size: ${size} bytes (${(size / 1024 / 1024).toFixed(1)} MiB)`);
    const header = await readHeader(pack);
    report(header.tables.map(t => t.name).join() === PACK_TABLES.join(), 'the pack carries exactly the pack tables, in load order');
    const lateRows = header.tables.find(t => t.name === LATE_TABLE)?.rows ?? 0;
    report(lateRows > 0, `the pack carries the ${LATE_TABLE} rows`, `${lateRows} rows`);

    // 2. Restore into a fresh database, then verify.
    await createScratch(COPY_DB);
    const restore = await timed('restore', () => runNode('scripts/data-pack/restore.mjs', ['--file', pack, '--database-url', urlFor(COPY_DB)]));
    console.log(indent(restore.output));
    report(restore.status === 0, 'restore into an empty database');
    if (restore.status !== 0) return;
    const verify = await timed('verify', () => runNode('scripts/data-pack/verify.mjs', ['--file', pack, '--database-url', urlFor(COPY_DB)]));
    console.log(indent(verify.output));
    report(verify.status === 0, 'verify: the copy matches the pack');

    // 3. A second restore without --force is refused.
    const again = await timed('restore refusal', () => runNode('scripts/data-pack/restore.mjs', ['--file', pack, '--database-url', urlFor(COPY_DB)]));
    report(again.status === 2 && /already holds rows/.test(again.output), 'a restore into a database with rows is refused without --force', `exit ${again.status}`);

    // 4. Source and copy, compared directly.
    await timed('compare source and copy', async () => {
      const [srcScrubbed, copyScrubbed, srcRaw, copyRaw] = [
        await digests(urlFor(SOURCE_DB), { scrub: true }),
        await digests(urlFor(COPY_DB), { scrub: true }),
        await digests(urlFor(SOURCE_DB), { scrub: false }),
        await digests(urlFor(COPY_DB), { scrub: false }),
      ];
      for (const name of PACK_TABLES) {
        const s = srcScrubbed.get(name);
        const c = copyScrubbed.get(name);
        const p = header.tables.find(t => t.name === name);
        report(s.rows === c.rows && s.sha256 === c.sha256 && c.sha256 === p.sha256,
          `${name}: source and copy agree`, `${c.rows} rows, ${c.sha256.slice(0, 16)}`);
        if (Object.hasOwn(SCRUB_RULES, name)) {
          // The copy holds the neutral values themselves, and the source's own values differ from them.
          report(copyRaw.get(name).sha256 === p.sha256, `${name}: the copy holds the scrubbed values as stored data`);
          report(srcRaw.get(name).sha256 !== p.sha256 || srcRaw.get(name).rows === 0, `${name}: the source's own values did not reach the pack`);
        } else {
          report(srcRaw.get(name).sha256 === copyRaw.get(name).sha256, `${name}: unscrubbed hashes agree too`);
        }
      }
    });

    // No user table and no internal log in the copy holds a row.
    {
      const c = await connect(urlFor(COPY_DB));
      const withRows = [];
      for (const name of [...NEVER_TABLES, ...INTERNAL_TABLES.filter(n => n !== '_migrations')]) if (await hasRows(c, name)) withRows.push(name);
      await c.end();
      report(withRows.length === 0, 'no user table (and no import log) in the copy holds a row', withRows.join(', '));
    }

    // 5. A pack whose header disagrees with its rows is rolled back.
    await timed('rollback on mismatch', async () => {
      const bad = path.join(tmp, 'tampered.jsonl.gz');
      await writeTamperedPack(pack, bad, 'curation_patches');
      const r = runNode('scripts/data-pack/restore.mjs', ['--file', bad, '--database-url', urlFor(COPY_DB), '--force']);
      report(r.status === 1 && /curation_patches/.test(r.output) && /nothing was kept/.test(r.output),
        'a pack whose hash disagrees is refused and named', `exit ${r.status}`);
      const v = runNode('scripts/data-pack/verify.mjs', ['--file', pack, '--database-url', urlFor(COPY_DB)]);
      report(v.status === 0, 'after the rollback the copy still matches the good pack');
    });

    // 6. An empty database takes every migration.
    await timed('empty database: all migrations', async () => {
      await createScratch(EMPTY_DB);
      const wrong = runNode(MIGRATE_SCRIPT, ['--to', 'no_such_migration.sql'], { DATABASE_URL: urlFor(EMPTY_DB) });
      const c = await connect(urlFor(EMPTY_DB));
      const tableCount = (await c.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = 'public'`)).rows[0].n;
      await c.end();
      report(wrong.status === 1 && tableCount === 0, 'migrate.js --to with an unknown name applies nothing', `exit ${wrong.status}, ${tableCount} tables`);

      const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql'));
      const all = runNode(MIGRATE_SCRIPT, [], { DATABASE_URL: urlFor(EMPTY_DB) });
      const done = all.output.split('\n').filter(l => /^Done\.|FAILED/.test(l.trim())).join(' / ');
      const c2 = await connect(urlFor(EMPTY_DB));
      const applied = (await c2.query('SELECT count(*)::int AS n FROM _migrations')).rows[0].n;
      await c2.end();
      report(all.status === 0 && !/FAILED/.test(all.output) && applied === files.length,
        'an empty database takes every migration', `${applied}/${files.length} applied; ${done}`);
    });

    // 7. A pack from before the late table restores here; the migrations then add the table. The table's rows are
    //    in no migration (107 is a stub), so it holds what step 6's database got from the migrations alone; the
    //    current pack, restored over it with --force, brings the rows.
    await timed('older pack, newer checkout', async () => {
      const old = path.join(tmp, 'older.jsonl.gz');
      const { dropRows } = await writeOlderPack(pack, old, LATE_TABLE, LATE_MIGRATION);
      await createScratch(OLDER_DB);
      const r = runNode('scripts/data-pack/restore.mjs', ['--file', old, '--database-url', urlFor(OLDER_DB)]);
      report(r.status === 0, `a pack made before ${LATE_TABLE} restores into this checkout`, `exit ${r.status}`);
      if (r.status !== 0) { console.log(indent(r.output)); return; }
      const v = runNode('scripts/data-pack/verify.mjs', ['--file', old, '--database-url', urlFor(OLDER_DB)]);
      report(v.status === 0, 'verify: the copy matches the older pack');
      const m = runNode(MIGRATE_SCRIPT, [], { DATABASE_URL: urlFor(OLDER_DB) });
      // -1: the table is not there.
      const lateCount = async (db) => {
        const c = await connect(urlFor(db));
        try {
          const there = (await c.query(`SELECT to_regclass('public.${LATE_TABLE}') IS NOT NULL AS ok`)).rows[0].ok;
          return there ? (await c.query(`SELECT count(*)::int AS n FROM public.${LATE_TABLE}`)).rows[0].n : -1;
        } finally {
          await c.end();
        }
      };
      const n = await lateCount(OLDER_DB);
      const fromMigrationsAlone = await lateCount(EMPTY_DB);
      report(m.status === 0 && n >= 0 && n === fromMigrationsAlone,
        `the migrations then add ${LATE_TABLE}, holding what the migrations alone give`,
        `exit ${m.status}, ${n} rows (an empty database after every migration: ${fromMigrationsAlone}; the pack had ${dropRows})`);
      const f = runNode('scripts/data-pack/restore.mjs', ['--file', pack, '--database-url', urlFor(OLDER_DB), '--force']);
      const fv = runNode('scripts/data-pack/verify.mjs', ['--file', pack, '--database-url', urlFor(OLDER_DB)]);
      const after = await lateCount(OLDER_DB);
      report(f.status === 0 && fv.status === 0 && after === dropRows,
        `the current pack, restored over it with --force, brings the ${LATE_TABLE} rows`,
        `restore exit ${f.status}, verify exit ${fv.status}, ${after} rows`);
      if (f.status !== 0) console.log(indent(f.output));
    });
  } finally {
    await dropScratch(COPY_DB);
    await dropScratch(EMPTY_DB);
    await dropScratch(OLDER_DB);
    const left = await admin(`SELECT datname FROM pg_database WHERE datname IN ('${COPY_DB}', '${EMPTY_DB}', '${OLDER_DB}')`);
    report(left.rows.length === 0, 'scratch databases dropped');
    if (KEEP) console.log(`Kept ${tmp}`);
    else fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main()
  .catch(err => {
    report(false, 'check stopped', err.message);
  })
  .finally(() => {
    console.log('');
    console.log('Timings:');
    for (const [label, s] of timings) console.log(`  ${label.padEnd(32)} ${s.toFixed(1)}s`);
    console.log(failures ? `data pack check: FAIL (${failures})` : 'data pack check: PASS');
    process.exitCode = failures ? 1 : 0;
  });
