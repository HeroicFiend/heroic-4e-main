/**
 * Rules battery — the action economy: the standard/move/minor budget and
 * its downgrade ladder, action points, immediate and free actions, and
 * the conditions that shrink the budget.
 * Contract: ENGINE-SEMANTICS.md (Action economy) + RC p.234–236.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, mba, monster, pathTo, pc, power, rect, runner,
  type Runner,
} from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** A minor-action melee attack, so action legality is the only variable. */
const jab = () => power({
  id: 'pw-jab', name: 'Quick Jab', action: 'minor', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }],
});

/** A free-action self buff (unlimited unless a feature limits it). */
const shout = () => power({
  id: 'pw-shout', name: 'Battle Shout', action: 'free', area: { kind: 'personal' },
  targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'condition', condition: 'concealed', duration: 'thisTurn', who: 'self' }],
});

describe('The standard / move / minor budget (RC p.234)', () => {
  it('a turn has exactly one standard action', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(5, 5);
    r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /standard/i);
    assert.equal(r.at('hero').actions.standard, 0);
  });

  it('ActionSpent records the standard action of an attack', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    const spent = ev(events, 'ActionSpent');
    assert.equal(spent.combatantId, 'hero');
    assert.equal(spent.action, 'standard');
  });

  it('a standard action downgrades to a move: two full moves are legal, a third is not (RC p.234)', () => {
    // GIVEN — speed 5, so each 5-square path uses a whole move action
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(1, 1), cell(6, 1)), mode: 'walk' });
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(6, 1), cell(6, 6)), mode: 'walk' });
    const third = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(6, 6), cell(1, 6)), mode: 'walk' });
    // THEN
    assert.equal(third.legality.legal, false);
    assert.match(third.legality.reasons.join(' | '), /move|action/i);
    assert.equal(r.at('hero').actions.move, 0);
    assert.equal(r.at('hero').actions.standard, 0);
  });

  it('a standard and a move both downgrade to minor: three minor actions are legal, a fourth is not', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [jab()] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(2, 2, 2, 2);
    // WHEN
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });   // minor
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });   // move → minor
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });   // standard → minor
    const fourth = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    // THEN
    assert.equal(fourth.legality.legal, false);
    assert.match(fourth.legality.reasons.join(' | '), /minor|action/i);
  });

  it('a minor action never upgrades to a move', () => {
    // GIVEN — standard and move both spent, only the minor is left
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 5 }),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'TotalDefense', actorId: 'hero' });
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(7, 2)), mode: 'walk' });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(7, 2), cell(8, 2)), mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.equal(r.at('hero').actions.minor, 1);
  });

  it('free actions are unlimited', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [shout()] }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-shout' });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-shout' });
    const third = r.tryDo({ type: 'UsePower', actorId: 'hero', powerId: 'pw-shout' });
    // THEN
    assert.equal(third.legality.legal, true);
    const hero = r.at('hero');
    assert.equal(hero.actions.standard, 1);
    assert.equal(hero.actions.move, 1);
    assert.equal(hero.actions.minor, 1);
  });
});

