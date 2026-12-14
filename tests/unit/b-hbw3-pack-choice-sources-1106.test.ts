/**
 * 0.8.353 (B-HBW3; T-CORE's 0.8.351 by-hand line): a homebrew pack's entries offered as a builder choice's options carry
 * their pack's "Homebrew: <pack>" book, so the Sources switch for that pack narrows the choice list with T-CORE's rules —
 * hidden with a count and "Show them", a pick already made kept and labelled, a required list the filter would empty
 * listed whole. A pack hybrid half from a switched-off pack is no longer dropped outright; it gets the same treatment.
 *
 * Run: node --import tsx --test tests/unit/b-hbw3-pack-choice-sources-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packOptionBook, packChoiceOption, packHybridHalfOptions } from '../../packages/client/src/utils/packChoiceOptions.js';
import { partitionChoiceOptionsBySources, SOURCE_FILTERED_SELECTION_TYPES } from '../../packages/client/src/utils/choiceSourceFilter.js';
import { sourceBookExcluded } from '../../packages/client/src/utils/sourceAliases.js';
import { isHomebrewHybridHalf } from '../../packages/client/src/composables/useBuilderHomebrew.js';

const FORMS = 'Homebrew: Shifter Forms';
const ODD = 'Homebrew: Tom, Dick and Harry';
const item = (id: string, name: string, pack: string, over: Record<string, unknown> = {}) =>
  ({ internalId: `homebrew:${pack.replace(/\W/g, '')}:${id}`, name, sourceBook: pack, ...over });

test('a pack entry is booked by its pack; an official row is not re-booked', () => {
  assert.equal(packOptionBook({ sourceBook: FORMS }), FORMS);
  assert.equal(packOptionBook({ sourceBook: "Player's Handbook" }), null);
  assert.equal(packOptionBook({}), null);
  const o = packChoiceOption(item('wolf', 'Wolf Form', FORMS), 'homebrew:p:wolf', 'Class Feature');
  assert.deepEqual(o, { internalId: 'homebrew:p:wolf', name: 'Wolf Form', elementType: 'Class Feature', sourceBook: FORMS });
  const part = packChoiceOption(item('b', 'Soulknife Build', FORMS, { sourceInternalId: 'ID_SRJ_CLASS_FEATURE_6' }), 'homebrew:p:b');
  assert.equal(part.internalId, 'ID_SRJ_CLASS_FEATURE_6', 'a part-imported option still answers by its original id');
  assert.equal(part.sourceBook, FORMS);
});

test('the pack switch narrows a choice list: hidden with a count, Show them lists it, a pick stays', () => {
  const options = [
    { id: 'ID_FMP_CLASS_FEATURE_1', name: 'Official Form' },
    { ...packChoiceOption(item('wolf', 'Wolf Form', FORMS), 'homebrew:p:wolf'), id: 'homebrew:p:wolf' },
    { ...packChoiceOption(item('bear', 'Bear Form', FORMS), 'homebrew:p:bear'), id: 'homebrew:p:bear' },
  ];
  const books: Record<string, string | null> = { ID_FMP_CLASS_FEATURE_1: "Player's Handbook", 'homebrew:p:wolf': FORMS, 'homebrew:p:bear': FORMS };
  const bookOf = (id: string) => books[id];
  const off = new Set([FORMS]);
  assert.ok(SOURCE_FILTERED_SELECTION_TYPES.has('Class Feature'));

  const hidden = partitionChoiceOptionsBySources(options, bookOf, off);
  assert.deepEqual(hidden.options.map(o => o.name), ['Official Form']);
  assert.equal(hidden.hiddenCount, 2, 'the "2 more options … Show them" line');

  const shown = partitionChoiceOptionsBySources(options, bookOf, off, null, true);
  assert.deepEqual(shown.options.map(o => [o.name, (o as { outsideSources?: string }).outsideSources ?? null]),
    [['Official Form', null], ['Wolf Form', FORMS], ['Bear Form', FORMS]], 'Show them labels the pack options');

  const picked = partitionChoiceOptionsBySources(options, bookOf, off, 'homebrew:p:bear');
  assert.deepEqual(picked.options.map(o => o.name), ['Official Form', 'Bear Form'], 'the pick already made is kept');
  assert.equal(picked.hiddenCount, 1);

  const onlyPack = options.slice(1);
  const required = partitionChoiceOptionsBySources(onlyPack, bookOf, off);
  assert.equal(required.allOutside, true, 'a required list of pack options only is listed whole, labelled');
  assert.equal(required.options.length, 2);
  const optional = partitionChoiceOptionsBySources(onlyPack, bookOf, off, null, false, true);
  assert.equal(optional.options.length, 0);
  assert.equal(optional.hiddenCount, 2);

  const otherPackOff = partitionChoiceOptionsBySources(options, bookOf, new Set(['Homebrew: Something Else']));
  assert.equal(otherPackOff.hiddenCount, 0, 'another pack switched off leaves these alone');
});

test('a pack name with commas is one book (it was split into "Homebrew: Tom" + "Dick and Harry" and never matched)', () => {
  assert.equal(sourceBookExcluded(ODD, new Set([ODD])), true);
  assert.equal(sourceBookExcluded('Dragon Magazine Annual 2009,Dragon Magazine 366', new Set(['Dragon Magazine 366'])), false,
    'an official entry printed in two books still stays while either is on');
  assert.equal(sourceBookExcluded('Dragon Magazine Annual 2009,Dragon Magazine 366', new Set(['Dragon Magazine 366', 'Dragon Magazine Annual 2009'])), true);
});

test('pack hybrid halves are offered with their book (no longer dropped when their pack is off); suppressed ones are not', () => {
  const half = item('dw', 'Hybrid Deathwarden', FORMS, { fields: { 'Element Type': 'Hybrid Class' }, printPrereqs: null });
  const cls = item('cl', 'Deathwarden', FORMS);
  const gone = item('x', 'Hybrid Gone', ODD, { fields: { 'Element Type': 'Hybrid Class' } });
  const out = packHybridHalfOptions([half, cls, gone], it => isHomebrewHybridHalf(it as never), id => id === gone.internalId);
  assert.deepEqual(out, [{ internalId: half.internalId, name: 'Hybrid Deathwarden', prereqs: null, sourceBook: FORMS }]);
  const part = partitionChoiceOptionsBySources(out.map(o => ({ ...o, id: o.internalId })), id => (id === half.internalId ? FORMS : undefined), new Set([FORMS]));
  assert.equal(part.allOutside, true, 'the only half is outside: listed whole rather than an unanswerable pick');
});
