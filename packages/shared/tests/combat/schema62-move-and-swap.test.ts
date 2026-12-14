/**
 * ENGINE_SCHEMA 62 — a move action is one action, and SwapWeapon re-aims "Melee or Ranged weapon" cards.
 *
 * (tracker 0uaTAKwCwG3svttYmpZk): "Splitting movement up from a single move action before and after
 * other actions like in D&D 5e isn't supposed to be possible in D&D 4e, but here it is." and "Fading Strike
 * defaulted to being a ranged weapon attack and triggered AoOs even after switching to a melee weapon in the gear
 * menu."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/schema62-move-and-swap.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, mba, monster, pc, power, runner, type PowerDef } from './harness.js';
import type { WeaponInfo } from '../../src/combat/types.js';

const BOW: WeaponInfo = { name: 'Longbow', dieExpr: '1d10', groups: ['bow'], properties: [], reach: 1, ranged: { normal: 20, long: 40 }, enhancement: 0 };
const SWORD: WeaponInfo = { name: 'Short sword', dieExpr: '1d6', groups: ['light blade'], properties: [], reach: 1, ranged: null, enhancement: 0 };

function fadingStrike(): PowerDef {
  const base = power({
    id: 'pw-fading', name: 'Fading Strike', kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
    area: { kind: 'ranged', range: 20, long: 40, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 6, kind: 'ranged', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }],
  });
  return { ...base, dualWeapon: true };
}

describe('Schema 62 — a move action is one action', () => {
  it('the squares left on a move are not walked after an attack', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6, powers: [mba(10, '1d8+4', { id: 'pw-mba' })] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    // Two squares of a six-square move, then the attack, then three more squares.
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 2 }, { x: 4, y: 2 }], mode: 'walk' });
    assert.equal(r.at('hero').actions.move, 0, 'the move action was spent on the first two squares');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(r.at('hero').actions.moveInProgress, null, 'the attack ended the move in progress');
    // The move action and the standard are both gone: the leftover squares are not walked for free any more.
    assert.throws(() => r.do({ type: 'Move', actorId: 'hero', path: [{ x: 4, y: 3 }, { x: 4, y: 4 }, { x: 4, y: 5 }], mode: 'walk' }), /no move action left/);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 4, y: 2 });
  });

  it('a move interrupted by nothing else still carries on for its remaining squares', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6, powers: [mba(10, '1d8+4', { id: 'pw-mba' })] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 2 }, { x: 4, y: 2 }], mode: 'walk' });
    const events = r.do({ type: 'Move', actorId: 'hero', path: [{ x: 5, y: 2 }, { x: 6, y: 2 }], mode: 'walk' });
    assert.equal(evs(events, 'Moved').length, 1);
    assert.equal(r.at('hero').actions.move, 0, 'the same move action, no second one paid');
  });
});

describe('Schema 62 — SwapWeapon re-aims a "Melee or Ranged weapon" card', () => {
  it('a bow makes the card ranged; putting it away for a sword makes it melee and costs a minor in combat', () => {
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: BOW, powers: [fadingStrike()] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    const card = () => r.at('ranger').powers.find(p => p.def.id === 'pw-fading')!.def;
    assert.equal(card().attack!.kind, 'ranged');
    assert.equal(card().area.kind, 'ranged');
    const minorBefore = r.at('ranger').actions.minor;
    const events = r.do({ type: 'SwapWeapon', actorId: 'ranger', weapon: SWORD, offHand: null });
    assert.equal(evs(events, 'CommandRejected').length, 0, JSON.stringify(evs(events, 'CommandRejected')));
    assert.equal(r.at('ranger').weapon?.name, 'Short sword');
    assert.equal(r.at('ranger').actions.minor, minorBefore - 1, 'a minor action in combat');
    assert.equal(card().attack!.kind, 'melee');
    assert.deepEqual(card().area, { kind: 'melee', reach: 1, weapon: true });
    // Adjacent, the melee swing provokes nothing.
    r.d20(15);
    const atk = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'pw-fading', targetIds: ['orc'] });
    assert.equal(evs(atk, 'OAProvoked').length, 0, 'no opportunity attack for a melee swing');
    assert.equal(evs(atk, 'AttackDeclared')[0]?.kind, 'melee');
  });

  it('is refused off-turn in combat', () => {
    const r = runner(encounter({ combatants: [
      pc('ranger', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, weapon: BOW, powers: [fadingStrike()] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200 }),
    ] }));
    r.start();
    assert.throws(() => r.do({ type: 'SwapWeapon', actorId: 'ranger', weapon: SWORD, offHand: null }), /not ranger's turn/);
  });
});
