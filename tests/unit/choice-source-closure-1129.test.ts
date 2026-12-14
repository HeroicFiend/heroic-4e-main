/**
 * utils/choiceSourceClosure.ts (wARkboLl — "Hybrid Bardic Virtue does not let me select a sub option").
 * Rule shapes are prod's entry bundles (2026-11-29): Hybrid Talent ID_FMP_FEAT_1366 `select Class Feature
 * Category="$$HYBRID"`; Bardic Virtue ID_FMP_CLASS_FEATURE_700 `select Class Feature Category="ID_FMP_CLASS_FEATURE_700"`
 * (options Virtue of Cunning 1123 / Prescience 1347 / Valor 1124). The resolved choices are the reporter's saved ones.
 * Verified in a headless browser on the reporter's character: the Bardic Virtue pick is drawn on the Feats step, the
 * badge sits on Feats (not Race) after a restore, and picking Virtue of Valor grants it.
 *
 * Run: node --import tsx --test tests/unit/choice-source-closure-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { choiceKeySource, extendThroughChoices, isClassOwnedId } from '../../packages/client/src/utils/choiceSourceClosure.ts';

const ENTRIES: Record<string, { internalId: string; rules: Array<{ tag: string; attrs: Record<string, string> }> }> = {
  ID_FMP_FEAT_1366: { internalId: 'ID_FMP_FEAT_1366', rules: [{ tag: 'select', attrs: { type: 'Class Feature', number: '1', Category: '$$HYBRID' } }] },
  ID_FMP_CLASS_FEATURE_700: { internalId: 'ID_FMP_CLASS_FEATURE_700', rules: [{ tag: 'select', attrs: { type: 'Class Feature', number: '1', Category: 'ID_FMP_CLASS_FEATURE_700' } }] },
  ID_FMP_CLASS_FEATURE_1124: { internalId: 'ID_FMP_CLASS_FEATURE_1124', rules: [{ tag: 'grant', attrs: { name: 'ID_X_VALOR_POWER', type: 'Power' } }] },
  ID_X_VALOR_POWER: { internalId: 'ID_X_VALOR_POWER', rules: [] },
};
const entryOf = (id: string) => ENTRIES[id];

const REPORTER_CHOICES = {
  'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:0': 'ID_FMP_HYBRID_CLASS_441',
  'Class Feature:ID_FMP_FEAT_1366': 'ID_FMP_CLASS_FEATURE_700',
  'Class Feature:ID_FMP_HYBRID_CLASS_441': 'ID_INTERNAL_CLASS_FEATURE_HYBRID_BARD_REFLEX',
  'Feat:ID_FMP_RACIAL_TRAIT_29': 'ID_FMP_FEAT_666',
  'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:0': 'Wis',
};

test('a feat answer opens its chosen feature to the Feats step; unrelated answers do not', () => {
  const owned = extendThroughChoices(['ID_FMP_FEAT_1366', 'ID_FMP_FEAT_666'], REPORTER_CHOICES, entryOf);
  assert.ok(owned.has('ID_FMP_CLASS_FEATURE_700'), 'Bardic Virtue, chosen by Hybrid Talent');
  assert.ok(!owned.has('ID_FMP_HYBRID_CLASS_441'), 'the hybrid class pick belongs to the class');
  assert.ok(!owned.has('ID_INTERNAL_CLASS_FEATURE_HYBRID_BARD_REFLEX'));
  assert.ok(!owned.has('Wis'));
});

test('the closure follows answers of answers and what they grant', () => {
  const owned = extendThroughChoices(['ID_FMP_FEAT_1366'],
    { ...REPORTER_CHOICES, 'Class Feature:ID_FMP_CLASS_FEATURE_700': 'ID_FMP_CLASS_FEATURE_1124' }, entryOf);
  assert.ok(owned.has('ID_FMP_CLASS_FEATURE_1124'), 'Virtue of Valor');
  assert.ok(owned.has('ID_X_VALOR_POWER'), 'and what it grants');
});

test('key sources and class-owned ids', () => {
  assert.equal(choiceKeySource('Class Feature:ID_FMP_FEAT_1366'), 'ID_FMP_FEAT_1366');
  assert.equal(choiceKeySource('Hybrid Class:ID_INTERNAL_CLASS_HYBRID:0'), 'ID_INTERNAL_CLASS_HYBRID');
  assert.equal(choiceKeySource('nokey'), null);
  assert.ok(isClassOwnedId('ID_FMP_CLASS_FEATURE_700'));
  assert.ok(isClassOwnedId('ID_FMP_HYBRID_CLASS_441'));
  assert.ok(isClassOwnedId('ID_INTERNAL_CLASS_HYBRID'));
  assert.ok(!isClassOwnedId('ID_FMP_RACIAL_TRAIT_29'));
  assert.ok(!isClassOwnedId('ID_FMP_FEAT_1366'));
});

test('the Feats step panel and the pending badge both read the closure; a class-owned id is never the race step', () => {
  const panel = fs.readFileSync('packages/client/src/components/builder/InlineChoices.vue', 'utf8');
  assert.match(panel, /extendThroughChoices\(ids, store\.resolvedChoices/);
  const pending = fs.readFileSync('packages/client/src/composables/usePendingSelections.ts', 'utf8');
  assert.match(pending, /featOwned\(\)\.has\(id\)/);
  assert.match(pending, /inBundleId\(store\.raceBundle, id\) && !isClassOwnedId\(id\)/);
});
