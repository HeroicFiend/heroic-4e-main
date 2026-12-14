/** 0.8.342: the editor's copy of an official class (utils/classFork.ts) — the store side is in tests/store/homebrew-class-0842. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forkedClassFields, forkedClassRules, skillChoiceCountFromText } from '../../packages/client/src/utils/classFork.js';
import { parseClassSkillIds } from '../../packages/client/src/utils/homebrewResolve.js';

test('the skill count reads digits and words', () => {
  assert.equal(skillChoiceCountFromText('From the class skills list below, choose 4 trained skills at 1st level.'), 4);
  assert.equal(skillChoiceCountFromText('Stealth, Thievery. From the class skills list below, choose 4 more trained skills at 1st level.'), 4);
  assert.equal(skillChoiceCountFromText('Religion. From the class skills list below, choose three more trained skills at 1st level.'), 3);
  assert.equal(skillChoiceCountFromText(''), null);
});

test('the Rogue copy keeps its grants, build and at-will picks, and drops what the fields produce', () => {
  const rogue = [
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_GRANTS_ROGUE', type: 'Grants' } },
    { tag: 'select', attrs: { type: 'Power', number: '2', Category: '$$CLASS,at-will,1' } },
    { tag: 'textstring', attrs: { name: '_CLASSNAME', value: 'ID_FMP_CLASS_6' } },
    { tag: 'statadd', attrs: { name: '_LEVEL-ONE-HPS', value: '+12' } },
    { tag: 'statadd', attrs: { name: '_PER-LEVEL-HPS', value: '+5' } },
    { tag: 'statadd', attrs: { name: 'Healing Surges', value: '+6' } },
    { tag: 'select', attrs: { type: 'Build', number: '1', Category: '$$CLASS', optional: 'true' } },
    { tag: 'statadd', attrs: { name: 'Reflex Defense Class Bonus', value: '+2' } },
    { tag: 'select', attrs: { type: 'Skill Training', number: '4', Category: 'ID_FMP_CLASS_6' } },
  ] as any;
  const kept = forkedClassRules(rogue, 'ID_FMP_CLASS_6');
  assert.deepEqual(kept.map((r: any) => `${r.tag}:${r.attrs.name ?? r.attrs.type}`),
    ['grant:ID_INTERNAL_GRANTS_ROGUE', 'select:Power', 'select:Build']);
  assert.notEqual(kept[0], rogue[0], 'copies, never the cached rule objects');
});

test("the compendium's class fields land in the editor's", () => {
  const f = forkedClassFields({
    'Role': 'Striker. You dart in to attack…', 'Power Source': 'Martial. Your talents depend on…',
    'Hit Points at 1st Level': '12+ Constitution Score', 'Hit Points per Level Gained': '5',
    'Healing Surges': '6+ Constitution Modifier', 'Bonus to Defense': '+2 Reflex',
    'Class Skills': 'Acrobatics (Dex), Athletics (Str), Bluff (Cha)', 'Trained Skills': 'choose 4 more trained skills',
  });
  assert.deepEqual([f.role, f.powerSource, f.hpAtFirst, f.hpPerLevel, f.healingSurges, f.defenseBonuses, f.skillChoices],
    ['Striker', 'Martial', '12+ Constitution Score', '5', '6+ Constitution Modifier', '+2 Reflex', '4']);
  assert.deepEqual(parseClassSkillIds(f.classSkills),
    ['ID_INTERNAL_SKILL_TRAINING_ACROBATICS', 'ID_INTERNAL_SKILL_TRAINING_ATHLETICS', 'ID_INTERNAL_SKILL_TRAINING_BLUFF'],
    'the book format "Acrobatics (Dex)" reads as Acrobatics');
});
