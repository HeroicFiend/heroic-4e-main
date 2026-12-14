// The data pack's table lists (scripts/data-pack/tables.mjs): every table in the database must
// be on exactly one list, and the load order must respect the foreign keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  INTERNAL_TABLES,
  NEVER_TABLES,
  PACK_TABLES,
  assertKnownTables,
  checkForeignKeys,
  classifyTables,
  qualifiedName,
} from '../../scripts/data-pack/tables.mjs';

// The 19 tables the migrations create today.
const TODAY = [
  '_migrations', 'builder_recommendations', 'curation_patches', 'curation_patterns', 'enrichments', 'entries',
  'entry_relationships', 'homebrew_pack_entries', 'homebrew_packs', 'import_runs', 'parse_issues', 'raw_elements',
  'saved_characters', 'saved_filters', 'site_content', 'source_books', 'user_preferences', 'user_source_settings', 'users',
];

// The foreign keys the migrations create today.
const TODAY_FKS = [
  { table: 'raw_elements', references: 'import_runs' },
  { table: 'entries', references: 'import_runs' },
  { table: 'entries', references: 'source_books' },
  { table: 'entry_relationships', references: 'entries' },
  { table: 'enrichments', references: 'entries' },
  { table: 'parse_issues', references: 'import_runs' },
  { table: 'user_preferences', references: 'users' },
  { table: 'saved_filters', references: 'users' },
  { table: 'homebrew_packs', references: 'users' },
  { table: 'homebrew_pack_entries', references: 'homebrew_packs' },
  { table: 'homebrew_pack_entries', references: 'entries' },
  { table: 'user_source_settings', references: 'users' },
  { table: 'user_source_settings', references: 'source_books' },
  { table: 'curation_patches', references: 'entries' },
  { table: 'saved_characters', references: 'users' },
  { table: 'builder_recommendations', references: 'entries' },
];

test('the three lists do not overlap and cover every table of today', () => {
  const all = [...PACK_TABLES, ...NEVER_TABLES, ...INTERNAL_TABLES];
  assert.equal(new Set(all).size, all.length, 'a table is on two lists');
  assert.deepEqual([...all].sort(), [...TODAY].sort());
});

test('user tables are on the never-list, not in the pack', () => {
  for (const t of ['users', 'saved_characters', 'saved_filters', 'user_preferences', 'user_source_settings', 'homebrew_packs', 'homebrew_pack_entries']) {
    assert.ok(NEVER_TABLES.includes(t), t);
    assert.ok(!PACK_TABLES.includes(t), t);
  }
  assert.ok(!PACK_TABLES.includes('_migrations'));
  assert.ok(!PACK_TABLES.includes('parse_issues'));
});

test('the lists cannot be changed at run time', () => {
  assert.throws(() => (PACK_TABLES as string[]).push('users'));
  assert.throws(() => (NEVER_TABLES as string[]).pop());
});

test('classifyTables sorts tables onto the lists', () => {
  const c = classifyTables(['entries', 'users', '_migrations', 'player_notes']);
  assert.deepEqual(c.pack, ['entries']);
  assert.deepEqual(c.never, ['users']);
  assert.deepEqual(c.internal, ['_migrations']);
  assert.deepEqual(c.unknown, ['player_notes']);
  assert.ok(c.missingPack.includes('raw_elements'));
});

test('a table on no list stops the dump and asks for a decision', () => {
  assert.doesNotThrow(() => assertKnownTables(TODAY));
  assert.throws(() => assertKnownTables([...TODAY, 'player_notes']), (err: Error) => {
    assert.match(err.message, /player_notes/);
    assert.match(err.message, /Decide/);
    assert.match(err.message, /NEVER_TABLES/);
    return true;
  });
});

test('a table in another schema counts as unknown', () => {
  assert.equal(qualifiedName('public', 'entries'), 'entries');
  assert.equal(qualifiedName('archive', 'entries'), 'archive.entries');
  assert.throws(() => assertKnownTables([...TODAY, qualifiedName('archive', 'entries')]), /archive\.entries/);
});

test('a missing pack table stops the dump', () => {
  assert.throws(() => assertKnownTables(TODAY.filter(t => t !== 'source_books')), /missing from the database: source_books/);
});

test('site content is in the pack; a database older than its table is told to run the migrations first', () => {
  assert.ok(PACK_TABLES.includes('site_content'));
  assert.throws(() => assertKnownTables(TODAY.filter(t => t !== 'site_content')), (err: Error) => {
    assert.match(err.message, /missing from the database: site_content/);
    assert.match(err.message, /run the migrations on it first/);
    return true;
  });
});

test("today's foreign keys fit the load order, and the tables outside the pack that point into it are found", () => {
  const { referencingOutside } = checkForeignKeys(PACK_TABLES, TODAY_FKS);
  assert.deepEqual(referencingOutside, ['homebrew_pack_entries', 'parse_issues', 'user_source_settings']);
});

test('a pack table loading before the table it points at is refused', () => {
  const order = ['entries', 'import_runs'];
  assert.throws(() => checkForeignKeys(order, [{ table: 'entries', references: 'import_runs' }]), /move import_runs earlier/);
});

test('a pack table pointing outside the pack, or at itself, is refused', () => {
  assert.throws(() => checkForeignKeys(PACK_TABLES, [{ table: 'entries', references: 'users' }]), /not a pack table/);
  assert.throws(() => checkForeignKeys(PACK_TABLES, [{ table: 'entries', references: 'entries' }]), /points at itself/);
});
