/**
 * 0.8.351 (B-HYB2): utils/assassinPoisons.ts — one reader for the Executioner's Poison Use and the hybrid's
 * "Hybrid Poison Use N" picks; the vials a day; the recipe pick's level cap. Rule shapes are prod's (2026-11-05):
 * Poison Use ID_FMP_CLASS_FEATURE_3538 `select Class Feature number=2 Category="Assassin Poison,1"`; Hybrid Poison Use 5
 * ID_CDJ_POWER_40006 `select Class Feature number=1 Category="Assassin Poison,1"`; Bloodroot Poison Recipe
 * `grant ID_FMP_MAGIC_ITEM_10053 (Magic Item)` + `statadd FREEBEE:ID_FMP_MAGIC_ITEM_10053`.
 *
 * Run: node --import tsx --test tests/unit/assassin-poisons-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoryLevelCap, poisonRecipePicks, preparedPoisons, vialsFromFeatureTexts, withinLevelCap } from '../../packages/client/src/utils/assassinPoisons.ts';

const select = (cat: string, n = '1') => ({ tag: 'select', attrs: { type: 'Class Feature', number: n, Category: cat } });
const recipe = (id: string, name: string, item: string) => ({ internalId: id, name, rules: [
  { tag: 'grant', attrs: { name: item, type: 'Magic Item' } }, { tag: 'statadd', attrs: { name: `FREEBEE:${item}`, value: '+1' } },
] });
const BUNDLE = [
  { internalId: 'ID_FMP_CLASS_FEATURE_3538', name: 'Poison Use', rules: [select('Assassin Poison,1', '2')] },
  { internalId: 'ID_FMP_CLASS_FEATURE_3542', name: 'Level 5 Improved Poison Use', rules: [select('Assassin Poison,1')] },
  { internalId: 'ID_FMP_CLASS_FEATURE_3534', name: 'Guild Attacks', rules: [select('ID_FMP_CLASS_FEATURE_3534')] },
  recipe('ID_HOS_CLASS_FEATURE_BLOODROOT_RECIPE', 'Bloodroot Poison Recipe', 'ID_FMP_MAGIC_ITEM_10053'),
  recipe('ID_HOS_CLASS_FEATURE_GREENBLOOD_RECIPE', 'Greenblood Oil Recipe', 'ID_FMP_MAGIC_ITEM_10055'),
  recipe('ID_HOS_CLASS_FEATURE_ID_MOSS_RECIPE', 'Id Moss Recipe', 'ID_FMP_MAGIC_ITEM_10057'),
];

test('the Executioner\'s recipes and a hybrid\'s in-place-of-a-daily recipe, read one way', () => {
  const picks = poisonRecipePicks(BUNDLE, {
    'Class Feature:ID_FMP_CLASS_FEATURE_3538:0': 'ID_HOS_CLASS_FEATURE_BLOODROOT_RECIPE',
    'Class Feature:ID_FMP_CLASS_FEATURE_3538:1': 'ID_HOS_CLASS_FEATURE_GREENBLOOD_RECIPE',
    'Class Feature:ID_FMP_CLASS_FEATURE_3534': 'ID_FMP_CLASS_FEATURE_3535', // a guild, not a recipe
    'Class Feature:ID_CDJ_POWER_40006': 'ID_HOS_CLASS_FEATURE_ID_MOSS_RECIPE',
    'Class Feature:ID_CDJ_POWER_40007': 'ID_HOS_CLASS_FEATURE_BLOODROOT_RECIPE', // its power is no longer picked
  }, new Set(['ID_CDJ_POWER_40006']));
  assert.deepEqual(picks.map(k => [k.providerId, k.recipeName, k.itemId, k.inPlaceOfDaily]), [
    ['ID_CDJ_POWER_40006', 'Id Moss Recipe', 'ID_FMP_MAGIC_ITEM_10057', true],
    ['ID_FMP_CLASS_FEATURE_3538', 'Bloodroot Poison Recipe', 'ID_FMP_MAGIC_ITEM_10053', false],
    ['ID_FMP_CLASS_FEATURE_3538', 'Greenblood Oil Recipe', 'ID_FMP_MAGIC_ITEM_10055', false],
  ]);
});

test('vials a day: the Executioner\'s "prepare one / two / three vials" (most wins); a hybrid gets one per daily forgone', () => {
  assert.equal(vialsFromFeatureTexts(['During an extended rest, you can prepare one vial of a 1st-level assassin poison.']), 1);
  assert.equal(vialsFromFeatureTexts(['… prepare one vial …', 'During an extended rest, you can now prepare two vials of 1st-level assassin poison.']), 2);
  assert.equal(vialsFromFeatureTexts(['For each daily attack power you forgo, you can prepare one poison per day.']), 0, 'the hybrid\'s count is per pick, not this sentence');
  const picks = poisonRecipePicks(BUNDLE, {
    'Class Feature:ID_FMP_CLASS_FEATURE_3538:0': 'ID_HOS_CLASS_FEATURE_BLOODROOT_RECIPE',
    'Class Feature:ID_FMP_CLASS_FEATURE_3538:1': 'ID_HOS_CLASS_FEATURE_GREENBLOOD_RECIPE',
  }, new Set());
  assert.deepEqual(preparedPoisons(picks, 1), { vials: [{ itemId: 'ID_FMP_MAGIC_ITEM_10053', recipeName: 'Bloodroot Poison Recipe', count: 1 }], perDay: 1, notCarried: ['Greenblood Oil Recipe'] });
  assert.deepEqual(preparedPoisons(picks, 3).vials.map(v => v.count), [2, 1], 'three vials over two recipes, in the order learned');
  const hybrid = poisonRecipePicks(BUNDLE, { 'Class Feature:ID_CDJ_POWER_40006': 'ID_HOS_CLASS_FEATURE_ID_MOSS_RECIPE' }, new Set(['ID_CDJ_POWER_40006']));
  assert.deepEqual(preparedPoisons(hybrid, 0), { vials: [{ itemId: 'ID_FMP_MAGIC_ITEM_10057', recipeName: 'Id Moss Recipe', count: 1 }], perDay: 1, notCarried: [] });
});

test('"Assassin Poison,1" caps the recipe options at level 1 (the lookup strips the number; Dark Reaver is level 25)', () => {
  assert.equal(categoryLevelCap('Assassin Poison,1'), 1);
  assert.equal(categoryLevelCap('Assassin Poison,15'), 15);
  assert.equal(categoryLevelCap('Assassin Poison'), null);
  assert.equal(categoryLevelCap('ID_A,12'), null);
  assert.equal(categoryLevelCap('Eldritch Blast,Ability Choice'), null);
  assert.equal(withinLevelCap({ fields: { Level: '1' } }, 1), true);
  assert.equal(withinLevelCap({ fields: { Level: '25' } }, 1), false);
  assert.equal(withinLevelCap({ fields: { Level: '15' } }, 15), true);
  assert.equal(withinLevelCap({ fields: {} }, 1), true, 'no level: kept');
});
