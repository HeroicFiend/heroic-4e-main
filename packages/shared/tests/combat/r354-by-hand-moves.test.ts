/**
 * 0.8.354 — Nov 9 (four heroes run from one seat, reactions answered by hand).
 *
 *   GQ5gH05CsIbjCGvW7Mcg  "Trying to shift a character 'by hand' doesn't allow me to pick the place where they shift.
 *                         Engine moves them automatically."
 *     RECORD: #2405 ApplyEffect { effect: { kind: 'shift', squares: 2, who: 'target' }, targetId: Core Warlord, label: 'by hand' }
 *             → #2407 MoveStep (39,21)→(39,20), no window; again at #2409 → (38,18). The pushes, pulls and slides the player then
 *             tried (#2419, #2425, #2434) each opened a forcedMoveDestination window.
 *   2C31qrIHhJB8O8b1d9kH  "The ally shift on fighter's Covering Attack doesn't work."
 *     PROD card (compiled in the record): hit [damage 2[W]+Str, { kind: 'shift', squares: 2, optional: true,
 *             who: 'oneAllyWithin1OfTarget' }] — "an ally of yours adjacent to the target can shift up to 2 squares as a
 *             free action". At #2392 the fighter stood at (39,22), the Id Fiend at (39,23), the warlord at (39,21), the
 *             rogue at (39,19), the psion at (40,19): no ally adjacent to the target. Nothing was logged.
 * RULES: RC p.204 — a shift is a move the shifting creature makes; "up to" a distance includes none of it.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/r354-by-hand-moves.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, monster, pc, power, runner, type Runner } from './harness.js';
import { byHandMoveAims, byHandMoveMayStay, noMoverNote } from '../../src/combat/engine/byHandMoves1110.js';
import type { Command, Decision, Effect } from '../../src/combat/types.js';

const SHIFT2: Effect = { kind: 'shift', squares: 2, who: 'target' } as Effect;
const byHand = (targetId: string, effect: Effect = SHIFT2): Command => ({ type: 'ApplyEffect', actorId: 'host', targetId, effect, sourceId: targetId, label: 'by hand' } as Command);
const moveWindows = (r: Runner) => r.state.pendingDecisions.filter((d): d is Extract<Decision, { kind: 'moveDestination' }> => d.kind === 'moveDestination');
const pos = (r: Runner, id: string) => [r.at(id).pos.x, r.at(id).pos.y];
const notes = (r: Runner) => evs(r.log, 'Note').map(e => e.text);

/** The fighter beside the fiend, the warlord behind the fighter (two squares from the fiend) — the record's line-up. */
function field(opts: { auto?: boolean; warlordAt?: { x: number; y: number } } = {}): Runner {
  const covering = power({ name: 'Covering Attack', usage: { kind: 'encounter' }, keywords: ['martial', 'weapon'], area: { kind: 'melee', reach: 1, weapon: true },
    attack: { vs: 'ac', bonus: 40, kind: 'melee' },
    hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'shift', squares: 2, optional: true, who: 'oneAllyWithin1OfTarget' }] } as never);
  const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
    pc('fighter', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 40, maxHp: 200, powers: [covering] } as never),
    pc('warlord', { pos: { ...(opts.warlordAt ?? { x: 5, y: 5 }), elev: 0 }, initiativeBonus: 30, maxHp: 200 } as never),
    monster('fiend', { pos: { x: 5, y: 7, elev: 0 }, maxHp: 400, initiativeBonus: 1 } as never),
  ], options: { autoPlayerReactions: !!opts.auto } }));
  r.start();
  return r;
}
const cover = (r: Runner) => r.at('fighter').powers.map(p => (p as unknown as { def: { id: string; name: string } }).def).find(d => d.name === 'Covering Attack')!;

