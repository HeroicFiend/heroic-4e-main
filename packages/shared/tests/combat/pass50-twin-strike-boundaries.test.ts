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
for (const fallback of [false, true]) describe('Pass50 Twin Strike expanded range does not bypass equipment — ' + (fallback ? 'engine text fallback' : 'compiled predicate'), () => {
  for (const scenario of [
    { name: 'two-handed melee main cannot satisfy two-weapon requirement', mode: 'Melee' as const, weapon: {...sword,twoHanded:true}, offHand:sword, legal:false },
    { name: 'two-handed offhand cannot satisfy requirement', mode: 'Melee' as const, weapon:sword, offHand:{...sword,twoHanded:true}, legal:false },
    { name: 'ranged shield does not become a legal bow', mode: 'Ranged' as const, weapon:{...bow,shield:true}, offHand:null, legal:false },
    { name: 'ranged label with offhand sword still needs a ranged selected weapon', mode: 'Ranged' as const, weapon:sword, offHand:sword, legal:false },
  ]) it(scenario.name, () => {
    const def = twin(scenario.mode);
    if (fallback) delete def.requires;
    if (def.area.kind === 'ranged') { def.area.range = 99; }
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, weapon: scenario.weapon, offHand: scenario.offHand, powers: [def] }),
      monster('orc', { pos: { x: scenario.mode === 'Ranged' ? 6 : 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100 }),
    ] }));
    r.start();
    const cmd = { type: 'Attack' as const, actorId: 'hero', powerId: 'twin', targetIds: ['orc'] };
    assert.equal(r.check(cmd).legal, scenario.legal, r.check(cmd).reasons.join('; '));
    const before = JSON.stringify({combatants:r.state.combatants,rngLog:r.state.rngLog});
    r.d20(10, 10);
    const result = r.tryDo(cmd);
    assert.equal(result.legality.legal, scenario.legal);
    assert.equal(evs(result.events, 'AttackResolved').length, scenario.legal ? 2 : 0);
    assert.equal(r.at('hero').actions.standard, 1, 'refusal spends no action');
    assert.equal(JSON.stringify({combatants:r.state.combatants,rngLog:r.state.rngLog}), before, 'refusal does not consume RNG or mutate encounter');
  });
});
