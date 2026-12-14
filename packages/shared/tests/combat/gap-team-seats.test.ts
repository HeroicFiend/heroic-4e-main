/**
 * pass69 gap hunt — PART A.8: decision ownership across seats.
 *
 * The multiplayer model: `Combatant.controller` is `'host' | 'brain' |
 * 'player:<uid>'` (types.ts:25-28); a `Decision` names one combatant in
 * `forId` (types.ts:1739); `view(state, forWhom)` filters the decision list
 * (view.ts:135-140); `proposeCommand` guards a decision answer with
 * `d.forId !== cmd.actorId` (commands.ts:520-576); and `HOST_ONLY`
 * (engine.ts:33) is the only other actor gate.
 *
 * The party here is seated the way a real table is: Fighter on alice's seat,
 * Cleric on bob's, Rogue and Wizard on the host's own.
 *
 * Run: npx tsx --test packages/shared/tests/combat/gap-team-seats.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, arena, runner, evs } from './harness.js';
import { hero, pid, foeMelee } from './gap-team-party.js';
import { view } from '../../src/combat/view.js';
import { decisions } from '../../src/combat/engine.js';

/** Table mode, so an "an enemy adjacent to you other than the target" rider is
 *  offered to the seat rather than picked by the engine. */
function seatedBoard() {
  return encounter({
    options: { mode: 'table' },
    battlefield: arena(16, 12),
    combatants: [
      hero('fighter', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 30, controller: 'player:alice' }),
      hero('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:bob' }),
      hero('rogue', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 15, controller: 'host' }),
      foeMelee('a', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
      foeMelee('b', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 4, maxHp: 200, hp: 200 }),
      foeMelee('c', { pos: { x: 6, y: 7, elev: 0 }, initiativeBonus: 3, maxHp: 200, hp: 200 }),
    ],
  });
}

/** Cleave with two other adjacent enemies opens the Fighter's chooseTarget. */
function openFighterDecision() {
  const r = runner(seatedBoard()); r.start();
  r.d20(20); r.die(8, 4);
  r.do({ type: 'Attack', actorId: 'fighter', powerId: pid('fighter', 'Cleave'), targetIds: ['a'] });
  const d = decisions(r.state)[0];
  assert.ok(d, `expected a pending decision; state had ${JSON.stringify(r.state.pendingDecisions)}`);
  return { r, d };
}

