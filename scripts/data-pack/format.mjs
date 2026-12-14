/**
 * The pack file: one gzip file of JSON lines.
 *
 *   line 1        the header (see makeHeader)
 *   then          one line per row, table by table in the header's order, each table's rows
 *                 in primary-key order; the header says how many lines each table has
 *
 * A row line is exactly the text Postgres gave for the row (row_to_json). A table's hash is
 * SHA-256 over its row lines, each followed by one newline, as UTF-8 bytes: the same bytes the
 * file holds, and the same bytes verify.mjs gets back from a database.
 *
 * The file is written as two gzip members (the header, then the rows) so the header can be
 * written after the rows are counted and hashed. Every gzip reader joins the members.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';

export const PACK_FORMAT = 'heroic4e-data-pack';
export const PACK_FORMAT_VERSION = 1;
export const HASH_DESCRIPTION =
  'sha256 over each row line (UTF-8) followed by one newline, rows in primary-key order';

export const NOTICE =
  'The game data in a pack is not written by this project and is not licensed by it. ' +
  'It is offered for convenience and is taken down if its owner asks. ' +
  'To ask, open an issue in the repository that published this pack, ' +
  "or send a private message to a moderator on that project's Discord server.";

/** Hashes row lines the one way both sides use. */
export function createTableHasher() {
  const hash = createHash('sha256');
  let rows = 0;
  const newline = Buffer.from('\n');
  return {
    /** @param {Buffer|string} line one row line, without its newline */
    add(line) {
      hash.update(typeof line === 'string' ? Buffer.from(line, 'utf8') : line);
      hash.update(newline);
      rows++;
    },
    result() {
      return { rows, sha256: hash.digest('hex') };
    },
  };
}

/**
 * @param {{ createdAt: string, postgresVersion: string, migrations: string[],
 *   tables: { name: string, columns: {name: string, type: string}[], primaryKey: string[], rows: number, sha256: string }[],
 *   scrubbed: object[] }} parts
 */
export function makeHeader(parts) {
  const migrations = [...parts.migrations];
  return {
    format: PACK_FORMAT,
    formatVersion: PACK_FORMAT_VERSION,
    createdAt: parts.createdAt,
    postgresVersion: parts.postgresVersion,
    migrations,
    lastMigration: migrations.length ? migrations[migrations.length - 1] : null,
    hash: HASH_DESCRIPTION,
    tables: parts.tables.map(t => ({
      name: t.name,
      columns: t.columns.map(c => ({ name: c.name, type: c.type })),
      primaryKey: [...t.primaryKey],
      rows: t.rows,
      sha256: t.sha256,
    })),
    scrubbed: parts.scrubbed,
    notice: NOTICE,
  };
}

/** Parses and checks line 1 of a pack. Throws with a plain message when it is not a pack this code reads. */
export function parseHeader(text) {
  let header;
  try {
    header = JSON.parse(text);
  } catch {
    throw new Error('The first line of the file is not JSON: this is not a data pack.');
  }
  if (header?.format !== PACK_FORMAT) throw new Error('This file is not a data pack (its first line has no pack format).');
  if (header.formatVersion !== PACK_FORMAT_VERSION) {
    throw new Error(`This pack has format version ${header.formatVersion}; this code reads version ${PACK_FORMAT_VERSION}.`);
  }
  if (!Array.isArray(header.migrations) || !Array.isArray(header.tables)) throw new Error('The pack header is incomplete.');
  if (header.migrations.length && header.lastMigration !== header.migrations[header.migrations.length - 1]) {
    throw new Error('The pack header is inconsistent: lastMigration is not the last of its migrations.');
  }
  for (const t of header.tables) {
    if (typeof t.name !== 'string' || !Array.isArray(t.columns) || !Number.isInteger(t.rows) || t.rows < 0 || !/^[0-9a-f]{64}$/.test(t.sha256)) {
      throw new Error(`The pack header's entry for ${t?.name ?? 'a table'} is incomplete.`);
    }
  }
  return header;
}

/**
 * Splits a stream of Buffers into lines (Buffers, without the newline). A newline byte never
 * occurs inside a UTF-8 character, so splitting the bytes is safe. A final line without a
 * newline is still returned.
 * @param {AsyncIterable<Buffer>} chunks
 */
export async function* splitLines(chunks) {
  let rest = null;
  for await (const chunk of chunks) {
    let buf = rest ? Buffer.concat([rest, chunk]) : chunk;
    let start = 0;
    let nl;
    while ((nl = buf.indexOf(0x0a, start)) !== -1) {
      yield buf.subarray(start, nl);
      start = nl + 1;
    }
    rest = start < buf.length ? Buffer.from(buf.subarray(start)) : null;
  }
  if (rest && rest.length) yield rest;
}

/** The lines of a pack file, decompressed. The consumer's pace sets the reading pace. */
export function packLines(file) {
  return splitLines(createReadStream(file).pipe(createGunzip()));
}

/** Reads only line 1 of a pack. */
export async function readHeader(file) {
  const source = createReadStream(file);
  const gunzip = source.pipe(createGunzip());
  try {
    for await (const line of splitLines(gunzip)) return parseHeader(line.toString('utf8'));
    throw new Error('The pack file is empty.');
  } finally {
    gunzip.destroy();
    source.destroy();
  }
}

/** One header line as written to the file. */
export function headerLine(header) {
  return `${JSON.stringify(header)}\n`;
}
