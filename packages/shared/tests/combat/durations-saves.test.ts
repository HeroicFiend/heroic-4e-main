/**
 * Rules battery — every Duration kind and the saving-throw machinery,
 * plus the two rests that reset encounter- and day-scoped resources.
 * Contract: ENGINE-SEMANTICS.md (Turn processing, Usage/rests) + RC
 * p.227 saving throws, p.263 rests.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, has, monster, noEv, pathTo, pc, power, runner,
  type Runner,
} from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** Hero first at (2,2), orc adjacent at (3,2). */
function duel(heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, ...heroOver }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcOver }),
  ] }));
  r.start();
  return r;
}

describe('Duration kinds (semantics: Durations)', () => {
  it('untilEndOfThisTurn ends with the current turn', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: { kind: 'untilEndOfThisTurn' } } });
    assert.equal(has(r.at('orc'), 'slowed'), true);
    // WHEN
    r.endTurn();
    // THEN
    assert.equal(has(r.at('orc'), 'slowed'), false);
  });

  it('untilStartOfOwnerNextTurn survives the owner turn and ends at its next start', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: { kind: 'untilStartOfOwnerNextTurn', ownerId: 'hero' } } });
    // WHEN
    r.endTurn();
    assert.equal(has(r.at('orc'), 'slowed'), true);
    r.untilTurn('hero');
    // THEN
    assert.equal(has(r.at('orc'), 'slowed'), false);
  });

  it('untilEndOfTargetNextTurn ends at the end of the target next turn', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: { kind: 'untilEndOfTargetNextTurn', targetId: 'orc' } } });
    // WHEN
    r.endTurn();                                    // the orc's turn starts
    assert.equal(has(r.at('orc'), 'dazed'), true);
    r.endTurn();                                    // the orc's turn ends
    // THEN
    assert.equal(has(r.at('orc'), 'dazed'), false);
  });

  it('untilEndOfEncounter survives a full round', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } });
    // WHEN
    r.endTurn(); r.endTurn();
    // THEN
    assert.equal(r.state.round, 2);
    assert.equal(has(r.at('orc'), 'slowed'), true);
  });

  it('a rounds(2) duration expires after two rounds', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: { kind: 'rounds', remaining: 2 } } });
    // WHEN — round 2
    r.endTurn(); r.endTurn();
    assert.equal(has(r.at('orc'), 'slowed'), true);
    // WHEN — round 3
    r.endTurn(); r.endTurn();
    // THEN
    assert.equal(r.state.round, 3);
    assert.equal(has(r.at('orc'), 'slowed'), false);
  });

  it('a whileAdjacent duration ends when the pair separates', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'grantingAdvantage', duration: { kind: 'whileAdjacent', toId: 'orc' } } });
    assert.equal(has(r.at('hero'), 'grantingAdvantage'), true);
    // WHEN — the hero walks out of the orc's reach
    r.d20(3);
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    assert.equal(has(r.at('hero'), 'grantingAdvantage'), false);
  });

  it('a whileGrabbed duration ends when the grab ends', () => {
    // GIVEN
    const r = duel({ skills: { Acrobatics: 10 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: { kind: 'whileGrabbed', byId: 'orc' } } });
    // WHEN
    r.d20(15);
    r.do({ type: 'EscapeGrab', actorId: 'hero', skill: 'acrobatics' });
    // THEN
    assert.equal(has(r.at('hero'), 'grabbed'), false);
    assert.equal(has(r.at('hero'), 'slowed'), false);
  });

  it('a permanent duration survives several rounds', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'blinded', duration: { kind: 'permanent' } } });
    // WHEN
    r.endTurn(); r.endTurn(); r.endTurn(); r.endTurn();
    // THEN
    assert.equal(has(r.at('orc'), 'blinded'), true);
  });

  it('entering a new stance replaces the old one', () => {
    // GIVEN
    const stanceA = power({
      id: 'pw-stance-a', name: 'Rain of Blows', action: 'minor', usage: { kind: 'atWill' },
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'stance', label: 'Rain of Blows', modifiers: [{ source: 'Rain of Blows', applies: 'attack', type: 'untyped', value: 1, predicate: { kind: 'always' } }] }],
    });
    const stanceB = power({
      id: 'pw-stance-b', name: 'Crane Stance', action: 'minor', usage: { kind: 'atWill' },
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'stance', label: 'Crane Stance', modifiers: [{ source: 'Crane Stance', applies: 'defense', type: 'untyped', value: 1, predicate: { kind: 'always' } }] }],
    });
    const r = duel({ powers: [stanceA, stanceB] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stance-a' });
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stance-b' });
    // THEN
    const entered = ev(events, 'StanceEntered');
    assert.equal(entered.label, 'Crane Stance');
    assert.equal(entered.replaced, 'Rain of Blows');
    assert.equal(r.at('hero').conditions.filter(c => c.kind === 'stance').length, 1);
  });
});

