import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { replayEvents } from '../../src/combat/replay.js';
import { createEncounter } from '../../src/combat/setup.js';
import type { EncounterEvent, EncounterSetup, PowerDef } from '../../src/combat/types.js';
import { arena, evs, monster, pc, power, runner } from './harness.js';

function secondary(): PowerDef {
  return power({
    id: 'pass66-secondary', name: 'Continuation Secondary', action: 'free', usage: { kind: 'atWill' },
    area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy', exclude: 'primaryTarget' },
    attack: { vs: 'ac', bonus: 20, kind: 'ranged' },
    hit: [{ kind: 'damage', damage: { flat: 7, type: [] } }],
  });
}

function stagedPower(over: Partial<PowerDef> = {}): PowerDef {
  return power({
    id: 'pass66-staged', name: 'Staged Continuation', action: 'standard', usage: { kind: 'encounter' },
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee' },
    hit: [
      { kind: 'damage', damage: { flat: 10, type: [] } },
      { kind: 'heal', tempHp: 5, who: 'self' },
      { kind: 'shift', squares: 1, who: 'self', optional: true },
    ],
    secondary: secondary(),
    ...over,
  });
}

function setupFor(card: PowerDef, primaryHp = 6): EncounterSetup {
  return {
    seed: 66,
    battlefield: arena(),
    options: { mode: 'delve', exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: false, knockOutPolicy: 'kill' },
    combatants: [
      pc('hero', { controller: 'player:pass66', initiativeBonus: 30, pos: { x: 2, y: 2, elev: 0 }, powers: [card] }),
      monster('primary', { initiativeBonus: 0, pos: { x: 3, y: 2, elev: 0 }, maxHp: primaryHp, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [] }),
      monster('secondary-a', { initiativeBonus: -10, pos: { x: 2, y: 4, elev: 0 }, maxHp: 30, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [] }),
      monster('secondary-b', { initiativeBonus: -20, pos: { x: 4, y: 4, elev: 0 }, maxHp: 30, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [] }),
    ],
  };
}

function moveDecision(r: ReturnType<typeof runner>) {
  const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination');
  assert.ok(d?.kind === 'moveDestination');
  return d;
}

function targetDecision(r: ReturnType<typeof runner>) {
  const d = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget');
  assert.ok(d?.kind === 'chooseTarget');
  return d;
}

function chooseStay(r: ReturnType<typeof runner>, decision = moveDecision(r)): void {
  const cell = decision.candidates.find(c => c.x === r.at('hero').pos.x && c.y === r.at('hero').pos.y);
  assert.ok(cell, 'an optional shift must permit staying in place');
  r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: decision.id, cell });
}

function bodies(events: EncounterEvent[]) {
  return events.map(event => event.body);
}

function assertSinglePayment(r: ReturnType<typeof runner>, card: PowerDef): void {
  const expended = card.usage.kind !== 'atWill';
  assert.equal(r.at('hero').actions.standard, 0);
  assert.equal(r.at('hero').powers.find(p => p.def.id === card.id)?.expended, expended);
  assert.equal(evs(r.log, 'ActionSpent').filter(e => e.combatantId === 'hero' && e.action === 'standard').length, 1);
  assert.equal(evs(r.log, 'PowerUsed').filter(e => e.powerId === card.id).length, 1);
  assert.equal(evs(r.log, 'PowerExpended').filter(e => e.powerId === card.id).length, expended ? 1 : 0);
}

