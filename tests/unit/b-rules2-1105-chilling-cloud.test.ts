/**
 * 0.8.351 (B-RULES2, owed 27; qewUw6Zj0nWbsbU5zYrm): Chilling Cloud's "Increase damage to twice Intelligence
 * modifier at 21st level" — printed in the EFFECT (prod ID_FMP_POWER_7406), so no level reader saw it, for any wizard;
 * and with Adept Dilettante the printed Intelligence there was not widened to Con/Wis/Cha.
 *   - applyPowerFieldModifications widens the damage sentences of Effect/Miss (not other sentences);
 *   - rules/effectDamageIncrease lifts the tier onto the Hit;
 *   - the engine compiles twice the (best) modifier at 21st, once below; the sheet's workup says "twice … mod".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPowerFieldModifications, compilePcPower, type PcPowerInput } from '../../packages/shared/src/combat/compilePcPower.ts';
import { liftEffectDamageIncrease } from '../../packages/shared/src/rules/effectDamageIncrease.ts';
import { computePowerWorkup, parseDamageLine, scaleHitLineForLevel, type PowerMathInput } from '../../packages/shared/src/powerMath.ts';

// Prod fields of Chilling Cloud (ID_FMP_POWER_7406), 2026-11-05.
const CC = {
  Attack: 'Intelligence vs. Fortitude',
  Hit: 'Intelligence modifier cold damage.',
  Effect: "Until the end of your next turn, any enemy in the power's area takes a -2 penalty to attack rolls. Increase damage to twice Intelligence modifier at 21st level.",
};
const ADEPT = [{ field: 'Ability', abilityAlternatives: ['Constitution', 'Wisdom', 'Charisma'], source: 'Adept Dilettante' }];
const AB = { str: 10, con: 20, dex: 14, int: 16, wis: 12, cha: 10 } as never;

const card = (f: Record<string, string>): PcPowerInput => ({
  id: 'cc', name: 'Chilling Cloud', usage: 'at-will', usageRaw: null, actionType: 'Standard', attackType: 'Area',
  rangeLine: 'Area burst 1 within 10 squares', keywords: ['Arcane', 'Cold', 'Evocation', 'Implement'], className: 'Wizard',
  level: 1, target: 'Each enemy in burst', attackLine: f.Attack, hitLine: f.Hit, missLine: null, effectLine: f.Effect,
  triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null, secondaryAttackLine: null,
  secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null, computedAttackBonus: null,
  computedDamageExpression: null, targetDefense: null, type: null,
} as unknown as PcPowerInput);
const damageOf = (fields: Record<string, string>, level: number) =>
  (compilePcPower(card(fields), { level, abilities: AB, primaryAbility: 'int' }).def.hit as Array<{ kind: string; damage?: Record<string, unknown> }>)
    .find(e => e.kind === 'damage')?.damage;

test('Adept Dilettante widens the Effect\'s damage sentence, and only that one', () => {
  const out = applyPowerFieldModifications(CC, ADEPT);
  assert.match(out.Effect, /Increase damage to twice Intelligence or Constitution or Wisdom or Charisma modifier at 21st level\./);
  assert.match(out.Effect, /^Until the end of your next turn, any enemy in the power's area takes a -2 penalty to attack rolls\./);
  const heal = applyPowerFieldModifications({ Effect: 'An ally regains hit points equal to your Wisdom modifier.' }, ADEPT);
  assert.equal(heal.Effect, 'An ally regains hit points equal to your Wisdom modifier.', 'not a damage sentence');
});

test('the Effect\'s damage tier is lifted onto the Hit; other increases stay', () => {
  const lifted = liftEffectDamageIncrease(CC.Hit, CC.Effect);
  assert.equal(lifted?.hit, 'Intelligence modifier cold damage. Increase damage to twice Intelligence modifier at 21st level.');
  assert.equal(lifted?.effect, "Until the end of your next turn, any enemy in the power's area takes a -2 penalty to attack rolls.");
  assert.equal(liftEffectDamageIncrease(CC.Hit, 'Increase the burst to 2 at 21st level.'), null);
  assert.equal(liftEffectDamageIncrease(null, CC.Effect), null);
  assert.equal(liftEffectDamageIncrease('1[W] + Strength modifier damage. Increase damage to 2[W] at 21st level.', CC.Effect), null, 'already on the Hit');
});

test('engine: Int at 1st, twice Int at 21st; with Adept Dilettante twice the best of Int/Con/Wis/Cha', () => {
  assert.deepEqual(damageOf(CC, 1), { ability: 'int', type: ['cold'] });
  assert.deepEqual(damageOf(CC, 21), { ability: 'int', abilityFactor: 2, type: ['cold'] });
  const wide = applyPowerFieldModifications(CC, ADEPT);
  assert.equal(damageOf(wide, 1)?.abilityFactor, undefined);
  assert.deepEqual(damageOf(wide, 21), { ability: 'con', abilityAny: ['int', 'con', 'wis', 'cha'], abilityFactor: 2, type: ['cold'] });
});

test('sheet: the workup reads the 21st-level tier — "twice Int mod" (and twice Con with Adept Dilettante)', () => {
  const input = (level: number): PowerMathInput => ({
    level, abilityMods: { str: 0, con: 5, dex: 2, int: 3, wis: 1, cha: 0 }, statBonuses: new Map(), stats: new Map(),
    weapon: null, implement: null,
  });
  const info = (f: Record<string, string>) => ({
    id: 'cc', name: 'Chilling Cloud', keywords: ['arcane', 'cold', 'evocation', 'implement'], attackType: 'area',
    attackLine: f.Attack, hitLine: f.Hit, effectLine: f.Effect,
  });
  const at1 = computePowerWorkup(input(1), info(CC));
  const at21 = computePowerWorkup(input(21), info(CC));
  const base = (w: typeof at1) => w.damage?.terms.filter(t => t.type === 'base').map(t => `${t.label}=${t.value}`);
  assert.deepEqual(base(at1), ['Int mod=3']);
  assert.deepEqual(base(at21), ['twice Int mod=6']);
  const wide = applyPowerFieldModifications(CC, ADEPT);
  assert.deepEqual(base(computePowerWorkup(input(21), info(wide))), ['twice Con mod=10']);
  // The pieces: the level scaler swaps the ability head; the parser carries the factor.
  assert.equal(scaleHitLineForLevel('Intelligence modifier cold damage. Increase damage to twice Intelligence modifier at 21st level.', 21)
    .startsWith('twice Intelligence modifier cold damage.'), true);
  assert.equal(scaleHitLineForLevel('Intelligence modifier cold damage. Increase damage to twice Intelligence modifier at 21st level.', 20)
    .startsWith('Intelligence modifier cold damage.'), true);
  assert.equal(parseDamageLine('twice Intelligence modifier cold damage.')?.abilityFactor, 2);
});
