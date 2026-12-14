/**
 * 0.8.347 — the Oct 20 Discord asks and tickets:
 *  - a user (wFuGRZ1YbbocHOM0tLNW follow-ups, qqtX1gzFz9A8cDC9kJ6g): temporary hit points from powers, the
 *    designation token found by name, dice tumbling once;
 *  - a user (#homebrew, LBfYWOB1vtCekiS0AseJ): a race's ability bonuses with an Internal ID or after a
 *    .part round trip, Counts As, a path copied from an official one.
 *
 * Run: node --import tsx --test tests/unit/tickets-0847.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTempHpGrants, tempHpAmount } from '../../packages/shared/src/rules/tempHpRiders.js';
import { validateHomebrewEntry } from '../../packages/shared/src/homebrewValidation.js';
import { countsAsId, countsAsDisplayName, splitCountsAs } from '../../packages/client/src/utils/countsAs.js';
import {
  homebrewEntryToBundle, importedRaceGapRules, isPartImport, looksLikeIdList, countsAsRules,
} from '../../packages/client/src/utils/homebrewResolve.js';
import { exportRulesFor } from '../../packages/client/src/utils/homebrewPackTransfer.js';

const ctx = { level: 1, abilities: { Str: 16, Cha: 14, Con: 12, Wis: 10 } };

test('temporary hit points: the corpus phrasings reduce to a recipient and a number', () => {
  // Strike of Hope (Paladin at-will), verbatim from the compendium.
  const hope = parseTempHpGrants('1[W] + Strength modifier radiant damage. One ally within 5 squares of you gains temporary hit points equal to your Charisma modifier. If the ally is bloodied, the temporary hit points increase by 5.\r\tLevel 21: 2[W] + Strength modifier radiant damage.', ctx);
  assert.equal(hope.length, 1);
  assert.deepEqual({ who: hope[0].who, amount: hope[0].amount, range: hope[0].range, bloodied: hope[0].bloodiedBonus },
    { who: 'ally', amount: 2, range: 5, bloodied: 5 });
  // Vampiric Embrace: "…, and you gain 5 temporary hit points."
  const embrace = parseTempHpGrants('2d8 + Charisma modifier necrotic damage, and you gain 5 temporary hit points. Level 11: 10 temporary hit points.', ctx);
  assert.equal(embrace.length, 1);
  assert.deepEqual([embrace[0].who, embrace[0].amount, embrace[0].range], ['self', 5, null]);
  // The Level 11 line counts at 11.
  const at11 = parseTempHpGrants('You gain 5 temporary hit points. Level 11: You gain 10 temporary hit points.', { ...ctx, level: 11 });
  assert.deepEqual(at11.map(g => g.amount), [5, 10]);
  // Caster and allies together, with a distance.
  const all = parseTempHpGrants('You and each ally within 3 squares of you gain 5 temporary hit points.', ctx);
  assert.deepEqual([all[0].who, all[0].amount, all[0].range], ['selfAndAllies', 5, 3]);
  // A utility on an ally.
  const target = parseTempHpGrants('The target gains temporary hit points equal to 5 + your Wisdom modifier.', ctx);
  assert.deepEqual([target[0].who, target[0].amount], ['target', 5]);
  // Fail closed: words that are not a number come back as null, never a guess.
  const unknown = parseTempHpGrants('You gain temporary hit points equal to the damage dealt.', ctx);
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].amount, null);
  assert.equal(parseTempHpGrants('The target is dazed (save ends).', ctx).length, 0);
  assert.equal(tempHpAmount('one-half your level', { level: 7 }), 3);
  assert.equal(tempHpAmount('your Strength modifier + 2', ctx), 5);
});

test('the table finds the designation token by name and lands temporary hit points (source pins)', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  // tryDesignation reads the selected character's token through the by-id-then-by-name helper.
  assert.match(src, /function selectedCharacterToken\(\): MapToken \| null/);
  assert.match(src, /\?\? selectedCharacterToken\(\)\n\s+\?\? myToken\.value;\n\s+if \(!me\) \{\n\s+\/\/ Nothing to designate from/);
  // Target on map aims a designation card by its own reach.
  assert.match(src, /const designation = DESIGNATIONS\[power\.name\.trim\(\)\.toLowerCase\(\)\];\n\s+if \(designation\) \{\n\s+const ok = aoeTargeting\.startTargeting\(power, designation\.range/);
  // The dice watcher skips the echo of a roll this client already tumbled.
  assert.match(src, /if \(dice\.locallyShown\.has\(r\.id\)\) continue;/);
  assert.equal((src.match(/shownLocally: true,/g) ?? []).length, 2);
  // Temporary hit points ride the resolution and the effect-only paths.
  assert.match(src, /applyTempHpRiders\(attackerTok, power, fields, anyHit, targets\)/);
  assert.match(src, /x\.kind === 'temp-hp' && !autoApprovedPrompts\.has\(x\.id\)/);
  const dice = readFileSync(new URL('../../packages/client/src/composables/useDice.ts', import.meta.url), 'utf8');
  assert.match(dice, /if \(opts\?\.shownLocally\) \{\n\s+id = newDiceRollId\(campaignId\);\n\s+noteLocallyShown\(id\);/);
  const effects = readFileSync(new URL('../../packages/client/src/composables/useTokenEffects.ts', import.meta.url), 'utf8');
  assert.match(effects, /async function grantTempHp\(token: MapToken, amount: number, source\?: string\)/);
  assert.match(effects, /tempHp: monsterTemp,/);
});

test('Power Card Studio: colour headers in print is a persisted toggle with an ink-saver fallback (source pins)', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/PowerCardStudioPage.vue', import.meta.url), 'utf8');
  assert.match(src, /const printColorHeaders = ref\(true\);/);
  assert.match(src, /printColorHeaders: printColorHeaders\.value, cards: cards\.value/);
  assert.match(src, /if \(typeof data\.printColorHeaders === 'boolean'\) printColorHeaders\.value = data\.printColorHeaders;/);
  assert.equal((src.match(/'print-sheet--color': printColorHeaders, 'print-sheet--ink': !printColorHeaders/g) ?? []).length, 2);
  assert.match(src, /\.print-sheet--color, \.print-sheet--color :deep\(\*\) \{ -webkit-print-color-adjust: exact; print-color-adjust: exact; \}/);
  assert.match(src, /\.print-sheet--ink :deep\(\.pc-header\)/);
});

// ── a user's race, as it stood on the live site (Revenant Shade): a .part import whose bonuses live in the
// "Ability Bonuses" text; the rules carry the trait grants and (after the author's later edit) typed ability statadds. ──
const SHADE_RACE_FIELDS = {
  Size: 'Medium', Speed: '6', Languages: 'Common, one additional language',
  'Ability Bonuses': '+4 Dexterity, +2 Charisma, +2 Constitution',
  'Racial Traits': 'Dark Reaping, Unnatural Vitality, Undead, Shade Form, Shadows Grasp',
  Vision: 'Darkvision', 'Skill Bonuses': '+2 Stealth, +2 Intimidate, +2 Endurance',
};
const TRAIT_GRANTS = [
  { tag: 'grant', attrs: { name: 'ID_FMP_RACIAL_TRAIT_1870', type: 'Racial Trait' } },
  { tag: 'grant', attrs: { name: 'ID_FMP_RACIAL_TRAIT_1868', type: 'Racial Trait' } },
];
const raceEntry = (over: Record<string, unknown>) => ({
  id: 'r1', name: 'Revenant Shade', category: 'race', fields: SHADE_RACE_FIELDS, flavor: null, description: '',
  ...over,
}) as unknown as Parameters<typeof homebrewEntryToBundle>[0];

const abilityAdds = (rules: Array<{ tag: string; attrs: Record<string, string> }>) =>
  rules.filter(r => r.tag === 'statadd' && /^(Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma)$/.test(r.attrs.name))
    .map(r => `${r.attrs.name}${r.attrs.value}`).sort();

test('a .part import whose ability bonuses sit only in the text gets them from the text — once', () => {
  const imported = raceEntry({ sourceInternalId: 'ID_H4E_SAMPLE_REALMS_006', sourceXml: '<RulesElement/>', rules: TRAIT_GRANTS });
  assert.equal(isPartImport(imported), true);
  const root = homebrewEntryToBundle(imported, 'Sample-Realms')[0];
  assert.deepEqual(abilityAdds(root.rules as never), ['Charisma+2', 'Constitution+2', 'Dexterity+4']);
  // Skill bonuses too; the traits stay the import's own grants (no synthesized text traits).
  assert.ok(root.rules.some(r => r.tag === 'statadd' && r.attrs.name === 'Stealth Misc'));
  assert.ok(!root.rules.some(r => r.tag === 'grant' && String(r.attrs.name).includes('#trait')));
  // With the typed statadds in the rules, the text adds nothing on top.
  const typed = raceEntry({
    sourceInternalId: 'ID_H4E_SAMPLE_REALMS_006', sourceXml: '<RulesElement/>',
    rules: [...TRAIT_GRANTS,
      { tag: 'statadd', attrs: { name: 'Dexterity', value: '+4', type: 'Racial' } },
      { tag: 'statadd', attrs: { name: 'Constitution', value: '+2', type: 'Racial' } },
      { tag: 'statadd', attrs: { name: 'Charisma', value: '+2', type: 'Racial' } }],
  });
  assert.deepEqual(abilityAdds(homebrewEntryToBundle(typed, 'Sample-Realms')[0].rules as never), ['Charisma+2', 'Constitution+2', 'Dexterity+4']);
  // A CBLoader race that already writes a Race Ability Bonus select keeps it alone.
  const gaps = importedRaceGapRules({ 'Ability Scores': '+2 Constitution, +2 Strength or +2 Wisdom' },
    [{ tag: 'statadd', attrs: { name: 'Constitution', value: '+2' } }, { tag: 'select', attrs: { type: 'Race Ability Bonus', number: '1', Category: 'Strength|Wisdom' } }] as never);
  assert.equal(gaps.filter(r => r.tag === 'statadd' || r.tag === 'select').length, 0);
});

test('an entry written in the editor keeps its fields applied when it carries an Internal ID', () => {
  const authored = raceEntry({ sourceInternalId: 'ID_MYPACK_RACE_1', rules: [] });
  assert.equal(isPartImport(authored), false);
  const root = homebrewEntryToBundle(authored, 'My Pack')[0];
  assert.deepEqual(abilityAdds(root.rules as never), ['Charisma+2', 'Constitution+2', 'Dexterity+4']);
  assert.ok(root.rules.some(r => r.tag === 'statadd' && r.attrs.name === 'Speed' && r.attrs.value === '+6'));
  assert.ok(root.rules.some(r => r.tag === 'grant' && r.attrs.name === 'ID_INTERNAL_SIZE_MEDIUM'));
  // The original id is still answerable by other entries of the pack.
  assert.ok(root.rules.some(r => r.tag === 'grant' && r.attrs.name === 'ID_MYPACK_RACE_1' && r.attrs.type === 'Alias'));
  // A race with a Grant row for one official trait and a "Name: text" traits box keeps BOTH kinds of trait.
  const mixed = raceEntry({
    sourceInternalId: 'ID_MYPACK_RACE_2',
    fields: { ...SHADE_RACE_FIELDS, 'Racial Traits': 'Dark Reaping: Once per encounter, add 1d8 necrotic damage.' },
    rules: [TRAIT_GRANTS[0]],
  });
  const mixedRoot = homebrewEntryToBundle(mixed, 'My Pack')[0];
  assert.ok(mixedRoot.rules.some(r => r.tag === 'grant' && r.attrs.name === 'ID_FMP_RACIAL_TRAIT_1870'));
  assert.ok(mixedRoot.rules.some(r => r.tag === 'grant' && String(r.attrs.name).includes('#trait0')));
});

test('Counts As mints the engine’s own counts-as grants and reads back as names', () => {
  assert.equal(countsAsId('race', 'Dragonborn'), 'ID_INTERNAL_COUNTSASRACE_DRAGONBORN');
  assert.equal(countsAsId('class', 'Avenging Assassin'), 'ID_INTERNAL_COUNTSASCLASS_AVENGING_ASSASSIN');
  assert.deepEqual(splitCountsAs('Avenger, Assassin and Rogue'), ['Avenger', 'Assassin', 'Rogue']);
  const rules = countsAsRules('class', 'Avenger, Assassin');
  assert.deepEqual(rules.map(r => `${r.attrs.type}:${r.attrs.name}`),
    ['CountsAsClass:ID_INTERNAL_COUNTSASCLASS_AVENGER', 'CountsAsClass:ID_INTERNAL_COUNTSASCLASS_ASSASSIN']);
  // The official map wins; a homebrew-minted id falls back to its registered name; a stranger to both reads its tail.
  assert.equal(countsAsDisplayName('ID_INTERNAL_COUNTSASCLASS_AVENGER', { ID_INTERNAL_COUNTSASCLASS_AVENGER: 'Avenger' }), 'Avenger');
  assert.equal(countsAsDisplayName('ID_INTERNAL_COUNTSASCLASS_AVENGING_ASSASSIN', {}), 'Avenging Assassin');
  assert.equal(countsAsDisplayName('ID_INTERNAL_COUNTSASRACE_HALF-ELF', {}), 'Half-elf');
  assert.equal(countsAsDisplayName('ID_FMP_FEAT_1', {}), null);
  // On the race and class bundles — for an editor entry and an import alike.
  const race = homebrewEntryToBundle(raceEntry({ fields: { ...SHADE_RACE_FIELDS, 'Counts As': 'Dragonborn' }, rules: [] }), 'P')[0];
  assert.ok(race.rules.some(r => r.tag === 'grant' && r.attrs.name === 'ID_INTERNAL_COUNTSASRACE_DRAGONBORN' && r.attrs.type === 'CountsAsRace'));
  const cls = homebrewEntryToBundle({
    id: 'c1', name: 'Avenging Assassin', category: 'class', flavor: null, description: '',
    sourceInternalId: 'ID_H4E_SAMPLE_REALMS_001', sourceXml: '<RulesElement/>',
    fields: { Role: 'Striker', 'Power Source': 'Divine', 'Counts As': 'Avenger, Assassin' },
    rules: [{ tag: 'grant', attrs: { name: 'ID_FMP_CLASS_FEATURE_1192', type: 'Class Feature' } }],
  } as never, 'P')[0];
  assert.ok(cls.rules.some(r => r.attrs.name === 'ID_INTERNAL_COUNTSASCLASS_AVENGER'));
  assert.ok(cls.rules.some(r => r.attrs.name === 'ID_INTERNAL_COUNTSASCLASS_ASSASSIN'));
  // The validation schema offers the box on both forms, optional.
  assert.deepEqual(validateHomebrewEntry('race', { name: 'X' }, { Size: 'Medium', Speed: '6', Languages: 'Common', 'Ability Bonuses': '+2 Strength', 'Racial Traits': 'A: b' }), []);
});

test('a path copied from an official one: id lists are grants, and a template source carries the features by reference', () => {
  assert.equal(looksLikeIdList('ID_FMP_CLASS_FEATURE_1203, ID_FMP_CLASS_FEATURE_1204, ID_FMP_CLASS_FEATURE_661'), true);
  assert.equal(looksLikeIdList('Path Action (Level 11): When you spend an action point…'), false);
  // A user's "True Zealous Assassin" as saved: the official id list in the Features box, no rules.
  const saved = homebrewEntryToBundle({
    id: 'p1', name: 'True Zealous Assassin', category: 'paragonPath', flavor: null, description: '',
    printPrereqs: 'Avenger or Avenging Assassin, trained in Stealth',
    fields: { 'Class Features': 'ID_FMP_CLASS_FEATURE_1203, ID_FMP_CLASS_FEATURE_1204, ID_FMP_CLASS_FEATURE_661' },
    rules: [],
  } as never, 'Sample-Realms');
  const grants = saved[0].rules.filter(r => r.tag === 'grant' && r.attrs.type === 'Class Feature').map(r => r.attrs.name);
  assert.deepEqual(grants, ['ID_FMP_CLASS_FEATURE_1203', 'ID_FMP_CLASS_FEATURE_1204', 'ID_FMP_CLASS_FEATURE_661']);
  // No synthesized feature named by the id list.
  assert.ok(!saved.some(e => e.name.startsWith('ID_FMP_')));
  // A copy made from now on names its source and leaves the box to additions; the sync pass adds no id grants (the
  // resolver's async pass takes the official root's own leveled grants) and the validator accepts the empty box.
  const copy = homebrewEntryToBundle({
    id: 'p2', name: 'Kensei (copy)', category: 'paragonPath', flavor: null, description: '', printPrereqs: 'Fighter class',
    fields: { '_Template Source': 'ID_FMP_PARAGON_PATH_21', 'Class Features': 'Extra Boon (Level 16): You gain a +1 bonus to speed.' },
    rules: [],
  } as never, 'P');
  assert.ok(copy.some(e => e.name === 'Extra Boon'));
  assert.deepEqual(validateHomebrewEntry('paragonPath', { name: 'Kensei (copy)', printPrereqs: 'Fighter class' }, { '_Template Source': 'ID_FMP_PARAGON_PATH_21' }), []);
  assert.equal(validateHomebrewEntry('paragonPath', { name: 'X', printPrereqs: 'Fighter class' }, {}).length, 1);
});

test('the .part export writes an editor race’s mechanics as rule nodes, and leaves an import’s rules alone', () => {
  const authored = raceEntry({ rules: [{ tag: 'grant', attrs: { name: 'ID_FMP_FEAT_1', type: 'Feat' } }] });
  const out = exportRulesFor(authored as never, 'My Pack');
  assert.deepEqual(abilityAdds(out as never), ['Charisma+2', 'Constitution+2', 'Dexterity+4']);
  assert.ok(out.some(r => r.tag === 'grant' && r.attrs.name === 'ID_FMP_FEAT_1'));
  assert.ok(out.some(r => r.tag === 'grant' && r.attrs.name === 'ID_INTERNAL_VISION_DARKVISION'));
  assert.ok(!out.some(r => String(r.attrs.name ?? '').includes('#')));
  const imported = raceEntry({ sourceXml: '<RulesElement/>', rules: TRAIT_GRANTS });
  assert.deepEqual(exportRulesFor(imported as never, 'My Pack'), TRAIT_GRANTS);
});
