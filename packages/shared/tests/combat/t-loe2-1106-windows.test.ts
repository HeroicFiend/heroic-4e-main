/**
 * 0.8.353 (lane T-LOE2, item 4 — plan decision 10) — the seat windows O-CONJ-C and O-SIGHT-OA left inline:
 *
 *  - a seat's window on a STAND-UP parks it: the opportunity attack a "provokes … whenever it stands up" card earns is made
 *    while the creature is still prone (combat advantage), an interrupt on the stand-up ("when an adjacent enemy uses the
 *    stand up action") is offered instead of "use it by hand", and the creature stands after the last answer;
 *  - a seat's interrupt on a teleport's DEPARTURE ("teleports into or out of a square adjacent to …; the teleport fails")
 *    parks the Move command's teleport and an Effect line's; an answer that stops the movement makes it fail;
 *  - a seat that lets a move's interrupt window go is not asked again during that move, unless it picks "ask me again this
 *    move" (remembered for the move); a lapse is a "no"; the next move asks afresh.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-loe2-1106-windows.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, mba, monster, pc, pathTo, power, runner, type Runner } from './harness.js';
import type { Command, Decision, PowerDef, TriggerDef } from '../../src/combat/index.js';

const pin = (label: string, when: TriggerDef['when'], extra: Partial<TriggerDef> = {}): TriggerDef => ({
  when, who: 'enemy', actionCost: 'immediateInterrupt', label,
  then: { effects: [{ kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'triggering' }] }, ...extra,
} as TriggerDef);
const reactionFor = (r: Runner, id: string) => r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === id) as Extract<Decision, { kind: 'reaction' }> | undefined;

/** "Hit: the target falls prone. Until the end of your next turn, the target provokes opportunity attacks whenever it stands
 *  up." (Conquering Blow's shape, as O-CONJ-C compiles it.) */
const TRIP: PowerDef = power({
  name: 'Trip', id: 'pw-trip', attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true }, area: { kind: 'melee', reach: 1, weapon: true },
  hit: [{ kind: 'knockProne', who: 'target' } as never, { kind: 'condition', condition: 'provokes', duration: 'eont', who: 'target', data: { provokes: { acts: ['standUp'], from: 'any' } } } as never],
});

function standBoard(extraFighter: Record<string, unknown> = {}): Runner {
  const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
    pc('fighter', { name: 'Fighter', pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', powers: [mba(9, '1d8+4', { id: 'pw-mba' }), TRIP], ...extraFighter } as never),
    monster('orc', { name: 'Orc', pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ], options: { autoPlayerReactions: false } }));
  r.start();
  r.d20(15);
  r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-trip', targetIds: ['orc'] } as Command);
  assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'));
  r.untilTurn('orc');
  return r;
}