describe('0.8.354 — the helpers', () => {
  it('a by-hand command whose effect is a creature\'s own move may pause on the pick; nothing else does', () => {
    assert.equal(byHandMoveAims(SHIFT2), true);
    assert.equal(byHandMoveAims({ kind: 'move', squares: 3, who: 'target' } as Effect), true);
    assert.equal(byHandMoveAims({ kind: 'teleport', squares: 3, who: 'target' } as Effect), true);
    assert.equal(byHandMoveAims({ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' } as Effect), false);
    assert.equal(byHandMoveAims({ kind: 'knockProne', who: 'target' } as Effect), false);
  });
  it('staying put is an answer for a seat\'s by-hand move, not for the engine\'s own pick or another effect', () => {
    assert.equal(byHandMoveMayStay({ where: 'command', pausable: true }, true, false), true);
    assert.equal(byHandMoveMayStay({ where: 'command', pausable: true }, true, true), false);
    assert.equal(byHandMoveMayStay({ where: 'command', pausable: true }, false, false), false);
    assert.equal(byHandMoveMayStay({ where: 'hit', pausable: true }, true, false), false);
    assert.equal(byHandMoveMayStay({ where: 'command' }, true, false), false);
  });
  it('the line for a positional pick nobody answers names where nobody stands', () => {
    assert.equal(noMoverNote('oneAllyWithin1OfTarget', 'shift', 'Id Fiend', 'Core Shield Fighter'), 'no ally is adjacent to Id Fiend — nobody shifts');
    assert.equal(noMoverNote('eachAllyWithin5', 'shift', null, 'Rainjar'), 'no ally is within 5 squares of Rainjar — nobody shifts');
    assert.equal(noMoverNote('oneAllyWithin3OfTarget', 'teleport', 'the ogre', 'X'), 'no ally is within 3 squares of the ogre — nobody teleports');
    assert.equal(noMoverNote('self', 'shift', 'x', 'y'), null);
    assert.equal(noMoverNote('target', 'move', 'x', 'y'), null);
    assert.equal(noMoverNote(undefined, 'shift', 'x', 'y'), null);
  });
});

describe('0.8.354 — a shift applied by hand is aimed by the mover\'s seat (GQ5gH05C)', () => {
  it('it opens the square picker for the mover and moves nobody until it is answered', () => {
    const r = field();
    const before = pos(r, 'warlord');
    r.do(byHand('warlord'));
    const [w] = moveWindows(r);
    assert.ok(w, 'a moveDestination window is open');
    assert.equal(w.forId, 'warlord');
    assert.equal(w.moverId, 'warlord');
    assert.equal(w.mode, 'shift');
    assert.equal(w.squares, 2);
    assert.deepEqual(pos(r, 'warlord'), before, 'the engine did not move him');
    assert.ok(w.candidates.some(c => c.x === before[0] && c.y === before[1]), 'his own square is offered: taking none of it is an answer');
    assert.ok(w.candidates.length > 5);
  });

  it('the seat\'s square is where he lands', () => {
    const r = field();
    r.do(byHand('warlord'));
    const [w] = moveWindows(r);
    const to = w.candidates.find(c => c.x === 7 && c.y === 4) ?? w.candidates.find(c => !(c.x === 5 && c.y === 5))!;
    r.do({ type: 'ChooseMoveDestination', actorId: 'warlord', decisionId: w.id, cell: to } as Command);
    assert.deepEqual(pos(r, 'warlord'), [to.x, to.y]);
    assert.equal(moveWindows(r).length, 0);
    assert.equal(evs(r.log, 'Shifted').filter(e => e.combatantId === 'warlord').length, 1);
  });

  it('answering with his own square leaves him where he stands', () => {
    const r = field();
    r.do(byHand('warlord'));
    const [w] = moveWindows(r);
    r.do({ type: 'ChooseMoveDestination', actorId: 'warlord', decisionId: w.id, cell: { x: 5, y: 5 } } as Command);
    assert.deepEqual(pos(r, 'warlord'), [5, 5]);
    assert.equal(evs(r.log, 'Shifted').length, 0);
    assert.ok(notes(r).some(t => /warlord stays put/.test(t)));
  });

  it('"Engine picks" still hands the square to the engine', () => {
    const r = field();
    r.do(byHand('warlord'));
    const [w] = moveWindows(r);
    r.do({ type: 'ResolveDecision', actorId: 'warlord', decisionId: w.id, choice: 'default' } as Command);
    assert.equal(moveWindows(r).length, 0);
  });

  it('with reactions answered automatically, and for a creature no seat runs, the engine places it as before', () => {
    const auto = field({ auto: true });
    auto.do(byHand('warlord'));
    assert.equal(moveWindows(auto).length, 0, 'the autopilot is not asked');
    const r = field();
    r.do(byHand('fiend'));
    assert.equal(moveWindows(r).length, 0, 'a monster has no seat to ask');
  });

  it('a by-hand push still opens its own picker, unchanged', () => {
    const r = field();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'fiend', effect: { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }, sourceId: 'fighter', label: 'by hand' } as Command);
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'forcedMoveDestination').length, 1);
  });
});

describe('0.8.354 — Covering Attack\'s ally shift (2C31qrIH)', () => {
  it('with no ally adjacent to the target (the record\'s line-up) nobody shifts — and the log says so', () => {
    const r = field();
    assert.equal(r.turn(), 'fighter');
    r.d20(15);
    const res = r.do({ type: 'Attack', actorId: 'fighter', powerId: cover(r).id, targetIds: ['fiend'] } as Command);
    assert.equal(evs(res, 'AttackResolved').filter(e => e.outcome !== 'miss').length, 1, 'the attack hit');
    assert.equal(moveWindows(r).length, 0);
    assert.ok(notes(r).some(t => t === 'Covering Attack: no ally is adjacent to fiend — nobody shifts'), notes(r).join(' | '));
    assert.deepEqual(pos(r, 'warlord'), [5, 5]);
  });

  it('with an ally adjacent to the target, that ally\'s seat is offered the shift (2 squares, or none)', () => {
    const r = field({ warlordAt: { x: 6, y: 7 } });
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: cover(r).id, targetIds: ['fiend'] } as Command);
    const [w] = moveWindows(r);
    assert.ok(w, 'the ally is asked');
    assert.equal(w.moverId, 'warlord');
    assert.equal(w.forId, 'warlord');
    assert.equal(w.squares, 2);
    assert.ok(w.candidates.some(c => c.x === 6 && c.y === 7), 'staying put is offered');
    assert.ok(!notes(r).some(t => /nobody shifts/.test(t)));
    r.do({ type: 'ChooseMoveDestination', actorId: 'warlord', decisionId: w.id, cell: { x: 8, y: 7 } } as Command);
    assert.deepEqual(pos(r, 'warlord'), [8, 7]);
  });
});
