// The data pack file (scripts/data-pack/format.mjs): the header, the line splitting, the hash,
// and a file written as two gzip members.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  NOTICE,
  PACK_FORMAT,
  PACK_FORMAT_VERSION,
  createTableHasher,
  headerLine,
  makeHeader,
  packLines,
  parseHeader,
  readHeader,
  splitLines,
} from '../../scripts/data-pack/format.mjs';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

async function collect(chunks: Buffer[]) {
  async function* source() {
    for (const c of chunks) yield c;
  }
  const out: string[] = [];
  for await (const line of splitLines(source())) out.push(line.toString('utf8'));
  return out;
}

function sampleHeader(rows = { a: 2, b: 0 }) {
  return makeHeader({
    createdAt: '2026-01-01T00:00:00.000Z',
    postgresVersion: '18.3',
    migrations: ['001_core_schema.sql', '002_more.sql'],
    tables: [
      { name: 'a', columns: [{ name: 'id', type: 'uuid' }], primaryKey: ['id'], rows: rows.a, sha256: sha('{"id":1}\n{"id":2}\n') },
      { name: 'b', columns: [{ name: 'id', type: 'text' }], primaryKey: ['id'], rows: rows.b, sha256: sha('') },
    ],
    scrubbed: [],
  });
}

test('the hash is SHA-256 over each line followed by one newline', () => {
  const h = createTableHasher();
  assert.deepEqual(h.result(), { rows: 0, sha256: sha('') });
  const h2 = createTableHasher();
  h2.add('{"a":1}');
  h2.add(Buffer.from('{"b":"é"}', 'utf8'));
  assert.deepEqual(h2.result(), { rows: 2, sha256: sha('{"a":1}\n{"b":"é"}\n') });
});

test('a string line and the same line as bytes hash alike', () => {
  const a = createTableHasher();
  a.add('{"name":"Æther — “quoted”"}');
  const b = createTableHasher();
  b.add(Buffer.from('{"name":"Æther — “quoted”"}', 'utf8'));
  assert.equal(a.result().sha256, b.result().sha256);
});

test('lines split across chunks, even inside a multi-byte character, come out whole', async () => {
  const text = Buffer.from('{"a":"é"}\n{"b":"日本"}\n\n{"c":3}', 'utf8');
  const chunks: Buffer[] = [];
  for (let i = 0; i < text.length; i += 3) chunks.push(text.subarray(i, i + 3));
  assert.deepEqual(await collect(chunks), ['{"a":"é"}', '{"b":"日本"}', '', '{"c":3}']);
  assert.deepEqual(await collect([Buffer.from('x\n')]), ['x']);
  assert.deepEqual(await collect([]), []);
});

test('the header carries the format, the migrations, the tables and the notice', () => {
  const h = sampleHeader();
  assert.equal(h.format, PACK_FORMAT);
  assert.equal(h.formatVersion, PACK_FORMAT_VERSION);
  assert.equal(h.lastMigration, '002_more.sql');
  assert.equal(h.tables.length, 2);
  assert.equal(h.notice, NOTICE);
  assert.match(NOTICE, /not licensed by it/);
  // It says how to ask for a removal, and names no address and no person.
  assert.match(NOTICE, /open an issue in the repository that published this pack/);
  assert.doesNotMatch(NOTICE, /[[\]@]|not set yet|https?:/);
  const line = headerLine(h);
  assert.ok(line.endsWith('\n'));
  assert.equal(line.indexOf('\n'), line.length - 1, 'the header is one line');
  assert.deepEqual(parseHeader(line.trim()), h);
});

test('a file that is not a pack, or a newer format, is refused plainly', () => {
  assert.throws(() => parseHeader('not json'), /not a data pack/);
  assert.throws(() => parseHeader('{"format":"something-else"}'), /not a data pack/);
  assert.throws(() => parseHeader(JSON.stringify({ ...sampleHeader(), formatVersion: 99 })), /format version 99/);
  const bad = sampleHeader();
  bad.tables[0].sha256 = 'abc';
  assert.throws(() => parseHeader(JSON.stringify(bad)), /entry for a is incomplete/);
  assert.throws(() => parseHeader(JSON.stringify({ ...sampleHeader(), lastMigration: '001_core_schema.sql' })), /inconsistent/);
});

test('a pack written as two gzip members reads back as one stream of lines', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'data-pack-test-'));
  try {
    const file = join(dir, 'pack.jsonl.gz');
    const header = sampleHeader();
    writeFileSync(file, Buffer.concat([gzipSync(headerLine(header)), gzipSync('{"id":1}\n{"id":2}\n')]));
    assert.deepEqual(await readHeader(file), header);
    const lines: string[] = [];
    for await (const line of packLines(file)) lines.push(line.toString('utf8'));
    assert.equal(lines.length, 3);
    assert.deepEqual(lines.slice(1), ['{"id":1}', '{"id":2}']);
    const h = createTableHasher();
    for (const l of lines.slice(1)) h.add(l);
    assert.equal(h.result().sha256, header.tables[0].sha256);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an empty file is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'data-pack-test-'));
  try {
    const file = join(dir, 'empty.jsonl.gz');
    writeFileSync(file, gzipSync(''));
    await assert.rejects(() => readHeader(file), /empty/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
