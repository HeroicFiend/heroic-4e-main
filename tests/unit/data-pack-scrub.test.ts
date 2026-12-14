// The data pack's row text and scrubbing (scripts/data-pack/scrub.mjs): scrubbed columns are
// selected as constants, so source, pack and restored copy give the same text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCRUB_RULES,
  assertScrubbed,
  quoteIdent,
  rowTextSql,
  scrubFor,
  scrubSummary,
  selectList,
  sqlLiteral,
} from '../../scripts/data-pack/scrub.mjs';

const IMPORT_RUNS = [
  { name: 'id', type: 'uuid' },
  { name: 'source_system', type: 'text' },
  { name: 'source_file', type: 'text' },
  { name: 'source_hash', type: 'text' },
  { name: 'started_at', type: 'timestamp with time zone' },
  { name: 'options', type: 'jsonb' },
  { name: 'notes', type: 'text' },
];

test('import_runs loses its file path, options and notes', () => {
  assert.deepEqual(Object.keys(SCRUB_RULES.import_runs).sort(), ['notes', 'options', 'source_file']);
  assert.equal(SCRUB_RULES.import_runs.source_file.value, null);
  assert.deepEqual(SCRUB_RULES.import_runs.options.value, {});
  assert.equal(SCRUB_RULES.import_runs.notes.value, null);
  assert.equal(scrubSummary().length, 3);
  assert.ok(scrubSummary().every(s => s.table === 'import_runs' && s.reason.length > 0));
});

test('constants are typed and quoted', () => {
  assert.equal(sqlLiteral(null, 'text'), 'NULL::text');
  assert.equal(sqlLiteral({}, 'jsonb'), `'{}'::jsonb`);
  assert.equal(sqlLiteral({ a: "it's" }, 'jsonb'), `'{"a":"it''s"}'::jsonb`);
  assert.equal(sqlLiteral("it's", 'text'), `'it''s'::text`);
  assert.equal(sqlLiteral(3, 'integer'), `'3'::integer`);
  assert.equal(sqlLiteral('x', 'json'), `'"x"'::json`);
});

test('identifiers are quoted, quotes doubled', () => {
  assert.equal(quoteIdent('entries'), '"entries"');
  assert.equal(quoteIdent('a"b'), '"a""b"');
});

test('the select list replaces scrubbed columns and keeps the rest', () => {
  const list = selectList('import_runs', IMPORT_RUNS);
  assert.equal(list,
    '"id", "source_system", NULL::text AS "source_file", "source_hash", "started_at", \'{}\'::jsonb AS "options", NULL::text AS "notes"');
  assert.equal(selectList('import_runs', IMPORT_RUNS, { scrub: false }),
    '"id", "source_system", "source_file", "source_hash", "started_at", "options", "notes"');
  assert.equal(selectList('entries', [{ name: 'id', type: 'uuid' }, { name: 'notes', type: 'text' }]), '"id", "notes"');
});

test('a rule naming a column the table lacks stops the dump', () => {
  const renamed = IMPORT_RUNS.map(c => (c.name === 'source_file' ? { ...c, name: 'source_path' } : c));
  assert.throws(() => selectList('import_runs', renamed), /no column source_file/);
});

test('a rule on a primary-key column is refused', () => {
  const rules = { t: { id: { value: null, reason: 'x' } } };
  assert.throws(() => scrubFor('t', [{ name: 'id', type: 'uuid' }], ['id'], rules), /primary key/);
});

test('row text is ordered by the primary key, text keys in the "C" collation', () => {
  const uuidKey = rowTextSql({ name: 'entries', columns: [{ name: 'id', type: 'uuid' }, { name: 'name', type: 'text' }], primaryKey: ['id'], collatable: ['name'] });
  assert.equal(uuidKey, 'SELECT row_to_json(t)::text AS line FROM (SELECT "id", "name" FROM public."entries") t ORDER BY t."id"');
  const textKey = rowTextSql({ name: 'curation_patterns', columns: [{ name: 'id', type: 'text' }], primaryKey: ['id'], collatable: ['id'] });
  assert.match(textKey, /ORDER BY t\."id" COLLATE "C"$/);
  const twoKeys = rowTextSql({ name: 'pairs', columns: [{ name: 'a', type: 'uuid' }, { name: 'b', type: 'text' }], primaryKey: ['a', 'b'], collatable: ['b'] });
  assert.match(twoKeys, /ORDER BY t\."a", t\."b" COLLATE "C"$/);
});

test('row text applies the scrub, and can be asked not to', () => {
  const table = { name: 'import_runs', columns: IMPORT_RUNS, primaryKey: ['id'], collatable: [] };
  assert.match(rowTextSql(table), /NULL::text AS "source_file"/);
  assert.doesNotMatch(rowTextSql(table, { scrub: false }), /NULL::text/);
});

test('a table without a primary key has no row order and is refused', () => {
  assert.throws(() => rowTextSql({ name: 'loose', columns: [{ name: 'a', type: 'text' }], primaryKey: [] }), /no primary key/);
});

test('a row that still holds a scrubbed value is caught', () => {
  const clean = { id: 'x', source_file: null, options: {}, notes: null };
  assert.doesNotThrow(() => assertScrubbed('import_runs', clean));
  assert.throws(() => assertScrubbed('import_runs', { ...clean, source_file: 'C:/data/export.xml' }), /source_file was not scrubbed/);
  assert.throws(() => assertScrubbed('import_runs', { ...clean, options: { verbose: true } }), /options was not scrubbed/);
  assert.doesNotThrow(() => assertScrubbed('entries', { notes: 'anything' }));
});
