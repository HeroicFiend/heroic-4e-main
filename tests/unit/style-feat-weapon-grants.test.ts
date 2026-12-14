/**
 * Martial Power 2 style feats against the proficiency list the builder
 * ACTUALLY sends (Discord 2026-09-29: a human warlord could not
 * take Ninth Legion Student — "proficiency with any one-handed pick or
 * one-handed spear").
 *
 * useEligibilityParams keeps only proficiency names holding "weapon" or
 * "proficiency", so a class's category grants ("Military Melee") never reach
 * the server — only the per-weapon grants ("Weapon Proficiency (War Pick)").
 * feat-eligibility.test.ts builds its ctx from category names, a shape no
 * real character produces, which is how the hands/property group scans that
 * compared categories only passed their tests and refused every warlord and
 * fighter on prod. This file reads the warlord's grants from the recorded
 * class bundle and runs them through the client's filter.
 *
 * Prereqs and weapon rows are verbatim from prod (2026-09-29).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkFeatEligibility, distributeProficiencyList, type BuildContext } from '../../packages/server/src/services/builder.js';

type WD = Map<string, { category: string; group: string; properties?: string; hands?: string }>;
const weaponData: WD = new Map([
  ['war pick', { category: 'Military Melee', group: 'Pick', hands: 'One-Handed', properties: 'High Crit, Small, Versatile' }], // ID_FMP_WEAPON_17
  ['spear', { category: 'Simple Melee', group: 'Spear', hands: 'One-Handed', properties: 'Versatile' }], // ID_FMP_WEAPON_7
  ['halberd', { category: 'Military Melee', group: 'Axe, Polearm', hands: 'Two-Handed', properties: 'Reach' }], // ID_FMP_WEAPON_24
  ['longspear', { category: 'Military Melee', group: 'Polearm, Spear', hands: 'Two-Handed', properties: 'Reach' }], // ID_FMP_WEAPON_26
  ['glaive', { category: 'Military Melee', group: 'Heavy Blade, Polearm', hands: 'Two-Handed', properties: 'Reach' }], // ID_FMP_WEAPON_23
  ['greataxe', { category: 'Military Melee', group: 'Axe', hands: 'Two-Handed', properties: 'High Crit' }], // ID_FMP_WEAPON_21
  ['maul', { category: 'Military Melee', group: 'Hammer', hands: 'Two-Handed', properties: '' }], // ID_FMP_WEAPON_25
  ['warhammer', { category: 'Military Melee', group: 'Hammer', hands: 'One-Handed', properties: 'Versatile' }], // ID_FMP_WEAPON_16
  ['battleaxe', { category: 'Military Melee', group: 'Axe', hands: 'One-Handed', properties: 'Versatile' }], // ID_FMP_WEAPON_12
  ['longsword', { category: 'Military Melee', group: 'Heavy Blade', hands: 'One-Handed', properties: 'Versatile' }], // ID_FMP_WEAPON_19
  ['falchion', { category: 'Military Melee', group: 'Heavy Blade', hands: 'Two-Handed', properties: 'High Crit' }], // ID_FMP_WEAPON_44
  ['greatsword', { category: 'Military Melee', group: 'Heavy Blade', hands: 'Two-Handed', properties: '' }], // ID_FMP_WEAPON_27
  ['scimitar', { category: 'Military Melee', group: 'Heavy Blade', hands: 'One-Handed', properties: 'High Crit' }], // ID_FMP_WEAPON_18
  ['bastard sword', { category: 'Superior Melee', group: 'Heavy Blade', hands: 'One-Handed', properties: 'Versatile' }], // ID_FMP_WEAPON_30
  ['mace', { category: 'Simple Melee', group: 'Mace', hands: 'One-Handed', properties: 'Versatile' }], // ID_FMP_WEAPON_5
  ['flail', { category: 'Military Melee', group: 'Flail', hands: 'One-Handed', properties: 'Versatile' }], // ID_FMP_WEAPON_14
  ['quarterstaff', { category: 'Simple Melee', group: 'Staff', hands: 'Two-Handed', properties: '' }], // ID_FMP_WEAPON_10
  ['dagger', { category: 'Simple Melee', group: 'Light Blade', hands: 'One-Handed', properties: 'Light Thrown, Off-hand' }], // ID_FMP_WEAPON_3
  ['club', { category: 'Simple Melee', group: 'Mace', hands: 'One-Handed', properties: '' }], // ID_FMP_WEAPON_2
  ['handaxe', { category: 'Military Melee', group: 'Axe', hands: 'One-Handed', properties: 'Off-hand, Heavy Thrown' }], // ID_FMP_WEAPON_13
  ['heavy war pick', { category: 'Military Melee', group: 'Pick', hands: 'Two-Handed', properties: 'High Crit, Small' }], // ID_FMP_WEAPON_54
]);

/** useEligibilityParams' weaponProficiencies filter, applied to granted names. */
function clientWeaponProficiencies(names: string[]): string[] {
  return names.filter(p => p.toLowerCase().includes('weapon') || p.toLowerCase().includes('proficiency'))
    .filter(p => !p.toLowerCase().includes('armor') && !p.toLowerCase().includes('implement'));
}

