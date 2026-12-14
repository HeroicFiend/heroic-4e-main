/**
 * 0.8.326 — a user's sheet-math reports (2026-09-29):
 *  - Grasping Shards read 1d10+9 at level 11: its Hit has no die ("Wisdom
 *    modifier radiant damage") and the parser took the "Level 21:" clause's
 *    1d10 (Hs28wVKe8PUgbbCDNss4).
 *  - Power of Poison's "<feat id> association:damage" bucket never matched
 *    its Associated Powers; toggling the switch must fold +2/+3/+4 AND retype
 *    the damage to poison (same ticket); the Widow of Arach-Tinilith's L10
 *    feature retypes every divine attack with the same switch (yAwGah00g7sIwD0snq9g).
 *  - Power Attack's toggle folded +2 damage but never the -2 attack it costs
 *    (IqA78Osj9aq976rHqDSU).
 */
import { test } from 'node:test';
import assert from 'node:assert';
import {
  parseDamageLine, computePowerWorkup, damageRetypeFor, collectConditionalReminders, scaleHitLineForLevel,
  type PowerMathInput, type PowerInfo, type WeaponContext,
} from '../../packages/shared/src/powerMath.js';
import type { TypedBonus } from '../../packages/shared/src/rules/types.js';
import { handleStatadd } from '../../packages/shared/src/interpreter/handlers/statadd.js';
import { createContext } from '../../packages/shared/src/interpreter/context.js';

const SHARDS_HIT = 'Wisdom modifier radiant damage, and the target is slowed until the end of your next turn.\rLevel 21: 1d10 + Wisdom modifier radiant damage.';
const rod: WeaponContext = {
  name: 'Rod of Divinity +2', groups: [], proficiencyBonus: 0, proficient: true, damageDice: '',
  enhancement: 2, isImplement: true, implementTypes: ['rod'],
};
const shards = (): PowerInfo => ({
  name: 'Grasping Shards', keywords: ['divine', 'implement', 'radiant'],
  attackLine: 'Wisdom vs. Fortitude', hitLine: SHARDS_HIT, attackType: 'area', className: 'Invoker', usage: 'At-Will',
});
const POISON = 'if you change the damage type to poison';
function input(level: number, over: Partial<PowerMathInput> = {}): PowerMathInput {
  return {
    level,
    abilityMods: { str: 0, con: 1, dex: 1, int: 0, wis: 5, cha: 2 },
    statBonuses: new Map(), stats: new Map(), weapon: null, implement: rod,
    ...over,
  };
}
const poisonBuckets = (feat: number): Map<string, TypedBonus[]> => new Map([
  ['ID_FMP_FEAT_1455 association:damage', [{ value: feat, type: 'untyped', source: 'Power of Poison (Feat)', conditional: POISON }]],
]);
const assoc = (id: string) => (id === 'ID_FMP_FEAT_1455'
  ? ['Overwhelming Strike', 'Enfeebling Strike', 'Grasping Shards', 'Righteous Brand'] : null);

test('Grasping Shards below 21st level: no die — Wis + enhancement (the Level 21 clause is not today)', () => {
  const parsed = parseDamageLine(SHARDS_HIT);
  assert.equal(parsed?.flatDice, null);
  assert.equal(parsed?.abilityHead, true);
  assert.deepEqual(parsed?.abilities, ['wis']);
  const wu = computePowerWorkup(input(11), shards());
  assert.equal(wu.damage?.expression, '7'); // Wis 5 + rod +2 — no 1d10
});

test('Grasping Shards at 21st level: the clause ADDS its die in front of the modifier', () => {
  assert.match(scaleHitLineForLevel(SHARDS_HIT, 21), /^1d10 \+ Wisdom modifier radiant damage/);
  const wu = computePowerWorkup(input(21), shards());
  assert.equal(wu.damage?.expression, '1d10+7');
});

test('a mid-line die past a Level clause is never read as the roll of today', () => {
  assert.equal(parseDamageLine('The target is slowed.\rLevel 21: 1d10 + Wisdom modifier radiant damage.'), null);
});

test('Power of Poison: the association bucket reaches its named powers, folds, and retypes to poison', () => {
  const base = { statBonuses: poisonBuckets(3), resolveAssociatedPowers: assoc };
  // Off: a reminder on Grasping Shards, nothing folded, no retype.
  const off = input(11, base);
  const rem = collectConditionalReminders(off, shards());
  assert.ok(rem.some(r => r.source.startsWith('Power of Poison') && r.value === 3 && !r.applied));
  assert.equal(computePowerWorkup(off, shards()).damage?.expression, '7');
  assert.equal(damageRetypeFor(off, shards()), null);
  // On: +3 folds and the damage becomes poison.
  const on = input(11, { ...base, activeConditions: [POISON] });
  assert.equal(damageRetypeFor(on, shards()), 'poison');
  const wu = computePowerWorkup(on, { ...shards(), damageRetype: 'poison' });
  assert.equal(wu.damage?.expression, '10');
  assert.equal(wu.damage?.retype, 'poison');
  // A power the feat does NOT name stays untouched.
  const other: PowerInfo = { ...shards(), name: 'Sun Strike' };
  assert.equal(damageRetypeFor(on, other), null);
  assert.equal(computePowerWorkup(on, other).damage?.expression, '7');
  // No resolver (an older API) → fail closed, as before.
  assert.equal(damageRetypeFor(input(11, { statBonuses: poisonBuckets(3), activeConditions: [POISON] }), shards()), null);
});

