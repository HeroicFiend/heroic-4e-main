/**
 * 0.8.348 — lane D-GRAMMAR item 8: Underfoot Hustle.
 *
 * Prod ID_FMP_POWER_14394 (Underfoot Hustle, Halfling Utility 16, Move Action, Encounter, Personal):
 *   Effect: "You shift up to your speed +2. You can move through squares occupied by enemies, but you must end your
 *   movement in an unoccupied square. Enemies whose spaces you move through in this way grant combat advantage to you
 *   until the end of your next turn."
 * Before: the shift and its end rule were read (0.8.331); moving through enemies and the combat advantage were noted.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-grammar-1103-underfoot.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, mba, monster, pc, runner } from './harness.js';
import type { Decision, EncounterSetup } from '../../src/combat/index.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { grantsCombatAdvantage } from '../../src/combat/conditions.js';
import { compileCard } from './d-grammar-1103-kit.js';

const HUSTLE = compileCard({
  id: 'ID_FMP_POWER_14394', name: 'Underfoot Hustle', usage: 'Encounter', action: 'Move Action', attackType: 'Personal', className: 'Halfling',
  Effect: 'You shift up to your speed +2. You can move through squares occupied by enemies, but you must end your movement in an unoccupied square. Enemies whose spaces you move through in this way grant combat advantage to you until the end of your next turn.',
}, 16).def;

function board() {
  const setup: EncounterSetup = {
    seed: 7, battlefield: arena(12, 12), objects: [],
    options: { mode: 'delve', exploration: false, autoPlayerReactions: false, autoRolls: { initiative: false } },
    combatants: [
      pc('pip', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, speed: 6, size: 'small', powers: [HUSTLE, mba(3, '1d8', { id: 'mba' })] } as never),
      monster('ogre', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

describe('D-GRAMMAR #8 — Underfoot Hustle moves through enemies and takes their combat advantage', () => {
  it('compiles with nothing noted', () => {
    const shift = HUSTLE.effect.find(e => e.kind === 'shift') as Extract<typeof HUSTLE.effect[number], { kind: 'shift' }>;
    assert.equal(shift.throughEnemies, true);
    assert.equal(shift.endUnoccupied, true);
    assert.equal(HUSTLE.effect[0].kind, 'grantTrigger', 'the crossing grant stands before the shift');
    assert.deepEqual(HUSTLE.notAutomated ?? [], []);
  });

  it("the square past the ogre is offered, never the ogre's; the ogre crossed grants combat advantage until the end of the halfling's next turn", () => {
    const { r, setup } = board();
    r.do({ type: 'UsePower', actorId: 'pip', powerId: HUSTLE.id });
    const where = [...r.state.pendingDecisions].reverse().find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.ok(where, JSON.stringify(r.state.pendingDecisions.map(x => x.kind)));
    assert.equal(where.candidates.some(c => c.x === 3 && c.y === 5), false, "never the ogre's square");
    assert.equal(where.candidates.some(c => c.x === 4 && c.y === 5), true, 'the square past it');
    r.do({ type: 'ChooseMoveDestination', actorId: 'pip', decisionId: where.id, cell: { x: 4, y: 5 }, path: [{ x: 3, y: 5 }, { x: 4, y: 5 }] } as never);
    assert.deepEqual({ x: r.at('pip').pos.x, y: r.at('pip').pos.y }, { x: 4, y: 5 });
    assert.ok((r.at('pip').history.passedThroughThisTurn ?? []).includes('ogre'), 'it moved through the ogre');
    assert.ok(grantsCombatAdvantage(r.at('ogre'), 'melee', true, r.at('pip')).length > 0, 'the ogre grants combat advantage to the halfling');
    assert.deepEqual(grantsCombatAdvantage(r.at('orc'), 'melee', true, r.at('pip')), [], 'the orc was not crossed');
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.state, r.state);
  });

  it('a walk still stops at an enemy: the crossing is a shift permission', () => {
    const { r } = board();
    r.do({ type: 'UsePower', actorId: 'pip', powerId: HUSTLE.id });
    const where = [...r.state.pendingDecisions].reverse().find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    r.do({ type: 'ChooseMoveDestination', actorId: 'pip', decisionId: where.id, cell: { x: 2, y: 6 } } as never);
    r.at('pip').actions.move = 1; // a second move action (an action point's), to try a WALK through the ogre this turn
    const walk = r.check({ type: 'Move', actorId: 'pip', path: [{ x: 3, y: 5 }, { x: 4, y: 5 }] } as never);
    assert.equal(walk.legal, false);
    assert.match(walk.reasons.join(' '), /occupied by ogre/);
  });
});
