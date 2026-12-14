/**
 * 0.8.353 (B-RULES4, owed from B-RULES2 item 1): the theme picker judges prerequisites with the build context.
 * Before, /api/builder/themes took no context (getThemeOptions), so "Drow, any martial class or defender role"
 * (Melee-Magthere Champion, prod ID_TIV_THEME_DRAGON_MAGAZINE_413-5) was never judged. The 27 official themes with a
 * prerequisite (local compendium, Nov 6) use race names, class names, "any <source> class", a role, a skill, a raw
 * class id (Renegade Red Wizard: ID_FMP_CLASS_722 = Mage) and a raw subrace id (Knight of Synnoria:
 * ID_TIV_SUBRACE_DRAGON_405_1 = Llewyrr Elf (Eladrin)).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { themeVerdict, setPrereqIdNamesForTest, foldMulticlassRoles } from '../../packages/server/src/services/builder.ts';

type Any = any;
const MMC = 'Drow, any martial class or defender role';
const ROLES = new Map([['fighter', 'Defender'], ['warlock', 'Striker'], ['paladin', 'Defender']]);

test('Melee-Magthere Champion: the whole OR branch is judged against the build', () => {
  const drowFighter = { level: 1, raceName: 'Drow', className: 'Fighter', classRole: 'Defender', classPowerSource: 'Martial' } as Any;
  assert.equal(themeVerdict(MMC, drowFighter).eligible, true);
  const drowPaladin = { level: 1, raceName: 'Drow', className: 'Paladin', classRole: 'Defender', classPowerSource: 'Divine' } as Any;
  assert.equal(themeVerdict(MMC, drowPaladin).eligible, true, 'defender role meets the OR branch');
  const drowRogue = { level: 1, raceName: 'Drow', className: 'Rogue', classRole: 'Striker', classPowerSource: 'Martial' } as Any;
  assert.equal(themeVerdict(MMC, drowRogue).eligible, true, 'a martial class meets the OR branch');
  const drowWarlock = { level: 1, raceName: 'Drow', className: 'Warlock', classRole: 'Striker', classPowerSource: 'Arcane' } as Any;
  const w = themeVerdict(MMC, drowWarlock);
  assert.equal(w.eligible, false);
  assert.equal(w.eligibilityConfidence, 'full');
  assert.ok(w.eligibilityNote, 'a miss carries its reason');
  const mc = foldMulticlassRoles({ ...drowWarlock, multiclassTargets: ['Fighter'] }, ROLES);
  assert.equal(themeVerdict(MMC, mc).eligible, true, 'a fighter multiclass feat confers the role');
  const humanFighter = { level: 1, raceName: 'Human', className: 'Fighter', classRole: 'Defender', classPowerSource: 'Martial' } as Any;
  assert.equal(themeVerdict(MMC, humanFighter).eligible, false, 'the race half is judged too');
});

test('race, source, skill themes', () => {
  const ctx = (o: Any) => ({ level: 1, ...o }) as Any;
  assert.equal(themeVerdict('Drow, any arcane class', ctx({ raceName: 'Drow', className: 'Wizard', classPowerSource: 'Arcane' })).eligible, true);
  assert.equal(themeVerdict('Drow, any arcane class', ctx({ raceName: 'Drow', className: 'Cleric', classPowerSource: 'Divine' })).eligible, false);
  assert.equal(themeVerdict('Human or half-elf.', ctx({ raceName: 'Half-Elf' })).eligible, true);
  assert.equal(themeVerdict('Human or half-elf.', ctx({ raceName: 'Dwarf' })).eligible, false);
  assert.equal(themeVerdict('trained in Diplomacy', ctx({ trainedSkills: ['Diplomacy'] })).eligible, true);
  assert.equal(themeVerdict('trained in Diplomacy', ctx({ trainedSkills: ['Stealth'] })).eligible, false);
  assert.equal(themeVerdict('Wizard or sorcerer', ctx({ className: 'Sorcerer' })).eligible, true);
  assert.equal(themeVerdict('Wizard or sorcerer', ctx({ className: 'Fighter' })).eligible, false);
  assert.equal(themeVerdict(null, ctx({})).eligible, true, 'no prerequisite: offered');
});

test('raw ids: a class id is judged against classId, a subrace id against the granted names', () => {
  setPrereqIdNamesForTest([['ID_TIV_SUBRACE_DRAGON_405_1', 'Llewyrr Elf (Eladrin)']], [['ID_FMP_CLASS_722', 'Mage'], ['ID_FMP_CLASS_6', 'Wizard']]);
  assert.equal(themeVerdict('ID_FMP_CLASS_722', { level: 1, className: 'Mage', classId: 'ID_FMP_CLASS_722' } as Any).eligible, true);
  const wiz = themeVerdict('ID_FMP_CLASS_722', { level: 1, className: 'Wizard', classId: 'ID_FMP_CLASS_6' } as Any);
  assert.equal(wiz.eligible, false);
  assert.match(wiz.eligibilityNote, /Requires Mage/);
  const noId = themeVerdict('ID_FMP_CLASS_722', { level: 1, className: 'Wizard' } as Any);
  assert.notEqual(noId.eligibilityConfidence, 'full', 'no class id in the context: not a confirmed verdict');
  const llewyrr = themeVerdict('ID_TIV_SUBRACE_DRAGON_405_1', { level: 1, raceName: 'Eladrin', classFeatureNames: ['Llewyrr Elf (Eladrin)'] } as Any);
  assert.equal(llewyrr.eligible, true);
  const plain = themeVerdict('ID_TIV_SUBRACE_DRAGON_405_1', { level: 1, raceName: 'Eladrin', classFeatureNames: ['Fey Origin'] } as Any);
  assert.equal(plain.eligible, false);
  assert.match(plain.eligibilityNote, /Llewyrr Elf/);
});