describe('pass66 — pausable hit-rider continuation boundaries', () => {
  it('a lethal primary resumes optional shift and a different-target secondary through JSON exactly once', () => {
    const card = stagedPower();
    const setup = setupFor(card);
    const initial = runner(createEncounter(structuredClone(setup)));
    initial.start();
    initial.d20(15);
    initial.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['primary'] });

    assert.equal(initial.at('primary').status.dead, true);
    assert.equal(initial.at('hero').tempHp, 5);
    assert.equal(evs(initial.log, 'AttackResolved').length, 1);
    assert.equal(evs(initial.log, 'DamageApplied').filter(e => e.targetId === 'primary').length, 1);
    assert.equal(evs(initial.log, 'TempHpGranted').length, 1);
    const pausedMove = moveDecision(initial);
    const prefix = [...initial.log];

    const afterMove = runner(JSON.parse(JSON.stringify(initial.state)));
    chooseStay(afterMove, pausedMove);
    const chooseTarget = targetDecision(afterMove);
    assert.deepEqual([...chooseTarget.candidates].sort(), ['secondary-a', 'secondary-b']);

    const afterTarget = runner(JSON.parse(JSON.stringify(afterMove.state)));
    afterTarget.d20(15);
    afterTarget.do({ type: 'ChooseTarget', actorId: 'hero', decisionId: chooseTarget.id, targetId: 'secondary-b' });

    const allEvents = [...prefix, ...afterMove.log, ...afterTarget.log];
    afterTarget.log = allEvents;
    assert.equal(afterTarget.at('secondary-a').hp, 30);
    assert.equal(afterTarget.at('secondary-b').hp, 23);
    assert.deepEqual(evs(allEvents, 'AttackResolved').map(e => e.targetId), ['primary', 'secondary-b']);
    assert.deepEqual(evs(allEvents, 'DamageApplied').map(e => [e.targetId, e.amount]), [['primary', 10], ['secondary-b', 7]]);
    assert.equal(evs(allEvents, 'TempHpGranted').length, 1);
    assert.equal(afterTarget.state.rngLog.length, 2, 'one d20 per attack and no continuation reroll');
    assert.equal(afterTarget.state.pendingDecisions.length, 0);
    assert.equal(afterTarget.state.suspended, null);
    assertSinglePayment(afterTarget, card);

    const replayed = replayEvents(structuredClone(setup), JSON.parse(JSON.stringify(allEvents)), afterTarget.state.rngLog);
    assert.deepEqual(replayed.rejected, []);
    assert.deepEqual(replayed.state, afterTarget.state);
    assert.equal(replayed.rolls.used, replayed.rolls.recorded);
  });

  it('invalid and stale hit-continuation choices reject without consuming RNG, payment, or the live child', () => {
    const card = stagedPower();
    const r = runner(createEncounter(setupFor(card, 30)));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['primary'] });
    const move = moveDecision(r);
    const beforeBadMove = {
      actions: structuredClone(r.at('hero').actions), hp: r.at('primary').hp, tempHp: r.at('hero').tempHp,
      rng: structuredClone(r.state.rngLog), pending: structuredClone(r.state.pendingDecisions), suspended: structuredClone(r.state.suspended),
    };
    assert.equal(r.tryDo({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: move.id, cell: { x: 99, y: 99 } }).legality.legal, false);
    assert.deepEqual({
      actions: r.at('hero').actions, hp: r.at('primary').hp, tempHp: r.at('hero').tempHp,
      rng: r.state.rngLog, pending: r.state.pendingDecisions, suspended: r.state.suspended,
    }, beforeBadMove);

    chooseStay(r, move);
    const target = targetDecision(r);
    assert.equal(r.tryDo({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: move.id, defer: true }).legality.legal, false,
      'the consumed move decision cannot answer the later target choice');
    r.state = JSON.parse(JSON.stringify(r.state));
    r.at('secondary-a').status.removed = true;
    const beforeStaleTarget = {
      actions: structuredClone(r.at('hero').actions), rng: structuredClone(r.state.rngLog),
      pending: structuredClone(r.state.pendingDecisions), suspended: structuredClone(r.state.suspended),
    };
    assert.equal(r.tryDo({ type: 'ChooseTarget', actorId: 'hero', decisionId: target.id, targetId: 'secondary-a' }).legality.legal, false);
    assert.deepEqual({
      actions: r.at('hero').actions, rng: r.state.rngLog,
      pending: r.state.pendingDecisions, suspended: r.state.suspended,
    }, beforeStaleTarget);
    r.d20(15);
    r.do({ type: 'ChooseTarget', actorId: 'hero', decisionId: target.id, targetId: 'secondary-b' });
    assert.equal(r.at('secondary-b').hp, 23);
    assert.equal(r.state.rngLog.length, 2);
    assertSinglePayment(r, card);
  });

  it('a two-target use resumes at the next target without replaying the first target or actor-scoped riders', () => {
    const card = stagedPower({
      id: 'pass66-two-targets', name: 'Two Target Continuation', usage: { kind: 'atWill' }, secondary: undefined,
      area: { kind: 'ranged', range: 10 }, targets: { count: 'two', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'ranged' },
      hit: [
        { kind: 'damage', damage: { flat: 4, type: [] } },
        { kind: 'heal', tempHp: 5, who: 'self' },
        { kind: 'shift', squares: 1, who: 'self', optional: true },
      ],
    });
    const setup = setupFor(card, 30);
    const r = runner(createEncounter(setup));
    r.start();
    r.d20(15, 15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['primary', 'secondary-a'] });
    chooseStay(r);

    assert.deepEqual(evs(r.log, 'AttackResolved').map(e => e.targetId), ['primary', 'secondary-a']);
    assert.deepEqual(evs(r.log, 'DamageApplied').map(e => [e.targetId, e.amount]), [['primary', 4], ['secondary-a', 4]]);
    assert.equal(evs(r.log, 'TempHpGranted').length, 1);
    assert.equal(evs(r.log, 'DecisionOpened').filter(e => e.decision.kind === 'moveDestination').length, 1);
    assert.equal(r.state.rngLog.length, 2);
    assert.equal(r.state.suspended, null);
    assertSinglePayment(r, card);
  });

  it('a two-swing use resumes at the next swing and evaluates its completed-swing rider once', () => {
    const card = stagedPower({
      id: 'pass66-two-swings', name: 'Two Swing Continuation', usage: { kind: 'atWill' }, secondary: undefined,
      targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 },
      hit: [
        { kind: 'damage', damage: { flat: 4, type: [] } },
        { kind: 'heal', tempHp: 5, who: 'self' },
        { kind: 'shift', squares: 1, who: 'self', optional: true },
      ],
      bothHit: [{ kind: 'damage', damage: { flat: 2, type: [], auto: true }, who: 'target' }],
    });
    const r = runner(createEncounter(setupFor(card, 30)));
    r.start();
    r.d20(15, 15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['primary'] });
    chooseStay(r);

    assert.equal(evs(r.log, 'AttackResolved').filter(e => e.targetId === 'primary').length, 2);
    assert.deepEqual(evs(r.log, 'DamageApplied').filter(e => e.targetId === 'primary').map(e => e.amount), [4, 4, 2]);
    assert.equal(evs(r.log, 'TempHpGranted').length, 1);
    assert.equal(evs(r.log, 'DecisionOpened').filter(e => e.decision.kind === 'moveDestination').length, 1);
    assert.equal(r.at('primary').hp, 20);
    assert.equal(r.state.rngLog.length, 2);
    assert.equal(r.state.suspended, null);
    assertSinglePayment(r, card);
  });

  it('resuming one paused swing does not manufacture a second swing for hit-count predicates', () => {
    const card = stagedPower({
      id: 'pass66-one-swing-tally', name: 'One Swing Tally', usage: { kind: 'atWill' }, secondary: undefined,
      hit: [
        { kind: 'damage', damage: { flat: 4, type: [] } },
        { kind: 'shift', squares: 1, who: 'self', optional: true },
        { kind: 'when', predicate: { kind: 'attackHits', count: 'second' }, then: [{ kind: 'heal', tempHp: 9, who: 'self' }] },
      ],
    });
    const r = runner(createEncounter(setupFor(card, 30)));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: card.id, targetIds: ['primary'] });
    assert.equal(r.at('hero').tempHp, 0);
    r.state = JSON.parse(JSON.stringify(r.state));
    chooseStay(r);

    assert.equal(evs(r.log, 'AttackResolved').length, 1);
    assert.equal(evs(r.log, 'DamageApplied').filter(e => e.targetId === 'primary').length, 1);
    assert.equal(evs(r.log, 'TempHpGranted').length, 0, 'a resumed first swing is still only the first swing');
    assert.equal(r.at('hero').tempHp, 0);
    assert.equal(r.state.rngLog.length, 1);
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(r.state.suspended, null);
    assertSinglePayment(r, card);
  });
});