describe('gap-team A.8 — decision ownership in a multi-seat party', () => {
  it('a rider choice belongs to ONE combatant: forId names the Fighter, not the side', () => {
    const { d } = openFighterDecision();
    assert.equal(d.kind, 'chooseTarget');
    assert.equal(d.forId, 'fighter');
  });

  it('the owning seat may answer it', () => {
    const { r, d } = openFighterDecision();
    const p = r.check({ type: 'ChooseTarget', actorId: 'fighter', decisionId: d.id, targetId: 'b' });
    assert.equal(p.legal, true, `reasons: ${p.reasons.join('; ')}`);
    r.do({ type: 'ChooseTarget', actorId: 'fighter', decisionId: d.id, targetId: 'b' });
    assert.equal(decisions(r.state).length, 0, 'the decision closes');
    assert.equal(r.at('b').hp < r.at('b').maxHp, true, 'the chosen enemy took the Cleave splash');
  });

  it('ANOTHER PLAYER\'S combatant may not answer it — "that decision is not yours"', () => {
    const { r, d } = openFighterDecision();
    const p = r.check({ type: 'ChooseTarget', actorId: 'cleric', decisionId: d.id, targetId: 'b' });
    assert.equal(p.legal, false, 'bob\'s Cleric must not answer alice\'s Fighter\'s choice');
    assert.ok(p.reasons.join(' ').match(/not yours/i), `a refusal names the reason; got ${JSON.stringify(p.reasons)}`);
  });

  it('a HOST-seated combatant may not answer it either', () => {
    const { r, d } = openFighterDecision();
    const p = r.check({ type: 'ChooseTarget', actorId: 'rogue', decisionId: d.id, targetId: 'b' });
    assert.equal(p.legal, false, 'the host\'s Rogue is not the Fighter');
    assert.ok(p.reasons.join(' ').match(/not yours/i));
  });

  it('a refused answer leaves the decision standing and the state untouched', () => {
    const { r, d } = openFighterDecision();
    const before = JSON.stringify(r.state.combatants);
    const res = r.tryDo({ type: 'ChooseTarget', actorId: 'cleric', decisionId: d.id, targetId: 'b' });
    assert.equal(res.legality.legal, false);
    assert.ok(evs(res.events, 'CommandRejected').length, 'the refusal is on the record');
    assert.equal(decisions(r.state).length, 1, 'the decision is still open');
    assert.equal(JSON.stringify(r.state.combatants), before, 'nothing moved');
  });

  it('per-seat views: alice sees her Fighter\'s decision, bob does not', () => {
    const { r } = openFighterDecision();
    const alice = view(r.state, 'alice');
    const bob = view(r.state, 'bob');
    assert.equal(alice.decisions.length, 1, 'alice is asked');
    assert.equal(alice.decisions[0].forId, 'fighter');
    assert.equal(bob.decisions.length, 0, 'bob is not');
  });

  // NOTED-HONESTLY: the per-seat filter exists (view.ts:138) but every caller in
  // the product asks for the SIDE view (`view(state, 'party')` in
  // useEncounterHost.ts:175, useEncounterClient.ts:67, useDelveRun.ts:837,
  // useEngineMirrors.ts:311) and that branch returns every party decision. The
  // narrowing to a seat happens in the browser (`decisionsForMe`,
  // useEncounterClient.ts:88), so the published view carries the other seats'
  // pending choices and their candidate lists.
  it('NOTED: the SIDE view — the one the product actually publishes — carries every party seat\'s decision', () => {
    const { r } = openFighterDecision();
    const party = view(r.state, 'party');
    assert.equal(party.decisions.length, 1, 'observed: the side view is not narrowed to a seat');
    assert.equal(party.decisions[0].forId, 'fighter');
  });

  // ADJUDICATION: the engine has no seat model at all. `proposeCommand` compares
  // `d.forId` to `cmd.actorId` and nothing else; `ResolveDecision` explicitly lets
  // the literal actor 'host' default any decision (commands.ts:197-207). Whether a
  // WHO is allowed to name that actorId is decided outside the engine, by
  // `seatMayIssue` in packages/client/src/composables/useEncounterHost.ts:475-502.
  // So "the host cannot answer a player's decision" is false at the engine layer
  // and true only because the host composable refuses the intent.
  it('ADJUDICATION: actorId "host" defaults ANY decision at the engine layer — the seat gate lives outside the engine', () => {
    const { r, d } = openFighterDecision();
    const p = r.check({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    assert.equal(p.legal, true, 'observed: the host defaults anything');
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    assert.equal(decisions(r.state).length, 0, 'and the decision closes with the engine\'s default pick');
  });

  it('ADJUDICATION: the engine never reads `controller` — a command naming another seat\'s combatant is accepted', () => {
    const r = runner(seatedBoard()); r.start();
    assert.equal(r.at('fighter').controller, 'player:alice');
    // Nothing in propose() asks who sent this; it asks only whether the Fighter
    // may act. bob's browser is stopped by seatMayIssue, not by the engine.
    const p = r.check({ type: 'Attack', actorId: 'fighter', powerId: pid('fighter', 'Cleave'), targetIds: ['a'] });
    assert.equal(p.legal, true, 'observed: seat-blind');
  });

  it('HOST_ONLY commands are refused to a combatant actor', () => {
    const r = runner(seatedBoard()); r.start();
    for (const cmd of [
      { type: 'ShortRest', actorId: 'fighter' },
      { type: 'SetHp', actorId: 'fighter', targetId: 'cleric', hp: 1 },
      { type: 'RollInitiative', actorId: 'fighter' },
    ] as const) {
      const p = r.check(cmd as never);
      assert.equal(p.legal, false, `${cmd.type} must be host-only`);
      assert.ok(p.reasons.join(' ').match(/host command/i), `${cmd.type}: ${JSON.stringify(p.reasons)}`);
    }
  });

  // NOTED-HONESTLY: a rider's `chooseTarget` does NOT suspend the encounter. The
  // Fighter can end its turn with the choice open; `execute` then resolves the
  // stale decision by the engine's default (engine.ts:62-68) rather than losing
  // it. That is a deliberate design (a seat never blocks the table), so it is
  // recorded rather than failed — but it means a seat CAN have its rider picked
  // for it by ending the turn.
  it('NOTED: a pending rider choice does not suspend the table; ending the turn defaults it', () => {
    const { r } = openFighterDecision();
    assert.equal(r.state.suspended, null, 'observed: a chooseTarget rider does not suspend');
    const p = r.check({ type: 'EndTurn', actorId: 'fighter' });
    assert.equal(p.legal, true, 'observed: the turn may still be ended');
    const events = r.do({ type: 'EndTurn', actorId: 'fighter' });
    assert.equal(decisions(r.state).length, 0, 'the open choice is resolved by default, not left dangling');
    assert.ok(evs(events, 'DecisionResolved').some(d => d.kind === 'chooseTarget'),
      `the default resolution is on the record; saw ${[...new Set(events.map(e => e.body.type))].join(', ')}`);
  });

  it('a decision that DOES suspend blocks unrelated commands ("answer it first")', () => {
    const { r, d } = openFighterDecision();
    // Force the suspension the engine uses for a paused attack and confirm the
    // gate in propose() (engine.ts:42-44).
    r.state.suspended = { kind: 'effect', decisionId: d.id } as never;
    const p = r.check({ type: 'EndTurn', actorId: 'fighter' });
    assert.equal(p.legal, false, 'while suspended, only an answer is accepted');
    assert.ok(p.reasons.join(' ').match(/decision is pending/i), JSON.stringify(p.reasons));
  });

  it('two marked monsters punish through their OWN markers only, and each marker fires at most once a round', () => {
    const r = runner(encounter({
      battlefield: arena(18, 14),
      combatants: [
        hero('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 40, controller: 'player:alice' }),
        hero('fighter', { id: 'fighter2', name: 'Fighter B', pos: { x: 5, y: 9, elev: 0 }, initiativeBonus: 35, controller: 'player:bob' }),
        hero('rogue', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 30, controller: 'host' }),
        foeMelee('a', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20, maxHp: 200, hp: 200 }),
        foeMelee('b', { pos: { x: 6, y: 8, elev: 0 }, initiativeBonus: 10, maxHp: 200, hp: 200 }),
      ],
    }));
    r.start();
    r.d20(20); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: pid('fighter', 'Cleave'), targetIds: ['a'] });
    r.endTurn();
    r.d20(20); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'fighter2', powerId: pid('fighter', 'Cleave'), targetIds: ['b'] });
    assert.equal(r.at('a').marks.markedBy, 'fighter');
    assert.equal(r.at('b').marks.markedBy, 'fighter2');
    r.untilTurn('a');
    r.d20(2); r.die(8, 1);
    const onA = r.do({ type: 'Attack', actorId: 'a', powerId: r.at('a').powers[0].def.id, targetIds: ['rogue'] });
    assert.deepEqual(evs(onA, 'AttackDeclared').filter(x => x.attackerId.startsWith('fighter')).map(x => x.attackerId), ['fighter'],
      'only a\'s own marker answers');
    r.untilTurn('b');
    r.d20(2); r.die(8, 1);
    const onB = r.do({ type: 'Attack', actorId: 'b', powerId: r.at('b').powers[0].def.id, targetIds: ['rogue'] });
    assert.deepEqual(evs(onB, 'AttackDeclared').filter(x => x.attackerId.startsWith('fighter')).map(x => x.attackerId), ['fighter2'],
      'only b\'s own marker answers');
    assert.equal(r.at('fighter').actions.immediateUsedRound, r.state.round, 'each marker spent its one immediate');
    assert.equal(r.at('fighter2').actions.immediateUsedRound, r.state.round);
  });
});
