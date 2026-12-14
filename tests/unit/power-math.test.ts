/**
 * Power math — hand-checkable workups. These values are computed from
 * 4e rules by hand; if a test fails, the MATH is wrong, not the test.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  parseAttackLine, parseDamageLine, computePowerWorkup, basicAttackAbilityStatsFromFeats,
  collectConditionalReminders, collectHealingBonuses,
  type PowerMathInput, type PowerInfo, type WeaponContext,
} from '../../packages/shared/src/powerMath.js';
import type { TypedBonus } from '../../packages/shared/src/rules/types.js';

const longsword: WeaponContext = {
  name: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3,
  proficient: true, damageDice: '1d8', enhancement: 0,
};
const magicLongsword: WeaponContext = { ...longsword, name: 'Longsword +1', enhancement: 1 };
const wand: WeaponContext = {
  name: 'Wand of Accuracy +2', groups: [], proficiencyBonus: 0,
  proficient: true, damageDice: '', enhancement: 2, isImplement: true,
};

function input(over: Partial<PowerMathInput> = {}): PowerMathInput {
  return {
    level: 1,
    abilityMods: { str: 4, con: 2, dex: 1, int: 0, wis: 1, cha: -1 },
    statBonuses: new Map(),
    stats: new Map(),
    weapon: longsword,
    implement: null,
    ...over,
  };
}

const weaponPower = (attackLine: string, hitLine: string): PowerInfo => ({
  keywords: ['weapon', 'martial'], attackLine, hitLine, attackType: 'melee',
});

test('attack line parsing: simple, choice, inline bonus, non-ability', () => {
  assert.deepEqual(parseAttackLine('Strength vs. AC'), { abilities: ['str'], defense: 'AC', inlineBonus: 0 });
  const choice = parseAttackLine('Strength or Dexterity vs. Reflex');
  assert.deepEqual(choice?.abilities.sort(), ['dex', 'str']);
  assert.equal(choice?.defense, 'Reflex');
  assert.equal(parseAttackLine('Charisma + 2 vs. Will')?.inlineBonus, 2);
  // "Highest ability modifier" family (Primordial Adept theme powers):
  // no named ability → all six candidates (or the stated subset).
  const highest = parseAttackLine('Your highest ability modifier vs. Fortitude');
  assert.equal(highest?.defense, 'Fortitude');
  assert.deepEqual([...(highest?.abilities ?? [])].sort(), ['cha', 'con', 'dex', 'int', 'str', 'wis']);
  const mental = parseAttackLine('Your highest mental ability modifier vs. Will');
  assert.deepEqual([...(mental?.abilities ?? [])].sort(), ['cha', 'int', 'wis']);
  assert.equal(parseAttackLine('Level + 2 vs. Will'), null); // traps still skip
  assert.equal(parseAttackLine('Level + 2 vs. Will'), null); // trap-style: no workup
  assert.equal(parseAttackLine(null), null);
});

test('damage line parsing: [W], flat dice, no-damage', () => {
  const w = parseDamageLine('1[W] + Strength modifier damage.');
  // 0.8.309: `wTerms` is every [W] term of the expression with the hand the card marks for it; one unmarked
  // term is the ordinary card, and `wCount` stays that expression's whole multiplier.
  assert.deepEqual(w, { wCount: 1, wTerms: [{ count: 1 }], flatDice: null, extraDice: [], abilities: ['str'], abilityGroups: [['str']], flatBonus: 0 });
  const flat = parseDamageLine('2d8 + Constitution modifier damage, and the target is dazed.');
  assert.equal(flat?.flatDice, '2d8');
  assert.deepEqual(flat?.abilities, ['con']);
  assert.equal(parseDamageLine('The target is knocked prone.'), null);
});

test('damage line parsing: extra dice beyond the primary term (Devastating Strike)', () => {
  const ds = parseDamageLine('1[W] + 1d8 + Strength modifier damage. Level 11: 1[W] + 2d8 + Strength modifier damage. Level 21: 2[W] + 3d8 + Strength modifier damage.');
  assert.equal(ds?.wCount, 1);
  assert.deepEqual(ds?.extraDice, ['1d8']); // scaling clauses stay out — they sit past "damage"
  assert.deepEqual(ds?.abilities, ['str']);
  assert.equal(ds?.flatBonus, 0);
  // Dice-primary lines: the first NdN IS the primary, later ones are extras.
  const mixed = parseDamageLine('2d8 + 1d6 + Intelligence modifier damage.');
  assert.equal(mixed?.flatDice, '2d8');
  assert.deepEqual(mixed?.extraDice, ['1d6']);
});

test('damage line parsing: ability refs in LATER effect clauses are not damage (Thunderwave)', () => {
  // The push-distance Wisdom reference must NOT inflate the damage bonus.
  const tw = parseDamageLine('1d6 + Intelligence modifier thunder damage, and you push the target a number of squares equal to your Wisdom modifier.');
  assert.equal(tw?.flatDice, '1d6');
  assert.deepEqual(tw?.abilities, ['int']);
  // Cleave's secondary "damage equal to your Strength modifier" clause keeps
  // the primary parse intact.
  const cleave = parseDamageLine('1[W] + Strength modifier damage, and an enemy adjacent to you other than the target takes damage equal to your Strength modifier.');
  assert.equal(cleave?.wCount, 1);
  assert.deepEqual(cleave?.abilities, ['str']);
});

test('damage line parsing: mid-line roll on pull/slide-then-damage errata powers', () => {
  // Come and Get It: the roll is at the END, after the forced-movement clause.
  const cagi = parseDamageLine('You pull the target up to 2 squares, but only if it can end the pull adjacent to you. If the target is adjacent to you after the pull, it takes 1[W] damage.');
  assert.deepEqual(cagi, { wCount: 1, wTerms: [{ count: 1 }], flatDice: null, extraDice: [], abilities: [], abilityGroups: [], flatBonus: 0 });

  // Mid-line dice + ability modifier is still captured.
  const mid = parseDamageLine('The target is pushed 3 squares and takes 2d6 + Charisma modifier damage.');
  assert.equal(mid?.flatDice, '2d6');
  assert.deepEqual(mid?.abilities, ['cha']);

  // Guard: movement/effect-only lines with numbers but no roll stay null.
  assert.equal(parseDamageLine('You slide the target 2 squares and it is dazed (save ends).'), null);
  // Guard: an "ongoing 5 damage" rider (no [W]/dice) does not fabricate a roll.
  assert.equal(parseDamageLine('The target takes ongoing 5 damage (save ends).'), null);
});

test('L1 fighter MBA workup: Str 18, longsword — +7 vs AC, 1d8+4', () => {
  const wu = computePowerWorkup(input(), weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  // +4 str, +0 half level, +3 proficiency
  assert.equal(wu.attack?.total, 7);
  assert.equal(wu.attack?.defense, 'AC');
  assert.equal(wu.damage?.expression, '1d8+4');
});

test('magic weapon adds enhancement to both attack and damage', () => {
  const wu = computePowerWorkup(input({ weapon: magicLongsword }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  assert.equal(wu.attack?.total, 8);  // +7 +1 enh
  assert.equal(wu.damage?.expression, '1d8+5');
});

test('2[W] multiplies weapon dice', () => {
  const wu = computePowerWorkup(input(), weaponPower('Strength vs. AC', '2[W] + Strength modifier damage.'));
  assert.equal(wu.damage?.expression, '2d8+4');
  assert.match(wu.damage?.weaponDiceNote ?? '', /2\[W\] = 2d8/);
});

test('Devastating Strike: extra +1d8 rides the dice expression and scales at 11/21', () => {
  const hit = '1[W] + 1d8 + Strength modifier damage. Level 11: 1[W] + 2d8 + Strength modifier damage. Level 21: 2[W] + 3d8 + Strength modifier damage.';
  // L1: 1[W]=1d8 (longsword) + 1d8 extra + Str 4 → 1d8+1d8+4
  const l1 = computePowerWorkup(input(), weaponPower('Strength vs. AC', hit));
  assert.equal(l1.damage?.expression, '1d8+1d8+4');
  // L11: the scaling clause bumps the EXTRA dice (1d8 → 2d8), [W] unchanged.
  const l11 = computePowerWorkup(input({ level: 11 }), weaponPower('Strength vs. AC', hit));
  assert.equal(l11.damage?.expression, '1d8+2d8+4');
  // L21: both bump — 2[W] and 3d8.
  const l21 = computePowerWorkup(input({ level: 21 }), weaponPower('Strength vs. AC', hit));
  assert.equal(l21.damage?.expression, '2d8+3d8+4');
});

test('Melee Training: chosen ability substitutes for Str on melee basic attacks only', () => {
  // Wis-primary character (wis +5) with low Str (+1) who took Melee Training (Wis).
  const mods = { str: 1, con: 2, dex: 1, int: 0, wis: 5, cha: -1 };
  const stats = new Map<string, number>([['Melee Basic Attack Ability:wis', 1]]);
  const mba: PowerInfo = {
    keywords: ['weapon'], attackLine: 'Strength vs. AC',
    hitLine: '1[W] + Strength modifier damage.', attackType: 'melee', basicAttack: 'melee',
  };
  const wu = computePowerWorkup(input({ abilityMods: mods, stats }), mba);
  // Attack uses Wis (+5), not Str (+1): +5 wis + 0 half + 3 prof = 8
  assert.equal(wu.attack?.total, 8);
  assert.equal(wu.attack?.ability, 'Wis');
  assert.match(wu.attack?.abilityChoiceNote ?? '', /best of Str\/Wis/);
  // Damage is unchanged — Melee Training only affects the attack roll (Str +1).
  assert.equal(wu.damage?.expression, '1d8+1');
});

test('Melee Training does NOT apply without the stat flag, nor to non-basic melee powers', () => {
  const mods = { str: 1, con: 2, dex: 1, int: 0, wis: 5, cha: -1 };
  // No stat flag → plain Str basic attack (+1 +3 prof = 4)
  const noFlag = computePowerWorkup(input({ abilityMods: mods }),
    { keywords: ['weapon'], attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.', attackType: 'melee', basicAttack: 'melee' });
  assert.equal(noFlag.attack?.ability, 'Str');
  // Flag present but power is not a basic attack → no substitution.
  const stats = new Map<string, number>([['Melee Basic Attack Ability:wis', 1]]);
  const notBasic = computePowerWorkup(input({ abilityMods: mods, stats }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  assert.equal(notBasic.attack?.ability, 'Str');
});

test('basicAttackAbilityStatsFromFeats: only the Internalize bridge remains (v0.8.110)', () => {
  // Melee Training and Weapon Finesse moved to the generic ':key ability'
  // channel consumer — Melee Training is DMG-only per the 2011 errata, so
  // the old attack-roll marker stat must NOT come back.
  assert.equal(basicAttackAbilityStatsFromFeats(['Weapon Focus (Heavy Blade)', 'Melee Training (Wisdom)']).size, 0);
  assert.equal(basicAttackAbilityStatsFromFeats(['Weapon Finesse']).size, 0);
  const kata = basicAttackAbilityStatsFromFeats(['Internalize the Basic Kata']);
  assert.equal(kata.get('Melee Basic Attack Ability:dex:Monk Unarmed Strike'), 1);
  assert.equal(kata.size, 2);
});

test('Melee Training keeps Str when Str is already higher (best-of, not forced swap)', () => {
  const mods = { str: 6, con: 2, dex: 1, int: 0, wis: 3, cha: -1 };
  const stats = new Map<string, number>([['Melee Basic Attack Ability:wis', 1]]);
  const wu = computePowerWorkup(input({ abilityMods: mods, stats }),
    { keywords: ['weapon'], attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.', attackType: 'melee', basicAttack: 'melee' });
  assert.equal(wu.attack?.ability, 'Str'); // +6 str beats +3 wis
});

test('Weapon Expertise (conditional bucket) applies by group; wrong group does not', () => {
  const feat: TypedBonus = { value: 1, type: 'feat', source: 'Weapon Expertise (Heavy Blade)', conditional: null };
  const statBonuses = new Map<string, TypedBonus[]>([
    ['weapon,heavy blade group:attack', [feat]],
    ['weapon,axe group:attack', [{ ...feat, source: 'Weapon Expertise (Axe)' }]],
  ]);
  const wu = computePowerWorkup(input({ statBonuses }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  assert.equal(wu.attack?.total, 8); // +7 +1 expertise (heavy blade only)
  assert.ok(wu.attack?.terms.some(t => t.label.includes('Heavy Blade')));
  assert.ok(!wu.attack?.terms.some(t => t.label.includes('Axe')));
});

test('bare weapon-group token ("axe") matches by group; wrong group fails closed', () => {
  // Some CB buckets write "axe" where others write "axe group" (feat-
  // coverage sweep 2026-07-31).
  const feat: TypedBonus = { value: 2, type: 'feat', source: 'Axe Mastery', conditional: null };
  const statBonuses = new Map<string, TypedBonus[]>([
    ['weapon,axe:damage', [feat]],
    ['weapon,heavy blade:damage', [{ ...feat, source: 'Blade Mastery', value: 3 }]],
  ]);
  const battleaxe: WeaponContext = { ...longsword, name: 'Battleaxe', groups: ['axe'] };
  const wu = computePowerWorkup(input({ statBonuses, weapon: battleaxe }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  assert.ok(wu.damage?.terms.some(t => t.label.includes('Axe Mastery')));
  assert.ok(!wu.damage?.terms.some(t => t.label.includes('Blade Mastery')));
});

test('exact power-name token scopes a bucket to that one power', () => {
  const feat: TypedBonus = { value: 2, type: 'feat', source: 'Flurry Feat', conditional: null };
  const statBonuses = new Map<string, TypedBonus[]>([
    ['flurry of blows:damage', [feat]],
  ]);
  const flurry = { ...weaponPower('Dexterity vs. AC', '1[W] + Dexterity modifier damage.'), name: 'Flurry of Blows' };
  const other = { ...weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'), name: 'Cleave' };
  const wuFlurry = computePowerWorkup(input({ statBonuses }), flurry);
  const wuOther = computePowerWorkup(input({ statBonuses }), other);
  assert.ok(wuFlurry.damage?.terms.some(t => t.label.includes('Flurry Feat')));
  assert.ok(!wuOther.damage?.terms.some(t => t.label.includes('Flurry Feat')));
});

test('Weapon Focus damage bucket; feat-type stacking takes highest', () => {
  const statBonuses = new Map<string, TypedBonus[]>([
    ['heavy blade group,weapon:damage', [
      { value: 1, type: 'feat', source: 'Weapon Focus (Heavy Blade)', conditional: null },
      { value: 2, type: 'feat', source: 'Some Bigger Feat', conditional: null },
    ]],
  ]);
  const wu = computePowerWorkup(input({ statBonuses }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  // feat bonuses don't stack: highest (+2) wins → 1d8 +4 str +2 feat
  assert.equal(wu.damage?.expression, '1d8+6');
  assert.equal(wu.damage?.terms.filter(t => t.type === 'feat').length, 1);
});

test('implement power uses implement enhancement, no proficiency', () => {
  const wu = computePowerWorkup(
    input({ implement: wand, abilityMods: { str: 0, con: 1, dex: 1, int: 4, wis: 2, cha: 0 } }),
    { keywords: ['implement', 'arcane', 'fire'], attackLine: 'Intelligence vs. Reflex', hitLine: '2d6 + Intelligence modifier fire damage.', attackType: 'ranged' },
  );
  assert.equal(wu.attack?.total, 6); // +4 int, +2 enh — no proficiency
  assert.ok(!wu.attack?.terms.some(t => t.type === 'proficiency'));
  assert.equal(wu.damage?.expression, '2d6+6');
});

test('Battle Song Expertise: "<type> implement" bucket applies to the wielded implement type', () => {
  // Real feat data (ID_FMP_FEAT_3740): the bonus is bucketed by implement type.
  const bsx = (v: number): TypedBonus => ({ value: v, type: 'feat', source: 'Battle Song Expertise', conditional: null });
  const statBonuses = new Map<string, TypedBonus[]>([
    ['instrument implement,implement:attack', [bsx(1)]],
    ['wand implement,implement:attack', [bsx(1)]],
  ]);
  const bard = { str: 0, con: 0, dex: 0, int: 0, wis: 0, cha: 4 };
  const wandTyped: WeaponContext = { ...wand, name: 'Wand +2', implementTypes: ['wand'] };
  const implPower: PowerInfo = { keywords: ['implement', 'arcane'], attackLine: 'Charisma vs. Will', hitLine: '2d6 + Charisma modifier damage.', attackType: 'ranged' };

  const wu = computePowerWorkup(input({ weapon: null, implement: wandTyped, abilityMods: bard, statBonuses }), implPower);
  // +4 cha, +2 enh, +1 Battle Song (wand implement matches) = 7. The instrument
  // bucket must NOT also fire (wrong type) → exactly one Battle Song term.
  assert.equal(wu.attack?.total, 7);
  assert.equal(wu.attack?.terms.filter(t => t.label.includes('Battle Song')).length, 1);
});

test('Battle Song Expertise: reaches a Songblade weapliment (weapon designated a bard implement)', () => {
  // The cbloader #151 case: a dagger routed as a bard implement carries
  // implementTypes, so the same "wand implement" bucket reaches it.
  const bsx: TypedBonus = { value: 2, type: 'feat', source: 'Battle Song Expertise', conditional: null };
  const statBonuses = new Map<string, TypedBonus[]>([['wand implement,implement:attack', [bsx]]]);
  const songblade: WeaponContext = {
    name: 'Songblade Dagger +1', groups: ['light blade'], proficiencyBonus: 0,
    proficient: true, damageDice: '1d4', enhancement: 1, isImplement: true, implementTypes: ['wand'],
  };
  const implPower: PowerInfo = { keywords: ['implement', 'arcane'], attackLine: 'Charisma vs. Will', hitLine: '1d8 + Charisma modifier damage.', attackType: 'ranged' };
  const wu = computePowerWorkup(input({ weapon: null, implement: songblade, abilityMods: { str: 0, con: 0, dex: 0, int: 0, wis: 0, cha: 3 }, statBonuses }), implPower);
  assert.equal(wu.attack?.total, 6); // +3 cha, +1 enh, +2 Battle Song
});

test('Battle Song Expertise: fails closed for the wrong type, no implement, and unknown tokens', () => {
  const feat: TypedBonus = { value: 1, type: 'feat', source: 'Battle Song Expertise', conditional: null };
  const statBonuses = new Map<string, TypedBonus[]>([
    ['instrument implement,implement:attack', [feat]],  // wrong type for a wand
    ['xyzzy implement,implement:attack', [{ ...feat, source: 'Bogus' }]], // unknown type
  ]);
  const wandTyped: WeaponContext = { ...wand, implementTypes: ['wand'] };
  const implPower: PowerInfo = { keywords: ['implement'], attackLine: 'Charisma vs. Will', hitLine: '1d6 damage.', attackType: 'ranged' };

  // Wrong-type + unknown buckets don't fire on a wand implement.
  const wu = computePowerWorkup(input({ weapon: null, implement: wandTyped, abilityMods: { str: 0, con: 0, dex: 0, int: 0, wis: 0, cha: 4 }, statBonuses }), implPower);
  assert.equal(wu.attack?.terms.some(t => t.label.includes('Battle Song') || t.label.includes('Bogus')), false);

  // No implement equipped at all → the "wand implement" bucket can't match.
  const sb2 = new Map<string, TypedBonus[]>([['wand implement,implement:attack', [feat]]]);
  const wu2 = computePowerWorkup(input({ weapon: null, implement: null, statBonuses: sb2, abilityMods: { str: 0, con: 0, dex: 0, int: 0, wis: 0, cha: 4 } }), implPower);
  assert.equal(wu2.attack?.terms.some(t => t.label.includes('Battle Song')), false);
});

test('[W] power with no weapon yields no damage workup (fail closed)', () => {
  const wu = computePowerWorkup(input({ weapon: null }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  assert.equal(wu.damage, null);
});

test('ability choice picks the better mod and notes it', () => {
  const wu = computePowerWorkup(input(),
    weaponPower('Strength or Dexterity vs. AC', '1[W] + Strength modifier damage.'));
  assert.equal(wu.attack?.ability, 'Str'); // 4 > 1
  assert.match(wu.attack?.abilityChoiceNote ?? '', /best of/);
});

test('half level counts at level 11 and tiered expertise applies', () => {
  const statBonuses = new Map<string, TypedBonus[]>([
    ['weapon,heavy blade group:attack', [
      { value: 1, type: 'feat', source: 'Weapon Expertise (Heavy Blade)', conditional: null },
      { value: 2, type: 'feat', source: 'Weapon Expertise (Heavy Blade)', conditional: null },
    ]],
  ]);
  const wu = computePowerWorkup(input({ level: 11, statBonuses, weapon: magicLongsword }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  // +4 str +5 half-level +3 prof +1 enh +2 expertise (highest of same-type) = 15
  assert.equal(wu.attack?.total, 15);
});

test('situational (conditional) bonuses are excluded', () => {
  const statBonuses = new Map<string, TypedBonus[]>([
    ['weapon,heavy blade group:attack', [
      { value: 2, type: 'power', source: 'Only vs bloodied', conditional: 'target is bloodied' },
    ]],
  ]);
  const wu = computePowerWorkup(input({ statBonuses }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  assert.equal(wu.attack?.total, 7); // unchanged
});

// ── Superior implement properties ──────────────────────────────────────────

const implementPower = (attackLine: string, hitLine: string, extraKeywords: string[] = []): PowerInfo => ({
  keywords: ['implement', 'arcane', ...extraKeywords], attackLine, hitLine, attackType: 'ranged',
});

test('Accurate superior implement: +1 to implement attack rolls', () => {
  const accurateDagger: WeaponContext = {
    name: 'Accurate dagger +1', groups: ['light blade'], proficiencyBonus: 0,
    proficient: true, damageDice: '', enhancement: 1, isImplement: true,
    properties: ['light thrown', 'off-hand', 'accurate'],
  };
  const wu = computePowerWorkup(input({ weapon: null, implement: accurateDagger }),
    implementPower('Intelligence vs. Reflex', '2d8 + Intelligence modifier damage.'));
  // +0 int, +0 half level, +1 enh, +1 accurate = 2
  assert.equal(wu.attack?.total, 2);
  assert.ok(wu.attack?.terms.some(t => /Accurate/.test(t.label) && t.value === 1));
});

test('Unerring applies only vs Reflex; Unstoppable only vs Fortitude', () => {
  const unerring: WeaponContext = {
    name: 'Unerring staff', groups: ['staff'], proficiencyBonus: 0,
    proficient: true, damageDice: '', enhancement: 0, isImplement: true,
    properties: ['unerring'],
  };
  const vsRef = computePowerWorkup(input({ weapon: null, implement: unerring }),
    implementPower('Intelligence vs. Reflex', '1d6 + Intelligence modifier damage.'));
  assert.equal(vsRef.attack?.total, 1);
  const vsWill = computePowerWorkup(input({ weapon: null, implement: unerring }),
    implementPower('Intelligence vs. Will', '1d6 + Intelligence modifier damage.'));
  assert.equal(vsWill.attack?.total, 0);
});

test('Deadly scales by tier: +1 heroic, +2 paragon, +3 epic damage', () => {
  const deadly: WeaponContext = {
    name: 'Deadly wand', groups: ['wand'], proficiencyBonus: 0,
    proficient: true, damageDice: '', enhancement: 0, isImplement: true,
    properties: ['deadly'],
  };
  const heroic = computePowerWorkup(input({ weapon: null, implement: deadly }),
    implementPower('Intelligence vs. Reflex', '1d10 + Intelligence modifier damage.'));
  assert.equal(heroic.damage?.expression, '1d10+1');
  const epic = computePowerWorkup(input({ level: 21, weapon: null, implement: deadly }),
    implementPower('Intelligence vs. Reflex', '1d10 + Intelligence modifier damage.'));
  // int +0, deadly +3 (epic)
  assert.ok(epic.damage?.terms.some(t => /Deadly/.test(t.label) && t.value === 3));
});

test('Energized (fire) adds damage only to fire-keyword powers', () => {
  const energized: WeaponContext = {
    name: 'Energized staff', groups: ['staff'], proficiencyBonus: 0,
    proficient: true, damageDice: '', enhancement: 0, isImplement: true,
    properties: ['energized (fire)'],
  };
  const fire = computePowerWorkup(input({ weapon: null, implement: energized }),
    implementPower('Intelligence vs. Reflex', '1d6 + Intelligence modifier damage.', ['fire']));
  assert.ok(fire.damage?.terms.some(t => /Energized fire/.test(t.label) && t.value === 2));
  const cold = computePowerWorkup(input({ weapon: null, implement: energized }),
    implementPower('Intelligence vs. Reflex', '1d6 + Intelligence modifier damage.', ['cold']));
  assert.ok(!cold.damage?.terms.some(t => /Energized/.test(t.label)));
});

test('Mindwarp staff + Winged Horde: Energized (psychic) fires on a flat-dice, no-mod hit line', () => {
  const mindwarp: WeaponContext = {
    name: 'Mindwarp staff', groups: ['staff'], proficiencyBonus: 0,
    proficient: true, damageDice: '', enhancement: 0, isImplement: true,
    properties: ['distant', 'energized (psychic)'],
  };
  // Exact prod shape: flat dice, no ability mod, trailing rider prose and an
  // embedded "Level 21:" scaling clause.
  const wu = computePowerWorkup(input({ weapon: null, implement: mindwarp }),
    implementPower('Intelligence vs. Will',
      '1d6 psychic damage, and the target cannot take opportunity actions until the end of your next turn.Level 21: 2d6 psychic damage.',
      ['illusion', 'psychic']));
  assert.ok(wu.damage, 'damage workup exists');
  assert.ok(wu.damage?.terms.some(t => /Energized psychic/.test(t.label) && t.value === 2),
    `Energized psychic +2 present, got: ${JSON.stringify(wu.damage?.terms)}`);
  assert.equal(wu.damage?.expression, '1d6+2');
});

test('at-will scaling bakes in at the threshold: Winged Horde is 2d6 at 21, 1d6 below', () => {
  const mindwarp: WeaponContext = {
    name: 'Mindwarp staff', groups: ['staff'], proficiencyBonus: 0,
    proficient: true, damageDice: '', enhancement: 0, isImplement: true,
    properties: ['distant', 'energized (psychic)'],
  };
  const HIT = '1d6 psychic damage, and the target cannot take opportunity actions until the end of your next turn.Level 21: 2d6 psychic damage.';
  const at1 = computePowerWorkup(input({ level: 1, weapon: null, implement: mindwarp }),
    implementPower('Intelligence vs. Will', HIT, ['illusion', 'psychic']));
  assert.equal(at1.damage?.expression, '1d6+2', 'below the threshold: base dice + heroic Energized');
  const at21 = computePowerWorkup(input({ level: 21, weapon: null, implement: mindwarp }),
    implementPower('Intelligence vs. Will', HIT, ['illusion', 'psychic']));
  // 2d6 scaled dice, Energized +4 at epic
  assert.equal(at21.damage?.expression, '2d6+4', 'at 21: scaled dice + epic Energized');

  // [W] scaling form (Twin Strike-style "Level 11: 2[W]…") upgrades the
  // weapon-dice multiplier the same way.
  const sword: WeaponContext = {
    name: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3,
    proficient: true, damageDice: '1d8', enhancement: 0,
  };
  const wAt11 = computePowerWorkup(input({ level: 11, weapon: sword }),
    weaponPower('Strength vs. AC', '1[W] damage.Level 11: 2[W] damage.'));
  assert.ok(wAt11.damage?.expression.startsWith('2d8'), `expected 2d8…, got ${wAt11.damage?.expression}`);
});

test('class-scoped buckets: Elemental Empowerment folds Str mod into wizard fire powers only', () => {
  const orb: WeaponContext = {
    name: 'Orb', groups: ['orb'], proficiencyBonus: 0,
    proficient: true, damageDice: '', enhancement: 0, isImplement: true,
  };
  const bonuses = new Map([[
    'fire,ID_FMP_CLASS_9:damage',
    [{ value: 4, type: 'untyped' as const, source: 'Elemental Empowerment', conditional: null }],
  ]]);
  const resolveIdName = (id: string) => (id === 'ID_FMP_CLASS_9' ? 'Wizard' : null);
  const firePower: PowerInfo = {
    keywords: ['arcane', 'implement', 'fire'], attackLine: 'Intelligence vs. Reflex',
    hitLine: '1d6 + Intelligence modifier fire damage.', attackType: 'area', className: 'Wizard',
  };
  const wu = computePowerWorkup(
    input({ weapon: null, implement: orb, statBonuses: bonuses, resolveIdName }), firePower);
  assert.ok(wu.damage?.terms.some(t => t.label === 'Elemental Empowerment' && t.value === 4),
    `Str-mod damage folds for the matching class, got ${JSON.stringify(wu.damage?.terms)}`);

  const clericPower: PowerInfo = { ...firePower, className: 'Cleric' };
  const wu2 = computePowerWorkup(
    input({ weapon: null, implement: orb, statBonuses: bonuses, resolveIdName }), clericPower);
  assert.ok(!wu2.damage?.terms.some(t => t.label === 'Elemental Empowerment'),
    'wrong class: bucket fails closed');
  // No resolver (older callers) stays fail-closed too.
  const wu3 = computePowerWorkup(
    input({ weapon: null, implement: orb, statBonuses: bonuses }), firePower);
  assert.ok(!wu3.damage?.terms.some(t => t.label === 'Elemental Empowerment'));
});

test('conditional reminders: Destructive Wizardry surfaces on matching cards, stays out of the fold', () => {
  const orb: WeaponContext = {
    name: 'Orb', groups: ['orb'], proficiencyBonus: 0,
    proficient: true, damageDice: '', enhancement: 0, isImplement: true,
  };
  const bonuses = new Map([[
    'arcane,area:damage',
    [{ value: 2, type: 'untyped' as const, source: 'Destructive Wizardry', conditional: 'if you hit two or more creatures' }],
  ]]);
  const areaPower: PowerInfo = {
    keywords: ['arcane', 'implement', 'psychic'], attackLine: 'Intelligence vs. Will',
    hitLine: '1d6 psychic damage.', attackType: 'area', className: 'Wizard',
  };
  const inp = input({ weapon: null, implement: orb, statBonuses: bonuses });
  const reminders = collectConditionalReminders(inp, areaPower);
  assert.equal(reminders.length, 1);
  assert.equal(reminders[0].source, 'Destructive Wizardry');
  assert.equal(reminders[0].value, 2);
  // Excluded from the computed fold (it's situational).
  const wu = computePowerWorkup(inp, areaPower);
  assert.ok(!wu.damage?.terms.some(t => /Destructive/.test(t.label)));
  // A melee power doesn't get the reminder.
  const melee: PowerInfo = { ...areaPower, attackType: 'melee' };
  assert.equal(collectConditionalReminders(inp, melee).length, 0);
});

test('implement properties never leak onto weapon powers', () => {
  const sword: WeaponContext = { ...magicLongsword, properties: ['accurate', 'deadly'] };
  const wu = computePowerWorkup(input({ weapon: sword }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  // +4 str +3 prof +1 enh = 8 — no accurate term (weapon, not implement)
  assert.equal(wu.attack?.total, 8);
});

test('ammo enhancement replaces weapon enhancement on ranged attacks only', () => {
  const bowWithAmmo: WeaponContext = {
    name: 'Longbow +1', groups: ['bow'], proficiencyBonus: 2,
    proficient: true, damageDice: '1d10', enhancement: 1,
    ammoEnhancement: 2, ammoLabel: 'Firestorm Arrow +2, ammo',
  };
  const ranged: PowerInfo = {
    keywords: ['weapon', 'martial'], attackLine: 'Dexterity vs. AC',
    hitLine: '1[W] + Dexterity modifier damage.', attackType: 'ranged',
  };
  const wuR = computePowerWorkup(input({ weapon: bowWithAmmo }), ranged);
  const enhR = wuR.attack?.terms.find(t => t.type === 'enhancement');
  assert.match(enhR?.label ?? '', /Firestorm Arrow \+2, ammo/);
  assert.equal(enhR?.value, 2);
  // Melee swing with the same weapon keeps the weapon's own bonus (RC:
  // ammo's bonus applies only when fired).
  const wuM = computePowerWorkup(input({ weapon: bowWithAmmo }),
    weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.'));
  const enhM = wuM.attack?.terms.find(t => t.type === 'enhancement');
  assert.match(enhM?.label ?? '', /Longbow \+1/);
  assert.equal(enhM?.value, 1);
});

test('Dual Implement Spellcaster off-hand bonus rides flatDamage on implement', () => {
  const orb: WeaponContext = {
    name: 'Magic orb +2', groups: ['orb'], proficiencyBonus: 0,
    proficient: true, damageDice: '', enhancement: 2, isImplement: true,
    flatDamageBonus: 1, flatDamageLabel: 'Dual Implement Spellcaster (Magic wand +1)',
  };
  const wu = computePowerWorkup(input({ weapon: null, implement: orb }),
    implementPower('Intelligence vs. Reflex', '2d6 + Intelligence modifier damage.'));
  // int +0, enh +2, DIS +1 = 2d6+3
  assert.equal(wu.damage?.expression, '2d6+3');
  assert.ok(wu.damage?.terms.some(t => /Dual Implement/.test(t.label) && t.value === 1));
});

test('mode-split attack line (Twin Strike): both abilities collected, higher mod wins', () => {
  const parsed = parseAttackLine('Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks');
  assert.deepEqual(parsed?.abilities.sort(), ['dex', 'str']);
  assert.equal(parsed?.defense, 'AC');
  // A Dex ranger computes off Dex with the choice noted.
  const wu = computePowerWorkup(
    input({ abilityMods: { str: 1, dex: 6 } }),
    { keywords: ['weapon', 'martial'], attackLine: 'Strength vs. AC (melee) or Dexterity vs. AC (ranged)', hitLine: '1[W] damage per attack.', attackType: 'melee' },
  );
  assert.ok(wu.attack, 'workup exists');
  const dexTerm = wu.attack!.terms.find(t => /dex/i.test(t.label));
  assert.ok(dexTerm, `dex term used (${JSON.stringify(wu.attack!.terms)})`);
});

test('healing bonuses: surge-conditional riders gate on the power actually spending a surge', () => {
  const mk = (text: string | null) => collectHealingBonuses(
    {
      level: 8, abilityMods: { str: 0, con: 0, dex: 0, int: 0, wis: 4, cha: 2 },
      statBonuses: new Map([['Healing', [{ value: 2, source: "Weapon of Healing +2", type: null, conditional: null } as TypedBonus]]]),
      stats: new Map(), weapon: null, implement: null,
      textProperties: new Map([['healing:healing', 'One target of a surge-spending healing power regains an extra 2d6 hit points (Gloves of the Healer)']]),
    },
    { keywords: ['healing', 'implement'], attackLine: null, hitLine: null, attackType: 'ranged', text },
  );

  // Astral Seal: Healing keyword, but nobody spends a surge — the fold
  // (Weapon of Healing, migration 040) applies; the gloves rider must not.
  const seal = mk('The next ally who hits it regains hit points equal to 2 + your Charisma modifier.');
  assert.deepEqual(seal.fold, [{ value: 2, source: "Weapon of Healing +2" }]);
  assert.equal(seal.reminders.length, 0);

  // Healing Word-alikes spend a surge — the rider shows.
  const word = mk('The target can spend a healing surge and regain additional hit points.');
  assert.equal(word.reminders.length, 1);

  // No power text supplied — fail open (a conditional line beats a lost one).
  const unknown = mk(null);
  assert.equal(unknown.reminders.length, 1);
});

test('Scarred Healer features: primal-scoped reminder + surge-fold aura (migration 068 shape)', () => {
  // Values arrive RESOLVED (interpreter turns "+Constitution modifier"
  // into a number before powerMath sees it) — this locks the scoping and
  // fold/reminder routing for the migration's two statadd shapes.
  const mkInput = () => ({
    level: 12, abilityMods: { str: 2, con: 5, dex: 1, int: 0, wis: 4, cha: 0 },
    statBonuses: new Map([
      ['primal,healing:healing', [{ value: 5, source: "Scar's Gift", type: null, conditional: "while the target is adjacent to your spirit companion (Scar's Gift)" } as TypedBonus]],
      ['Healing', [{ value: 4, source: 'Healing Paths', type: null, conditional: 'when an ally within 5 squares of you or your spirit companion spends a healing surge (Healing Paths)' } as TypedBonus]],
    ]),
    stats: new Map(), weapon: null, implement: null,
  });
  // Healing spirit (primal + healing, spends a surge): Healing Paths is a
  // surge-only condition on a surge-spending power → FOLDS into the number;
  // Scar's Gift is positional → stays a reminder line with the live value.
  const spirit = collectHealingBonuses(mkInput(), {
    keywords: ['healing', 'implement', 'primal'], attackLine: null, hitLine: null, attackType: 'ranged',
    text: 'The target can spend a healing surge and regain 1d6 additional hit points.',
  });
  assert.deepEqual(spirit.fold, [{ value: 4, source: 'Healing Paths' }]);
  assert.equal(spirit.reminders.length, 1);
  assert.match(spirit.reminders[0].text, /\+5 to hit points restored while the target is adjacent to your spirit companion/);
  // A non-primal healing power: Scar's Gift scopes out entirely.
  const divine = collectHealingBonuses(mkInput(), {
    keywords: ['healing', 'divine'], attackLine: null, hitLine: null, attackType: 'ranged',
    text: 'The target can spend a healing surge.',
  });
  assert.equal(divine.reminders.length, 0);
  assert.deepEqual(divine.fold, [{ value: 4, source: 'Healing Paths' }]);
});

// ── Bucket-token grammar additions (audit 2026-08-04) ──────────────────────

test('bucket tokens: two-weapon family, property, category, base-name, ability-scope', async () => {
  const { bucketApplies } = await import('../../packages/shared/src/powerMath.js');
  const power = weaponPower('Strength vs. AC', '1[W] + Strength modifier damage');

  // two-weapon / two-melee-weapon: melee weapon in each hand.
  const dual: WeaponContext = { ...longsword, dualWieldingMelee: true, offHandGroups: ['light blade'] };
  assert.ok(bucketApplies(['two-weapon'], power, dual), 'TWF applies when dual wielding');
  assert.ok(!bucketApplies(['two-weapon'], power, longsword), 'TWF fails closed without an off-hand weapon');
  assert.ok(bucketApplies(['two-melee-weapon'], power, dual), 'Tempest token applies when dual wielding');

  // two-blade: light blade in EACH hand.
  const twinDaggers: WeaponContext = {
    name: 'Dagger', groups: ['light blade'], proficiencyBonus: 3, proficient: true,
    damageDice: '1d4', enhancement: 0, dualWieldingMelee: true, offHandGroups: ['light blade'],
  };
  assert.ok(bucketApplies(['two-blade'], power, twinDaggers), 'Fey Blades: two light blades');
  assert.ok(!bucketApplies(['two-blade'], power, dual), 'Fey Blades fails closed when main hand is not a light blade');

  // Weapon-property token (Power Throw's "heavy thrown").
  const javelin: WeaponContext = {
    name: 'Javelin', groups: ['spear'], proficiencyBonus: 2, proficient: true,
    damageDice: '1d6', enhancement: 0, properties: ['heavy thrown'],
  };
  assert.ok(bucketApplies(['heavy thrown'], power, javelin), 'heavy thrown matches the property');
  assert.ok(!bucketApplies(['heavy thrown'], power, longsword), 'heavy thrown fails closed without it');

  // Weapon-category token (Githzerai Blade Master's "military").
  const military: WeaponContext = { ...longsword, weaponCategory: 'military melee' };
  assert.ok(bucketApplies(['military'], power, military), 'military matches the category');
  assert.ok(!bucketApplies(['military'], power, longsword), 'military fails closed without a category');

  // Base-name token: enchantment composes the display name but Implement
  // Focus (Dagger)-style exact-name buckets must keep matching.
  const flamingDagger: WeaponContext = {
    name: 'Dagger + Flaming Weapon +1', baseName: 'Dagger', groups: ['light blade'],
    proficiencyBonus: 3, proficient: true, damageDice: '1d4', enhancement: 1,
  };
  assert.ok(bucketApplies(['dagger'], power, flamingDagger), 'base name matches through the enchantment');

  // melee weapon (Dirty Fighting).
  assert.ok(bucketApplies(['melee weapon'], power, longsword), 'melee weapon power matches');
  const rangedPower: PowerInfo = { keywords: ['weapon', 'martial'], attackLine: 'Dexterity vs. AC', hitLine: '1[W] damage', attackType: 'ranged' };
  assert.ok(!bucketApplies(['melee weapon'], rangedPower, longsword), 'ranged power fails closed');

  // Ability-scope token (Tactician's Armor "Intelligence:damage").
  const intPower: PowerInfo = { keywords: ['implement', 'arcane'], attackLine: 'Intelligence vs. Reflex', hitLine: '2d6 + Intelligence modifier damage', attackType: 'ranged' };
  assert.ok(bucketApplies(['intelligence'], intPower, wand), 'Int-derived damage matches');
  assert.ok(!bucketApplies(['intelligence'], power, longsword), 'Str-derived damage fails closed');
});

// Wave-2 F: prod data mixes case inside channel keys — Light Blade
// Expertise writes "weapon,light Blade group:attack" but "weapon,light
// blade group:damage". Both must reach a light-blade wielder.
test('mixed-case channel key still applies (light Blade group:attack)', async () => {
  const { collectConditionalBonuses } = await import('../../packages/shared/src/powerMath.js');
  const dagger: WeaponContext = {
    name: 'Dagger', groups: ['light blade'], proficiencyBonus: 3,
    proficient: true, damageDice: '1d4', enhancement: 0,
  };
  const statBonuses = new Map<string, TypedBonus[]>([
    ['weapon,light Blade group:attack', [{ value: 1, type: 'Feat', source: 'Light Blade Expertise' }]],
  ]);
  const power = weaponPower('Dexterity vs. AC', '1[W] + Dexterity modifier damage.');
  const out = collectConditionalBonuses(input({ statBonuses, weapon: dagger }), power, dagger, 'attack');
  assert.equal(out.length, 1);
  assert.equal(out[0].value, 1);
});

// Wave-2 G: absolute tier ladders (Weapon Expertise internals, Devout
// Protector Expertise) write +1, +2@11, +3@21 to the SAME channel with
// type="Feat". The per-source+type dedup must keep the highest satisfied
// rung — never sum to +6 at epic.
test('absolute expertise ladder: highest rung applies, rungs never sum', async () => {
  const { collectConditionalBonuses } = await import('../../packages/shared/src/powerMath.js');
  const axe: WeaponContext = {
    name: 'Battleaxe', groups: ['axe'], proficiencyBonus: 2,
    proficient: true, damageDice: '1d10', enhancement: 0,
  };
  // Epic character: all three rungs' requires are satisfied, so all three
  // bonuses land in the pool. Same source, same type → max, not sum.
  const statBonuses = new Map<string, TypedBonus[]>([
    ['weapon,axe group:attack', [
      { value: 1, type: 'Feat', source: 'Weapon Expertise (Axe)' },
      { value: 2, type: 'Feat', source: 'Weapon Expertise (Axe)' },
      { value: 3, type: 'Feat', source: 'Weapon Expertise (Axe)' },
    ]],
  ]);
  const power = weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.');
  const out = collectConditionalBonuses(input({ statBonuses, weapon: axe }), power, axe, 'attack');
  assert.equal(out.length, 1, 'one bonus per source+type');
  assert.equal(out[0].value, 3, 'highest rung wins (+3, not +6)');
});

// Situational toggles (conditional-modifier row): an active condition
// FOLDS matching conditional bonuses and adds the flat CA +2.
test('activeConditions fold conditional bonuses + flat CA +2', async () => {
  const { collectConditionalBonuses, computePowerWorkup } = await import('../../packages/shared/src/powerMath.js');
  const dagger: WeaponContext = {
    name: 'Dagger', groups: ['light blade'], proficiencyBonus: 3,
    proficient: true, damageDice: '1d4', enhancement: 0,
  };
  const statBonuses = new Map<string, TypedBonus[]>([
    ['weapon,light blade group:damage', [
      { value: 2, type: 'Feat', source: 'Light Blade Expertise', conditional: 'when you have combat advantage' },
    ]],
  ]);
  const power = weaponPower('Dexterity vs. AC', '1[W] + Dexterity modifier damage.');
  // OFF: conditional excluded.
  const off = collectConditionalBonuses(input({ statBonuses, weapon: dagger }), power, dagger, 'damage');
  assert.equal(off.length, 0);
  // ON: folds.
  const onInput = input({ statBonuses, weapon: dagger, activeConditions: ['combat advantage'] });
  const on = collectConditionalBonuses(onInput, power, dagger, 'damage');
  assert.equal(on.length, 1);
  // Flat CA +2 lands in the attack workup terms.
  const wu = computePowerWorkup(onInput, power);
  assert.ok(wu.attack, 'attack workup exists');
  const ca = wu.attack!.terms.find(t => t.label === 'combat advantage');
  assert.equal(ca?.value, 2);
});

// ── Either-or damage abilities + prose epic scaling (2026-08-23 batch) ──

test('Eldritch Strike: "Charisma or Constitution modifier" damage follows the attack pick', () => {
  // Verbatim prod lines. Cha 18 (+4) / Con 13 (+1) warlock with a longsword:
  // attack picks Cha (+7 = +4 Cha +3 prof), damage must be 1d8+4, not the
  // old adjacent-word parse that saw only Constitution (1d8+1).
  const power: PowerInfo = {
    keywords: ['arcane', 'weapon'], attackType: 'melee',
    attackLine: 'Charisma or Constitution vs. AC',
    hitLine: '1[W] + Charisma or Constitution modifier damage, and you slide the target 1 square.\rIncrease damage to 2[W] + Charisma or Constitution modifier at 21st level.',
  };
  const in1 = input({ abilityMods: { str: 0, con: 1, dex: 0, int: 0, wis: 0, cha: 4 } });
  const wu = computePowerWorkup(in1, power);
  assert.equal(wu.attack?.ability, 'Cha');
  assert.equal(wu.attack?.total, 7);
  assert.equal(wu.damage?.expression, '1d8+4');
  const mods = wu.damage!.terms.filter(t => t.label.endsWith('mod'));
  assert.equal(mods.length, 1, 'exactly one ability mod term — never both');
  assert.equal(mods[0].label, 'Cha mod');
});

test('Eldritch Strike: a Con-pact warlock keeps Con for both rolls', () => {
  const power: PowerInfo = {
    keywords: ['arcane', 'weapon'], attackType: 'melee',
    attackLine: 'Charisma or Constitution vs. AC',
    hitLine: '1[W] + Charisma or Constitution modifier damage, and you slide the target 1 square.',
  };
  const in1 = input({ abilityMods: { str: 0, con: 5, dex: 0, int: 0, wis: 0, cha: 1 } });
  const wu = computePowerWorkup(in1, power);
  assert.equal(wu.attack?.ability, 'Con');
  assert.equal(wu.damage?.expression, '1d8+5');
});

test('damage line parsing: or-lists capture every choice', () => {
  const p = parseDamageLine('1[W] + Charisma or Constitution modifier damage.');
  assert.deepEqual(p?.abilities.slice().sort(), ['cha', 'con']);
  // Single-ability lines are unchanged.
  const s = parseDamageLine('1[W] + Strength modifier damage.');
  assert.deepEqual(s?.abilities, ['str']);
});

test('damage line parsing: groups separate either-or from additive (ENG-6)', () => {
  // Either-or: one group, two candidates.
  const or = parseDamageLine('1[W] + Charisma or Constitution modifier damage.');
  assert.deepEqual(or?.abilityGroups, [['cha', 'con']]);
  // Additive (Sly Flourish): two groups, one candidate each.
  const add = parseDamageLine('1[W] + Dexterity modifier + Charisma modifier damage.');
  assert.deepEqual(add?.abilityGroups, [['dex'], ['cha']]);
  // Single ability: one group of one.
  const s = parseDamageLine('1[W] + Strength modifier damage.');
  assert.deepEqual(s?.abilityGroups, [['str']]);
});

test('Sly Flourish: additive "Dexterity modifier + Charisma modifier" ADDS both mods', () => {
  // Verbatim prod line. The old flat pick-one under-stated all 67 additive
  // powers in the corpus — a Dex 18 / Cha 16 rogue deals 1d4+4+3, not 1d4+4.
  const power: PowerInfo = {
    keywords: ['martial', 'weapon'], attackType: 'melee',
    attackLine: 'Dexterity vs. AC',
    hitLine: '1[W] + Dexterity modifier + Charisma modifier damage.Increase damage to 2[W] + Dexterity modifier + Charisma modifier at 21st level.',
  };
  const in1 = input({ abilityMods: { str: 0, con: 0, dex: 4, int: 0, wis: 0, cha: 3 } });
  const wu = computePowerWorkup(in1, power);
  const mods = wu.damage!.terms.filter(t => t.label.endsWith('mod'));
  assert.equal(mods.length, 2, 'both ability mod terms present');
  assert.deepEqual(mods.map(m => m.label).sort(), ['Cha mod', 'Dex mod']);
  assert.equal(wu.damage?.expression, '1d8+7', 'longsword fixture: 1d8 + 4 Dex + 3 Cha');
});

test('basic attacks: "Increase damage to 2[W] ... at 21st level" prose bakes in at epic', () => {
  // Verbatim from ID_INTERNAL_POWER_MELEE_BASIC_ATTACK.
  const mba: PowerInfo = {
    keywords: ['weapon'], attackType: 'melee', basicAttack: 'melee',
    attackLine: 'Strength vs. AC',
    hitLine: '1[W] + Strength modifier damage.\rIncrease damage to 2[W] + Strength modifier damage at 21st level.',
  };
  const at21 = computePowerWorkup(input({ level: 21 }), mba);
  assert.equal(at21.damage?.expression, '2d8+4', 'level 21: 2[W] on a longsword');
  const at20 = computePowerWorkup(input({ level: 20 }), mba);
  assert.equal(at20.damage?.expression, '1d8+4', 'level 20: still 1[W]');
});

test('inherent bonuses: enhancement takes the higher of item vs inherent, never both', () => {
  const power = weaponPower('Strength vs. AC', '1[W] + Strength modifier damage.');
  // Mundane weapon + inherent +2 (levels 7-11): inherent supplies the term.
  const withInh = computePowerWorkup(input({ inherentEnhancement: 2 }), power);
  const inhTerm = withInh.attack!.terms.find(t => t.type === 'enhancement');
  assert.equal(inhTerm?.value, 2);
  assert.match(inhTerm!.label, /inherent/);
  assert.equal(withInh.damage?.expression, '1d8+6', 'damage: str 4 + inherent 2');
  // Magic +1 weapon vs inherent +2: the higher (inherent) wins — ONE term.
  const magicVsInh = computePowerWorkup(input({ weapon: magicLongsword, inherentEnhancement: 2 }), power);
  const enhTerms = magicVsInh.attack!.terms.filter(t => t.type === 'enhancement');
  assert.equal(enhTerms.length, 1);
  assert.equal(enhTerms[0].value, 2);
  // Magic +1 vs inherent +1: tie keeps the item's own label.
  const tie = computePowerWorkup(input({ weapon: magicLongsword, inherentEnhancement: 1 }), power);
  const tieTerm = tie.attack!.terms.find(t => t.type === 'enhancement');
  assert.equal(tieTerm?.value, 1);
  assert.match(tieTerm!.label, /Longsword/);
  // Off (0): no enhancement term on a mundane weapon, as before.
  const off = computePowerWorkup(input({ inherentEnhancement: 0 }), power);
  assert.equal(off.attack!.terms.some(t => t.type === 'enhancement'), false);
});

// ── Three-way attack alternatives (tracker 1p4gyTrz) ─────────────
// Goring Charge / Genasi soul powers: each alternative carries its own
// "vs. AC" clause; the middle one (Constitution) sat between the first
// "vs." and the "or", so the old or-split never saw it.
test('serial three-way attack line collects all three abilities', () => {
  const parsed = parseAttackLine('Strength + 4 vs. AC, Constitution + 4 vs. AC, or Dexterity + 4 vs. AC');
  assert.ok(parsed);
  assert.deepEqual([...parsed!.abilities].sort(), ['con', 'dex', 'str']);
  assert.equal(parsed!.defense, 'AC');
});

test('two-way mode-split attack line still collects both (Twin Strike shape)', () => {
  const parsed = parseAttackLine('Strength vs. AC (melee) or Dexterity vs. AC (ranged)');
  assert.ok(parsed);
  assert.deepEqual([...parsed!.abilities].sort(), ['dex', 'str']);
});

test('mixed-defense secondary clauses stay excluded', () => {
  const parsed = parseAttackLine('Strength vs. AC, and then Wisdom vs. Will');
  assert.ok(parsed);
  assert.deepEqual(parsed!.abilities, ['str']);
});
