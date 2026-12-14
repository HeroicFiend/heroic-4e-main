/**
 * 0.8.317 (round 2) — the thrown half of a "Melee or Ranged weapon" card says it provokes BEFORE a target is picked.
 *
 * Round 1 made a dual card held with a thrown weapon (a trident, a javelin, a dagger) a throw at a target beyond its
 * melee reach. With no target picked, the seat's preview listed both halves' targets but its `provokes` came from the
 * melee half only — empty — so the target list never said that a throw at the far orc, with the near one at the
 * thrower's elbow, draws an opportunity attack. `preview.provokesByTarget` now carries it for every target only the
 * throw reaches; a target the melee half reaches is not listed (it provokes nothing).
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-thrown-provokes.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, longsword, mba, monster, pc, power, runner, type PowerDef } from './harness.js';
import type { WeaponInfo } from '../../src/combat/types.js';

const trident: WeaponInfo = {
  name: 'Trident', dieExpr: '1d8', groups: ['spear'], reach: 1, ranged: { normal: 3, long: 6 },
  properties: ['heavy thrown', 'versatile'], heavyThrown: true, versatile: true, enhancement: 1,
} as WeaponInfo;

function dualCard(): PowerDef {
  return power({
    name: 'Magic Weapon', dualWeapon: true, keywords: ['arcane', 'weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '1d8+3', type: [] } }],
  });
}

function table(weapon: WeaponInfo, nearAt = cell(3, 2)) {
  const card = dualCard();
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('art', { pos: cell(2, 2), powers: [mba(6), card], weapon, initiativeBonus: 10 }),
    monster('near', { pos: nearAt, maxHp: 60 }),
    monster('far', { pos: cell(5, 2), maxHp: 60 }),
  ] }));
  r.start(); r.untilTurn('art');
  return { r, card };
}

describe('0.8.317 (round 2) — a throw at a far target provokes, and the preview says so before the pick', () => {
  it('no target picked: the far orc carries the throw\'s provoke, the adjacent one carries none', () => {
    const { r, card } = table(trident);
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: [] });
    assert.deepEqual([...(leg.preview?.legalTargets ?? [])].sort(), ['far', 'near']);
    assert.equal(leg.provokes.length, 0, 'the card as bound is the melee half');
    const by = leg.preview?.provokesByTarget ?? {};
    assert.deepEqual(by.far?.map(p => [p.by, p.why]), [['near', 'rangedAdjacent']]);
    assert.equal(by.near, undefined, 'a target the melee half reaches provokes nothing');
  });

  it('picked, the far target\'s own preview says the same thing', () => {
    const { r, card } = table(trident);
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: ['far'] });
    assert.ok(leg.provokes.some(p => p.by === 'near' && p.why === 'rangedAdjacent'));
  });

  it('with nobody adjacent, a throw provokes nothing and nothing is listed', () => {
    const { r, card } = table(trident, cell(9, 7));
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: [] });
    assert.equal(leg.preview?.provokesByTarget, undefined);
  });

  it('a weapon with no throw lists nothing (there is no far half)', () => {
    const { r, card } = table(longsword);
    const leg = r.check({ type: 'Attack', actorId: 'art', powerId: card.id, targetIds: [] });
    assert.equal(leg.preview?.provokesByTarget, undefined);
  });
});
