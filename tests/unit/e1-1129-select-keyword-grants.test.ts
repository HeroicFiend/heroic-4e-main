/**
 * Lane E1 (UtnQLLbf item 4): Wild Dilettante's beast form keyword on the Dilettante pick
 * (packages/client/src/proving/selectKeywordGrants.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectKeywordGrants } from '../../packages/client/src/proving/selectKeywordGrants.js';

const DILETTANTE = { internalId: 'ID_FMP_RACIAL_TRAIT_643', name: 'Dilettante', rules: [
  { tag: 'select', attrs: { name: 'Dilettante', type: 'Power', number: '1', Category: '$$NOT_CLASS,at-will,1' } },
  { tag: 'modify', attrs: { Field: 'Power Usage', value: 'Encounter', select: 'Dilettante' } },
] };
const WILD = { name: 'Wild Dilettante', text: 'You can choose to treat the power you selected for your Dilettante racial trait as though it has the beast form keyword.' };

test('Wild Dilettante: the Dilettante pick gets "Beast Form (optional)"', () => {
  const got = selectKeywordGrants([WILD], [DILETTANTE], { 'Power:ID_FMP_RACIAL_TRAIT_643': 'ID_FMP_POWER_7151' });
  assert.deepEqual([...got.entries()], [['ID_FMP_POWER_7151', { keywords: ['Beast Form (optional)'], source: 'Wild Dilettante' }]]);
});

test('a keyed choice ("Power:<id>:…") is found too', () => {
  const got = selectKeywordGrants([WILD], [DILETTANTE], { 'Power:ID_FMP_RACIAL_TRAIT_643:1': 'ID_FMP_POWER_7151' });
  assert.equal(got.get('ID_FMP_POWER_7151')?.keywords[0], 'Beast Form (optional)');
});

test('without the feat, without the trait or without a pick: nothing', () => {
  assert.equal(selectKeywordGrants([{ name: 'Versatile Master', text: 'Your Dilettante power is an at-will power.' }], [DILETTANTE], { 'Power:ID_FMP_RACIAL_TRAIT_643': 'x' }).size, 0);
  assert.equal(selectKeywordGrants([WILD], [], { 'Power:ID_FMP_RACIAL_TRAIT_643': 'x' }).size, 0);
  assert.equal(selectKeywordGrants([WILD], [DILETTANTE], {}).size, 0);
  assert.equal(selectKeywordGrants([WILD], [DILETTANTE], null).size, 0);
});