describe('Saving throws (RC p.227)', () => {
  it('a saving throw succeeds on a natural 10 with no bonus', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.endTurn();
    // WHEN
    r.d20(10);
    const events = r.endTurn();
    // THEN
    const save = ev(events, 'SaveRolled');
    assert.equal(save.natural, 10);
    assert.equal(save.total, 10);
    assert.equal(save.success, true);
    assert.equal(has(r.at('orc'), 'dazed'), false);
  });

  it('a saving throw fails on a natural 9 with no bonus', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.endTurn();
    // WHEN
    r.d20(9);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'SaveRolled').success, false);
    assert.equal(has(r.at('orc'), 'dazed'), true);
  });

  it('an elite monster saves at +2, so a natural 8 succeeds', () => {
    // GIVEN
    const r = duel({}, { groupRole: 'elite' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.endTurn();
    // WHEN
    r.d20(8);
    const events = r.endTurn();
    // THEN
    const save = ev(events, 'SaveRolled');
    assert.equal(save.total, 10);
    assert.equal(save.success, true);
  });

  it('a standard monster fails the same natural 8', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.endTurn();
    // WHEN
    r.d20(8);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'SaveRolled').success, false);
  });

  it('a solo monster saves at +5', () => {
    // GIVEN
    const r = duel({}, { groupRole: 'solo' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.endTurn();
    // WHEN
    r.d20(5);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'SaveRolled').total, 10);
    assert.equal(ev(events, 'SaveRolled').success, true);
  });

  it('a passive save bonus adds to every saving throw', () => {
    // CONTRACT GAP: Passives.saveBonuses carries an optional `vs` filter
    // ("+5 vs charm"), but no field on Effect/ConditionInstance names the
    // effect keyword a save is against, so only the unfiltered form is
    // testable here.
    // GIVEN
    const r = duel({}, { passives: { saveBonuses: [{ value: 5 }] } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.endTurn();
    // WHEN
    r.d20(5);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'SaveRolled').total, 10);
    assert.equal(ev(events, 'SaveRolled').success, true);
  });

  it('saves are rolled at the end of the affected creature turn in application order', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: 'saveEnds' } });
    r.endTurn();                                    // the orc's turn starts
    // WHEN
    r.d20(3, 3);
    const events = r.endTurn();
    // THEN
    assert.deepEqual(evs(events, 'SaveRolled').map(s => s.kind), ['dazed', 'slowed']);
  });

  it('no save is rolled at the end of somebody else turn', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    // WHEN — the hero's turn ends, not the orc's
    const events = r.endTurn();
    // THEN
    noEv(events, 'SaveRolled');
    assert.equal(has(r.at('orc'), 'dazed'), true);
  });
});

describe('Short rest (RC p.263)', () => {
  /** An ended encounter, so rests are legal. */
  function rested(heroOver: Parameters<typeof pc>[1] = {}): Runner {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, ...heroOver }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  }

  it('a short rest restores expended encounter powers', () => {
    // GIVEN
    const enc = power({
      id: 'pw-encpower', name: 'Sure Strike', usage: { kind: 'encounter' },
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    });
    const r = rested({ powers: [enc], expendedPowerIds: ['pw-encpower'] });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').powers[0].expended, false);
  });

  it('a short rest clears temporary hit points and death failures', () => {
    // GIVEN
    const r = rested({ deathFailures: 2 });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', tempHp: 5 } });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    const hero = r.at('hero');
    assert.equal(hero.tempHp, 0);
    assert.equal(hero.status.deathFailures, 0);
  });

  it('a short rest makes Second Wind available again', () => {
    // GIVEN
    const r = rested({ maxHp: 31, hp: 15 });
    r.do({ type: 'SecondWind', actorId: 'hero' });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').history.secondWindUsed, false);
  });

  it('a short rest does not give a spent action point back (RC p.263)', () => {
    // GIVEN — action points return on an extended rest, never on a short one
    const r = rested({ actionPoints: 1 });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').actions.actionPoints, 0);
    // and the extended rest does restore it
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    assert.equal(r.at('hero').actions.actionPoints, 1);
    assert.equal(r.at('hero').actions.apUsedThisEncounter, false);
  });

  it('a short rest does not restore daily powers', () => {
    // GIVEN
    const daily = power({
      id: 'pw-daily1', name: 'Villain Ender', usage: { kind: 'daily' },
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 20, type: [] } }],
    });
    const r = rested({ powers: [daily], expendedPowerIds: ['pw-daily1'] });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').powers[0].expended, true);
  });

  it('a short rest is illegal during combat', () => {
    // GIVEN
    const r = rested();
    // WHEN
    const res = r.tryDo({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /combat|phase|rest/i);
  });
});

describe('Extended rest (RC p.263)', () => {
  it('an extended rest restores hit points, surges and daily powers', () => {
    // GIVEN
    const daily = power({
      id: 'pw-daily2', name: 'Villain Ender', usage: { kind: 'daily' },
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 20, type: [] } }],
    });
    // CONTRACT GAP: Combatant has no `maxSurges`, so an extended rest cannot
    // refill a partly spent surge pool from the state alone. The battery
    // only asserts that the rest does not consume surges.
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 31, hp: 4, surges: 11, powers: [daily], expendedPowerIds: ['pw-daily2'] }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    const events = r.do({ type: 'ExtendedRest', actorId: 'host' });
    // THEN
    assert.equal(ev(events, 'Rested').kind, 'extended');
    const hero = r.at('hero');
    assert.equal(hero.hp, 31);
    assert.ok(hero.surges >= 11);
    assert.equal(hero.powers[0].expended, false);
  });

  it('an extended rest resets action points to one (RC p.259)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, actionPoints: 3 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').actions.actionPoints, 1);
  });

  it('an extended rest restores item daily uses', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, itemDailiesUsed: 1 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').usage.itemDailiesUsed, 0);
  });
});