describe('T-LOE2 4a — a seat\'s window on a stand-up parks it', () => {
  it('the opportunity attack is made while the orc is still prone (combat advantage), then it stands', () => {
    const r = standBoard();
    const stood = r.do({ type: 'StandUp', actorId: 'orc' } as Command);
    assert.equal(evs(stood, 'StoodUp').length, 0, 'not up yet');
    const d = r.state.pendingDecisions.find(x => x.kind === 'opportunityAttack') as Extract<Decision, { kind: 'opportunityAttack' }>;
    assert.ok(d);
    assert.equal(d.provokedAct, 'standUp');
    assert.equal(r.state.suspended?.kind, 'trigger');
    r.d20(12);
    const taken = r.do({ type: 'TakeOA', actorId: 'fighter', decisionId: d.id } as Command);
    const resolved = ev(taken, 'AttackResolved');
    assert.equal(resolved.ca, true, 'the orc is still prone when the attack is made (it used to be up by then)');
    const order = taken.map(e => e.body.type);
    assert.ok(order.indexOf('AttackResolved') < order.indexOf('StoodUp'), 'the attack, then the stand-up');
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'prone'));
    assert.equal(r.state.suspended, null);
  });

  it('declined: the orc stands at once', () => {
    const r = standBoard();
    r.do({ type: 'StandUp', actorId: 'orc' } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'opportunityAttack')!;
    const after = r.do({ type: 'DeclineOA', actorId: 'fighter', decisionId: d.id } as Command);
    assert.equal(evs(after, 'StoodUp').length, 1);
    assert.equal(r.state.suspended, null);
  });

  it('a seat\'s interrupt on the stand-up is offered (it was "use it by hand") and answered before the creature stands', () => {
    // No Trip this time: a plain stand-up provokes nothing; the fighter holds "when an adjacent enemy stands up" — immobilize.
    const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
      pc('fighter', { name: 'Fighter', pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [pin('Pin Down', 'enemyStandsAdjacent')] } as never),
      monster('orc', { name: 'Orc', pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 20, maxHp: 300, conditions: [] }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.state.combatants['orc'].conditions.push({ id: 'fx-prone', kind: 'prone', duration: { kind: 'permanent' }, sourceId: 'orc' } as never);
    const stood = r.do({ type: 'StandUp', actorId: 'orc' } as Command);
    assert.equal(evs(stood, 'StoodUp').length, 0);
    const d = reactionFor(r, 'fighter');
    assert.ok(d, `asked: ${evs(stood, 'Note').map(n => n.text).join(' | ')}`);
    const after = r.do({ type: 'Interrupt', actorId: 'fighter', decisionId: d!.id, powerId: 'Pin Down' } as Command);
    const order = after.map(e => e.body.type);
    assert.ok(order.indexOf('TriggerFired') >= 0 && order.indexOf('TriggerFired') < order.indexOf('StoodUp'), order.join(' '));
    assert.equal(r.state.suspended, null);
  });

  it('auto reactions: nothing parks — the stand-up and its attack resolve in the command, as before', () => {
    const r = standBoard();
    r.state.options.autoPlayerReactions = true;
    r.d20(12);
    const stood = r.do({ type: 'StandUp', actorId: 'orc' } as Command);
    assert.equal(evs(stood, 'OATaken').length, 1);
    assert.equal(evs(stood, 'StoodUp').length, 1);
    assert.equal(r.state.suspended, null);
  });
});

// A seat holding "when an enemy teleports into or out of a square adjacent to you — the teleport fails" (O-CONJ-C's
// `teleportDeparture` filter, the Rust Monster Nightmare head), as a hero's interrupt.
const LOCK = pin('Dimensional Lock', 'moved', { filter: { moveMode: ['teleport'], teleportDeparture: 'adjacentFromOrTo' } as never, interruptEffect: 'stopMovement', then: { effects: [] } } as never);
const SHADOW_STEP: PowerDef = power({ name: 'Shadow Step', id: 'pw-step', action: 'move', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' } as never,
  effect: [{ kind: 'teleport', squares: 5, who: 'self' } as never] });

function departureBoard(): Runner {
  const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
    monster('orc', { name: 'Orc', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, speed: 6, powers: [SHADOW_STEP] }),
    pc('warden', { name: 'Warden', pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [LOCK] } as never),
  ], options: { autoPlayerReactions: false } }));
  r.start();
  return r;
}