describe('Action points (RC p.235)', () => {
  it('SpendActionPoint grants an extra standard action', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, actionPoints: 1 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(5, 5);
    r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // WHEN
    const events = r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    const second = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'ActionPointSpent').combatantId, 'hero');
    assert.equal(ev(events, 'ActionPointSpent').remaining, 0);
    assert.equal(second.legality.legal, true);
  });

  it('only one action point may be spent per encounter', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, actionPoints: 2 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    const res = r.tryDo({ type: 'SpendActionPoint', actorId: 'hero' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /encounter|already/i);
    assert.equal(r.at('hero').actions.apUsedThisEncounter, true);
  });

  it('spending an action point needs at least one action point', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, actionPoints: 0 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'SpendActionPoint', actorId: 'hero' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /action point/i);
  });

  it('action points cannot be spent during a surprise round (RC p.235)', () => {
    // GIVEN — a held room that the hero opens on with an attack
    const r = runner(encounter({
      battlefield: arena(12, 12, { rooms: [{ id: 'lair', cells: rect(4, 1, 10, 10), status: 'held', members: [] }] }),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, actionPoints: 1 }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
      ],
    }));
    r.start();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // WHEN
    const res = r.tryDo({ type: 'SpendActionPoint', actorId: 'hero' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /surprise/i);
  });

  it('an elite monster starts the encounter with one action point', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('ogre', { pos: { x: 6, y: 6, elev: 0 }, groupRole: 'elite', initiativeBonus: 0 }),
    ] }));
    // WHEN
    r.start();
    // THEN
    assert.equal(r.at('ogre').actions.actionPoints, 1);
  });

  it('a solo monster starts the encounter with two action points', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('dragon', { pos: { x: 6, y: 6, elev: 0 }, groupRole: 'solo', initiativeBonus: 0 }),
    ] }));
    // WHEN
    r.start();
    // THEN
    assert.equal(r.at('dragon').actions.actionPoints, 2);
  });

  it('a standard monster has no action points', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'SpendActionPoint', actorId: 'orc' });
    // THEN
    assert.equal(r.at('orc').actions.actionPoints, 0);
    assert.equal(res.legality.legal, false);
  });
});

