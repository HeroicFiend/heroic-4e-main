/**
 * A multiclass feat through the offline Character Builder (0.8.317, round 2).
 *
 * tests/parity/files/CB_Gold_L1_Multiclass_Ranger.dnd4e was built by hand in the builder: a Human Fighter 1
 * (Tempest build) who took Warrior of the Wild and trained Nature through it. Round-tripped through our
 * builder, the export put one of the fighter's skills at the <Level> root, and that alone made the builder
 * drop the whole class (bisected: removing it, and only it, brought the class back). Behind it: our builder
 * keeps one flat list of trained skills, and the export filled the Skill Training slots in list order, so
 * the feat's Nature landed in the Human's bonus-skill slot and a class skill had nowhere to go.
 *
 * The bundle fixture (tests/data/cb/multiclass-fighter-bundle.json) is the interpreter's entry bundles for
 * the Fighter class, the Human race and Warrior of the Wild, trimmed to their grant/select rules.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { layoutElement, layoutLines, planTrainings, type BundleEntry, type LayoutInput } from '../../packages/client/src/export/dnd4eLayout.ts';
import { parseDnd4eFile } from '../../packages/client/src/utils/importDnd4e.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const bundle = JSON.parse(readFileSync(here('../data/cb/multiclass-fighter-bundle.json'), 'utf8')) as Record<string, BundleEntry>;
const golden = readFileSync(here('../parity/files/CB_Gold_L1_Multiclass_Ranger.dnd4e'), 'utf8');

const FIGHTER = ['Athletics', 'Endurance', 'Heal', 'Intimidate', 'Streetwise'];
const RANGER = ['Acrobatics', 'Athletics', 'Dungeoneering', 'Endurance', 'Heal', 'Nature', 'Perception', 'Stealth'];
const categories = { ID_FMP_CLASS_3: FIGHTER, $$CLASS: FIGHTER, 'ranger class': RANGER };
const trained = ['Athletics', 'Endurance', 'Heal', 'Nature', 'Streetwise']; // the sheet's own (alphabetical) order

test('every trained skill lands in a slot that allows it: Nature under the feat, a fighter skill in the Human bonus slot', () => {
  const slots = [
    { key: 'class#0:0', category: 'ID_FMP_CLASS_3' }, { key: 'class#0:1', category: 'ID_FMP_CLASS_3' }, { key: 'class#0:2', category: 'ID_FMP_CLASS_3' },
    { key: 'human-bonus#0:0', category: '$$CLASS' },
    { key: 'feat#0:0', category: 'ranger class' },
  ];
  const plan = planTrainings(slots, trained, categories);
  assert.equal(plan.size, 5, 'all five trainings placed');
  for (const s of slots) {
    const skill = plan.get(s.key)!;
    assert.ok((categories as Record<string, string[]>)[s.category].includes(skill), `${skill} is allowed in ${s.category}`);
  }
  assert.ok(RANGER.includes(plan.get('feat#0:0')!));
  assert.equal(new Set(plan.values()).size, 5, 'no training used twice');
});

test('a training no slot allows is left out, never forced into a slot it cannot hold', () => {
  const plan = planTrainings([{ key: 'class#0:0', category: 'ID_FMP_CLASS_3' }], ['Arcana'], categories);
  assert.equal(plan.size, 0);
});

test('an unknown category counts as any skill; the plan is deterministic', () => {
  const a = planTrainings([{ key: 'x', category: 'something odd' }, { key: 'y', category: '' }], ['Heal', 'Arcana'], {});
  const b = planTrainings([{ key: 'x', category: 'something odd' }, { key: 'y', category: '' }], ['Heal', 'Arcana'], {});
  assert.deepEqual([...a], [...b]);
  assert.equal(a.size, 2);
});

test('the multiclass feat lays out as the builder wrote it: its skill pick, then Hunter\'s Quarry, CountsAsClass, Multiclass', () => {
  const input: LayoutInput = {
    entries: new Map(Object.entries(bundle)), choices: {}, nameOf: (id) => bundle[id]?.name,
    atWills: [], chosenTrainings: trained, feats: [], extraLanguages: [], raceAbilityBonuses: [],
    classBuild: null, className: 'Fighter', skillCategories: categories,
    trainingPlan: new Map([['ID_FMP_FEAT_336#0:0', 'Nature']]),
  };
  const node = layoutElement('ID_FMP_FEAT_336', input);
  assert.deepEqual(node.children.map(c => `${c.type}: ${c.name}`).slice(0, 1), ['Skill Training: Nature']);
  assert.deepEqual(node.children.map(c => c.type), ['Skill Training', 'Class Feature', 'CountsAsClass', 'Multiclass']);
  // The same shape as the builder's own save of this feat.
  const lines = layoutLines(node, 0, new Set(['Proficiency']));
  assert.ok(lines.some(l => /^\s+Power: Hunter's Quarry$/.test(l)), 'the quarry power nests under its class feature');
  assert.match(golden, /<RulesElement name="Warrior of the Wild" type="Feat"[^>]*>\s*<RulesElement name="Nature" type="Skill Training"/);
});

test('import: what a nested parent GRANTS is recorded as such (Hunter\'s Quarry under its class feature, the Tempest bonus feat)', () => {
  const parsed = parseDnd4eFile(golden);
  const nested = parsed.nestedPicks ?? [];
  assert.ok(nested.some(n => n.type === 'Power' && n.internalId === 'ID_FMP_POWER_5598' && n.parentInternalId === 'ID_FMP_CLASS_FEATURE_602'));
  const twd = nested.find(n => n.type === 'Feat' && /FEAT/.test(n.internalId) && n.parentInternalId !== 'ID_FMP_FEAT_336');
  assert.ok(twd, 'the Tempest technique\'s bonus feat is nested under its technique');
  // A pick directly under a <Level> is never "nested".
  assert.ok(!nested.some(n => n.internalId === 'ID_FMP_FEAT_336'));
});
