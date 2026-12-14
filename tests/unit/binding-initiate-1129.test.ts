/**
 * Binding Initiate (H7cvmyZ4 — "does not allow selection of all relevant skills"; "the At-Will Powers
 * from the Binder should be added as encounter powers"). Rule shapes are prod's entry bundles (2026-11-29):
 *   Binding Initiate ID_FMP_FEAT_3633: select Skill Training number=1 Category="ID_FMP_CLASS_821" (the binder's list —
 *     Arcana, Bluff, Dungeoneering, History, Insight, Intimidate, Religion, Streetwise, Thievery); grants rod and wand
 *     proficiency; select Class Feature (the pact boon).
 *   Star Pact (Binding Initate) ID_FMP_FEAT_3633_STARPACT: grant ID_FMP_POWER_13912 (Hidden Lore) + 13913 (Mind Shadows),
 *     each with modify name=<id> type=Power Field="Power Usage" value="Encounter".
 * Verified in a headless browser (dragonborn sorcerer 6): Religion picked on the Feats step reads trained (+8) on the
 * Skills step and the open count drops; unpicked there, the Skills step offers Religion as a Binding Initiate pick; the
 * store's usage overrides give both pact powers Encounter.
 *
 * Run: node --import tsx --test tests/unit/binding-initiate-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { answersFor, classIdsOfSkillCategory, openSkillPicks, primarySkillSelect, splitAnsweredSkillPicks } from '../../packages/client/src/utils/featSkillPicks.ts';
import { directPowerUsage, directPowerUsages } from '../../packages/client/src/utils/directPowerUsage.ts';

const CLASS = { selectionType: 'Skill Training', sourceEntryId: 'ID_FMP_CLASS_128', category: 'ID_FMP_CLASS_128', count: 3 };
const FEAT = { selectionType: 'Skill Training', sourceEntryId: 'ID_FMP_FEAT_3633', category: 'ID_FMP_CLASS_821', count: 1 };
const names: Record<string, string> = { ID_INTERNAL_SKILL_TRAINING_RELIGION: 'Religion', ID_FMP_POWER_13912: 'Hidden Lore', ID_FMP_POWER_13913: 'Mind Shadows' };
const nameOf = (id: string) => names[id];

test("the class's own select stays the primary; the feat's is a class-list pick", () => {
  assert.equal(primarySkillSelect([FEAT, CLASS]), CLASS);
  assert.deepEqual(classIdsOfSkillCategory('ID_FMP_CLASS_821'), ['ID_FMP_CLASS_821']);
  assert.deepEqual(classIdsOfSkillCategory('ID_FMP_HYBRID_CLASS_441|ID_FMP_CLASS_3'), ['ID_FMP_HYBRID_CLASS_441', 'ID_FMP_CLASS_3']);
  assert.deepEqual(classIdsOfSkillCategory('ID_FMP_SKILL_2|ID_FMP_SKILL_18'), []);
  assert.deepEqual(classIdsOfSkillCategory('bard class'), []);
});

test('Religion picked on the Feats step is trained and closes the pick; the class picks stay open', () => {
  const rc = { 'Skill Training:ID_FMP_FEAT_3633': 'ID_INTERNAL_SKILL_TRAINING_RELIGION' };
  const { answeredSkills, open } = splitAnsweredSkillPicks([CLASS, FEAT], CLASS, rc, nameOf);
  assert.deepEqual([...answeredSkills], ['Religion']);
  assert.deepEqual(open, [CLASS]);
  assert.equal(openSkillPicks([CLASS, FEAT], rc, nameOf).total, 3);
  // Unanswered: still open on the Skills step.
  assert.equal(openSkillPicks([CLASS, FEAT], {}, nameOf).total, 4);
});

test('answer keys: several picks by index, a category-suffixed key, and non-id values ignored', () => {
  const two = { ...FEAT, count: 2 };
  assert.deepEqual(answersFor(two, { 'Skill Training:ID_FMP_FEAT_3633:0': 'ID_INTERNAL_SKILL_TRAINING_RELIGION', 'Skill Training:ID_FMP_FEAT_3633:1': 'ID_INTERNAL_SKILL_TRAINING_STREETWISE' }, nameOf), ['Religion', 'Streetwise']);
  assert.deepEqual(answersFor(FEAT, { 'Skill Training:ID_FMP_FEAT_3633:ID_FMP_CLASS_821': 'ID_INTERNAL_SKILL_TRAINING_RELIGION' }, nameOf), ['Religion']);
  assert.deepEqual(answersFor(FEAT, { 'Skill Training:ID_FMP_FEAT_3633': 'Religion' }, nameOf), []);
  const { open } = splitAnsweredSkillPicks([CLASS, two], CLASS, { 'Skill Training:ID_FMP_FEAT_3633:0': 'ID_INTERNAL_SKILL_TRAINING_RELIGION' }, nameOf);
  assert.equal(open.find(s => s.sourceEntryId === 'ID_FMP_FEAT_3633')?.count, 1, 'one of two still open');
});

test('a pact power named by id is an encounter power; select-scoped and non-usage rows are not read here', () => {
  const rows = [
    { targetName: 'ID_FMP_POWER_13912', targetType: 'Power', field: 'Power Usage', value: 'Encounter' },
    { targetName: 'ID_FMP_POWER_13913', targetType: 'Power', field: 'Power Usage', value: 'Encounter' },
    { targetName: 'ID_FMP_POWER_13912', targetType: 'Power', field: 'Display', value: 'Warlock Utility' },
    { targetName: '', field: 'Power Usage', value: 'Encounter', selectTarget: 'Dilettante' },
  ];
  const m = directPowerUsages(rows, nameOf);
  assert.equal(m.get('id_fmp_power_13912'), 'Encounter');
  assert.equal(m.get('hidden lore'), 'Encounter');
  assert.equal(m.get('mind shadows'), 'Encounter');
  assert.equal(m.size, 4);
  assert.equal(directPowerUsage({ targetName: 'ID_X', targetType: 'Power', field: 'Power Usage', value: 'Daily', selectTarget: 'S' }), null);
  assert.equal(directPowerUsage({ targetName: 'ID_X', targetType: 'Power', field: 'Power Usage', value: 'sometimes' }), null);
  // Initiate of the Faith's Healing Word, by id.
  assert.equal(directPowerUsage({ targetName: 'ID_FMP_POWER_1455', targetType: 'Power', field: 'Power Usage', value: 'Daily' }), 'Daily');
});

test('the store, the sheet, the delve seat and the Skills step read these', () => {
  const store = fs.readFileSync('packages/client/src/stores/builder-v3.ts', 'utf8');
  assert.match(store, /const out = directPowerUsages\(context\.value\.modifications/);
  // The delve seat reads the rule through powerModifyRow (lane E1's reader, which the merge kept for both lanes): a
  // Power Usage modify that names a power is the card's usage.
  assert.match(fs.readFileSync('packages/client/src/proving/heroSetup.ts', 'utf8'), /powerModifyRow\(\(rule\.attrs \?\? \{\}\) as Record<string, string>, root\.id\)/);
  assert.match(fs.readFileSync('packages/client/src/proving/powerModifyRow.ts', 'utf8'), /f === 'power usage' && value \? \{ usageOverride: true \}/);
  const skills = fs.readFileSync('packages/client/src/components/builder/steps/SkillsStep.vue', 'utf8');
  assert.match(skills, /splitAnsweredSkillPicks\(allSkillSelections\.value/);
  assert.match(skills, /classIdsOfSkillCategory\(s\.category\)/);
  assert.match(fs.readFileSync('packages/client/src/pages/BuilderPage.vue', 'utf8'), /openSkillPicks\(/);
});
