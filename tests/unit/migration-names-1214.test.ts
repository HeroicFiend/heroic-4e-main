/**
 * A database records a migration by its file name, and a data pack lists the names its database has recorded. A
 * restore refuses a pack that lists a name the repository lacks. So a name a released database has recorded must
 * stay a file here, whatever happened to its statements.
 *
 * Found when the first pack made from the hosted site's database did not restore: that database had applied
 * `013_order_adept_will_errata.sql` before the file was renamed 017.
 *
 * Run: node --import tsx --test tests/unit/migration-names-1214.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const DIR = new URL('../../packages/db/migrations/', import.meta.url);
const files = readdirSync(DIR).filter(f => f.endsWith('.sql')).sort();
const read = (name: string) => readFileSync(new URL(name, DIR), 'utf8');
const code = (sql: string) => sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n').trim();

test('the early name of migration 017 is still a file, says why, and runs nothing', () => {
  const early = '013_order_adept_will_errata.sql';
  assert.ok(files.includes(early), `${early} must stay: the hosted site's database recorded it`);
  assert.ok(files.includes('017_order_adept_will_errata.sql'));
  const sql = read(early);
  assert.equal(code(sql), 'SELECT 1;');
  assert.match(sql, /017_order_adept_will_errata\.sql/);
  assert.match(sql, /kept for its name only/);
});

test('every migration recorded as applied to production by hand is a file', () => {
  const record = JSON.parse(read('applied-prod.json')) as { applied: Array<{ file: string }> };
  assert.ok(record.applied.length > 0);
  const gone = record.applied.map(a => a.file).filter(f => !files.includes(f));
  assert.deepEqual(gone, [], 'a recorded migration was renamed or removed: restore its file name');
});

test('migration file names keep their shape: a three-digit number, an underscore, a name', () => {
  const odd = files.filter(f => !/^\d{3}_[a-z0-9_]+\.sql$/.test(f));
  assert.deepEqual(odd, []);
});
