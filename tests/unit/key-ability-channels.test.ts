/**
 * ':key ability' textstring channel consumer — the generic path for
 * basic-attack ability substitutions (v0.8.110). Channel strings are
 * VERBATIM from the prod corpus survey (2026-08-15).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseKeyAbilityChannels, keyAbilityOverrides, computePowerWorkup,
  type KeyAbilityChannel, type PowerMathInput, type PowerInfo, type WeaponContext,
} from '../../packages/shared/src/powerMath.js';

const longsword: WeaponContext = {
  name: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3, proficient: true,
  damageDice: '1d8', handsRequired: 'One-Handed', enhancement: 0,
  weaponCategory: 'military melee', properties: ['versatile'],
};
const longbow: WeaponContext = {
  name: 'Longbow', groups: ['bow'], proficiencyBonus: 2, proficient: true,
  damageDice: '1d10', handsRequired: 'Two-Handed', enhancement: 0,
  weaponCategory: 'military ranged', properties: ['load free'],
};
const strikingStaff: WeaponContext = {
  name: 'Striking Staff +3', baseName: 'Striking Staff +3', groups: ['staff'],
  proficiencyBonus: 2, proficient: true, damageDice: '1d8',
  handsRequired: 'Two-Handed', enhancement: 3, weaponCategory: 'simple melee', properties: [],
};

const mba: PowerInfo = {
  name: 'Melee Basic Attack', keywords: ['weapon'],
  attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.',
  attackType: 'melee', basicAttack: 'melee', className: null, usage: 'At-Will',
};
const rba: PowerInfo = {
  name: 'Ranged Basic Attack', keywords: ['weapon'],
  attackLine: 'Dexterity vs. AC', hitLine: '1[W] + Dexterity modifier damage.',
  attackType: 'ranged', basicAttack: 'ranged', className: null, usage: 'At-Will',
};

function inputWith(channels: KeyAbilityChannel[], weapon: WeaponContext, mods: Record<string, number>): PowerMathInput {
  return {
    level: 1, abilityMods: mods, statBonuses: new Map(), stats: new Map(),
    weapon, implement: null, keyAbilityChannels: channels,
  };
}

// ── Parser ──

test('parser: Weapon Finesse (Str,Dex both rolls) and Melee Training (starred pair)', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'melee basic:key ability', value: 'Strength,Dexterity', sourceName: 'Weapon Finesse' },
    { key: 'melee basic:key ability', value: 'DMG:Dexterity*', sourceName: 'Melee Training (Dexterity)' },
  ]);
  // The starred Melee Training value expands to attack(full) + damage(half)
  // per its errata'd modify pair (a user caught the DMG-only misread).
  assert.equal(chans.length, 3);
  assert.deepEqual(chans[0].abilities, ['str', 'dex']);
  assert.equal(chans[0].damageOnly, false);
  const mtAttack = chans.find(c => c.source.startsWith('Melee Training') && c.attackOnly);
  const mtDamage = chans.find(c => c.source.startsWith('Melee Training') && c.halfDamage);
  assert.deepEqual(mtAttack?.abilities, ['dex']);
  assert.deepEqual(mtDamage?.abilities, ['dex']);
  assert.equal(mtDamage?.damageOnly, true);
});

test('parser: unsupported scopes fail closed (associations, per-power, multiclass, power-source)', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'ID_FMP_FEAT_1309 association:key ability', value: 'dex', sourceName: 'Black Hood Slayer' },
    { key: 'ID_FMP_POWER_1448:key ability', value: 'Charisma!', sourceName: 'Powerful Breath Charisma' },
    { key: 'multiclass:key ability', value: 'charisma', sourceName: 'Combat Virtuoso' },
    { key: 'arcane:key ability', value: 'Str,Con,Dex,Int,Wis,Cha', sourceName: 'Heroes Play to their Strengths' },
    { key: 'martial,melee:key ability', value: 'Charisma', sourceName: 'Daring Improvisation' },
  ]);
  assert.equal(chans.length, 0);
});

test('parser: Internalize the Basic Kata stays on its narrower name bridge', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'melee basic,melee weapon:key ability', value: 'dexterity', sourceName: 'Internalize the Basic Kata' },
  ]);
  assert.equal(chans.length, 0);
});

// ── Overrides ──

test('Intelligent Blademaster: int on MBA and on RBA with a thrown melee weapon', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'melee basic,melee weapon:key ability', value: 'int', sourceName: 'Intelligent Blademaster' },
    { key: 'ranged basic,melee weapon:key ability', value: 'int', sourceName: 'Intelligent Blademaster' },
  ]);
  assert.deepEqual(keyAbilityOverrides(chans, mba, longsword, 'attack'), ['int']);
  assert.deepEqual(keyAbilityOverrides(chans, rba, longsword, 'attack'), ['int']);
  // With a bow (not a melee weapon) the RBA channel does not apply.
  assert.deepEqual(keyAbilityOverrides(chans, rba, longbow, 'attack'), []);
});

test('Serene Archery: wis only for bow-group ranged basics', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'ranged basic,bow group:key ability', value: 'wis', sourceName: 'Serene Archery' },
  ]);
  assert.deepEqual(keyAbilityOverrides(chans, rba, longbow, 'attack'), ['wis']);
  assert.deepEqual(keyAbilityOverrides(chans, rba, longsword, 'attack'), []);
  assert.deepEqual(keyAbilityOverrides(chans, mba, longbow, 'attack'), []);
});

test('Melee Training 2011 errata: full ability on the ATTACK roll, half on damage', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'melee basic:key ability', value: 'DMG:Wisdom*', sourceName: 'Melee Training (Wisdom)' },
  ]);
  assert.deepEqual(keyAbilityOverrides(chans, mba, longsword, 'attack'), ['wis']);
  // Str 16 (+3) / Wis 20 (+5): attack takes Wis (+5+3 prof = 8), damage is
  // the PACKAGE — half Wis (+2), printed Str excluded for that swing.
  const w = computePowerWorkup(
    inputWith(chans, longsword, { str: 3, con: 0, dex: 0, int: 0, wis: 5, cha: 0 }), mba);
  assert.equal(w.attack?.ability, 'Wis');
  assert.equal(w.attack?.total, 8);
  assert.equal(w.damage?.expression, '1d8+2');
  assert.ok(w.damage?.terms.some(t => /half Wis/.test(t.label)));
  // Str 18 (+4) / Wis 13 (+1): the feat isn't worth using — attack keeps
  // Str and damage keeps the full Str mod.
  const w2 = computePowerWorkup(
    inputWith(chans, longsword, { str: 4, con: 0, dex: 0, int: 0, wis: 1, cha: 0 }), mba);
  assert.equal(w2.attack?.ability, 'Str');
  assert.equal(w2.damage?.expression, '1d8+4');
});

test('Striking Staff: int only for attacks made WITH the staff', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'melee basic:key ability', value: 'int', sourceName: 'Striking Staff +3', wieldedItemName: 'Striking Staff +3' },
  ]);
  assert.deepEqual(keyAbilityOverrides(chans, mba, strikingStaff, 'attack'), ['int']);
  assert.deepEqual(keyAbilityOverrides(chans, mba, longsword, 'attack'), []);
});

test('one-hand scope (Master of Shrouds): one-handed melee only', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'one-hand,melee basic:key ability', value: 'Dexterity', sourceName: 'Master of Shrouds (Executioner)' },
  ]);
  assert.deepEqual(keyAbilityOverrides(chans, mba, longsword, 'attack'), ['dex']);
  assert.deepEqual(keyAbilityOverrides(chans, mba, strikingStaff, 'attack'), []); // two-handed
});

// ── Full workup ──

test('workup: Serene Archery wis archer RBA computes on Wis for attack and damage', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'ranged basic,bow group:key ability', value: 'wis', sourceName: 'Serene Archery' },
  ]);
  const w = computePowerWorkup(
    inputWith(chans, longbow, { str: 0, con: 0, dex: 2, int: 0, wis: 5, cha: 0 }), rba);
  assert.equal(w.attack?.ability, 'Wis');
  // +5 wis, +2 prof = 7
  assert.equal(w.attack?.total, 7);
  // 1d10 + 5 (wis beats dex for the damage roll too)
  assert.equal(w.damage?.expression, '1d10+5');
});

test('workup: best-of never hurts — a Str-focused character keeps Str', () => {
  const chans = parseKeyAbilityChannels([
    { key: 'melee basic:key ability', value: 'Strength,Dexterity', sourceName: 'Weapon Finesse' },
  ]);
  const w = computePowerWorkup(
    inputWith(chans, longsword, { str: 4, con: 0, dex: 1, int: 0, wis: 0, cha: 0 }), mba);
  assert.equal(w.attack?.ability, 'Str');
  assert.equal(w.attack?.total, 7); // 4 str + 3 prof
});
