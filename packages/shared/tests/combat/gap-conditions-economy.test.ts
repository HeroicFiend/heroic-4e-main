/**
 * Gap hunt pass69 — probes 7 and 8: the per-turn action budget, action
 * points, the immediate and opportunity allowances, and the order of the
 * start-of-turn and end-of-turn pipelines.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-conditions-economy.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, longbow, mba, monster, pathTo, pc, power, runner, types,
  type Runner,
} from './harness.js';

const ward = (cost: 'immediateInterrupt' | 'immediateReaction', label: string) => ({
  when: 'attacked' as const, who: 'enemy' as const, actionCost: cost, auto: true, label,
  interruptEffect: 'none' as const,
  then: { effects: [{ kind: 'damage' as const, damage: { flat: 3, type: [] }, who: 'triggering' as const }] },
});

describe('probe 7 — the per-turn budget and the allowances (RC p.234–236, p.246)', () => {
  it('[direct] an action point buys one extra action, once per encounter (RC p.235)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, actionPoints: 2, powers: [mba(60, '1d8+4')] } as never),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(r.at('hero').actions.standard, 0);
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(r.at('hero').actions.standard, 1);
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    // A second point is held but cannot be spent in the same encounter.
    assert.equal(r.at('hero').actions.actionPoints, 1);
    const second = r.check({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(second.legal, false);
    assert.match(second.reasons.join(' '), /already spent this encounter/);
  });

  it('[direct] an immediate interrupt and an immediate reaction share one allowance per round (RC p.236)', () => {
    const r = runner(encounter({ combatants: [
      monster('orcA', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orcB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 8 }),
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 200,
        triggers: [ward('immediateInterrupt', 'Interrupt Ward'), ward('immediateReaction', 'Reaction Ward')],
      } as never),
    ] }));
    r.start();
    r.d20(3);
    const first = r.do({ type: 'Attack', actorId: 'orcA', powerId: r.at('orcA').powers[0].def.id, targetIds: ['hero'] });
    assert.deepEqual(evs(first, 'TriggerFired').map(t => t.label), ['Interrupt Ward']);
    r.endTurn();
    // WHEN — the second orc attacks in the same round; only the reaction is left unspent.
    r.d20(3);
    const second = r.do({ type: 'Attack', actorId: 'orcB', powerId: r.at('orcB').powers[0].def.id, targetIds: ['hero'] });
    // THEN — the reaction does not fire: the interrupt already used the round's one immediate.
    assert.deepEqual(evs(second, 'TriggerFired').map(t => t.label), []);
    assert.equal(r.at('hero').actions.immediateUsedRound, 1);
  });

  it('[direct] one opportunity action per combatant\'s turn, however many times that creature provokes (RC p.246)', () => {
    // GIVEN — an archer adjacent to an orc: the shot provokes, and so would
    // walking away, both on the archer's own turn.
    const r = runner(encounter({ combatants: [
      pc('archer', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6, weapon: longbow, powers: [power({
        name: 'Shot', keywords: ['weapon'], basic: 'ranged', area: { kind: 'ranged', range: 10, long: 20, weapon: true },
        targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 60, kind: 'ranged', weapon: true },
        hit: [{ kind: 'damage', damage: { dice: '1d10', type: [] } }],
      })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
      monster('far', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 1, maxHp: 400 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 3); r.die(10, 5);
    const shot = r.do({ type: 'Attack', actorId: 'archer', powerId: r.at('archer').powers[0].def.id, targetIds: ['far'] });
    assert.equal(evs(shot, 'OATaken').length, 1, 'the ranged attack provoked');
    r.d20(3);
    const walk = r.do({ type: 'Move', actorId: 'archer', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN — the orc's one opportunity action for this turn is already spent.
    assert.equal(evs(walk, 'OATaken').length, 0);
    assert.deepEqual(r.at('orc').actions.oaUsedThisTurnAgainst, ['archer']);
  });

  it('[direct] the opportunity allowance comes back on the next creature\'s turn (RC p.246)', () => {
    const r = runner(encounter({ combatants: [
      pc('heroA', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6 }),
      pc('heroB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 15, speed: 6 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.d20(3);
    assert.equal(evs(r.do({ type: 'Move', actorId: 'heroA', path: pathTo(cell(2, 2), cell(2, 6)), mode: 'walk' }), 'OATaken').length, 1);
    r.endTurn();
    assert.equal(r.turn(), 'heroB');
    r.d20(3);
    assert.equal(evs(r.do({ type: 'Move', actorId: 'heroB', path: pathTo(cell(2, 3), cell(6, 3)), mode: 'walk' }), 'OATaken').length, 1, 'a fresh turn, a fresh opportunity action');
  });

  it('[direct] a standard downgrades to a move and to a minor, and a minor never upgrades (RC p.234)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6, powers: [
        mba(60, '1d8+4'),
        power({ name: 'Fiddle', action: 'minor', kind: 'utility', area: { kind: 'personal' }, targets: { count: 'self', filter: 'self' }, effect: [] }),
      ] }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    // Three minors: the minor, then the move downgraded, then the standard downgraded.
    for (let i = 0; i < 3; i++) r.do({ type: 'UsePower', actorId: 'hero', powerId: r.at('hero').powers[1].def.id, targetIds: ['hero'] });
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: r.at('hero').powers[1].def.id, targetIds: ['hero'] }).legal, false);
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' }).legal, false, 'a minor never becomes a move');
  });

  it('[direct] a dazed creature may still delay its turn (RC p.240: "you must delay before taking any actions on your turn")', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(60, '1d8+4')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    r.endTurn(); r.untilTurn('hero');
    assert.deepEqual(
      { standard: r.at('hero').actions.standard, move: r.at('hero').actions.move, minor: r.at('hero').actions.minor },
      { standard: 1, move: 0, minor: 0 },
      'the dazed budget, before any action is taken',
    );
    // Observed: legal === false, reasons === ['delay before taking any action'].
    assert.equal(r.check({ type: 'Delay', actorId: 'hero' }).legal, true);
  });

  it('[direct] CONTROL — an undazed creature that has taken no action may delay (RC p.240)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(60, '1d8+4')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    assert.equal(r.check({ type: 'Delay', actorId: 'hero' }).legal, true);
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(r.check({ type: 'Delay', actorId: 'hero' }).legal, false, 'and not after acting');
  });
});

describe('probe 8 — the start-of-turn and end-of-turn pipelines (RC p.227, p.235)', () => {
  it('[direct] the start of a turn runs ongoing damage and regeneration before the creature acts', () => {
    const r = runner(encounter({ combatants: [
      pc('att', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20 }),
      monster('tgt', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400, passives: { regeneration: { amount: 2 } } } as never),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'att', targetId: 'tgt', effect: { kind: 'ongoing', amount: 5, type: 'fire', who: 'target' }, sourceId: 'att' });
    const events = r.endTurn();
    const order = types(events);
    assert.ok(order.indexOf('TurnStarted') < order.indexOf('OngoingTicked'));
    assert.ok(order.indexOf('OngoingTicked') < order.indexOf('Regenerated'), `regeneration follows the tick: ${order.join(',')}`);
    assert.equal(r.at('tgt').actions.standard, 1, 'the budget is intact when the creature acts');
  });

  it('[direct] the end of a turn rolls the saving throws after the creature has acted', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(60, '1d8+4')] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', sourceId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' } });
    r.d20(15); r.die(8, 4);
    const attack = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(evs(attack, 'SaveRolled').length, 0, 'no save while the creature is still acting');
    r.d20(15);
    const end = r.endTurn();
    const order = types(end);
    assert.ok(order.indexOf('SaveRolled') < order.indexOf('TurnEnded'), `the save precedes TurnEnded: ${order.join(',')}`);
    assert.equal(ev(end, 'SaveRolled').success, true);
  });

  it('[direct] an action point\'s extra action is inside the same turn, so "until the end of this turn" riders survive into it', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, actionPoints: 1, powers: [mba(60, '1d8+4')] } as never),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'hero', sourceId: 'hero', effect: { kind: 'condition', condition: 'attackBonus', duration: 'thisTurn', data: { value: 4, bonusType: 'power' } } });
    r.d20(15); r.die(8, 4);
    const first = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] }), 'AttackResolved');
    assert.equal(first.terms.some(t => t.value === 4), true);
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(15); r.die(8, 4);
    const second = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] }), 'AttackResolved');
    assert.equal(second.terms.some(t => t.value === 4), true, 'the rider did not expire between the two actions');
    // AND — it does expire when the turn itself ends.
    r.endTurn();
    assert.equal(r.at('hero').conditions.length, 0);
  });

  it('[direct] an immediate action never fires on its owner\'s own turn, action point or not (RC p.236)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, speed: 6, actionPoints: 1,
        triggers: [ward('immediateInterrupt', 'Ward')],
      } as never),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    assert.equal(evs(events, 'OAProvoked').length, 1, 'the orc did provoke an attack on the hero');
    assert.equal(evs(events, 'TriggerFired').length, 0, 'the hero\'s own immediate stays holstered on its turn');
  });

  it('[direct] an action point cannot be spent in a surprise round (RC p.235)', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, actionPoints: 1, powers: [mba(60, '1d8+4')] } as never),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start();
    r.state = { ...r.state, phase: 'surprise' };
    const legality = r.check({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(legality.legal, false);
    assert.match(legality.reasons.join(' '), /surprise round/);
  });
});
