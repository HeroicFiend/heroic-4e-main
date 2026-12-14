/**
 * 0.8.339 — two builder fixes from the Oct 11 catch-up:
 *  - a user (l5KIqZfT): Armor Finesse ("You ignore the check penalty for wearing armor") is four `Armor Penalty`
 *    statadds — type Hide/Chain/Scale/Plate, value 0. The sheet's check penalty read the armor rows alone and never
 *    saw them; `armorFinesseTypes` reads the context's bonuses and `totalArmorCheckPenalty` zeroes the matching
 *    armor's penalty (never the shield's).
 *  - users (Discord): a .part element's <Category> ids are how a pack's class features find their
 *    options; `rawToHomebrewEntry` now keeps them as `fields.Category` so `homebrewOptionsInCategory` can match.
 *
 * Run: node --import tsx --test tests/unit/armor-finesse-and-part-categories-1011.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { armorFinesseTypes, totalArmorCheckPenalty } from '../../packages/shared/src/rules/skills.ts';
import { rawToHomebrewEntry, type ParsedRulesElement } from '../../packages/client/src/utils/partFile.ts';

const plate = { id: 'a', equippedSlot: 'armor', checkPenalty: -2, armorCategory: 'Plate', name: 'Battleforged Plate Armor +2' };
const heavyShield = { id: 's', equippedSlot: 'shield', checkPenalty: -2, name: 'Shield of Deflection (heavy shield)' };

test('without the feat: plate −2 and a heavy shield −2 make −4', () => {
  assert.equal(totalArmorCheckPenalty([plate, heavyShield]), -4);
  assert.equal(totalArmorCheckPenalty([plate, heavyShield], new Set()), -4);
});

test('Armor Finesse: the plate penalty is ignored, the shield keeps its own', () => {
  const types = armorFinesseTypes([
    { value: 0, type: 'hide' }, { value: 0, type: 'chain' }, { value: 0, type: 'scale' }, { value: 0, type: 'plate' },
  ]);
  assert.deepEqual([...types].sort(), ['chain', 'hide', 'plate', 'scale']);
  assert.equal(totalArmorCheckPenalty([plate, heavyShield], types), -2);
  // The armor type can come from the row's type word or its name.
  assert.equal(totalArmorCheckPenalty([{ ...plate, armorCategory: undefined, armorType: 'plate' }, heavyShield], types), -2);
  assert.equal(totalArmorCheckPenalty([{ ...plate, armorCategory: undefined }, heavyShield], types), -2);
  // Chainmail is the chain type.
  assert.equal(totalArmorCheckPenalty([{ id: 'c', equippedSlot: 'armor', checkPenalty: -1, armorCategory: 'Chainmail' }], types), 0);
});

test('a non-zero Armor Penalty bonus is not a feat zeroing anything', () => {
  const types = armorFinesseTypes([{ value: -1, type: 'plate' }]);
  assert.equal(types.size, 0);
  assert.equal(totalArmorCheckPenalty([plate], types), -2);
});

test('an imported element keeps its <Category> ids as fields.Category', () => {
  const raw: ParsedRulesElement = {
    type: 'Class Feature', internalId: 'ID_SRJ_CLASS_FEATURE_4_A', name: 'Alloyed Mind Blade', source: 'Soulknife',
    flavor: null, description: 'A shaped blade.', prereqs: null, printPrereqs: null,
    specifics: { 'Short Description': 'Shape your mind blade as a heavy blade.' },
    rules: [], categoryRefs: ['ID_SRJ_CLASS_FEATURE_4', 'ID_INTERNAL_CATEGORY_UTILITY'],
  } as unknown as ParsedRulesElement;
  const draft = rawToHomebrewEntry(raw);
  assert.equal(draft.fields['Category'], 'ID_SRJ_CLASS_FEATURE_4,ID_INTERNAL_CATEGORY_UTILITY');
  // A Category specific the file already printed is kept as written.
  const printed = rawToHomebrewEntry({ ...raw, specifics: { ...raw.specifics, Category: 'ID_PRINTED' } } as ParsedRulesElement);
  assert.equal(printed.fields['Category'], 'ID_PRINTED');
  // No refs, no field.
  const none = rawToHomebrewEntry({ ...raw, categoryRefs: [] } as ParsedRulesElement);
  assert.equal(none.fields['Category'], undefined);
});
