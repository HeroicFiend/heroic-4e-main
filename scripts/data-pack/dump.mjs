#!/usr/bin/env node
/**
 * Writes a data pack from a compendium database.
 *
 *   node scripts/data-pack/dump.mjs --out <file> [--database-url <url>]
 *
 * Default database: the local development server (scripts/dev-db.js). Reads only; everything
 * happens in one read-only transaction, so the pack is one consistent snapshot.
 * The pack may not be written inside the repository.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip, gzipSync } from 'node:zlib';
import {
  LOCAL_DATABASE_URL, REPO_ROOT, connect, describeTable, isInside, listForeignKeys, listTables,
  lossyValues, maskUrl, migrationNames, parseArgs, streamRowText,
} from './db.mjs';
import { createTableHasher, headerLine, makeHeader } from './format.mjs';
import { assertScrubbed, scrubSummary, SCRUB_RULES } from './scrub.mjs';
import { PACK_TABLES, assertKnownTables, checkForeignKeys } from './tables.mjs';

const USAGE = 'Usage: node scripts/data-pack/dump.mjs --out <file> [--database-url <url>]';

function writeChunk(stream, data) {
  return stream.write(data) ? Promise.resolve() : new Promise(resolve => stream.once('drain', resolve));
}

function realDir(p) {
  // The folder may not exist yet; resolve the nearest existing parent for the inside-the-repo test.
  let dir = path.resolve(p);
  while (!fs.existsSync(dir)) dir = path.dirname(dir);
  return fs.realpathSync.native(dir);
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2), { values: ['out', 'database-url'] });
  } catch (err) {
    console.error(`${err.message}\n${USAGE}`);
    process.exit(2);
  }
  if (!args.out) {
    console.error(USAGE);
    process.exit(2);
  }
  const out = path.resolve(args.out);
  if (isInside(realDir(path.dirname(out)), fs.realpathSync.native(REPO_ROOT))) {
    console.error(`Refusing to write a pack inside the repository (${out}). Packs are large and must never be committed; write it elsewhere.`);
    process.exit(2);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });

  const url = args['database-url'] ?? LOCAL_DATABASE_URL;
  const started = Date.now();
  const client = await connect(url);
  console.log(`Dumping ${maskUrl(url)} (Postgres ${client.serverVersion})`);

  const rowsTmp = `${out}.rows.partial`;
  const fileTmp = `${out}.partial`;
  let gzip = null;
  let rowsDone = null;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');

    // The safety rule: every table must be on a list before anything is read.
    const found = await listTables(client);
    assertKnownTables(found);
    checkForeignKeys(PACK_TABLES, await listForeignKeys(client));

    const migrations = await migrationNames(client);
    if (!migrations?.length) throw new Error('The database has no _migrations rows; the pack would not know which schema it fits.');

    const tables = [];
    for (const name of PACK_TABLES) {
      const t = await describeTable(client, name);
      if (!t.primaryKey.length) throw new Error(`${name} has no primary key; a pack needs one to order its rows.`);
      if (t.identity.length || t.sequenceDefaults.length) {
        throw new Error(`${name} has identity or sequence columns (${[...t.identity, ...t.sequenceDefaults].join(', ')}); restore does not set sequences yet, so a pack cannot carry it.`);
      }
      const lossy = await lossyValues(client, t);
      if (lossy.length) throw new Error(`Values a pack cannot carry unchanged:\n  ${lossy.join('\n  ')}`);
      tables.push(t);
    }

    // Rows first, into their own gzip member; the header (which needs the counts and hashes)
    // is written in front of them afterwards.
    gzip = createGzip({ level: 9 });
    rowsDone = pipeline(gzip, fs.createWriteStream(rowsTmp));
    for (const t of tables) {
      const t0 = Date.now();
      const hasher = createTableHasher();
      const scrubbed = Object.hasOwn(SCRUB_RULES, t.name);
      await streamRowText(client, t, async line => {
        if (scrubbed) assertScrubbed(t.name, JSON.parse(line));
        hasher.add(line);
        await writeChunk(gzip, `${line}\n`);
      });
      Object.assign(t, hasher.result());
      console.log(`  ${t.name.padEnd(24)} ${String(t.rows).padStart(7)} rows  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    }
    gzip.end();
    await rowsDone;
    await client.query('COMMIT');

    const header = makeHeader({
      createdAt: new Date().toISOString(),
      postgresVersion: client.serverVersion,
      migrations,
      tables,
      scrubbed: scrubSummary(),
    });
    const final = fs.createWriteStream(fileTmp);
    final.write(gzipSync(headerLine(header), { level: 9 }));
    await pipeline(fs.createReadStream(rowsTmp), final);
    fs.renameSync(fileTmp, out);
    fs.rmSync(rowsTmp, { force: true });

    const size = fs.statSync(out).size;
    console.log(`Wrote ${out}`);
    console.log(`  ${tables.length} tables, ${tables.reduce((n, t) => n + t.rows, 0)} rows, ${(size / 1024 / 1024).toFixed(1)} MiB, last migration ${header.lastMigration}, ${((Date.now() - started) / 1000).toFixed(1)}s`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (gzip && !gzip.writableFinished) {
      gzip.destroy();
      await rowsDone?.catch(() => {});
    }
    fs.rmSync(rowsTmp, { force: true });
    fs.rmSync(fileTmp, { force: true });
    throw err;
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error(`dump failed: ${err.message}`);
  process.exit(1);
});
