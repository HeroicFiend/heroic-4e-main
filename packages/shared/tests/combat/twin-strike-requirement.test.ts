import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { WeaponInfo } from '../../src/combat/types.js';
import { encounter, pc, monster, runner, evs, dagger } from './harness.js';

// Live ID_FMP_POWER_87 fields verified 2026-09-08.
const requirement = 'You must be wielding two melee weapons or a ranged weapon.';
const sword: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [] };
const bow: WeaponInfo = { name: 'Longbow', dieExpr: '1d10', groups: ['bow'], properties: [], twoHanded: true, ranged: { normal: 20, long: 40 } };
function twin(mode: 'Melee' | 'Ranged') {
  return compilePcPower({
    id: 'twin', name: 'Twin Strike', usage: 'at-will', usageRaw: null, actionType: 'Standard action',
    attackType: mode, rangeLine: 'Melee or Ranged weapon', keywords: ['martial', 'weapon'], className: 'Ranger', level: 1,
    target: 'One or two creatures', attackLine: 'Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks',
    hitLine: '1[W] damage per attack.', missLine: null, effectLine: null, triggerLine: null, specialLine: null,
    requirementLine: requirement, sustainLine: null, computedAttackBonus: 8, computedDamageExpression: null, targetDefense: 'AC', type: null,
  } satisfies PcPowerInput, { level: 1, abilities: { str: 18, con: 12, dex: 18, int: 10, wis: 12, cha: 10 } }).def;
}
for (const fallback of [false, true]) describe('Twin Strike requirement — ' + (fallback ? 'engine text fallback' : 'compiled predicate'), () => {
  for (const scenario of [
    { name: 'bow without offhand fires twice at range', mode: 'Ranged' as const, weapon: bow, offHand: null, legal: true },
    { name: 'two melee weapons attack twice in melee', mode: 'Melee' as const, weapon: sword, offHand: sword, legal: true },
    { name: 'legacy thrown dagger remains a melee offhand', mode: 'Melee' as const, weapon: sword, offHand: dagger, legal: true },
    { name: 'single melee weapon is refused', mode: 'Melee' as const, weapon: sword, offHand: null, legal: false },
    { name: 'shield is not a second weapon', mode: 'Melee' as const, weapon: sword, offHand: { ...sword, shield: true }, legal: false },
    { name: 'ranged mode cannot make a longsword ranged', mode: 'Ranged' as const, weapon: sword, offHand: null, legal: false },
    { name: 'melee mode cannot use a bow and sword', mode: 'Melee' as const, weapon: bow, offHand: sword, legal: false },
  ]) it(scenario.name, () => {
    const def = twin(scenario.mode);
    if (fallback) delete def.requires;
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, weapon: scenario.weapon, offHand: scenario.offHand, powers: [def] }),
      monster('orc', { pos: { x: scenario.mode === 'Ranged' ? 6 : 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100 }),
    ] }));
    r.start();
    const cmd = { type: 'Attack' as const, actorId: 'hero', powerId: 'twin', targetIds: ['orc'] };
    assert.equal(r.check(cmd).legal, scenario.legal, r.check(cmd).reasons.join('; '));
    r.d20(10, 10);
    const result = r.tryDo(cmd);
    assert.equal(result.legality.legal, scenario.legal);
    assert.equal(evs(result.events, 'AttackResolved').length, scenario.legal ? 2 : 0);
    if (!scenario.legal) assert.equal(r.at('hero').actions.standard, 1, 'refusal spends no action');
  });
});
