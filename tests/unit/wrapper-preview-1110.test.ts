// 0.8.354 (k2140zS26aolv6wsIP2e): the builder's detail pane showed the warpriest's Cleric Attack 15
// "Manifestation of Wrath" for the Invoker's covenant manifestation of the same name. A wrapper's own grant rule
// decides what the pane follows; a name only when the option has neither a grant nor a page, and only if unique.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { grantedPowerOf, isWrapperCandidate, sameNamedPower } from '../../packages/client/src/utils/wrapperPreview.js';

// The prod rows (GET /api/interpreter/entry-bundle/<id>, read 2026-11-10).
const MANIFESTATION = [{ internalId: 'ID_INTERNAL_CLASS_FEATURE_MANIFESTATION_OF_WRATH', name: 'Manifestation of Wrath', rules: [] }];
const ZEPHYR = [
  { internalId: 'ID_INTERNAL_CLASS_FEATURE_HOWLING_ZEPHYR', name: 'Howling Zephyr', rules: [{ tag: 'grant', attrs: { name: 'ID_FMP_POWER_16231', type: 'Power' } }] },
  { internalId: 'ID_FMP_POWER_16231', name: 'Howling Zephyr', rules: [] },
];

test('a pure power-grant wrapper is followed to the power it grants', () => {
  assert.equal(grantedPowerOf('ID_INTERNAL_CLASS_FEATURE_HOWLING_ZEPHYR', ZEPHYR), 'ID_FMP_POWER_16231');
});

test('a feature with no grant previews as itself, whatever powers share its name', () => {
  assert.equal(grantedPowerOf('ID_INTERNAL_CLASS_FEATURE_MANIFESTATION_OF_WRATH', MANIFESTATION), null);
});

test('only a PURE wrapper is followed: text rows are ignored, any other rule makes it a feature', () => {
  const withText = [{ internalId: 'ID_INTERNAL_CLASS_FEATURE_X', rules: [{ tag: 'textstring', attrs: { name: 'n', value: 'v' } }, { tag: 'grant', attrs: { name: 'ID_FMP_POWER_1', type: 'Power' } }] }];
  assert.equal(grantedPowerOf('ID_INTERNAL_CLASS_FEATURE_X', withText), 'ID_FMP_POWER_1');
  const withStat = [{ internalId: 'ID_INTERNAL_CLASS_FEATURE_X', rules: [{ tag: 'statadd', attrs: { name: 'Speed', value: '1' } }, { tag: 'grant', attrs: { name: 'ID_FMP_POWER_1', type: 'Power' } }] }];
  assert.equal(grantedPowerOf('ID_INTERNAL_CLASS_FEATURE_X', withStat), null);
  const featGrant = [{ internalId: 'ID_INTERNAL_CLASS_FEATURE_X', rules: [{ tag: 'grant', attrs: { name: 'ID_FMP_FEAT_1', type: 'Feat' } }] }];
  assert.equal(grantedPowerOf('ID_INTERNAL_CLASS_FEATURE_X', featGrant), null);
  assert.equal(grantedPowerOf('ID_FMP_CLASS_FEATURE_885', [{ internalId: 'ID_FMP_CLASS_FEATURE_885', rules: [{ tag: 'grant', attrs: { name: 'ID_FMP_POWER_1', type: 'Power' } }] }]), null);
  assert.equal(isWrapperCandidate('ID_FMP_CLASS_FEATURE_885'), false);
});

test('the name is a last resort and never guesses between two powers', () => {
  const one = { ID_INTERNAL_CLASS_FEATURE_A: 'Alpha', ID_FMP_POWER_1: 'Alpha', ID_FMP_POWER_2: 'Beta' };
  assert.equal(sameNamedPower('ID_INTERNAL_CLASS_FEATURE_A', one), 'ID_FMP_POWER_1');
  const two = { ...one, ID_FMP_POWER_3: 'Alpha' };
  assert.equal(sameNamedPower('ID_INTERNAL_CLASS_FEATURE_A', two), null);
  assert.equal(sameNamedPower('ID_FMP_CLASS_FEATURE_9', { ID_FMP_CLASS_FEATURE_9: 'Alpha', ID_FMP_POWER_1: 'Alpha' }), null);
});

test('InlineChoices asks the grant first, the option\'s own page second, the name last (source anchor)', () => {
  const src = readFileSync('packages/client/src/components/builder/InlineChoices.vue', 'utf8');
  const body = src.slice(src.indexOf('async function resolvePreview('), src.indexOf('/** Preview an option\'s entry details via the info button. */'));
  const iGrant = body.indexOf('grantedPowerOf(optionId, bundle)');
  const iOwn = body.indexOf('entryUuidOf(optionId)');
  const iName = body.indexOf('sameNamedPower(optionId, store.nameMap)');
  assert.ok(iGrant > 0 && iOwn > iGrant && iName > iOwn, 'grant → own page → name');
  assert.ok(!src.includes('powerBehindWrapper'), 'the by-name wrapper lookup is gone');
});
