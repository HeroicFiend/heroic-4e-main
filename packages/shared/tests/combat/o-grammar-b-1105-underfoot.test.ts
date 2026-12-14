/**
 * 0.8.351 — lane O-GRAMMAR-B item 1: Underfoot Hustle's crossing is that one shift's.
 *
 * Prod ID_FMP_POWER_14394 (Underfoot Hustle, Halfling Utility 16, Move Action, Encounter, Personal), read 2026-11-05:
 *   Effect: "You shift up to your speed +2. You can move through squares occupied by enemies, but you must end your
 *   movement in an unoccupied square. Enemies whose spaces you move through in this way grant combat advantage to you
 *   until the end of your next turn."
 * 0.8.348 (D-GRAMMAR item 8) granted the crossing as a this-turn trait, so any LATER shift that turn crossed enemies too.
 * "You can move through squares occupied by enemies" is said of THIS shift: the grant now ends with its walk (or with the
 * effect when the shift is not taken), and a second shift the same turn is an ordinary shift.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-b-1105-underfoot.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, mba, monster, pc, power, runner } from './harness.js';
import type { Decision, EncounterSetup } from '../../src/combat/index.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { traitActive } from '../../src/combat/conditions.js';
import { compileCard } from './d-grammar-1103-kit.js';

const HUSTLE = compileCard({
  id: 'ID_FMP_POWER_14394', name: 'Underfoot Hustle', usage: 'Encounter', action: 'Move Action', attackType: 'Personal', className: 'Halfling',
  Effect: 'You shift up to your speed +2. You can move through squares occupied by enemies, but you must end your movement in an unoccupied square. Enemies whose spaces you move through in this way grant combat advantage to you until the end of your next turn.',
}, 16).def;
// A second, ordinary shift card (a minor action, so the same turn has the action for it).
const SIDESTEP = power({ name: 'Sidestep', action: 'minor', usage: { kind: 'encounter' }, targets: { count: 0, filter: 'creature' } as never, area: { kind: 'personal' } as never, effect: [{ kind: 'shift', squares: 3, who: 'self' }] });

function board() {
  const setup: EncounterSetup = {
    seed: 7, battlefield: arena(12, 12), objects: [],
    options: { mode: 'delve', exploration: false, autoPlayerReactions: false, autoRolls: { initiative: false } },
    combatants: [
      pc('pip', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, speed: 6, size: 'small', powers: [HUSTLE, SIDESTEP, mba(3, '1d8', { id: 'mba' })] } as never),
      monster('ogre', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
const lastMoveWindow = (r: ReturnType<typeof runner>) => [...r.state.pendingDecisions].reverse().find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;

describe('O-GRAMMAR-B #1 — Underfoot Hustle crosses enemies on its own shift only', () => {
  it('the crossing stands while the seat aims the Hustle, and ends when the shift is walked', () => {
    const { r, setup } = board();
    r.do({ type: 'UsePower', actorId: 'pip', powerId: HUSTLE.id });
    const where = lastMoveWindow(r);
    assert.ok(where);
    assert.equal(traitActive(r.at('pip'), 'shiftThroughEnemies'), true, 'the Hustle being aimed may cross');
    r.do({ type: 'ChooseMoveDestination', actorId: 'pip', decisionId: where.id, cell: { x: 4, y: 5 }, path: [{ x: 3, y: 5 }, { x: 4, y: 5 }] } as never);
    assert.deepEqual({ x: r.at('pip').pos.x, y: r.at('pip').pos.y }, { x: 4, y: 5 });
    assert.equal(traitActive(r.at('pip'), 'shiftThroughEnemies'), false, 'the shift is over: so is its crossing');
    assert.equal(r.at('pip').conditions.some(x => x.data?.grantsTrait === 'shiftThroughEnemies'), false);
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.state, r.state);
  });

  it('a second shift the same turn is an ordinary shift: the ogre\'s square cannot be crossed', () => {
    const { r } = board();
    r.do({ type: 'UsePower', actorId: 'pip', powerId: HUSTLE.id });
    r.do({ type: 'ChooseMoveDestination', actorId: 'pip', decisionId: lastMoveWindow(r).id, cell: { x: 2, y: 6 } } as never);
    // Back beside the ogre for the test of the second shift: pip at (2,5), the ogre at (3,5).
    r.at('pip').pos = { x: 2, y: 5, elev: 0 };
    r.do({ type: 'UsePower', actorId: 'pip', powerId: SIDESTEP.id });
    assert.equal(traitActive(r.at('pip'), 'shiftThroughEnemies'), false);
    const where = lastMoveWindow(r);
    assert.ok(where, JSON.stringify(r.state.pendingDecisions.map(x => x.kind)));
    const path = r.check({ type: 'ChooseMoveDestination', actorId: 'pip', decisionId: where.id, cell: { x: 4, y: 5 }, path: [{ x: 3, y: 5 }, { x: 4, y: 5 }] } as never);
    assert.equal(path.legal, false, 'the straight path through the ogre is refused for the second shift');
  });

  it('a Hustle that is not taken (the seat stays put) leaves no crossing behind', () => {
    const { r } = board();
    r.do({ type: 'UsePower', actorId: 'pip', powerId: HUSTLE.id });
    r.do({ type: 'ChooseMoveDestination', actorId: 'pip', decisionId: lastMoveWindow(r).id, cell: { x: 2, y: 5 } } as never);
    assert.deepEqual({ x: r.at('pip').pos.x, y: r.at('pip').pos.y }, { x: 2, y: 5 });
    assert.equal(traitActive(r.at('pip'), 'shiftThroughEnemies'), false);
  });
});
