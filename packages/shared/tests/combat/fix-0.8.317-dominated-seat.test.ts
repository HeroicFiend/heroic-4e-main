/**
 * 0.8.317 (round 2) — the dominator's SEAT chooses the dominated creature's action (RC p.230).
 *
 * "The dominator chooses a single action for the creature to take on the creature's turn: a standard, a move, a
 * minor, or a free action. The only powers and other game features that the dominator can make the creature use are
 * ones that can be used at will … If the dominator tries to force the creature to throw itself into a pit or to move
 * into some other form of hindering terrain, the creature gets a saving throw to resist entering the terrain."
 *
 * Before this the engine brain (`dominatedStep`) chose whoever the dominator was. A seat that dominates is now asked
 * at the start of the creature's turn (`dominatedAction`); an engine or monster dominator keeps the brain.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-dominated-seat.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, key, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import { nextHostStep } from '../../src/proving/hostLoop.js';
import { nextCommand } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import type { Command, Decision } from '../../src/combat/types.js';

const slam = monsterAttack('Slam', 12, 'ac', '6', { id: 'slam', basic: 'melee' });

function table(opts: { auto?: boolean; hazard?: string[] } = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(16, 12, opts.hazard ? { hazard: opts.hazard } : {}),
    combatants: [
      pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u' }),
      monster('beast', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60, powers: [slam] }),
      monster('goblin', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 60 }),
    ],
    options: { autoPlayerReactions: opts.auto ?? false },
  }));
  r.start();
  // Charm Beast's hit: the beast is dominated by the druid until the end of the druid's next turn.
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'beast', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'druid' });
  return r;
}

const windowOf = (r: Runner): Extract<Decision, { kind: 'dominatedAction' }> | undefined =>
  r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'dominatedAction' }> => d.kind === 'dominatedAction');

describe('0.8.317 (round 2) — a seat that dominates chooses the action', () => {
  it('the beast\'s turn opens a window for the DRUID\'s seat, listing its at-will swings', () => {
    const r = table();
    r.endTurn();                                                  // the druid's turn ends; the beast's begins
    assert.equal(r.turn(), 'beast');
    const w = windowOf(r);
    assert.ok(w, 'the dominator is asked');
    assert.equal(w!.forId, 'druid');
    assert.equal(w!.dominatedId, 'beast');
    assert.ok(w!.options.some(o => o.key === 'atk:slam:goblin' && /\(its own side\)/.test(o.label)), w!.options.map(o => o.key).join(', '));
    assert.ok(!w!.options.some(o => o.key.endsWith(':beast')), 'never itself (the engine\'s target rule; RC grants no exception)');
    assert.ok(w!.options.some(o => o.key === 'none'));
    assert.ok(w!.moveCells.length > 0, 'the squares a walk can end in are lit');
    const step = nextHostStep(r.state);
    assert.equal(step.kind, 'seatDecision', 'the host waits for the seat');
  });

  it('the seat\'s pick is the beast\'s single action: it slams the goblin and its turn has nothing left', () => {
    const r = table();
    r.endTurn();
    const w = windowOf(r)!;
    r.d20(15);
    const events = r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'atk:slam:goblin' } as Command);
    const atk = evs(events, 'AttackResolved');
    assert.ok(atk.some(a => a.attackerId === 'beast' && a.targetId === 'goblin'), JSON.stringify(atk));
    const beast = r.at('beast');
    assert.deepEqual([beast.actions.standard, beast.actions.move, beast.actions.minor], [0, 0, 0]);
    assert.equal(nextCommand(r.state, 'beast', mulberry32(1)), null, 'the brain has nothing to add — the turn ends');
  });

  it('a walk the seat names is taken as the creature\'s move', () => {
    const r = table();
    r.endTurn();
    const w = windowOf(r)!;
    const to = w.moveCells.find(c => c.x === 6 && c.y === 8) ?? w.moveCells[0];
    r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: to } as Command);
    assert.deepEqual({ x: r.at('beast').pos.x, y: r.at('beast').pos.y }, { x: to.x, y: to.y });
  });

  it('walked at a hindering square, the creature gets a saving throw: a success stops it short', () => {
    const r = table({ hazard: [key(6, 7)] });
    r.endTurn();
    const w = windowOf(r)!;
    assert.ok(w.moveCells.some(c => c.x === 6 && c.y === 8), 'the square beyond the hazard is reachable');
    r.d20(15);
    const events = r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: cell(6, 7) } as Command);
    assert.ok(evs(events, 'RollMade').some(x => x.kind === 'save'), 'the save is rolled');
    const at = r.at('beast').pos;
    assert.notDeepEqual({ x: at.x, y: at.y }, { x: 6, y: 7 }, 'it stops before the hazard');
    assert.equal(Math.max(Math.abs(at.x - 6), Math.abs(at.y - 7)), 1, 'on the square before it');
  });

  it('... and a failure walks it in', () => {
    const r = table({ hazard: [key(6, 7)] });
    r.endTurn();
    const w = windowOf(r)!;
    r.d20(3);
    r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: cell(6, 7) } as Command);
    assert.deepEqual({ x: r.at('beast').pos.x, y: r.at('beast').pos.y }, { x: 6, y: 7 });
  });

  it('left to the engine (a timeout), the brain picks as it always has', () => {
    const r = table();
    r.endTurn();
    const w = windowOf(r)!;
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: w.id, choice: 'default' });
    const step = nextCommand(r.state, 'beast', mulberry32(1));
    assert.equal(step?.command.type, 'Attack');
    assert.deepEqual((step!.command as Extract<Command, { type: 'Attack' }>).targetIds, ['goblin']);
  });

  it('only the dominator\'s seat may answer', () => {
    const r = table();
    r.endTurn();
    const w = windowOf(r)!;
    const res = r.tryDo({ type: 'ChooseDominatedAction', actorId: 'goblin', decisionId: w.id, option: 'none' } as Command);
    assert.equal(res.legality.legal, false);
  });

  it('with automatic player reactions the seat is not asked — the brain plays the dominator', () => {
    const r = table({ auto: true });
    r.endTurn();
    assert.equal(windowOf(r), undefined);
  });

  it('a monster that dominates a seat\'s hero keeps the brain, and the host plays the hero\'s turn with it', () => {
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        monster('vampire', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 20 }),
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, controller: 'player:u' }),
        pc('friend', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 5, controller: 'player:v', maxHp: 60 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'vampire' });
    r.endTurn();
    assert.equal(r.turn(), 'hero');
    assert.equal(windowOf(r), undefined, 'no seat is asked for a monster\'s domination');
    const step = nextHostStep(r.state);
    assert.equal(step.kind, 'brainTurn', 'the brain plays the dominated hero, not its seat');
  });
});
