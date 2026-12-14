/**
 * pass69 gap hunt — PART A.6: opportunity attacks by a whole party.
 *
 * Printed rules:
 *  - Opportunity attack (RC p.246): "You can make an opportunity attack when
 *    an enemy adjacent to you either leaves a square adjacent to you or uses a
 *    ranged or an area power. ... You can take only one opportunity action per
 *    combatant's turn." Shifting never provokes (RC p.209).
 *  - Combat Superiority (Fighter class feature, PHB p.75): "When you hit an
 *    enemy with an opportunity attack, the enemy stops moving, if a move
 *    provoked the attack."
 *
 * Run: npx tsx --test packages/shared/tests/combat/gap-team-oa.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, arena, runner, evs } from './harness.js';
import { hero, pid, foeMelee, foeArcher } from './gap-team-party.js';

/** Fighter west, Rogue east, one foe in the middle. */
function board(over: { foeAt?: { x: number; y: number }; archer?: boolean } = {}) {
  const foe = over.archer
    ? foeArcher('foe', { pos: { ...(over.foeAt ?? { x: 6, y: 6 }), elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 })
    : foeMelee('foe', { pos: { ...(over.foeAt ?? { x: 6, y: 6 }), elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 });
  return encounter({
    battlefield: arena(16, 14),
    combatants: [
      hero('fighter', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 30 }),
      hero('rogue', { pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 25 }),
      hero('wizard', { pos: { x: 5, y: 10, elev: 0 }, initiativeBonus: 20 }),
      foe,
    ],
  });
}

describe('gap-team A.6 — opportunity attacks across the party', () => {
  it('a monster walking past two heroes provokes from EACH hero whose reach it leaves', () => {
    const r = runner(board()); r.start();
    r.untilTurn('foe');
    // (6,6) is adjacent to the Fighter (5,6). (7,6) and (7,7) are adjacent to
    // the Rogue (8,6); (7,8) is not.
    // The Fighter's OA must MISS here, or Combat Superiority stops the move at
    // the first step and the Rogue is never left behind (that is its own probe).
    r.d20(1, 18); r.die(8, 4, 4);
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 7, y: 6 }, { x: 7, y: 7 }, { x: 7, y: 8 }], mode: 'walk' });
    const provoked = evs(events, 'OAProvoked').map(p => p.byId);
    assert.deepEqual([...new Set(provoked)].sort(), ['fighter', 'rogue'], `both heroes are provoked; saw ${JSON.stringify(provoked)}`);
    const taken = evs(events, 'OATaken').map(o => o.attackerId);
    assert.deepEqual([...new Set(taken)].sort(), ['fighter', 'rogue'], `both swing; saw ${JSON.stringify(taken)}`);
  });

  it('one opportunity action per combatant\'s turn: the same hero does not swing twice in one monster turn', () => {
    const r = runner(board()); r.start();
    r.untilTurn('foe');
    r.d20(18, 18, 18); r.die(8, 4, 4, 4);
    const first = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 6, y: 7 }, { x: 6, y: 8 }], mode: 'walk' });
    const firstTakers = evs(first, 'OATaken').map(o => o.attackerId);
    assert.deepEqual(firstTakers, ['fighter'], `leaving the Fighter's reach provokes it; saw ${JSON.stringify(firstTakers)}`);
    // The monster spends its standard as a second move, walking back in and out.
    const second = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 5, y: 7 }, { x: 4, y: 8 }, { x: 3, y: 8 }], mode: 'walk' });
    const secondTakers = evs(second, 'OATaken').map(o => o.attackerId);
    assert.deepEqual(secondTakers, [], `the Fighter's opportunity action is spent for this turn; saw ${JSON.stringify(secondTakers)}`);
  });

  it('NEGATIVE CONTROL: a SHIFT provokes nothing (RC p.209)', () => {
    const r = runner(board()); r.start();
    r.untilTurn('foe');
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 6, y: 7 }], mode: 'shift' });
    assert.deepEqual(evs(events, 'OAProvoked'), [], 'a shift never provokes');
  });

  it('a hero\'s RANGED attack while adjacent to an enemy provokes (RC p.246)', () => {
    // Wizard adjacent to the foe, using Arc Lightning ("Ranged 20") at a
    // creature further away.
    const r = runner(encounter({
      battlefield: arena(16, 14),
      combatants: [
        hero('wizard', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 30 }),
        foeMelee('foe', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 10, maxHp: 200, hp: 200 }),
        foeMelee('foe2', { pos: { x: 10, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
      ],
    }));
    r.start();
    const p = r.check({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Arc Lightning'), targetIds: ['foe2'] });
    assert.ok(p.provokes.some(x => x.by === 'foe' && x.why === 'rangedAdjacent'),
      `the adjacent enemy is told it may swing; provokes: ${JSON.stringify(p.provokes)}`);
    r.d20(18, 5); r.die(6, 3, 3); r.die(8, 3);
    const events = r.do({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Arc Lightning'), targetIds: ['foe2'] });
    assert.ok(evs(events, 'OAProvoked').some(o => o.byId === 'foe'), `the OA is provoked; saw ${[...new Set(events.map(e => e.body.type))].join(', ')}`);
  });

  it('NEGATIVE CONTROL: a MELEE attack while adjacent provokes nothing', () => {
    const r = runner(board()); r.start();
    const p = r.check({ type: 'Attack', actorId: 'fighter', powerId: pid('fighter', 'Cleave'), targetIds: ['foe'] });
    assert.deepEqual(p.provokes, [], 'melee never provokes');
  });

  it('Combat Superiority: the Fighter\'s OA HIT stops the monster where it stands', () => {
    const r = runner(board()); r.start();
    assert.ok(r.at('fighter').passives.features.includes('combatSuperiority'), 'the compiled seat carries the feature');
    r.untilTurn('foe');
    r.d20(20); r.die(8, 5);       // the OA crits, so it certainly hits
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 6, y: 7 }, { x: 6, y: 8 }, { x: 6, y: 9 }], mode: 'walk' });
    const moved = evs(events, 'Moved')[0];
    assert.ok(evs(events, 'OATaken').some(o => o.attackerId === 'fighter'), 'the Fighter swung');
    assert.equal(moved.interrupted, true, `the move is cut short; got ${JSON.stringify(moved)}`);
    // CORRECTED (pass69 GAP-1, PHB p.290 "Opportunity Attacks — Moving"): this lane branched before the
    // opportunity-attack trigger was fixed. The trigger is LEAVING a square adjacent to an enemy, wherever the
    // step lands, so the foe at (6,6) provokes on its very first step away from the Fighter at (5,6) — not on
    // the second, as it did while the engine also required the destination to be outside the Fighter's reach.
    // Combat Superiority stops the enemy in the square it was leaving, so it never leaves (6,6).
    assert.deepEqual(r.at('foe').pos, { x: 6, y: 6, elev: 0 }, 'the monster stops on the square the OA interrupted');
  });

  it('NEGATIVE CONTROL: a MISSED opportunity attack does not stop the move', () => {
    const r = runner(board()); r.start();
    r.untilTurn('foe');
    r.d20(1);                      // the OA misses
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 6, y: 7 }, { x: 6, y: 8 }, { x: 6, y: 9 }], mode: 'walk' });
    assert.ok(evs(events, 'OATaken').some(o => o.attackerId === 'fighter'), 'the Fighter still swung');
    assert.deepEqual(r.at('foe').pos, { x: 6, y: 9, elev: 0 }, 'a miss does not stop a move');
  });

  it('an OA fires BEFORE the move step it interrupts lands (it is an opportunity action taken on the trigger)', () => {
    const r = runner(board()); r.start();
    r.untilTurn('foe');
    r.d20(1);
    const events = r.do({ type: 'Move', actorId: 'foe', path: [{ x: 6, y: 7 }, { x: 6, y: 8 }], mode: 'walk' });
    const bodies = events.map(e => e.body);
    const oa = bodies.findIndex(b => b.type === 'OATaken');
    const lastStep = bodies.map((b, i) => (b.type === 'MoveStep' ? i : -1)).filter(i => i >= 0).at(-1) ?? -1;
    assert.ok(oa >= 0 && lastStep >= 0);
    assert.ok(oa < lastStep, `the OA (#${oa}) resolves before the move finishes (#${lastStep})`);
  });
});
