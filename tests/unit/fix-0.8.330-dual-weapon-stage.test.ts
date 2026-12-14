/**
 * 0.8.330 — the seat's half of "a granted counterattack follows the weapon in hand" (Dragon Tail Strike).
 *
 * A "Melee or Ranged weapon" card takes the half the weapon in hand delivers: the seat binds it at Start and the engine
 * re-aims it on SwapWeapon. The counterattack its hit grants ("If the target attacks you before the start of your next
 * turn, you can attack it again as an immediate interrupt …") is a stage inside that hit, and had kept the compiler's
 * placeholder area: 10/20 for a bow (not the bow's 20/40), and whatever was held at Start after a swap. The seat now
 * binds and marks it (`bindDualWeaponCard`); the engine binds it again from the hands when it is made (the engine half
 * is pinned in packages/shared/tests/combat/fix-0.8.330-wrong-riders.test.ts).
 *
 * Run: node --import tsx --test tests/unit/fix-0.8.330-dual-weapon-stage.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { bindDualWeaponCard } from '../../packages/client/src/proving/heroSetup.ts';
import { compilePcPower } from '../../packages/shared/src/combat/compilePcPower.ts';
import type { Effect, WeaponInfo } from '../../packages/shared/src/combat/types.ts';

const LONGBOW: WeaponInfo = { name: 'Longbow', dieExpr: '1d10', groups: ['bow'], properties: ['load free'], ranged: { normal: 20, long: 40 }, twoHanded: true };
const RAPIER: WeaponInfo = { name: 'Rapier', dieExpr: '1d8', groups: ['light blade'], properties: [], enhancement: 0 };

function dragonTail(attackType: 'Melee' | 'Ranged') {
  return compilePcPower({
    id: 'dts', name: 'Dragon Tail Strike', level: 17, usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Standard action',
    attackType, rangeLine: 'Melee or Ranged weapon', keywords: ['Martial', 'Weapon'], className: 'Rogue', target: 'One creature',
    attackLine: 'Dexterity vs. Fortitude', hitLine: '3[W] + Dexterity modifier damage. If the target attacks you before the start of your next turn, you can attack it again as an immediate interrupt and deal 2[W] + Dexterity modifier damage if you hit.',
    missLine: null, effectLine: null, computedAttackBonus: 20, computedDamageExpression: null, targetDefense: 'Fortitude',
  } as never, { level: 17, abilities: { str: 14, con: 12, dex: 22, int: 10, wis: 10, cha: 12 }, weaponDieExpr: '1d8' } as never).def;
}
const counterOf = (def: ReturnType<typeof dragonTail>) => (def.hit.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>).trigger.then.power!;

describe('0.8.330 — a "Melee or Ranged weapon" card\'s counterattack is bound with the card', () => {
  it('a bow at Start: the card and its counterattack are ranged at the bow\'s 20/40, both marked to follow the hands', () => {
    const def = dragonTail('Ranged');
    assert.deepEqual(counterOf(def).area, { kind: 'ranged', range: 10, long: 20, weapon: true }, 'the compiler\'s placeholder');
    bindDualWeaponCard(def, LONGBOW);
    assert.deepEqual(def.area, { kind: 'ranged', range: 20, long: 40, weapon: true });
    const counter = counterOf(def);
    assert.equal(counter.dualWeapon, true);
    assert.deepEqual(counter.area, { kind: 'ranged', range: 20, long: 40, weapon: true });
    assert.equal(counter.attack?.kind, 'ranged');
  });

  it('a rapier at Start: both melee at the rapier\'s reach', () => {
    const def = dragonTail('Melee');
    bindDualWeaponCard(def, RAPIER);
    assert.deepEqual(def.area, { kind: 'melee', reach: 1, weapon: true });
    assert.deepEqual(counterOf(def).area, { kind: 'melee', reach: 1, weapon: true });
    assert.equal(counterOf(def).attack?.kind, 'melee');
  });
});
