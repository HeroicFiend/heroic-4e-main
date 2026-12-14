/**
 * 0.8.342 — the bucket grammar the Hexblade's pact-weapon feature writes, on its own (the whole character is driven
 * through the real store in tests/store/hexblade-pact-weapon-1016.test.mts).
 *
 * The Infernal Pact Weapon feature (ID_WOG_HEXBLADE_CLASS_FEATURE_3B) scopes the weapon's share of the implement to
 * the pact weapon's own base row: `ID_WOG_HEXBLADE_TRAIT_WEAPON_2:attack` (off-hand enhancement) and
 * `ID_WOG_HEXBLADE_TRAIT_WEAPON_2,ID_FMP_CLASS_7:attack` (feat, superior implement — warlock powers). Bucket names
 * are verbatim from the compendium rule rows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bucketApplies, computePowerWorkup, type PowerInfo, type PowerMathInput, type WeaponContext } from '../../packages/shared/src/powerMath.ts';
import { exportAttackRiders, riderApplies, type RiderWield } from '../../packages/shared/src/rules/attackRiders.ts';
import type { TypedBonus } from '../../packages/shared/src/rules/types.ts';

const PACT = 'ID_WOG_HEXBLADE_TRAIT_WEAPON_2';
const WARLOCK = 'ID_FMP_CLASS_7';
const names: Record<string, string> = { [PACT]: 'Infernal Pact Weapon', [WARLOCK]: 'Warlock' };
const resolveIdName = (id: string) => names[id] ?? null;

const SOUL_EATER: PowerInfo = {
  name: 'Soul Eater', keywords: ['arcane', 'implement', 'necrotic', 'weapon'], attackType: 'melee', className: 'Warlock',
  usage: 'At-Will', attackLine: 'Charisma vs. AC', hitLine: '1[W] + Charisma modifier necrotic damage.',
};
const blade: WeaponContext = {
  name: 'Blade of Annihilation', baseName: 'Blade of Annihilation', ids: [PACT], groups: ['heavy blade'],
  proficiencyBonus: 2, proficient: true, damageDice: '1d12', enhancement: 0, handsRequired: 'One-Handed',
};
const longsword: WeaponContext = { ...blade, name: 'Longsword', baseName: 'Longsword', ids: ['ID_FMP_WEAPON_19'], damageDice: '1d8', proficiencyBonus: 3 };

test('an id token naming the weapon in hand matches it — and only it', () => {
  assert.equal(bucketApplies([PACT, WARLOCK], SOUL_EATER, blade, resolveIdName), true);
  assert.equal(bucketApplies([PACT], SOUL_EATER, blade, resolveIdName), true);
  assert.equal(bucketApplies([PACT, WARLOCK], SOUL_EATER, longsword, resolveIdName), false, 'the pact weapon is not in hand');
  assert.equal(bucketApplies([PACT, WARLOCK], { ...SOUL_EATER, className: 'Fighter' }, blade, resolveIdName), false, 'not a warlock power');
  // A class id still reads as the class (Pact Reward's "ID_FMP_CLASS_7:damage").
  assert.equal(bucketApplies([WARLOCK], SOUL_EATER, longsword, resolveIdName), true);
});

const b = (value: number, type: TypedBonus['type'], source: string): TypedBonus => ({ value, type, source, conditional: null });
const input = (weapon: WeaponContext, extra: Partial<PowerMathInput> = {}): PowerMathInput => ({
  level: 15, abilityMods: { cha: 6, str: 0, con: 5, dex: 2, int: 0, wis: 1 },
  statBonuses: new Map([
    [`${PACT}:attack`, [b(3, 'enhancement', 'Infernal Pact Weapon (off-hand enhancement)')]],
    [`${PACT},${WARLOCK}:attack`, [b(2, 'feat', 'Infernal Pact Weapon (Feat)'), b(1, 'superior implement' as TypedBonus['type'], 'Infernal Pact Weapon (Superior Implement)')]],
  ]),
  stats: new Map(), weapon, implement: null, resolveIdName, ...extra,
});

test('Soul Eater with the pact weapon: +6 Cha, +7, +2 proficiency, +3 off-hand enhancement, +2 feat, +1 superior implement', () => {
  const wu = computePowerWorkup(input(blade), SOUL_EATER);
  assert.equal(wu.attack?.total, 21, JSON.stringify(wu.attack?.terms));
  assert.equal(computePowerWorkup(input(longsword), SOUL_EATER).attack?.total, 6 + 7 + 3, 'a longsword gets none of them');
});

test('enhancement bonuses do not stack: the inherent track beside the off-hand enhancement counts once', () => {
  const wu = computePowerWorkup(input(blade, { inherentEnhancement: 3 }), SOUL_EATER);
  const enh = (wu.attack?.terms ?? []).filter(t => t.type === 'enhancement');
  assert.equal(enh.length, 1, JSON.stringify(enh));
  assert.equal(wu.attack?.total, 21);
  // The higher one is the one kept.
  const wu4 = computePowerWorkup(input(blade, { inherentEnhancement: 4 }), SOUL_EATER);
  assert.equal(wu4.attack?.total, 22);
  assert.deepEqual((wu4.attack?.terms ?? []).filter(t => t.type === 'enhancement').map(t => t.value), [4]);
});

test('the save stamp: the pact buckets ride the weapon hand that holds the pact weapon; class buckets are untouched', () => {
  const bladeWield: RiderWield = { groups: ['heavy blade'], name: 'blade of annihilation', ids: [PACT], isImplement: false };
  const rodWield: RiderWield = { groups: ['rod'], name: 'accurate rod', ids: ['ID_FMP_SUPERIOR_IMPLEMENT_104', 'ID_FMP_MAGIC_ITEM_2877'], implementTypes: ['rod'], isImplement: true };
  const buckets = new Map<string, TypedBonus[]>([
    ...input(blade).statBonuses,
    [`${WARLOCK}:damage`, [b(9, 'untyped', 'Infernal Pact Reward')]],
  ]);
  const riders = exportAttackRiders(buckets, bladeWield, rodWield, resolveIdName);
  const pact = riders.filter(r => r.src.startsWith('Infernal Pact Weapon'));
  assert.deepEqual(pact.map(r => [r.src, r.v, r.w]).sort(), [
    ['Infernal Pact Weapon (Feat)', 2, 'weapon'], ['Infernal Pact Weapon (Superior Implement)', 1, 'weapon'],
    ['Infernal Pact Weapon (off-hand enhancement)', 3, 'weapon'],
  ]);
  const reward = riders.filter(r => r.src === 'Infernal Pact Reward');
  assert.deepEqual(reward.map(r => [r.w, r.tags]), [['any', ['warlock']]], 'one rider, as before');
  const ctx = { keywords: SOUL_EATER.keywords, attackType: 'melee', usage: 'at-will', className: 'warlock', name: 'soul eater', defense: 'ac', hitLine: null };
  assert.ok(pact.every(r => riderApplies(r, ctx)));
  // With a longsword in hand (the buckets would not even exist — WearingPactBlade gates them — but say they did) the
  // id reads as the name it always read as, a tag no power carries: nothing reaches Soul Eater.
  const away = exportAttackRiders(buckets, { ...bladeWield, name: 'longsword', ids: ['ID_FMP_WEAPON_19'] }, rodWield, resolveIdName)
    .filter(r => r.src.startsWith('Infernal Pact Weapon'));
  assert.ok(away.every(r => r.w === 'any' && (r.tags ?? []).includes('infernal pact weapon')), JSON.stringify(away));
  assert.ok(!away.some(r => riderApplies(r, ctx)));
});
