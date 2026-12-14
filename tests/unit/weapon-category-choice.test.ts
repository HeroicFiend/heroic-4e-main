/**
 * 0.8.358 — a weapon proficiency "of your choice" among weapon categories (utils/weaponCategoryChoice.ts): the
 * backgrounds Gritty Sergeant and Noble Bred for War, the feat Battle Cleric Armaments.
 *
 * Run: node --import tsx --test tests/unit/weapon-category-choice.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { weaponCategoryIds, weaponOfProficiency, mergeWeaponProficiencyOptions } from '../../packages/client/src/utils/weaponCategoryChoice.js';

describe('a weapon proficiency of your choice, by weapon category', () => {
  it('reads the categories a select names — and only when every part is one', () => {
    assert.deepEqual(weaponCategoryIds('Simple|Military'), ['ID_INTERNAL_CATEGORY_SIMPLE', 'ID_INTERNAL_CATEGORY_MILITARY']);
    assert.deepEqual(weaponCategoryIds('Military'), ['ID_INTERNAL_CATEGORY_MILITARY']);
    assert.deepEqual(weaponCategoryIds(' military | Military '), ['ID_INTERNAL_CATEGORY_MILITARY']);
    assert.equal(weaponCategoryIds('Heavy Blade'), null, 'a weapon group is looked up by its own name');
    assert.equal(weaponCategoryIds('Simple|Heavy Blade'), null);
    assert.equal(weaponCategoryIds('ID_FMP_CLASS_FEATURE_777'), null);
    assert.equal(weaponCategoryIds(''), null);
    assert.equal(weaponCategoryIds(null), null);
  });

  it('lists each weapon once, by its own name, and never the placeholder', () => {
    const simple = [
      { internalId: 'ID_INTERNAL_PROFICIENCY_CHOOSE_NOTHING', name: 'Choose Nothing' },
      { internalId: 'P_DAGGER', name: 'Weapon Proficiency (Dagger)' },
      { internalId: 'P_CLUB', name: 'Weapon Proficiency (Club)' },
    ];
    const military = [
      { internalId: 'P_LONGSWORD', name: 'Weapon Proficiency (Longsword)' },
      { internalId: 'P_DAGGER', name: 'Weapon Proficiency (Dagger)' },
      { internalId: 'P_ARMOR', name: 'Armor Proficiency (Chainmail)' },
    ];
    assert.deepEqual(mergeWeaponProficiencyOptions([simple, military]).map(o => o.internalId), ['P_CLUB', 'P_DAGGER', 'P_LONGSWORD']);
    assert.equal(weaponOfProficiency('Weapon Proficiency (Longsword)'), 'Longsword');
    assert.equal(weaponOfProficiency('Weapon Proficiency (Dragontooth Shield (heroic tier))'), 'Dragontooth Shield (heroic tier)');
    assert.equal(weaponOfProficiency('Choose Nothing'), 'Choose Nothing');
  });

  it('the picker asks by category before it reads a pipe as a list of names, and the pick is held as a proficiency', () => {
    const picker = fs.readFileSync('packages/client/src/components/builder/InlineChoices.vue', 'utf8');
    const byCategory = picker.indexOf("sel.selectionType === 'Proficiency' ? weaponCategoryIds(category) : null");
    const pipe = picker.indexOf("if (category.includes('|')) {");
    assert.ok(byCategory > 0 && pipe > byCategory);
    const store = fs.readFileSync('packages/client/src/stores/builder-v3.ts', 'utf8');
    assert.match(store, /key\.startsWith\('Proficiency:'\) && chosenEntry\.internalId\.includes\('PROFICIENCY'\)/);
  });
});
