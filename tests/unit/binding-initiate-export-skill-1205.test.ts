/**
 * 0.8.363 (H7cvmyZ4 reopened): the skill a feat trains by a pick made on the Feats step is one answer
 * everywhere — the store holds it like a granted training (tests/store/binding-initiate-sheet-skill-1205.test.mts) —
 * and the .dnd4e export writes it in the feat's own Skill Training slot.
 *
 * Binding Initiate (prod ID_FMP_FEAT_3633): `select type="Skill Training" number="1" Category="ID_FMP_CLASS_821"`; the
 * Feats step records `Skill Training:ID_FMP_FEAT_3633` → ID_INTERNAL_SKILL_TRAINING_RELIGION. The sheet counts that
 * training as granted (not a Skills-step pick), so it is not among the layout's chosenTrainings: before this the slot
 * took the plan's next pick — nothing — and the file had an empty slot under the feat.
 *
 * Run: node --import tsx --test tests/unit/binding-initiate-export-skill-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { layoutElement, type BundleEntry, type LayoutConsumed, type LayoutInput } from '../../packages/client/src/export/dnd4eLayout.ts';

const FEAT: BundleEntry = {
  internalId: 'ID_FMP_FEAT_3633', name: 'Binding Initiate', elementType: 'Feat',
  rules: [
    { tag: 'grant', attrs: { name: 'ID_INTERNAL_MULTICLASS_MULTICLASS', type: 'Multiclass' } },
    { tag: 'select', attrs: { type: 'Skill Training', number: '1', Category: 'ID_FMP_CLASS_821' } },
  ],
} as BundleEntry;
const names: Record<string, string> = { ID_INTERNAL_MULTICLASS_MULTICLASS: 'Multiclass', ID_INTERNAL_SKILL_TRAINING_RELIGION: 'Religion' };

function input(choices: Record<string, string>, chosenTrainings: string[]): LayoutInput {
  return {
    entries: new Map([[FEAT.internalId, FEAT]]), choices, nameOf: id => names[id],
    atWills: [], chosenTrainings, feats: [], extraLanguages: [], raceAbilityBonuses: [], classBuild: null,
    className: 'Sorcerer', skillCategories: {}, trainingPlan: new Map(),
  };
}

test("the feat's recorded pick fills its Skill Training slot, outside the plan", () => {
  const inp = input({ 'Skill Training:ID_FMP_FEAT_3633': 'ID_INTERNAL_SKILL_TRAINING_RELIGION' }, ['Athletics', 'Bluff']);
  // The planning pass collects no slot for it: the plan's picks stay for the class's slots.
  const dry = { atWills: new Set(), trainings: new Set(), feats: new Set(), skillSlots: [] } as unknown as LayoutConsumed;
  layoutElement(FEAT.internalId, inp, dry);
  assert.deepEqual(dry.skillSlots, []);
  const consumed = { atWills: new Set(), trainings: new Set(), feats: new Set() } as unknown as LayoutConsumed;
  const node = layoutElement(FEAT.internalId, inp, consumed);
  const st = node.children.find(c => c.type === 'Skill Training');
  assert.equal(st?.name, 'Religion');
  assert.equal(st?.internalId, 'ID_INTERNAL_SKILL_TRAINING_RELIGION');
  assert.ok((consumed.trainings as Set<string>).has('Religion'));
});

test('unanswered on the Feats step, the slot still takes the plan (a pick made on the Skills step)', () => {
  const inp = input({}, ['Religion']);
  inp.trainingPlan = new Map([['ID_FMP_FEAT_3633#0:0', 'Religion']]);
  const node = layoutElement(FEAT.internalId, inp, { atWills: new Set(), trainings: new Set(), feats: new Set() } as unknown as LayoutConsumed);
  assert.equal(node.children.find(c => c.type === 'Skill Training')?.name, 'Religion');
});

test('the store holds a chosen training like a granted one, and the sheet reads the store\'s one answer', () => {
  const store = fs.readFileSync('packages/client/src/stores/builder-v3.ts', 'utf8');
  assert.match(store, /key\.startsWith\('Skill Training:'\) && chosenEntry\.internalId\.startsWith\('ID_INTERNAL_SKILL_TRAINING_'\)/);
  assert.match(store, /const trainedSkillSet = computed/);
  const sheet = fs.readFileSync('packages/client/src/composables/useSheetData.ts', 'utf8');
  assert.match(sheet, /const trainedSet = store\.trainedSkillSet/);
  assert.match(sheet, /const trained = trainedSet\.has\(name\)/);
});