const warlordBundle = JSON.parse(readFileSync(new URL('../data/bundles/ID_FMP_CLASS_8.json', import.meta.url), 'utf8')) as { entries: { internalId: string; name: string }[] };
const warlordProfNames = warlordBundle.entries.filter(e => e.internalId.includes('PROFICIENCY')).map(e => e.name);

const warlord: BuildContext = {
  level: 1,
  className: 'Warlord',
  classId: 'ID_FMP_CLASS_8',
  raceName: 'Human',
  weaponProficiencies: clientWeaponProficiencies(warlordProfNames),
  trainedSkills: ['Diplomacy', 'Intimidate'],
  selectedFeatNames: [],
  selectedPowerIds: [],
};

/** A warlord with only these weapon grants — isolates one branch of a list. */
const withOnly = (...weapons: string[]): BuildContext =>
  ({ ...warlord, className: 'Fighter', weaponProficiencies: weapons.map(w => `Weapon Proficiency (${w})`) });

test('the shape under test: the builder never sends category names', () => {
  assert.ok(warlordProfNames.includes('Military Melee'), 'the bundle grants the category');
  assert.ok(!warlord.weaponProficiencies!.includes('Military Melee'), 'the client filter drops it');
  assert.ok(warlord.weaponProficiencies!.includes('Weapon Proficiency (War Pick)'));
});

// Every style Student a warlord qualifies for by Military Melee, and the one
// it does not (Adamant Arrow wants a military ranged bow).
const STYLES: [string, string, boolean][] = [
  ['Ninth Legion Student', 'Fighter or warlord; proficiency with any one-handed pick or one-handed spear', true],
  ['Longhand Student', 'Fighter or warlord; proficiency with any two-handed polearm or two-handed spear', true],
  ['Black Hood Student', 'Fighter, ranger, or warlord; proficiency with any two-handed axe', true],
  ['Desert Moon Student', 'Fighter, ranger, or warlord; proficiency with any heavy blade that has the high crit property', true],
  ['Elsir Hammer Student', 'Fighter, ranger, or warlord; proficiency with any one-handed hammer or any one-handed pick.', true],
  ['Nerathan High Blade Student', 'Fighter, ranger, or warlord; proficiency with any heavy blade that has the versatile property', true],
  ['Ogremight Student', 'Fighter or warlord; proficiency with any two-handed hammer or two-handed mace', true],
  ['Partisan Polearm Student', 'Fighter or warlord; proficiency with any nonspear polearm', true],
  ['Reaving Axe Student', 'Fighter, ranger, or warlord; proficiency with any one-handed axe', true],
  ['Steel Vanguard Student', 'Fighter or warlord; proficiency with any two-handed heavy blade', true],
  ["Moradin's Forge Student", "Fighter or warlord; proficiency with any two-handed axe, two-handed hammer, or two-handed pick", true],
  ['Mountain Thunder Student', 'Fighter, ranger, rogue, or warlord; proficiency with any one-handed hammer, one-handed flail, or one-handed mace', true],
  ['Kulkor Battlearm Student', 'Fighter, ranger, rogue, or warlord; proficiency with any axe, hammer, or mace that has the versatile property', true],
  ['Arkhosian Fang Student', 'Fighter, ranger, or warlord; proficiency with the bastard sword, the broadsword, or the greatsword', true],
  ['Adamant Arrow Student', 'Ranger or warlord; proficiency with greatbow or longbow', false],
];