describe('T-LOE2 4b — a seat\'s interrupt on a teleport\'s departure parks it', () => {
  it('the Move command\'s teleport waits; taken ("the teleport fails"), the orc stays where it was', () => {
    const r = departureBoard();
    const tele = r.do({ type: 'Move', actorId: 'orc', path: [cell(8, 3)], mode: 'teleport' } as Command);
    const d = reactionFor(r, 'warden');
    assert.ok(d, `asked at the departure: ${evs(tele, 'Note').map(n => n.text).join(' | ')}`);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [3, 3], 'not gone yet');
    assert.equal(r.state.suspended?.kind, 'move');
    const after = r.do({ type: 'Interrupt', actorId: 'warden', decisionId: d!.id, powerId: 'Dimensional Lock' } as Command);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [3, 3], 'the teleport fails');
    assert.ok(evs(after, 'Note').some(n => /teleport fails/.test(n.text)));
    assert.equal(r.state.suspended, null);
  });

  it('declined: the orc teleports', () => {
    const r = departureBoard();
    r.do({ type: 'Move', actorId: 'orc', path: [cell(8, 3)], mode: 'teleport' } as Command);
    const d = reactionFor(r, 'warden')!;
    r.do({ type: 'DeclineReaction', actorId: 'warden', decisionId: d.id } as Command);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [8, 3]);
    assert.equal(r.state.suspended, null);
  });

  it('an Effect line\'s teleport (the orc\'s Shadow Step) waits too; taken, it fails; declined, it goes', () => {
    for (const take of [true, false]) {
      const r = departureBoard();
      r.do({ type: 'UsePower', actorId: 'orc', powerId: 'pw-step', targetIds: ['orc'] } as Command);
      const d = reactionFor(r, 'warden');
      assert.ok(d, 'asked at the departure (it was "use it by hand")');
      assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [3, 3]);
      if (take) r.do({ type: 'Interrupt', actorId: 'warden', decisionId: d!.id, powerId: 'Dimensional Lock' } as Command);
      else r.do({ type: 'DeclineReaction', actorId: 'warden', decisionId: d!.id } as Command);
      const moved = r.at('orc').pos.x !== 3 || r.at('orc').pos.y !== 3;
      assert.equal(moved, !take, take ? 'the teleport fails' : 'the teleport goes');
      assert.equal(r.state.pendingDecisions.length, 0);
    }
  });
});

describe('T-LOE2 4c — a declined seat is asked once per move unless it picks "ask me again this move"', () => {
  const setup = () => {
    const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
      monster('orc', { name: 'Orc', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, speed: 8 }),
      pc('warden', { name: 'Warden', pos: { x: 7, y: 3, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', triggers: [pin('Warden\'s Grasp', 'enemyMovesAdjacent')] } as never),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    return r;
  };
  const walk: Command = { type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(10, 2)), mode: 'walk' };
  /** Answer the windows of this move: OAs declined, the warden's interrupt declined (`again` = "ask me again"). */
  const answerAll = (r: Runner, again: boolean): number => {
    let asked = 0;
    for (let g = 0; g < 16 && r.state.pendingDecisions.length; g++) {
      const d = r.state.pendingDecisions[0];
      if (d.kind === 'opportunityAttack') r.do({ type: 'DeclineOA', actorId: d.forId, decisionId: d.id } as Command);
      else if (d.kind === 'reaction') { asked += 1; r.do({ type: 'DeclineReaction', actorId: d.forId, decisionId: d.id, ...(again ? { askAgain: true } : {}) } as Command); }
      else r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
    }
    return asked;
  };

  it('"no" holds for the rest of the move: one window, the walk reaches its square', () => {
    const r = setup();
    r.do(walk);
    const first = reactionFor(r, 'warden');
    assert.ok(first);
    assert.equal(first!.walkPass, true, 'the window says it is a move\'s, so the banner offers "ask me again this move"');
    assert.equal(first!.askAgain, undefined);
    assert.equal(answerAll(r, false), 1, 'asked once');
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [10, 2]);
    assert.ok(evs(r.log, 'Note').some(n => /Warden is not asked again during Orc's move/.test(n.text)));
  });

  it('"ask me again this move": asked at each landing beside it, the box starting ticked', () => {
    const r = setup();
    r.do(walk);
    const asked = answerAll(r, true);
    assert.ok(asked >= 2, `asked at every landing beside the warden (${asked})`);
    const windows = evs(r.log, 'DecisionOpened').map(e => e.decision).filter(d => d.kind === 'reaction') as Array<Extract<Decision, { kind: 'reaction' }>>;
    assert.equal(windows[0].askAgain, undefined);
    assert.ok(windows.slice(1).every(w => w.askAgain === true), 'remembered for the move');
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [10, 2]);
  });

  it('a lapsed window is a "no"; the next move asks afresh', () => {
    const r = setup();
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' } as Command);
    const d = reactionFor(r, 'warden')!;
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
    answerAll(r, false);
    assert.deepEqual(r.at('orc').history.walkSeatAsks?.declined, ['warden']);
    // The orc's second move (its move action left: a double move is not needed for 4 more squares of speed 8).
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(6, 2), cell(9, 2)), mode: 'walk' } as Command);
    assert.ok(reactionFor(r, 'warden') || r.state.pendingDecisions.some(x => x.kind === 'opportunityAttack'), 'asked again on a new move');
  });
});

