/**
 * Rules battery — 0.8.351 (V-TABLE-A, owed item 22): "Run with the engine" at a campaign table.
 *
 *   5. `SetController` — the DM's brain toggle is a replayable HOST command with an author check (it used to edit the
 *      host's state outside a command, so a table record did not replay).
 *   6. A creature handed to a player's seat (`player:<uid>`, a companion / NPC the DM gave that player) is played by
 *      that seat: its turn waits for the seat, its windows are the seat's, never the brain's.
 *   1. (the engine half) a DM-run monster's ('host') opportunity attack is a window held for the host's seat, and
 *      handing that monster to the brain while the window is open leaves the window open for the brain to answer.
 *
 * Contract: ENGINE-SEMANTICS.md "0.8.351 — V-TABLE-A".
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, ev, evs, monster, pathTo, pc, runner, type Runner } from './harness.js';
import { createEncounter } from '../../src/combat/engine.js';
import { replay, commandsFrom } from '../../src/combat/replay.js';
import { redactEventForSide } from '../../src/combat/redact.js';
import { view } from '../../src/combat/view.js';
import { nextHostStep } from '../../src/proving/hostLoop.js';
import { answerDecision } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import type { Command, EncounterSetup } from '../../src/combat/types.js';

const TABLE = { mode: 'table' as const, autoPlayerReactions: false, knockOutPolicy: 'ask' as const };

/** A table: the player's hero (u1) at (2,2), the DM's orc ('host') beside it at (3,2); the hero acts first. */
function tableSetup(): EncounterSetup {
  return {
    seed: 42,
    battlefield: encounter({ combatants: [] }).battlefield,
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', speed: 6 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'host' }),
    ],
    objects: [],
    options: {
      exploration: false,
      autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
      reactionWindowMs: 0,
      ...TABLE,
    },
  };
}

function table(): Runner {
  const r = runner(createEncounter(tableSetup()));
  r.start();
  return r;
}

const setController = (targetId: string, controller: string): Command =>
  ({ type: 'SetController', actorId: 'host', targetId, controller } as Command);

describe('0.8.351 SetController — who decides is a host command', () => {
  it('the host hands a DM-run monster to the brain: its turn becomes a brain turn', () => {
    const r = table();
    r.untilTurn('orc');
    assert.equal(nextHostStep(r.state).kind, 'seatTurn', 'a DM-run monster waits for the DM');
    r.do(setController('orc', 'brain'));
    assert.equal(r.at('orc').controller, 'brain');
    assert.deepEqual(nextHostStep(r.state), { kind: 'brainTurn', actorId: 'orc' });
    r.do(setController('orc', 'host'));
    assert.equal(nextHostStep(r.state).kind, 'seatTurn', 'taken back by hand');
  });

  it('spends no action and leaves the turn where it was', () => {
    const r = table();
    r.untilTurn('orc');
    const before = JSON.stringify(r.at('orc').actions);
    const turn = r.turn();
    r.do(setController('orc', 'brain'));
    assert.equal(JSON.stringify(r.at('orc').actions), before);
    assert.equal(r.turn(), turn);
  });

  it('author check: a seat (any combatant id) cannot issue it', () => {
    const r = table();
    const res = r.tryDo({ type: 'SetController', actorId: 'hero', targetId: 'orc', controller: 'player:u1' } as unknown as Command);
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons[0], /host command/);
    assert.equal(r.at('orc').controller, 'host');
  });

  it('refuses a hero, a hero\'s own creature, an unknown id, a bad controller and a no-op', () => {
    const r = runner(createEncounter({
      ...tableSetup(),
      combatants: [
        ...tableSetup().combatants,
        monster('wolf', { pos: { x: 1, y: 2, elev: 0 }, side: 'party', controller: 'player:u1', ownerId: 'hero' }),
      ],
    }));
    r.start();
    assert.match(r.check(setController('hero', 'brain')).reasons[0], /hero/);
    assert.match(r.check(setController('wolf', 'brain')).reasons[0], /belongs to hero/);
    assert.match(r.check(setController('ghost', 'brain')).reasons[0], /no such creature/);
    assert.match(r.check(setController('orc', 'player:')).reasons[0], /played by the brain, the host or a player/);
    assert.match(r.check(setController('orc', 'nobody')).reasons[0], /played by the brain, the host or a player/);
    assert.match(r.check(setController('orc', 'host')).reasons[0], /already/);
    assert.equal(r.check(setController('orc', 'player:u2')).legal, true, 'the DM may hand a monster to a player');
  });

  it('a table record with hand-offs replays to the same state', () => {
    const setup = tableSetup();
    const r = runner(createEncounter(setup));
    r.start();
    r.endTurn(); // the hero's turn
    r.do(setController('orc', 'brain'));
    r.do(setController('orc', 'host'));
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    r.do(setController('orc', 'brain'));
    const res = replay(setup, commandsFrom(r.log), r.state.rngLog);
    assert.deepEqual(res.rejected, []);
    assert.equal(res.state.combatants.orc.controller, 'brain');
    assert.equal(res.state.combatants.hero.hp, r.state.combatants.hero.hp);
    assert.equal(res.state.version, r.state.version);
    assert.deepEqual(res.state.combatants, r.state.combatants);
  });

  it('the party feed withholds a hand-off of a monster the party cannot see', () => {
    const r = table();
    const events = r.do(setController('orc', 'brain'));
    const exec = events.find(e => e.body.type === 'CommandExecuted')!;
    assert.ok(redactEventForSide(r.state, exec, 'party'), 'a seen monster: the hand-off shows');
    r.at('orc').status.seenBy = [];
    assert.equal(redactEventForSide(r.state, exec, 'party'), null, 'an unseen one: withheld');
  });
});

