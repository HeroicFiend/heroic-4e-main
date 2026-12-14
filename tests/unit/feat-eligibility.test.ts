/**
 * Feat/power prerequisite checker — regression net for the 2026-08-15
 * eligibility batch from two users. Prereq strings below are
 * VERBATIM from the prod DB (the data is the contract).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility, type BuildContext } from '../../packages/server/src/services/builder.js';

type WD = Map<string, { category: string; group: string; properties?: string; hands?: string }>;
const weaponData: WD = new Map([
  ['halberd', { category: 'Military Melee', group: 'Axe, Polearm', hands: 'Two-Handed', properties: 'Reach' }],
  ['glaive', { category: 'Military Melee', group: 'Heavy Blade, Polearm', hands: 'Two-Handed', properties: 'Reach' }],
  ['longspear', { category: 'Military Melee', group: 'Polearm, Spear', hands: 'Two-Handed', properties: 'Reach' }],
  ['greataxe', { category: 'Military Melee', group: 'Axe', hands: 'Two-Handed', properties: 'High Crit' }],
  ['maul', { category: 'Military Melee', group: 'Hammer', hands: 'Two-Handed', properties: '' }],
  ['warhammer', { category: 'Military Melee', group: 'Hammer', hands: 'One-Handed', properties: 'Versatile' }],
  ['longsword', { category: 'Military Melee', group: 'Heavy Blade', hands: 'One-Handed', properties: 'Versatile' }],
]);

const fighter: BuildContext = {
  level: 1,
  className: 'Fighter',
  classId: 'ID_FMP_CLASS_3',
  raceName: 'Dwarf',
  weaponProficiencies: ['Simple Melee', 'Military Melee', 'Simple Ranged', 'Military Ranged'],
  trainedSkills: ['Athletics', 'Endurance'],
  selectedFeatNames: [],
  selectedPowerIds: ['ID_FMP_POWER_2104'],
};

const wizard: BuildContext = {
  level: 1,
  className: 'Wizard',
  classId: 'ID_FMP_CLASS_9',
  raceName: 'Human',
  weaponProficiencies: ['Simple Melee', 'Simple Ranged'],
  trainedSkills: ['Arcana'],
  selectedFeatNames: [],
  selectedPowerIds: [],
};

// ── Hands-qualified group proficiency (Longhand Student / Moradin's) ──

const LONGHAND = 'Fighter or warlord; proficiency with any two-handed polearm or two-handed spear';
const MORADINS = "Fighter or warlord; proficiency with any two-handed axe, two-handed hammer, or two-handed pick";

test('Longhand Student: fighter with military weapons qualifies (two-handed polearm)', () => {
  const r = checkFeatEligibility(LONGHAND, 'Heroic', 1, fighter, undefined, weaponData);
  assert.equal(r.eligible, true, r.note);
});

test("Moradin's Forge Student: fighter qualifies via two-handed axe/hammer", () => {
  const r = checkFeatEligibility(MORADINS, 'Heroic', 1, fighter, undefined, weaponData);
  assert.equal(r.eligible, true, r.note);
});

test('Longhand Student: simple-weapons-only character does NOT qualify (all 2H polearms are military+)', () => {
  const r = checkFeatEligibility(LONGHAND, 'Heroic', 1, { ...wizard, className: 'Fighter' }, undefined, weaponData);
  assert.equal(r.eligible, false);
});

// ── Multiclass self-class exclusion (!ID_FMP_CLASS_*) ──

const STUDENT_OF_SWORD = 'Str 13; ~MULTICLASS or Unlimited Multiclass or Fighter CountsAsClass; !ID_FMP_CLASS_3; !ID_FMP_HYBRID_CLASS_353; !ID_FMP_CLASS_713; !ID_FMP_CLASS_716';

test('fighter cannot take a fighter multiclass feat', () => {
  const r = checkFeatEligibility(STUDENT_OF_SWORD, 'Heroic', 1,
    { ...fighter, abilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 10, Cha: 10 } }, 'Fighter', weaponData);
  assert.equal(r.eligible, false);
});

test('wizard CAN take a fighter multiclass feat', () => {
  const r = checkFeatEligibility(STUDENT_OF_SWORD, 'Heroic', 1,
    { ...wizard, abilities: { Str: 13, Con: 10, Dex: 10, Int: 16, Wis: 10, Cha: 10 } }, 'Fighter', weaponData);
  assert.equal(r.eligible, true, r.note);
});

test('MC-fighter wizard still sees OTHER fighter MC feats — counts-as never self-blocks', () => {
  const BATTLE_AWARENESS = 'Str 13, Wis 13; ~MULTICLASS or Unlimited Multiclass or Fighter CountsAsClass; !ID_FMP_CLASS_3; !ID_FMP_HYBRID_CLASS_353; !ID_FMP_CLASS_713; !ID_FMP_CLASS_716';
  const mcWizard: BuildContext = {
    ...wizard,
    abilities: { Str: 13, Con: 10, Dex: 10, Int: 16, Wis: 13, Cha: 10 },
    multiclassTargets: ['Fighter'],
    countsAsClasses: ['Fighter'],
    selectedFeatNames: ['Student of the Sword'],
  };
  const r = checkFeatEligibility(BATTLE_AWARENESS, 'Heroic', 1, mcWizard, 'Fighter', weaponData);
  assert.equal(r.eligible, true, r.note);
});

test('hybrid half blocks its own MC feat (!ID_FMP_HYBRID_CLASS_*)', () => {
  const hybridFighter: BuildContext = {
    ...wizard,
    className: 'Hybrid',
    classId: 'ID_INTERNAL_CLASS_HYBRID',
    hybridClassIds: ['ID_FMP_HYBRID_CLASS_353', 'ID_FMP_HYBRID_CLASS_360'],
    hybridClassNames: ['Fighter', 'Wizard'],
    abilities: { Str: 13, Con: 10, Dex: 10, Int: 16, Wis: 10, Cha: 10 },
  };
  const r = checkFeatEligibility(STUDENT_OF_SWORD, 'Heroic', 1, hybridFighter, 'Fighter', weaponData);
  assert.equal(r.eligible, false);
});

// ── Power-id prerequisite lists (Archery Mastery) ──

const ARCHERY_MASTERY = 'ID_FMP_POWER_917, ID_FMP_POWER_4368, ID_FMP_POWER_10591, ID_FMP_POWER_1505, ID_FMP_POWER_7397, ID_FMP_POWER_10592, ID_FMP_POWER_919, ID_FMP_POWER_4369, ID_FMP_POWER_7390, ID_FMP_POWER_10593, ID_FMP_POWER_87, or ID_FMP_POWER_10696';

test('Archery Mastery: hidden (full-confidence miss) without a ranger at-will', () => {
  const r = checkFeatEligibility(ARCHERY_MASTERY, 'Heroic', 1, fighter, undefined, weaponData);
  assert.equal(r.eligible, false);
  assert.equal(r.confidence, 'full');
});

test('Archery Mastery: eligible with a listed ranger at-will selected', () => {
  const r = checkFeatEligibility(ARCHERY_MASTERY, 'Heroic', 1,
    { ...fighter, selectedPowerIds: ['ID_FMP_POWER_917'] }, undefined, weaponData);
  assert.equal(r.eligible, true, r.note);
});

// ── Power prereqs through the same checker (Eldritch Tactics et al.) ──

test('racial power prereq: Eladrin power is a full miss for a dwarf', () => {
  const r = checkFeatEligibility('Eladrin', null, 1, fighter);
  assert.equal(r.eligible, false);
  assert.equal(r.confidence, 'full');
});

test('class-name negation: "!Sentinel, !Hybrid Sentinel" blocks a sentinel, not a druid', () => {
  const sentinel: BuildContext = { ...wizard, className: 'Sentinel', classId: 'ID_FMP_CLASS_720' };
  const druid: BuildContext = { ...wizard, className: 'Druid', classId: 'ID_FMP_CLASS_133' };
  assert.equal(checkFeatEligibility('!Sentinel, !Hybrid Sentinel', null, 1, sentinel).eligible, false);
  assert.equal(checkFeatEligibility('!Sentinel, !Hybrid Sentinel', null, 1, druid).eligible, true);
});

test('sentence-form skill prereq: "You must be trained in Acrobatics."', () => {
  const untrained = checkFeatEligibility('You must be trained in Acrobatics.', null, 1, fighter);
  assert.equal(untrained.eligible, false);
  const trained = checkFeatEligibility('You must be trained in Acrobatics.', null, 1,
    { ...fighter, trainedSkills: ['Acrobatics'] });
  assert.equal(trained.eligible, true, trained.note);
});

// ── Subrace suffix matching (first Reddit-wave report) ──
// "Prerequisite: Shifter" (Wild Senses ID_FMP_FEAT_1033, Draw Out The Beast
// ID_FMP_FEAT_2978 — verbatim from prod) must accept both shifter subraces.

test('bare race prereq: Longtooth Shifter satisfies "Shifter" (Wild Senses)', () => {
  const shifter: BuildContext = { ...fighter, raceName: 'Longtooth Shifter' };
  const r = checkFeatEligibility('Shifter', 'Heroic', 1, shifter);
  assert.equal(r.eligible, true, r.note);
});

test('bare race prereq: Razorclaw Shifter satisfies "Shifter"', () => {
  const shifter: BuildContext = { ...fighter, raceName: 'Razorclaw Shifter' };
  const r = checkFeatEligibility('Shifter', 'Heroic', 1, shifter);
  assert.equal(r.eligible, true, r.note);
});

test('bare race prereq: a dwarf still fails "Shifter"', () => {
  const r = checkFeatEligibility('Shifter', 'Heroic', 1, fighter);
  assert.equal(r.eligible, false);
});

test('subrace suffix is word-bounded: Half-Elf does NOT satisfy "Elf"', () => {
  const halfElf: BuildContext = { ...wizard, raceName: 'Half-Elf' };
  const r = checkFeatEligibility('Elf', 'Heroic', 1, halfElf);
  assert.equal(r.eligible, false);
});

test('subrace suffix rides compound clauses: "Shifter, avenger" (Unleash the Beast)', () => {
  const shifterAvenger: BuildContext = {
    ...fighter, raceName: 'Longtooth Shifter', className: 'Avenger', classId: 'ID_FMP_CLASS_121',
  };
  const r = checkFeatEligibility('Shifter, avenger', 'Heroic', 1, shifterAvenger);
  assert.equal(r.eligible, true, r.note);
});

// ── Legacy feature-name aliases (Fighter Weapon Talent) ──
// "Fighter, Fighter Weapon Talent class feature" (Brutal Tactics, verbatim)
// — the data grants the chosen OPTION name, never the PHB1 parent name.

test('Fighter Weapon Talent prereq: satisfied by the Two-handed option', () => {
  const f: BuildContext = { ...fighter, classFeatureNames: ['Combat Challenge', 'Combat Superiority', 'Two-handed Weapon Talent'] };
  const r = checkFeatEligibility('Fighter, Fighter Weapon Talent class feature', 'Heroic', 1, f);
  assert.equal(r.eligible, true, r.note);
});

test('Fighter Weapon Talent prereq: satisfied by the One-handed option (hybrid variant name too)', () => {
  const f: BuildContext = { ...fighter, classFeatureNames: ['One-handed Weapon Talent (Hybrid)'] };
  const r = checkFeatEligibility('Fighter, Fighter Weapon Talent class feature', 'Heroic', 1, f);
  assert.equal(r.eligible, true, r.note);
});

test('Fighter Weapon Talent prereq: still blocks a talent-less fighter build', () => {
  const f: BuildContext = { ...fighter, classFeatureNames: ['Combat Challenge', 'Combat Superiority', 'Battlerager Vigor'] };
  const r = checkFeatEligibility('Fighter, Fighter Weapon Talent class feature', 'Heroic', 1, f);
  assert.equal(r.eligible, false);
});

// ── OR-of-powers clauses (Rapid Wild Defense, L23 warden) ──
// "21st level, warden, warden's fury or warden's grasp power" — the "X power"
// branch used to swallow the whole OR clause as one power name and hard-fail.

test('Rapid Wild Defense: warden with the granted class-feature powers qualifies', () => {
  const warden: BuildContext = {
    ...fighter, level: 23, className: 'Warden', classId: 'ID_FMP_CLASS_134',
    grantedPowerNames: ["Warden's Fury", "Warden's Grasp"],
  };
  const r = checkFeatEligibility("21st level, warden, warden's fury or warden's grasp power", 'Epic', 23, warden);
  assert.equal(r.eligible, true, r.note);
  assert.equal(r.confidence, 'full');
});

test('OR-of-powers still blocks when neither power is owned', () => {
  const warden: BuildContext = {
    ...fighter, level: 23, className: 'Warden', classId: 'ID_FMP_CLASS_134',
    grantedPowerNames: ['Font of Life'],
  };
  const r = checkFeatEligibility("warden's fury or warden's grasp power", null, 23, warden);
  assert.equal(r.eligible, false);
});

test('sentence-form power prereq: "You must have the wild shape power." (Swarm Dispersal)', () => {
  const druidWithWildShape: BuildContext = {
    ...fighter,
    className: 'Druid',
    classId: 'ID_FMP_CLASS_133',
    grantedPowerNames: ['Wild Shape', 'Balance of Nature'],
    selectedPowerNames: ['Savage Rend', 'Fire Hawk'],
  };
  const ok = checkFeatEligibility('You must have the wild shape power.', null, 6, druidWithWildShape);
  assert.equal(ok.eligible, true, ok.note);
  const noWildShape = checkFeatEligibility('You must have the wild shape power.', null, 6,
    { ...druidWithWildShape, grantedPowerNames: ['Balance of Nature'] });
  assert.equal(noWildShape.eligible, false);
  assert.equal(noWildShape.confidence, 'full');
});

// ── The rule as PRINTED: "proficient with a X" / "proficiency with the X" ──
// Ticket QW3DLw6q41UiBRsop557 — a Berserker could not take Staff Fighting.
// Prereq strings are VERBATIM from the retained production rows
// (local-data/production-20260908/snapshot, ID_FMP_FEAT_951 and friends): the
// checker only knew "proficiency with X", so the adjective form and the
// definite article fell through as unknown tokens, and the final pass guesses
// an unknown token to be a feat name the character lacks. Eleven feats were
// refused to everyone.

const STAFF_FIGHTING = 'Wis 13, proficient with a quarterstaff';      // ID_FMP_FEAT_951
const SHIELD_FIGHTING = 'Dex 15, proficient with a shield';           // ID_FMP_FEAT_949
const SPEAR_AND_SHIELD = 'Int 13, any martial class, proficiency with a shield'; // ID_FMP_FEAT_986
const THRI_KREEN_THROWER = 'Thri-kreen race, proficiency with the dagger';       // ID_FMP_FEAT_3767

// Quarterstaff is Simple Melee, group Staff (ID_FMP_WEAPON_10).
const staffWeapons: WD = new Map([
  ...weaponData,
  ['quarterstaff', { category: 'Simple Melee', group: 'Staff', hands: 'Two-Handed', properties: '' }],
  ['dagger', { category: 'Simple Melee', group: 'Light Blade', hands: 'One-Handed', properties: 'Off-Hand, Light Thrown' }],
]);

// Weapon Proficiencies, verbatim from the retained class rows:
//   Berserker (ID_FMP_CLASS_906) "Simple melee, military melee"
//   Rogue     (ID_FMP_CLASS_6)   "Dagger, hand crossbow, short sword, shuriken, sling"
//   Wizard    (ID_FMP_CLASS_9)   "Dagger, quarterstaff"
const berserker: BuildContext = {
  level: 1, className: 'Berserker', classId: 'ID_FMP_CLASS_906', raceName: 'Human',
  weaponProficiencies: ['Simple melee', 'Military melee'],
  armorProficiencies: ['Armor Proficiency (Cloth)', 'Armor Proficiency (Leather)', 'Armor Proficiency (Hide)', 'Shield Proficiency (Light)'],
  trainedSkills: ['Athletics'], selectedFeatNames: [], selectedPowerIds: [],
  abilities: { Str: 18, Con: 14, Dex: 11, Int: 10, Wis: 13, Cha: 10 },
};
const rogue: BuildContext = {
  level: 1, className: 'Rogue', classId: 'ID_FMP_CLASS_6', raceName: 'Halfling',
  weaponProficiencies: ['Dagger', 'Hand crossbow', 'Short sword', 'Shuriken', 'Sling'],
  armorProficiencies: ['Armor Proficiency (Cloth)', 'Armor Proficiency (Leather)'],
  trainedSkills: ['Stealth'], selectedFeatNames: [], selectedPowerIds: [],
  abilities: { Str: 10, Con: 12, Dex: 18, Int: 10, Wis: 13, Cha: 14 },
};
const staffWizard: BuildContext = {
  level: 1, className: 'Wizard', classId: 'ID_FMP_CLASS_9', raceName: 'Human',
  weaponProficiencies: ['Dagger', 'Quarterstaff'],
  armorProficiencies: ['Armor Proficiency (Cloth)'],
  trainedSkills: ['Arcana'], selectedFeatNames: [], selectedPowerIds: [],
  abilities: { Str: 10, Con: 12, Dex: 12, Int: 18, Wis: 14, Cha: 10 },
};

test('Staff Fighting: a Berserker is proficient with the quarterstaff by category and qualifies', () => {
  const r = checkFeatEligibility(STAFF_FIGHTING, 'Heroic', 1, berserker, undefined, staffWeapons);
  assert.equal(r.eligible, true, r.note);
  assert.equal(r.confidence, 'full', 'a proficiency the class prints is checkable, not a guess');
});

test('Staff Fighting: a wizard qualifies on the weapon named in its own proficiency list', () => {
  // The other way a class can be proficient: by weapon name rather than category.
  const r = checkFeatEligibility(STAFF_FIGHTING, 'Heroic', 1, staffWizard, undefined, staffWeapons);
  assert.equal(r.eligible, true, r.note);
  assert.equal(r.confidence, 'full');
});

test('Staff Fighting: a rogue is NOT proficient with the quarterstaff and is still refused', () => {
  // The risk in loosening a prerequisite is letting the wrong class through.
  // A rogue's list is five named weapons, none of them a staff.
  const r = checkFeatEligibility(STAFF_FIGHTING, 'Heroic', 1, rogue, undefined, staffWeapons);
  assert.equal(r.eligible, false);
  assert.equal(r.confidence, 'full', 'a refusal from a checked proficiency is certain, not advisory');
  assert.match(r.note, /quarterstaff/, 'the refusal names what is missing');
});

test('Staff Fighting: the ability half of the prerequisite still bites', () => {
  const dim = { ...berserker, abilities: { ...berserker.abilities!, Wis: 12 } };
  const r = checkFeatEligibility(STAFF_FIGHTING, 'Heroic', 1, dim, undefined, staffWeapons);
  assert.equal(r.eligible, false, 'Wis 13 is a prerequisite too');
});

test('the same defect on shields: "proficient with a shield" and "proficiency with a shield"', () => {
  for (const prereq of [SHIELD_FIGHTING, SPEAR_AND_SHIELD]) {
    const yes = checkFeatEligibility(prereq, 'Heroic', 1,
      { ...berserker, className: 'Fighter', abilities: { ...berserker.abilities!, Dex: 15, Int: 13 } },
      undefined, staffWeapons);
    assert.equal(yes.eligible, true, `${prereq}: light-shield proficiency satisfies it — ${yes.note}`);
    const no = checkFeatEligibility(prereq, 'Heroic', 1,
      { ...staffWizard, className: 'Fighter', abilities: { ...staffWizard.abilities!, Dex: 15, Int: 13 } },
      undefined, staffWeapons);
    assert.equal(no.eligible, false, `${prereq}: cloth-only still carries no shield`);
  }
});

test('the same defect on the definite article: "proficiency with the dagger"', () => {
  const yes = checkFeatEligibility(THRI_KREEN_THROWER, 'Heroic', 1,
    { ...rogue, raceName: 'Thri-kreen' }, undefined, staffWeapons);
  assert.equal(yes.eligible, true, yes.note);
});

test('"proficiency with longsword" — the phrasing that always worked is unchanged', () => {
  assert.equal(checkFeatEligibility('proficiency with longsword', null, 1, fighter, undefined, weaponData).eligible, true);
  assert.equal(checkFeatEligibility('proficiency with longsword', null, 1, rogue, undefined, weaponData).eligible, false);
});

test('"You must know the magic missile at-will wizard power." (Wizard\'s Fury, wgpvT9Lk)', () => {
  const PREREQ = 'You must know the magic missile at-will wizard power.';
  const mage: BuildContext = { ...wizard, className: 'Mage', selectedPowerNames: ['Magic Missile', 'Thunderwave'] };
  const ok = checkFeatEligibility(PREREQ, null, 1, mage);
  assert.equal(ok.eligible, true, ok.note);
  const without = checkFeatEligibility(PREREQ, null, 1, { ...mage, selectedPowerNames: ['Thunderwave'] });
  assert.equal(without.eligible, false);
  assert.equal(without.confidence, 'full');
  // Granted (class-feature) magic missile counts the same as a picked one.
  const granted = checkFeatEligibility(PREREQ, null, 1, { ...mage, selectedPowerNames: [], grantedPowerNames: ['Magic Missile'] });
  assert.equal(granted.eligible, true, granted.note);
});