for (const [name, prereq, expected] of STYLES) {
  test(`${name}: a warlord as the builder sends it ${expected ? 'qualifies' : 'does not qualify'}`, () => {
    const r = checkFeatEligibility(prereq, 'Heroic', 1, warlord, undefined, weaponData);
    assert.equal(r.eligible, expected, r.note);
    // Checked, not waved through: no "Unchecked:" advisory on a met list.
    if (expected) assert.ok(!/unchecked/i.test(r.note), r.note);
  });
}

test('Ninth Legion Student: a one-handed spear alone qualifies; a two-handed pick alone does not', () => {
  const P = 'Fighter or warlord; proficiency with any one-handed pick or one-handed spear';
  assert.equal(checkFeatEligibility(P, 'Heroic', 1, withOnly('Spear'), undefined, weaponData).eligible, true);
  const r = checkFeatEligibility(P, 'Heroic', 1, withOnly('Heavy war pick', 'Longspear'), undefined, weaponData);
  assert.equal(r.eligible, false);
  assert.match(r.note, /one-handed pick or one-handed spear/);
});

test('Longhand Student: simple melee only (spear, club, quarterstaff) does not qualify', () => {
  const r = checkFeatEligibility('Fighter or warlord; proficiency with any two-handed polearm or two-handed spear',
    'Heroic', 1, withOnly('Spear', 'Club', 'Quarterstaff', 'Mace', 'Dagger'), undefined, weaponData);
  assert.equal(r.eligible, false);
});

test('Partisan Polearm Student: the longspear is a spear, so it does not count; a halberd does', () => {
  const P = 'Fighter or warlord; proficiency with any nonspear polearm';
  assert.equal(checkFeatEligibility(P, 'Heroic', 1, withOnly('Longspear'), undefined, weaponData).eligible, false);
  assert.equal(checkFeatEligibility(P, 'Heroic', 1, withOnly('Halberd'), undefined, weaponData).eligible, true);
});

test("Moradin's Forge Student: the LAST alternative is checked too (two-handed pick alone)", () => {
  const r = checkFeatEligibility("Fighter or warlord; proficiency with any two-handed axe, two-handed hammer, or two-handed pick",
    'Heroic', 1, withOnly('Heavy war pick'), undefined, weaponData);
  assert.equal(r.eligible, true, r.note);
  assert.ok(!/unchecked/i.test(r.note), r.note);
});

test('Kulkor Battlearm Student: the versatile property binds every alternative (a club is a mace without it)', () => {
  const P = 'Fighter, ranger, rogue, or warlord; proficiency with any axe, hammer, or mace that has the versatile property';
  const r = checkFeatEligibility(P, 'Heroic', 1, withOnly('Club'), undefined, weaponData);
  assert.equal(r.eligible, false, r.note);
  assert.equal(checkFeatEligibility(P, 'Heroic', 1, withOnly('Mace'), undefined, weaponData).eligible, true);
});

test('a taken Weapon Proficiency feat still covers a superior weapon in a group list', () => {
  const P = 'Fighter, ranger, or warlord; proficiency with any heavy blade that has the versatile property';
  const noBlades = withOnly('Club');
  assert.equal(checkFeatEligibility(P, 'Heroic', 1, noBlades, undefined, weaponData).eligible, false);
  const withFeat = { ...noBlades, selectedFeatNames: ['Weapon Proficiency (Bastard sword)'] };
  assert.equal(checkFeatEligibility(P, 'Heroic', 1, withFeat, undefined, weaponData).eligible, true);
});

test('distributeProficiencyList: lead words forward, property backward, other lists untouched', () => {
  assert.deepEqual(distributeProficiencyList(['proficiency with any axe', 'hammer', 'mace that has the versatile property']), [
    'proficiency with any axe that has the versatile property',
    'proficiency with hammer that has the versatile property',
    'proficiency with mace that has the versatile property',
  ]);
  assert.deepEqual(distributeProficiencyList(['proficiency with the bastard sword', 'the broadsword', 'the greatsword']),
    ['proficiency with the bastard sword', 'proficiency with the broadsword', 'proficiency with the greatsword']);
  assert.deepEqual(distributeProficiencyList(['Fighter', 'ranger', 'warlord']), ['Fighter', 'ranger', 'warlord']);
});