describe('Immediate actions (RC p.236)', () => {
  /** A hero whose shield feature interrupts the first attack each round. */
  function shieldHero(): Runner {
    return runner(encounter({ combatants: [
      monster('orcA', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orcB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 8 }),
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1,
        triggers: [{
          when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', auto: true,
          label: 'Retaliatory Ward', interruptEffect: 'none',
          then: { effects: [{ kind: 'damage', damage: { flat: 3, type: [] }, who: 'triggering' }] },
        }],
      }),
    ] }));
  }

  it('an immediate interrupt fires once per round', () => {
    // GIVEN
    const r = shieldHero();
    r.start();
    r.d20(3);
    const first = r.do({ type: 'Attack', actorId: 'orcA', powerId: pid(r, 'orcA'), targetIds: ['hero'] });
    r.endTurn();
    // WHEN — a second attack on the hero in the same round
    r.d20(3);
    const second = r.do({ type: 'Attack', actorId: 'orcB', powerId: pid(r, 'orcB'), targetIds: ['hero'] });
    // THEN
    assert.equal(evs(first, 'TriggerFired').length, 1);
    assert.equal(evs(second, 'TriggerFired').length, 0);
    assert.equal(r.at('hero').actions.immediateUsedRound, 1);
  });

  it('the immediate becomes available again once the hero\'s own turn has started (PHB p.268)', () => {
    // GIVEN
    const r = shieldHero();
    r.start();
    r.d20(3);
    r.do({ type: 'Attack', actorId: 'orcA', powerId: pid(r, 'orcA'), targetIds: ['hero'] });
    // Phase 3: it is the hero's round-1 turn (after orcB) that gives the immediate back, not the round turning —
    // "you can't take another one until the start of your next turn" (phase3-marks.test.ts pins the difference).
    r.endTurn(); r.endTurn(); r.endTurn();          // round 2, back to orcA
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'orcA', powerId: pid(r, 'orcA'), targetIds: ['hero'] });
    // THEN
    assert.equal(r.state.round, 2);
    assert.equal(evs(events, 'TriggerFired').length, 1);
  });

  it('an immediate action never fires on its owner own turn (RC p.236)', () => {
    // GIVEN — the hero walks away and eats an opportunity attack on its own turn
    const r = runner(encounter({ combatants: [
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10,
        triggers: [{
          when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', auto: true,
          label: 'Retaliatory Ward', interruptEffect: 'none',
          then: { effects: [{ kind: 'damage', damage: { flat: 3, type: [] }, who: 'triggering' }] },
        }],
      }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    assert.equal(evs(events, 'OAProvoked').length, 1);
    assert.equal(evs(events, 'TriggerFired').length, 0);
  });
});

describe('Conditions that shrink the budget', () => {
  /** Order: the orc acts first so a condition can land before the hero's turn. */
  function daze(condition: 'dazed' | 'stunned' | 'unconscious'): Runner {
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, powers: [jab()], speed: 5 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition, duration: 'encounter' } });
    r.endTurn();                                  // → the hero's turn
    return r;
  }

  it('dazed allows exactly one action: attack then no move (RC p.229)', () => {
    // GIVEN
    const r = daze('dazed');
    r.d20(2);
    // WHEN
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    const move = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 4)), mode: 'walk' });
    // THEN
    assert.equal(move.legality.legal, false);
  });

  it('dazed allows exactly one action: move then no attack', () => {
    // GIVEN
    const r = daze('dazed');
    // WHEN
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 4)), mode: 'walk' });
    const attack = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    // THEN
    assert.equal(attack.legality.legal, false);
  });

  it('dazed leaves a zero move and minor budget at the start of the turn', () => {
    // GIVEN
    const r = daze('dazed');
    // THEN
    const hero = r.at('hero');
    assert.equal(hero.actions.standard, 1);
    assert.equal(hero.actions.move, 0);
    assert.equal(hero.actions.minor, 0);
  });

  it('a dazed creature that spends its one action on a minor has nothing left', () => {
    // GIVEN
    const r = daze('dazed');
    r.d20(2);
    // WHEN — the minor jab consumes the downgraded standard
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    const again = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    // THEN
    assert.equal(again.legality.legal, false);
  });

  it('a stunned creature has no actions at all (RC p.232)', () => {
    // GIVEN
    const r = daze('stunned');
    // WHEN
    const attack = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    const move = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 3)), mode: 'walk' });
    // THEN
    assert.equal(attack.legality.legal, false);
    assert.equal(move.legality.legal, false);
    assert.match(attack.legality.reasons.join(' | '), /cannot act|stunned/i);
  });

  it('an unconscious creature has no actions (RC p.232)', () => {
    // GIVEN
    const r = daze('unconscious');
    // WHEN
    const attack = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    // THEN
    assert.equal(attack.legality.legal, false);
    assert.match(attack.legality.reasons.join(' | '), /cannot act|unconscious/i);
  });

  it('a dying creature has no actions', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, powers: [jab()] }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    r.d20(11);
    r.endTurn();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /cannot act|dying|unconscious/i);
  });

  it('charged blocks every further standard, move and minor action (RC p.240)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      // 0.8.331: a hero charges with its melee basic attack card (its first at-will is no longer read as one).
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [jab(), mba(8, '1d8+4')], speed: 5 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    // WHEN
    r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(5, 2)) });
    // THEN
    assert.equal(r.at('hero').actions.charged, true);
    assert.equal(r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] }).legality.legal, false);
    assert.equal(r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(5, 2), cell(5, 3)), mode: 'walk' }).legality.legal, false);
  });

  it('a charged creature may still take free actions', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [mba(8, '1d8+4'), shout()], speed: 5 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(5, 2)) });
    // WHEN
    const res = r.tryDo({ type: 'UsePower', actorId: 'hero', powerId: 'pw-shout' });
    // THEN
    assert.equal(res.legality.legal, true);
  });

  it('a dominated creature takes at most one action and only at-will powers (RC p.230)', () => {
    // GIVEN
    const daily = power({
      id: 'pw-daily', name: 'Skull Cleaver', usage: { kind: 'daily' },
      attack: { vs: 'ac', bonus: 6, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }],
    });
    const atwill = power({
      id: 'pw-atwill', name: 'Slam', usage: { kind: 'atWill' }, basic: 'melee',
      attack: { vs: 'ac', bonus: 6, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, powers: [atwill, daily] }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dominated', duration: 'encounter' }, sourceId: 'hero' });
    // WHEN
    r.d20(4, 4);
    const events = [...r.endTurn(), ...r.endTurn()];
    // THEN
    const used = evs(events, 'PowerUsed').filter(u => u.combatantId === 'orc');
    assert.ok(used.length <= 1, `dominated creature used ${used.length} powers`);
    for (const u of used) assert.equal(u.powerId, 'pw-atwill');
    assert.equal(evs(events, 'PowerUsed').some(u => u.powerId === 'pw-daily'), false);
  });
});
