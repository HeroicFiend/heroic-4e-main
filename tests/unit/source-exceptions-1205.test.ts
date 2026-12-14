/**
 * (t408qZfh): "Allow cherry-picking source material" — allow one entry from a book that is off, or ban one
 * from a book that is on, kept with the character. The exceptions ride in the builder's `excludeSources` list as
 * `@allow:<id>` / `@ban:<id>` tokens (server util/sourceExclusion.ts), and lists in hand are judged by
 * client utils/sourceExceptions.ts.
 *
 * Run: node --import tsx --test tests/unit/source-exceptions-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pushSourceExclusion, splitSourceList, sourceBooksOnly } from '../../packages/server/src/util/sourceExclusion.ts';
import {
  normalizeSourceExceptions, setException, exceptionOf, exceptionTokens, appendExceptionTokens, booksOfSourceParam,
  exceptionIdSets, entryExcluded, emptySourceExceptions,
} from '../../packages/client/src/utils/sourceExceptions.ts';
import { partitionChoiceOptionsBySources } from '../../packages/client/src/utils/choiceSourceFilter.ts';

const read = (rel: string) => fs.readFileSync(new URL(`../../packages/${rel}`, import.meta.url), 'utf8');

const hellfire = { id: '163261f3-d24a-447a-9ff5-cb3e09cc7b0d', internalId: 'ID_FMP_FEAT_44', name: 'Hellfire Blood', category: 'feat', sourceBook: "Player's Handbook" };
const darkPact = { id: '00000000-0000-0000-0000-000000000001', internalId: 'ID_FMP_FEAT_9001', name: 'Dark Pact', category: 'feat', sourceBook: 'Dragon Magazine 380' };

test('server: the list splits into books, allows and bans', () => {
  assert.deepEqual(splitSourceList(['Dragon Magazine 380', '@allow:ID_A', ' @ban:ID_B ', '@allow:', '']),
    { books: ['Dragon Magazine 380'], allow: ['ID_A'], ban: ['ID_B'] });
  assert.deepEqual(sourceBooksOnly(['PHB', '@ban:X']), ['PHB']);
});

test('server: books alone give the old condition; allows OR into it; bans add a NOT', () => {
  let conds: string[] = []; let vals: unknown[] = [];
  let next = pushSourceExclusion(conds, vals, 3, ['Dragon Magazine 380']);
  assert.equal(next, 4);
  assert.equal(conds.length, 1);
  assert.match(conds[0], /^EXISTS \(SELECT 1 FROM unnest\(string_to_array\(e\.source_book, ','\)\) AS src WHERE NOT \(trim\(src\) = ANY\(\$3\)\)\)$/);
  assert.deepEqual(vals, [['Dragon Magazine 380']]);

  conds = []; vals = [];
  next = pushSourceExclusion(conds, vals, 1, ['Dragon Magazine 380', '@allow:ID_FMP_FEAT_9001', '@ban:ID_FMP_FEAT_44']);
  assert.equal(next, 4);
  assert.equal(conds.length, 2);
  assert.match(conds[0], /^\(EXISTS .*ANY\(\$1\).* OR e\.internal_id = ANY\(\$2\) OR e\.id::text = ANY\(\$2\)\)$/);
  assert.equal(conds[1], "NOT (COALESCE(e.internal_id, '') = ANY($3) OR e.id::text = ANY($3))");
  assert.deepEqual(vals, [['Dragon Magazine 380'], ['ID_FMP_FEAT_9001'], ['ID_FMP_FEAT_44']]);

  // a ban with no book switched off still applies; an allow with nothing off changes nothing
  conds = []; vals = [];
  assert.equal(pushSourceExclusion(conds, vals, 1, ['@ban:X', '@allow:Y']), 2);
  assert.deepEqual(vals, [['X']]);
  conds = []; vals = [];
  assert.equal(pushSourceExclusion(conds, vals, 5, undefined), 5);
  assert.deepEqual(conds, []);
});

test('server: every builder list and the compendium go through the one helper', () => {
  const builder = read('server/src/services/builder.ts');
  assert.doesNotMatch(builder, /WHERE NOT \(trim\(src\) = ANY/, 'no inline copy of the book condition left');
  assert.equal((builder.match(/pushSourceExclusion\(conds, vals, idx,/g) ?? []).length, 11);
  assert.match(read('server/src/services/entries.ts'), /pushSourceExclusion\(b\.conds, b\.values, b\.idx, srcExc\)/);
});

test('client: set, read, clear; an entry is never both allowed and banned', () => {
  let ex = emptySourceExceptions();
  ex = setException(ex, darkPact, 'allow');
  assert.equal(exceptionOf(ex, { internalId: 'ID_FMP_FEAT_9001' }), 'allow');
  assert.equal(exceptionOf(ex, { id: darkPact.id }), 'allow', 'matched by UUID too');
  ex = setException(ex, darkPact, 'ban');
  assert.equal(ex.allow.length, 0);
  assert.equal(exceptionOf(ex, darkPact), 'ban');
  ex = setException(ex, darkPact, null);
  assert.deepEqual(ex, { allow: [], ban: [] });
});

test('client: a saved value is read safely (older saves have none; junk and duplicates dropped)', () => {
  assert.deepEqual(normalizeSourceExceptions(undefined), { allow: [], ban: [] });
  assert.deepEqual(normalizeSourceExceptions('nope'), { allow: [], ban: [] });
  const ex = normalizeSourceExceptions({
    allow: [darkPact, darkPact, { name: 'no id' }, { id: 'a,b' }, hellfire],
    ban: [hellfire],
  });
  assert.deepEqual(ex.allow.map(e => e.name), ['Dark Pact'], 'a banned entry is not also allowed; duplicates and junk dropped');
  assert.deepEqual(ex.ban.map(e => e.name), ['Hellfire Blood']);
  // round trip through JSON (the character payload)
  assert.deepEqual(normalizeSourceExceptions(JSON.parse(JSON.stringify(ex))), ex);
});

test('client: tokens appended to excludeSources; books read back without them', () => {
  const ex = setException(setException(emptySourceExceptions(), darkPact, 'allow'), hellfire, 'ban');
  assert.deepEqual(exceptionTokens(ex), ['@allow:ID_FMP_FEAT_9001', '@ban:ID_FMP_FEAT_44']);
  assert.equal(appendExceptionTokens('Dragon Magazine 380', ex), 'Dragon Magazine 380,@allow:ID_FMP_FEAT_9001,@ban:ID_FMP_FEAT_44');
  assert.equal(appendExceptionTokens(undefined, ex), '@allow:ID_FMP_FEAT_9001,@ban:ID_FMP_FEAT_44', 'sent even with every book on');
  assert.equal(appendExceptionTokens(undefined, emptySourceExceptions()), undefined);
  assert.deepEqual(booksOfSourceParam('Dragon Magazine 380,@allow:X,@ban:Y'), ['Dragon Magazine 380']);
  // the server reads back exactly what the client sends
  assert.deepEqual(splitSourceList(appendExceptionTokens('Dragon Magazine 380', ex)!.split(',')),
    { books: ['Dragon Magazine 380'], allow: ['ID_FMP_FEAT_9001'], ban: ['ID_FMP_FEAT_44'] });
});

test('client: a list in hand — allowed stays though its book is off, banned goes though its book is on', () => {
  const ex = setException(setException(emptySourceExceptions(), darkPact, 'allow'), hellfire, 'ban');
  const sets = exceptionIdSets(ex);
  const off = new Set(['Dragon Magazine 380']);
  assert.equal(entryExcluded(darkPact, off, sets), false);
  assert.equal(entryExcluded(hellfire, off, sets), true);
  assert.equal(entryExcluded({ id: 'z', sourceBook: 'Dragon Magazine 380' }, off, sets), true);
  assert.equal(entryExcluded({ id: 'z', sourceBook: "Player's Handbook" }, off, sets), false);

  // builder choices (InlineChoices) judge option ids the same way
  const options = [{ id: 'ID_FMP_FEAT_9001' }, { id: 'ID_FMP_FEAT_44' }, { id: 'ID_OTHER' }];
  const book: Record<string, string> = { ID_FMP_FEAT_9001: 'Dragon Magazine 380', ID_FMP_FEAT_44: "Player's Handbook", ID_OTHER: "Player's Handbook" };
  const part = partitionChoiceOptionsBySources(options, id => book[id], off, null, false, false, sets);
  assert.deepEqual(part.options.map(o => o.id), ['ID_FMP_FEAT_9001', 'ID_OTHER']);
  assert.equal(part.hiddenCount, 1);
  // a ban works with no book off; shown under "show all", it is labelled banned
  const shown = partitionChoiceOptionsBySources(options, id => book[id], new Set(), null, true, false, sets);
  assert.equal(shown.options.find(o => o.id === 'ID_FMP_FEAT_44')?.banned, true);
  // without exceptions the old behaviour holds
  assert.deepEqual(partitionChoiceOptionsBySources(options, id => book[id], off).options.map(o => o.id), ['ID_FMP_FEAT_44', 'ID_OTHER']);
});

test('wiring: stored with the character; set from the builder preview; listed in the Sources modal', () => {
  const store = read('client/src/stores/builder-v3.ts');
  assert.match(store, /sourceExceptions: \{ allow: \[\.\.\.sourceExceptions\.value\.allow\], ban: \[\.\.\.sourceExceptions\.value\.ban\] \}/);
  assert.match(store, /sourceExceptions\.value = normalizeSourceExceptions\(\(payload as \{ sourceExceptions\?: unknown \}\)\.sourceExceptions\)/);
  assert.match(read('client/src/composables/useBuilderSourceFilter.ts'), /appendExceptionTokens\(/);
  assert.match(read('client/src/components/builder/EntryDetailDrawer.vue'), /data-testid="source-exception-ban"/);
  assert.match(read('client/src/components/SourceFilterModal.vue'), /<SourceExceptionsSection v-if="inBuilder/);
  for (const f of ['EpicStep', 'ParagonStep']) assert.match(read(`client/src/components/builder/steps/${f}.vue`), /isEntryExcluded\(/, f);
});
