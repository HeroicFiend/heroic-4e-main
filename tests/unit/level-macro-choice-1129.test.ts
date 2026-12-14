/**
 * utils/levelMacroChoice.ts — `$$LEVEL` power picks (n7dAxGbC "Skill Power Feat choice unselectable").
 * Rule shapes are the Character Builder's (combined.dnd40.xml) and prod's entry bundle (2026-11-29):
 *   Skill Power ID_FMP_FEAT_2618 `select type=Power number=1 Category="$$LEVEL,Skill Power"` (Skill Swap the same);
 *   Tome of Readiness `Category="$$LEVEL,ID_FMP_CLASS_9,encounter"`; Monastic Perfection, Martial Cross-Training,
 *   Scoundrel Training the same shape with their classes.
 * Option rows as prod's /api/interpreter/category-options/Skill%20Power answers them (fields.Display, Level, Prerequisite).
 *
 * Run: node --import tsx --test tests/unit/level-macro-choice-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { filterLevelMacroOptions, parseLevelMacroCategory, skillOfSkillPower } from '../../packages/client/src/utils/levelMacroChoice.ts';

const opt = (id: string, name: string, fields: Record<string, unknown>) => ({ internalId: id, name, fields });
const SKILL_POWERS = [
  opt('ID_FMP_POWER_9295', 'Agile Recovery', { Level: '2', Display: 'Acrobatics Utility 2', 'Power Type': 'Utility', Prerequisite: 'You must be trained in Acrobatics.' }),
  opt('ID_X_EXEMPLAR', 'Exemplar of Valor', { Level: '2', Display: 'Endurance Utility 2', 'Power Type': 'Utility' }),
  opt('ID_X_KORD', "Kord's Force", { Level: '6', Display: 'Athletics Utility 6', 'Power Type': 'Utility' }),
  opt('ID_X_STRAT', "Strategist's Epiphany", { Level: '2', Display: 'History Utility 2', 'Power Type': 'Utility' }),
  opt('ID_X_ACRO10', 'Acrobat Ten', { Level: '10', Display: 'Acrobatics Utility 10', 'Power Type': 'Utility' }),
];

test('the macro is read off the category; the rest is what the option lookup answers', () => {
  assert.deepEqual(parseLevelMacroCategory('$$LEVEL,Skill Power'), { lookup: 'Skill Power', skillPower: true, attackOnly: false });
  assert.deepEqual(parseLevelMacroCategory('$$LEVEL,ID_FMP_CLASS_9,encounter'),
    { lookup: 'ID_FMP_CLASS_9,ID_INTERNAL_CATEGORY_ENCOUNTER', skillPower: false, attackOnly: true });
  assert.deepEqual(parseLevelMacroCategory('$$LEVEL,ID_FMP_CLASS_362,encounter')?.lookup, 'ID_FMP_CLASS_362,ID_INTERNAL_CATEGORY_ENCOUNTER');
  assert.equal(parseLevelMacroCategory('$$CLASS,encounter,3'), null);
  assert.equal(parseLevelMacroCategory('Skill Power'), null);
  assert.equal(parseLevelMacroCategory('$$LEVEL'), null);
  assert.equal(parseLevelMacroCategory(null), null);
});

test("a skill power's skill comes from its Display, else from its prerequisite", () => {
  assert.equal(skillOfSkillPower({ Display: 'Acrobatics Utility 2' }), 'Acrobatics');
  assert.equal(skillOfSkillPower({ Display: 'Dungeoneering Utility 16' }), 'Dungeoneering');
  assert.equal(skillOfSkillPower({ Prerequisite: 'You must be trained in Streetwise.' }), 'Streetwise');
  assert.equal(skillOfSkillPower({}), null);
});

test('Skill Power offers skill powers of your level or lower from skills you are trained in', () => {
  const macro = parseLevelMacroCategory('$$LEVEL,Skill Power')!;
  const trained = new Set(['Acrobatics', 'Athletics', 'Endurance']);
  const names = (lv: number, selectedId: string | null = null) => filterLevelMacroOptions(SKILL_POWERS, macro,
    { level: lv, isTrained: s => trained.has(s), selectedId }).map(o => o.name);
  assert.deepEqual(names(4), ['Agile Recovery', 'Exemplar of Valor']);
  assert.deepEqual(names(10), ['Agile Recovery', 'Exemplar of Valor', "Kord's Force", 'Acrobat Ten']);
  // History is untrained: never offered, at any level.
  assert.ok(!names(30).includes("Strategist's Epiphany"));
  // A pick already made stays listed (a level drop or a retrained skill does not hide it).
  assert.ok(names(2, 'ID_X_KORD').includes("Kord's Force"));
});

test('a class list offers attack powers of your level or lower (Tome of Readiness: "encounter attack power")', () => {
  const macro = parseLevelMacroCategory('$$LEVEL,ID_FMP_CLASS_6,encounter')!;
  const rows = [
    opt('A', 'Low Attack', { Level: '3', 'Power Type': 'Attack', 'Power Usage': 'Encounter' }),
    opt('B', 'High Attack', { Level: '13', 'Power Type': 'Attack', 'Power Usage': 'Encounter' }),
    opt('C', 'Encounter Utility', { Level: '2', 'Power Type': 'Utility', 'Power Usage': 'Encounter' }),
  ];
  assert.deepEqual(filterLevelMacroOptions(rows, macro, { level: 7, isTrained: () => false }).map(o => o.name), ['Low Attack']);
});

test('the choice panel reads the macro and no longer treats a $$LEVEL class pick as a slot', () => {
  const src = readFileSync(new URL('../../packages/client/src/components/builder/InlineChoices.vue', import.meta.url), 'utf8');
  assert.match(src, /parseLevelMacroCategory\(category\)/);
  assert.match(src, /startsWith\('\$\$LEVEL'\)/);
});