describe('T-LOE2 4d — inside a use still running (frameRunning): a seat\'s window on the opportunity attack its walk provoked parks', () => {
  /** The ranger's Tracking Shot (no provoke): on a hit she moves 1 square toward the target — one square only, so the engine
   *  walks it at once, inside the running use. Leaving her square provokes the guard in the alcove. The walker cannot
   *  interrupt on her own turn (RC p.268), but the cleric beside her holds "an enemy attacks an ally adjacent to you". */
  const SHOT: PowerDef = power({ name: 'Tracking Shot', id: 'pw-shot', noProvoke: true,
    area: { kind: 'ranged', range: 10, long: 20 } as never, attack: { vs: 'ac', bonus: 30, kind: 'ranged' },
    hit: [{ kind: 'damage', damage: { dice: '1d4', type: [] } } as never, { kind: 'move', squares: 1, who: 'self', destination: 'towardTarget' } as never,
      { kind: 'heal', amount: 0, tempHp: 4, who: 'self' } as never] });
  const WARD = { when: 'allyAttacked', who: 'ally', filter: { range: 1, rangeTo: 'ally', byEnemy: true }, actionCost: 'immediateInterrupt', label: 'Guardian Ward',
    then: { effects: [{ kind: 'damage', damage: { flat: 3, type: [] }, who: 'triggering' }] } };
  const field = () => {
    const r = runner(encounter({ battlefield: arena(10, 5, { blocked: ['1,1', '3,1', '4,1', '5,1', '6,1', '7,1', '8,1', '2,3', '3,3', '4,3', '5,3', '6,3', '7,3', '8,3'] }), combatants: [
      pc('hero', { name: 'Ranger', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, controller: 'player:a', powers: [SHOT, mba(8)], maxHp: 200 } as never),
      pc('cleric', { name: 'Cleric', pos: { x: 1, y: 3, elev: 0 }, initiativeBonus: 1, controller: 'player:b', maxHp: 200, triggers: [WARD] } as never),
      monster('guard', { name: 'Guard', pos: { x: 2, y: 1, elev: 0 }, initiativeBonus: 5, maxHp: 100 }),
      monster('orc', { name: 'Orc', pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 4, maxHp: 100 }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.state.combatants.guard.status.alerted = true;
    return r;
  };

  it('the guard\'s opportunity attack waits for the cleric\'s Guardian Ward; the walk and the rest of the use go on after', () => {
    const r = field();
    r.d20(18, 15);
    const used = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] } as Command);
    const w = reactionFor(r, 'cleric');
    assert.ok(w, `the cleric is asked while the shot is still running: ${evs(used, 'Note').map(n => n.text).join(' | ')}`);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [2, 2], 'the walk waits');
    assert.equal(r.at('hero').tempHp, 0, 'the line after the move waits too');
    r.do({ type: 'Interrupt', actorId: 'cleric', decisionId: w!.id, powerId: 'Guardian Ward' } as Command);
    assert.ok(r.at('guard').hp < r.at('guard').maxHp, 'the ward answered the opportunity attack');
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [3, 2], 'the walk went on');
    assert.equal(r.at('hero').tempHp, 4, 'and the rest of the hit');
    assert.equal(r.state.suspended, null, 'the use finished');
    assert.equal(r.state.pendingDecisions.length, 0);
  });
});
