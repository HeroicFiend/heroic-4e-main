/**
 * 0.8.351 (T-CORE, wUohtD6UvuwZeHzU1jrQ): the Sources filter on a builder choice's options
 * (utils/choiceSourceFilter.ts) — the edges the store-harness shapes do not reach.
 *
 * Run: node --import tsx --test tests/unit/t-core-choice-source-filter-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partitionChoiceOptionsBySources, SOURCE_FILTERED_SELECTION_TYPES } from '../../packages/client/src/utils/choiceSourceFilter.ts';

const BOOKS: Record<string, string | null> = {
  a: "Player's Handbook 3",
  b: 'Psionic Power',
  c: 'Dragon Magazine 400',
  d: "Player Essentials: Heroes of Shadow,Dragon Magazine 400",
  e: null,
};
const bookOf = (id: string) => BOOKS[id];
const opts = (...ids: string[]) => ids.map(id => ({ id, name: id.toUpperCase() }));
const ids = (p: { options: Array<{ id: string }> }) => p.options.map(o => o.id);

test('nothing switched off: the list is untouched', () => {
  const p = partitionChoiceOptionsBySources(opts('a', 'b'), bookOf, new Set());
  assert.deepEqual(ids(p), ['a', 'b']);
  assert.equal(p.hiddenCount, 0);
  assert.equal(p.options.some(o => 'outsideSources' in o), false);
});

test('an option printed in two books stays while either is on, goes when both are off', () => {
  assert.deepEqual(ids(partitionChoiceOptionsBySources(opts('a', 'd'), bookOf, new Set(['Dragon Magazine 400']))), ['a', 'd']);
  const both = partitionChoiceOptionsBySources(opts('a', 'd'), bookOf, new Set(['Dragon Magazine 400', 'Player Essentials: Heroes of Shadow']));
  assert.deepEqual(ids(both), ['a']);
  assert.equal(both.hiddenCount, 1);
});

test('an option with no book is never hidden', () => {
  assert.deepEqual(ids(partitionChoiceOptionsBySources(opts('a', 'e'), bookOf, new Set(['Psionic Power']))), ['a', 'e']);
});

test('a required choice the filter would empty is listed whole, labelled', () => {
  const p = partitionChoiceOptionsBySources(opts('b', 'c'), bookOf, new Set(['Psionic Power', 'Dragon Magazine 400']));
  assert.equal(p.allOutside, true);
  assert.deepEqual(ids(p), ['b', 'c']);
  assert.deepEqual(p.options.map(o => o.outsideSources), ['Psionic Power', 'Dragon Magazine 400']);
  assert.equal(p.hiddenCount, 0);
});

test('an optional choice the filter empties stays empty, with its count (unless a pick was made)', () => {
  const off = new Set(['Psionic Power', 'Dragon Magazine 400']);
  const p = partitionChoiceOptionsBySources(opts('b', 'c'), bookOf, off, null, false, true);
  assert.deepEqual(ids(p), []);
  assert.equal(p.hiddenCount, 2);
  assert.equal(p.allOutside, false);
  const picked = partitionChoiceOptionsBySources(opts('b', 'c'), bookOf, off, 'c', false, true);
  assert.deepEqual(ids(picked), ['c']);
  assert.equal(picked.options[0].outsideSources, 'Dragon Magazine 400');
  assert.equal(picked.hiddenCount, 1);
});

test('"show them" lists everything and labels what the filter would hide', () => {
  const p = partitionChoiceOptionsBySources(opts('a', 'b', 'c'), bookOf, new Set(['Psionic Power', 'Dragon Magazine 400']), null, true);
  assert.deepEqual(ids(p), ['a', 'b', 'c']);
  assert.deepEqual(p.options.map(o => o.outsideSources ?? ''), ['', 'Psionic Power', 'Dragon Magazine 400']);
  assert.equal(p.hiddenCount, 0);
});

test('the filtered selection types: feature-like picks and feature power lists (0.8.353 adds the rest: t-core2-1106)', () => {
  for (const t of ['Class Feature', 'Trait Package', 'Racial Trait', 'Power']) assert.ok(SOURCE_FILTERED_SELECTION_TYPES.has(t), t);
  // 0.8.351 left languages, skills, proficiencies and hybrid halves alone (its decision 2); 0.8.353 reverses that
  // (plan decision 6). The ability-bonus pick (six ability names) is still never narrowed.
  assert.ok(!SOURCE_FILTERED_SELECTION_TYPES.has('Race Ability Bonus'));
});