describe('0.8.351 a DM-run monster\'s windows are the DM\'s', () => {
  it('the orc\'s opportunity attack waits for the host\'s seat, not the brain', () => {
    const r = table();
    const opened = ev(r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' }), 'DecisionOpened');
    assert.equal(opened.decision.kind, 'opportunityAttack');
    assert.equal(opened.decision.forId, 'orc');
    const step = nextHostStep(r.state);
    assert.equal(step.kind, 'seatDecision');
    assert.equal(step.kind === 'seatDecision' && step.controller, 'host');
    // The host's own view (the DM's seat) lists it; the party's does not.
    assert.ok(view(r.state, 'host').decisions.some(d => d.id === opened.decision.id));
    assert.ok(!view(r.state, 'party').decisions.some(d => d.id === opened.decision.id));
  });

  it('the DM declines it by hand: the hero walks on, no attack', () => {
    const r = table();
    const opened = ev(r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' }), 'DecisionOpened');
    const events = r.do({ type: 'DeclineOA', actorId: 'orc', decisionId: opened.decision.id });
    assert.equal(ev(events, 'OADeclined').attackerId, 'orc');
    assert.deepEqual(r.at('hero').pos, { x: 2, y: 5, elev: 0 });
  });

  it('handed to the brain mid-window: the window stays open and the brain answers it', () => {
    const r = table();
    const opened = ev(r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' }), 'DecisionOpened');
    assert.ok(r.state.suspended, 'the move is suspended on the window');
    const events = r.do(setController('orc', 'brain'));
    assert.equal(evs(events, 'DecisionResolved').length, 0, 'not defaulted away');
    assert.ok(r.state.pendingDecisions.some(d => d.id === opened.decision.id));
    const step = nextHostStep(r.state);
    assert.equal(step.kind, 'brainDecision');
    if (step.kind !== 'brainDecision') return;
    r.d20(15);
    r.do(answerDecision(r.state, step.decision, mulberry32(1)));
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(r.state.suspended, null);
  });
});

describe('0.8.351 a creature handed to a player is played by that player\'s seat', () => {
  function withAlly(): Runner {
    const setup = tableSetup();
    const r = runner(createEncounter({
      ...setup,
      combatants: [
        pc('hero', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', speed: 6 }),
        // The NPC the DM gave player u2 (a stat-block token with that owner): party side, u2's seat.
        monster('guard', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 5, side: 'party', controller: 'player:u2' }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'host' }),
      ],
    }));
    r.start();
    return r;
  }

  it('its turn waits for u2\'s seat', () => {
    const r = withAlly();
    r.untilTurn('guard');
    assert.deepEqual(nextHostStep(r.state), { kind: 'seatTurn', actorId: 'guard', controller: 'player:u2' });
  });

  it('u2\'s view seats it with its cards; u1\'s view does not make it theirs', () => {
    const r = withAlly();
    const v2 = view(r.state, 'u2');
    const g = v2.combatants.find(c => c.id === 'guard')!;
    assert.equal(g.controller, 'player:u2');
    assert.ok((g.powers ?? []).length > 0, 'its stat-block cards are on its own side\'s view');
  });

  it('its opportunity attack is u2\'s window — the brain does not take it', () => {
    const r = withAlly();
    r.untilTurn('orc');
    // The orc steps away from the guard (it is at 4,3; the orc at 3,2 walks west, the hero is far off).
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(1, 2)), mode: 'walk' });
    const opened = evs(events, 'DecisionOpened').map(e => e.decision).find(d => d.forId === 'guard');
    assert.ok(opened, 'a window for the guard');
    assert.equal(opened!.kind, 'opportunityAttack');
    const step = nextHostStep(r.state);
    assert.equal(step.kind === 'seatDecision' && step.controller, 'player:u2');
    assert.ok(view(r.state, 'u2').decisions.some(d => d.id === opened!.id), 'on u2\'s seat');
    assert.ok(!view(r.state, 'u1').decisions.some(d => d.id === opened!.id), 'not on u1\'s');
  });
});