test('Widow of Arach-Tinilith L10: one +0 divine rider retypes every divine attack with the same switch', () => {
  // The 078 migration's node, through the real statadd handler.
  const ctx = createContext(10);
  const eff = handleStatadd({ tag: 'statadd', attrs: { name: 'divine:damage', value: '+0', condition: POISON }, children: [] } as any, ctx, 'Level 10 Widow of Arach-Tinilith Feature');
  assert.equal(eff.type, 'stat_bonus');
  const bonus = (eff as any).bonus as TypedBonus;
  assert.equal(bonus.value, 0);
  assert.equal(bonus.conditional, POISON);
  const statBonuses = new Map<string, TypedBonus[]>([[(eff as any).stat, [bonus]]]);
  const on = input(11, { statBonuses, activeConditions: [POISON] });
  const flame: PowerInfo = { name: 'Sacred Flame', keywords: ['divine', 'implement', 'radiant'], attackLine: 'Wisdom vs. Reflex', hitLine: '1d6 + Wisdom modifier radiant damage.', attackType: 'ranged' };
  assert.equal(damageRetypeFor(on, flame), 'poison');
  assert.equal(computePowerWorkup(on, flame).damage?.expression, '1d6+7'); // the type changes, not the amount
  // An arcane power is not a divine power.
  assert.equal(damageRetypeFor(on, { ...flame, keywords: ['arcane', 'implement', 'fire'] }), null);
});

test('Power Attack: the toggle pays its -2 on the attack it adds damage to, once', () => {
  const longsword: WeaponContext = { name: 'Longsword', groups: ['heavy blade'], proficiencyBonus: 3, proficient: true, damageDice: '1d8', enhancement: 0 };
  const PA = 'if you take a -2 penalty to the attack roll';
  const statBonuses = new Map<string, TypedBonus[]>([
    ['weapon,melee:damage', [
      { value: 2, type: 'untyped', source: 'Power Attack (Feat)', conditional: PA },
      { value: 1, type: 'untyped', source: 'Power Attack (two-handed)', conditional: PA },
    ]],
  ]);
  const reaping: PowerInfo = { name: 'Reaping Strike', keywords: ['weapon', 'martial'], attackLine: 'Strength vs. AC', hitLine: '1[W] + Strength modifier damage.', attackType: 'melee' };
  const mk = (on: boolean) => ({
    level: 1, abilityMods: { str: 5, con: 0, dex: 0, int: 0, wis: 0, cha: 0 }, statBonuses, stats: new Map(),
    weapon: longsword, implement: null, ...(on ? { activeConditions: [PA] } : {}),
  }) as PowerMathInput;
  const off = computePowerWorkup(mk(false), reaping);
  const on = computePowerWorkup(mk(true), reaping);
  assert.equal(off.attack?.total, 8);        // Str 5 + prof 3
  assert.equal(on.attack?.total, 6);         // …minus the trade, once
  assert.ok(on.attack?.terms.some(t => t.value === -2 && /Power Attack/.test(t.label)));
  assert.equal(on.damage?.expression, '1d8+8'); // +2 and +1 fold (untyped)
});

test('Marjam\'s Dream (5): the 078 size rule widens the named aegis power to burst 3, and nothing else', async () => {
  const { collectAreaSizeBonuses } = await import('../../packages/shared/src/powerMath.js');
  const ctx = createContext(9);
  const eff = handleStatadd({ tag: 'statadd', attrs: { name: 'Aegis of Ensnarement,close:size', value: '+1' }, children: [] } as any, ctx, "Marjam's Dream (5)");
  assert.equal(eff.type, 'stat_bonus');
  const statBonuses = new Map<string, TypedBonus[]>([[(eff as any).stat, [(eff as any).bonus]]]);
  const inp = input(9, { statBonuses });
  const aegis: PowerInfo = { name: 'Aegis of Ensnarement', keywords: ['arcane', 'teleportation'], attackLine: null, hitLine: null, attackType: 'close' };
  assert.deepEqual(collectAreaSizeBonuses(inp, aegis).auto.map(a => a.value), [1]);
  assert.deepEqual(collectAreaSizeBonuses(inp, { ...aegis, name: 'Thunderwave' }).auto, []);
  assert.deepEqual(collectAreaSizeBonuses(inp, { ...aegis, name: undefined }).auto, [], 'no name, no match — fail closed');
});
