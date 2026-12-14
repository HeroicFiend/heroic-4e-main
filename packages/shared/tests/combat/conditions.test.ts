/**
 * Rules battery — the condition table: one describe per condition, each
 * asserting every mechanic the semantics contract says the engine
 * enforces, plus condition stacking and removal.
 * Contract: ENGINE-SEMANTICS.md (Conditions) + RC p.229–233.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, has, key, monster, noEv, pathTo, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import { view } from '../../src/combat/index.js';
import type { TriggerDef } from '../../src/combat/index.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

function meleeAtk(id: string, flat = 10, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: 'Test Strike', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat, type: [] } }],
    ...extra,
  });
}

/** Hero first at (2,2), orc adjacent at (3,2). */
function duel(heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, ...heroOver }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcOver }),
  ] }));
  r.start();
  return r;
}

/** Orc first, so a condition applied on the orc's turn shapes the hero's. */
function orcFirst(heroOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, ...heroOver }),
  ] }));
  r.start();
  return r;
}

describe('blinded (RC p.229)', () => {
  it('a blinded attacker takes −5 to attacks', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-bl-atk')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'blinded', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bl-atk', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => t.value === -5), true);
  });

  it('a blinded creature grants combat advantage', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-bl-ca')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'blinded', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bl-ca', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });

  it('a blinded ally cannot flank', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-bl-flank')] }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'condition', condition: 'blinded', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bl-flank', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, false);
  });

  it('a blinded creature takes −10 on Perception checks', () => {
    // GIVEN — Perception +5
    const r = duel({ perception: 5, skills: { Perception: 5 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'blinded', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'SkillCheck', actorId: 'hero', skill: 'Perception', dc: 20 });
    // THEN
    const check = ev(events, 'SkillChecked');
    assert.equal(check.total, 10);
    assert.equal(check.success, false);
  });
});

describe('dazed (RC p.229)', () => {
  it('a dazed creature grants combat advantage', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-dz-ca')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-dz-ca', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });

  it('a dazed creature gets one action of any kind', () => {
    // GIVEN
    const r = orcFirst({ powers: [meleeAtk('pw-dz-one')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    r.endTurn();
    // WHEN
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-dz-one', targetIds: ['orc'] });
    const second = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    // THEN
    assert.equal(second.legality.legal, false);
  });

  it('a dazed creature takes no opportunity attacks', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 5)), mode: 'walk' });
    // THEN
    noEv(events, 'OATaken');
  });
});

describe('deafened (RC p.229)', () => {
  it('a deafened creature takes −10 on Perception checks', () => {
    // GIVEN
    const r = duel({ perception: 5, skills: { Perception: 5 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'deafened', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'SkillCheck', actorId: 'hero', skill: 'Perception', dc: 12 });
    // THEN
    assert.equal(ev(events, 'SkillChecked').total, 10);
  });
});

describe('dominated (RC p.230)', () => {
  it('a dominated creature is dazed and may take only one action', () => {
    // GIVEN
    const r = orcFirst({ powers: [meleeAtk('pw-dom')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dominated', duration: 'encounter' }, sourceId: 'orc' });
    // WHEN
    r.endTurn();
    // THEN
    const hero = r.at('hero');
    assert.equal(hero.actions.standard, 1);
    assert.equal(hero.actions.move, 0);
    assert.equal(hero.actions.minor, 0);
  });

  it('a dominated creature takes no immediate actions', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0,
        triggers: [{
          when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', auto: true, label: 'Ward',
          then: { effects: [{ kind: 'damage', damage: { flat: 3, type: [] }, who: 'triggering' }] },
        }],
      }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dominated', duration: 'encounter' }, sourceId: 'orc' });
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').length, 0);
  });
});

describe('grabbed (RC p.243)', () => {
  it('a grabbed creature cannot take a move action', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.equal(has(r.at('hero'), 'grabbed'), true);
    assert.deepEqual(r.at('orc').status.grabbing, ['hero']);
  });

  it('a grabbed creature may still teleport away', () => {
    // GIVEN
    const r = duel({ speeds: { teleport: 5 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(6, 5)], mode: 'teleport' });
    // THEN
    assert.equal(ev(events, 'Teleported').combatantId, 'hero');
    assert.equal(has(r.at('hero'), 'grabbed'), false);
  });

  it('EscapeGrab with Acrobatics beats the grabber Reflex defence', () => {
    // GIVEN — orc Reflex 13, hero Acrobatics +5
    const r = duel({ skills: { Acrobatics: 5 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'EscapeGrab', actorId: 'hero', skill: 'acrobatics' });
    // THEN
    const escape = ev(events, 'GrabEscaped');
    assert.equal(escape.success, true);
    assert.equal(escape.dc, 13);
    assert.equal(has(r.at('hero'), 'grabbed'), false);
  });

  it('a failed escape leaves the creature grabbed', () => {
    // GIVEN
    const r = duel({ skills: { Acrobatics: 0 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'EscapeGrab', actorId: 'hero', skill: 'acrobatics' });
    // THEN
    assert.equal(ev(events, 'GrabEscaped').success, false);
    assert.equal(has(r.at('hero'), 'grabbed'), true);
  });

  it('a grab ends when the grabber moves away', () => {
    // GIVEN
    const r = orcFirst();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(3, 2), cell(6, 2)), mode: 'walk' });
    // THEN
    assert.equal(has(r.at('hero'), 'grabbed'), false);
    assert.match(ev(events, 'GrabReleased').reason, /grabber|moved|adjacent/i);
  });

  it('a grab ends when the grabber is stunned', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'stunned', duration: 'encounter' } });
    // THEN
    assert.equal(has(r.at('hero'), 'grabbed'), false);
  });
});

describe('helpless (RC p.230)', () => {
  it('a helpless creature grants combat advantage', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-hl')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'helpless', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hl', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });

  it('a helpless creature can be coup de graced (declared, Session E)', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-hl2', 5)] }, { maxHp: 60 });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'helpless', duration: 'encounter' } });
    // WHEN — the attacker declares the coup de grace
    r.d20(11);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hl2', targetIds: ['orc'], options: { coupDeGrace: true } });
    // THEN
    assert.equal(evs(events, 'CoupDeGrace').length, 1);
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
  });

  it('an undeclared swing at a helpless creature is an ordinary hit with combat advantage', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-hl3', 5)] }, { maxHp: 60 });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'helpless', duration: 'encounter' } });
    // WHEN
    r.d20(11);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hl3', targetIds: ['orc'] });
    // THEN — a hit, +2 from helpless, no coup de grace
    const res = ev(events, 'AttackResolved');
    assert.equal(res.outcome, 'hit');
    assert.equal(res.ca, true);
    noEv(events, 'CoupDeGrace');
  });
});

describe('immobilized (RC p.231)', () => {
  it('an immobilized creature cannot move voluntarily', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'immobilized', duration: 'encounter' } });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('an immobilized creature can still be forced to move', () => {
    // GIVEN — the orc is west of the hero, so the push has open floor east
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'immobilized', duration: 'encounter' } });
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 2 }, sourceId: 'orc' });
    // THEN
    assert.equal(ev(events, 'ForcedMoved').squares, 2);
    assert.deepEqual(r.at('hero').pos, { x: 7, y: 5, elev: 0 });
  });

  it('an immobilized creature may teleport', () => {
    // GIVEN
    const r = duel({ speeds: { teleport: 5 } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'immobilized', duration: 'encounter' } });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(6, 5)], mode: 'teleport' });
    // THEN
    assert.equal(res.legality.legal, true);
  });
});

describe('marked (RC p.230)', () => {
  it('a mark costs the marked creature −2 against everyone but the marker', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-mk')] }),
      monster('orcA', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orcB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'orcB' });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mk', targetIds: ['orcA'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => /mark/i.test(t.label) && t.value === -2), true);
  });

  it('a newer mark supersedes the older one and only one mark is kept', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orcA', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('orcB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'orcA' });
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'orcB' });
    // THEN
    assert.equal(ev(events, 'MarkApplied').superseded, 'orcA');
    assert.equal(r.at('hero').marks.markedBy, 'orcB');
    assert.equal(r.at('hero').conditions.filter(c => c.kind === 'marked').length, 1);
  });
});

describe('petrified (RC p.231)', () => {
  it('a petrified creature can take no actions', () => {
    // GIVEN
    const r = orcFirst({ powers: [meleeAtk('pw-pet')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'petrified', duration: 'encounter' } });
    r.endTurn();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-pet', targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('a petrified creature has resist 20 to all damage', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-pet2', 25)] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'petrified', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-pet2', targetIds: ['orc'] });
    // THEN
    const dmg = ev(events, 'DamageApplied');
    assert.equal(dmg.intake.resisted, 20);
    assert.equal(dmg.amount, 5);
  });

  it('a petrified creature cannot be healed', () => {
    // GIVEN
    const r = duel({ maxHp: 31, hp: 10 });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'petrified', duration: 'encounter' } });
    // WHEN
    r.tryDo({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', amount: 10 } });
    // THEN
    assert.equal(r.at('hero').hp, 10);
  });
});

describe('prone (RC p.232)', () => {
  it('a prone creature takes −2 on its attacks', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-pr1')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-pr1', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => /prone/i.test(t.label) && t.value === -2), true);
  });

  it('a prone creature grants combat advantage to adjacent melee', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-pr2')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'knockProne' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-pr2', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });

  it('a prone creature must crawl or stand up', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    // WHEN
    const walk = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' });
    const crawl = r.tryDo({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'crawl' });
    // THEN
    assert.equal(walk.legality.legal, false);
    assert.equal(crawl.legality.legal, true);
  });

  it('standing up ends prone for the cost of a move action', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne' } });
    // WHEN
    const events = r.do({ type: 'StandUp', actorId: 'hero' });
    // THEN
    assert.equal(evs(events, 'StoodUp').length, 1);
    assert.equal(has(r.at('hero'), 'prone'), false);
    assert.equal(r.at('hero').actions.move, 0);
  });
});

describe('restrained (RC p.233)', () => {
  it('a restrained creature takes −2 on its attacks', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-rs1')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'restrained', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-rs1', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => t.value === -2), true);
  });

  it('a restrained creature grants combat advantage', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-rs2')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'restrained', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-rs2', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });

  it('a restrained creature cannot be moved by forced movement', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'restrained', duration: 'encounter' } });
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'hero' });
    // THEN
    noEv(events, 'ForcedMoved');
    assert.deepEqual(r.at('orc').pos, { x: 3, y: 2, elev: 0 });
  });
});

describe('slowed (RC p.232)', () => {
  it('slowed caps the speed at two squares', () => {
    // GIVEN
    const r = duel({ speed: 6 });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } });
    // WHEN
    const res = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'walk' });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('a slowed creature may still shift', () => {
    // GIVEN
    const r = duel({ speed: 6 });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'shift' });
    // THEN
    assert.equal(ev(events, 'Shifted').squares, 1);
  });

  it('a slowed creature may charge within two squares', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(4, 2)) });
    // THEN
    assert.equal(ev(events, 'Charged').targetId, 'orc');
  });
});

describe('stunned (RC p.232)', () => {
  it('a stunned creature grants combat advantage', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-st1')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'stunned', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-st1', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });

  it('a stunned ally cannot flank', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-st2')] }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'condition', condition: 'stunned', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-st2', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, false);
  });
});

describe('unconscious (RC p.233)', () => {
  it('an unconscious creature is prone and helpless', () => {
    // GIVEN
    const r = duel();
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
    // THEN
    assert.equal(has(r.at('orc'), 'prone'), true);
  });

  it('an unconscious creature takes −5 to all defences', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-un')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-un', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').defenseValue, 12);
  });
});

describe('weakened (RC p.233)', () => {
  it('a weakened creature deals half damage with its attacks', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-wk', 9)] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'weakened', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-wk', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').amount, 4);
  });

  it('weakened does not halve the ongoing damage the creature takes', () => {
    // GIVEN
    const r = orcFirst();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'weakened', duration: 'encounter' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'ongoing', amount: 5, type: 'fire' } });
    // WHEN
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'OngoingTicked').amount, 5);
    assert.equal(r.at('hero').hp, 26);
  });
});

describe('removedFromPlay', () => {
  it('a creature removed from play cannot be targeted', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-rfp')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'removeFromPlay', duration: 'encounter' } });
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-rfp', targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.equal(has(r.at('orc'), 'removedFromPlay'), true);
  });

  it('a creature removed from play takes no actions on its turn', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'removeFromPlay', duration: 'encounter' } });
    r.endTurn();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(res.legality.legal, false);
  });
});

describe('invisible and hidden (RC p.220)', () => {
  it('attacking reveals a hidden creature', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-hid')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'hidden', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hid', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'Revealed').combatantId, 'hero');
    assert.equal(has(r.at('hero'), 'hidden'), false);
  });

  it('a hidden attacker has combat advantage', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-hid2')] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'hidden', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hid2', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });
});

describe('insubstantial and swarm (RC p.231, MM p.6)', () => {
  it('an insubstantial creature takes half damage', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-ins2', 11)] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'insubstantial', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ins2', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('a heroic-tier swarm resists 5 damage from a melee attack', () => {
    // GIVEN
    const r = duel({ powers: [meleeAtk('pw-sw1', 10)] }, { passives: { traits: ['swarm'] } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sw1', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').intake.resisted, 5);
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('a heroic-tier swarm is vulnerable 5 to a close attack', () => {
    // GIVEN
    const blast = power({
      id: 'pw-sw2', name: 'Sweeping Blast', keywords: ['implement'],
      area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 20, kind: 'close', implement: true },
      hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }],
    });
    const r = duel({ powers: [blast] }, { passives: { traits: ['swarm'] } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sw2', origin: cell(3, 1) });
    // THEN
    assert.equal(ev(events, 'DamageApplied').intake.vulnerable, 5);
    assert.equal(ev(events, 'DamageApplied').amount, 15);
  });
});

describe('flying and falling (RC p.208)', () => {
  it('a flying creature pushed across a pit does not fall into it (RC p.208)', () => {
    // GIVEN — a four-square drop at (6,2); the hero is airborne
    const r = runner(encounter({
      battlefield: arena(12, 12, { fallDepth: { [key(6, 2)]: 4 } }),
      combatants: [
        pc('hero', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'flying', duration: 'encounter' } });
    // WHEN — pushed three squares away from the orc, across the pit cell
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    noEv(events, 'Fell');
    assert.deepEqual(r.at('hero').pos, { x: 6, y: 2, elev: 0 });
    assert.equal(has(r.at('hero'), 'flying'), true);
  });

  it('a creature pushed down off a ledge falls 1d10 per two squares and lands prone', () => {
    // GIVEN — a four-square-high ledge at (3,2) with open floor beyond it
    const r = runner(encounter({
      battlefield: arena(12, 12, { elevation: { [key(3, 2)]: 4 } }),
      combatants: [
        pc('hero', { pos: { x: 3, y: 2, elev: 4 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 2, y: 2, elev: 4 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.die(10, 6, 3);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'forcedMove', move: 'push', squares: 3 }, sourceId: 'orc' });
    // THEN
    const fell = ev(events, 'Fell');
    assert.equal(fell.squares, 4);
    assert.equal(fell.damage, 9);
    assert.equal(r.at('hero').pos.elev, 0);
    assert.equal(has(r.at('hero'), 'prone'), true);
  });
});

describe('Condition stacking and removal (semantics: Stacking)', () => {
  it('save-ends and fixed-duration effects are tracked separately (RC 227)', () => {
    // GIVEN — dazed until the end of the hero's next turn
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' } } });
    // WHEN — now dazed (save ends), an unpredictable duration
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    // THEN
    const dazed = r.at('orc').conditions.filter(c => c.kind === 'dazed');
    assert.equal(dazed.length, 2);
    assert.deepEqual(dazed.map(c=>c.duration.kind),['untilEndOfOwnerNextTurn','saveEnds']);
    assert.equal(ev(events,'ConditionApplied').superseded,null);
  });

  it('a fixed duration added after a save-ends effect remains separate', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: { kind: 'untilEndOfThisTurn' } } });
    // THEN
    const dazed = r.at('orc').conditions.filter(c => c.kind === 'dazed');
    assert.equal(dazed.length, 2);
    assert.equal(dazed[0].duration.kind, 'saveEnds');
  });

  it('RemoveCondition takes a condition off by its effect id', () => {
    // GIVEN
    const r = duel();
    const applied = ev(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } }), 'ConditionApplied');
    // WHEN
    const events = r.do({ type: 'RemoveCondition', actorId: 'host', targetId: 'orc', effectId: applied.effectId });
    // THEN
    const ended = ev(events, 'ConditionEnded');
    assert.equal(ended.effectId, applied.effectId);
    assert.equal(ended.reason, 'removed');
    assert.equal(has(r.at('orc'), 'slowed'), false);
  });
});

// ── Update 1, S6: restrictions, labelled effects, stances as conditions, the new clocks ───────────────────

/** A stance card that puts one named stance on its user. */
function s6StanceCard(id: string, name: string, label: string): PowerDef {
  return power({
    id, name, kind: 'utility', action: 'minor', usage: { kind: 'daily' }, keywords: ['martial', 'stance'],
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'stance', label, modifiers: [], form: 'stance' }],
  });
}

describe('S6 — restrictions, labelled effects, stances as conditions, the new clocks', () => {
  it('"cannot take standard actions": the standard budget starts empty and the attack is refused in those words', () => {
    // GIVEN — the orc acts first, so the restriction is on before the hero's turn begins.
    const r = orcFirst({ powers: [meleeAtk('pw-s6-std')] });
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'restrict', forbids: ['standardActions'], text: "can't take standard actions", duration: 'encounter', who: 'target' }, label: 'Binding Chant' });
    // WHEN the hero's turn begins.
    r.endTurn();
    // THEN
    assert.equal(r.turn(), 'hero');
    assert.equal(r.at('hero').actions.standard, 0, 'no standard action this turn');
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-s6-std', targetIds: ['orc'] });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /cannot take standard actions/i.test(x)), leg.reasons.join(' | '));
  });

  it('"cannot take immediate actions": an interrupt the creature holds stops firing', () => {
    // GIVEN a granted immediate interrupt — when an enemy hits the hero, that enemy falls prone.
    const r = duel({ powers: [meleeAtk('pw-s6-imm')], maxHp: 120 });
    const retort: TriggerDef = { when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', interruptEffect: 'none', label: 'Retort', then: { effects: [{ kind: 'knockProne', who: 'target' }] } };
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grantTrigger', duration: 'encounter', who: 'self', trigger: retort } });
    r.endTurn();
    r.d20(19);
    const first = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    assert.ok(evs(first, 'TriggerFired').some(t => t.label === 'Retort'), 'nothing forbids it yet');
    // WHEN the restriction lands.
    r.do({ type: 'StandUp', actorId: 'orc' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'restrict', forbids: ['immediateActions'], duration: 'encounter', who: 'self' } });
    r.endTurn();
    r.untilTurn('orc');
    r.d20(19);
    const again = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(evs(again, 'TriggerFired').some(t => t.label === 'Retort'), false, 'no immediate action while restricted');
  });

  it('"cannot fly": a fly move is refused, a walk is not', () => {
    // GIVEN a hero with a fly speed.
    const r = duel({ speed: 6 });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'moveMode', mode: 'fly', value: 6, duration: 'encounter', who: 'self' } });
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'fly' }).legal, true, 'it can fly to start with');
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'restrict', forbids: ['fly'], duration: 'encounter', who: 'self' } });
    // THEN
    const flight = r.check({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'fly' });
    assert.equal(flight.legal, false);
    assert.ok(flight.reasons.some(x => /cannot fly/i.test(x)), flight.reasons.join(' | '));
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(2, 3)], mode: 'walk' }).legal, true, 'a walk is untouched');
  });

  it('"cannot spend action points": SpendActionPoint is refused in those words', () => {
    // GIVEN
    const r = duel();
    assert.equal(r.check({ type: 'SpendActionPoint', actorId: 'hero' }).legal, true);
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'restrict', forbids: ['actionPoints'], duration: 'encounter', who: 'self' } });
    // THEN
    const leg = r.check({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /cannot spend action points/i.test(x)), leg.reasons.join(' | '));
  });

  it('"cannot use daily powers": the daily is refused, the encounter power is not', () => {
    // GIVEN
    const r = duel({ powers: [
      meleeAtk('pw-s6-daily', 10, { usage: { kind: 'daily' } }),
      meleeAtk('pw-s6-enc', 10, { usage: { kind: 'encounter' } }),
    ] });
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'restrict', forbids: ['dailyPowers'], duration: 'encounter', who: 'self' } });
    // THEN
    const daily = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-s6-daily', targetIds: ['orc'] });
    assert.equal(daily.legal, false);
    assert.ok(daily.reasons.some(x => /cannot use daily powers/i.test(x)), daily.reasons.join(' | '));
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-s6-enc', targetIds: ['orc'] }).legal, true, 'the encounter power is untouched');
  });

  it('"you cannot be marked or slowed": the slow lands nothing and the log says so; a daze still lands', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'restrict', forbids: ['beMarked'], immuneTo: ['slowed'], duration: 'eont', who: 'self' } });
    // WHEN
    const slow = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'encounter' } });
    // THEN
    assert.equal(has(r.at('hero'), 'slowed'), false);
    assert.ok(evs(slow, 'Note').some(n => /cannot be slowed/i.test(n.text)), 'the log carries the refusal');
    // AND a condition the sentence does not name still lands.
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    assert.equal(has(r.at('hero'), 'dazed'), true);
  });

  it('"cannot charge": the Charge command is refused', () => {
    // GIVEN
    const r = duel({ speed: 6 }, { pos: { x: 5, y: 2, elev: 0 } });
    assert.equal(r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(4, 2)) }).legal, true);
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'restrict', forbids: ['charge'], duration: 'encounter', who: 'self' } });
    // THEN
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: pathTo(cell(2, 2), cell(4, 2)) });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /cannot charge/i.test(x)), leg.reasons.join(' | '));
  });

  it('"cannot mark": the marker\'s own mark lands nowhere', () => {
    // GIVEN the restriction on the MARKER, not on its quarry.
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'restrict', forbids: ['mark'], duration: 'encounter', who: 'self' } });
    // WHEN
    const marked = r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'mark', duration: 'eont', who: 'target' } });
    // THEN
    const refused = ev(marked, 'RestrictionRefused');
    assert.equal(refused.what, 'mark');
    assert.equal(refused.combatantId, 'hero');
    assert.equal(r.at('orc').marks.markedBy, null);
  });

  it('two restrictions from two sources coexist, and each ends on its own clock', () => {
    // GIVEN the orc's "cannot stand up until the end of my next turn" and a standing "cannot charge".
    const r = orcFirst();
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'restrict', forbids: ['standUp'], duration: 'eont', who: 'target' }, label: 'Pinning Grasp' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'restrict', forbids: ['charge'], duration: 'encounter', who: 'target' }, sourceId: 'orc', label: 'Leaden Boots' });
    assert.equal(r.at('hero').conditions.filter(x => x.kind === 'restricted').length, 2, 'restrictions are multi-instance');
    // WHEN the first clock runs out (the end of the orc's next turn).
    r.endTurn();
    r.untilTurn('orc');
    r.endTurn();
    // THEN
    const left = r.at('hero').conditions.filter(x => x.kind === 'restricted');
    assert.equal(left.length, 1);
    assert.deepEqual(left[0].data?.forbids, ['charge'], 'the encounter-long one stayed');
  });

  it('the view shows a restriction and a labelled effect to both sides; the stance\'s "end it" control is the owner\'s alone', () => {
    // GIVEN
    const r = duel({ powers: [s6StanceCard('pw-s6-stance', 'Wolf Stance', 'wolf stance')] });
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'restrict', forbids: ['standUp'], duration: 'encounter', who: 'target' }, label: 'Pinning Grasp' });
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'affectedBy', label: 'shade venom', duration: 'saveEnds', who: 'target' } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-s6-stance' });
    // WHEN
    const mine = view(r.state, 'party').combatants.find(c => c.id === 'hero')!;
    const theirs = view(r.state, 'enemy').combatants.find(c => c.id === 'hero')!;
    // THEN both sides read the printed words.
    for (const [side, v] of [['party', mine], ['enemy', theirs]] as const) {
      assert.ok(v.conditions.some(c => c.label === 'Pinning Grasp: cannot stand up'), `${side}: ${v.conditions.map(c => c.label).join(' | ')}`);
      assert.ok(v.conditions.some(c => c.label === 'Affected by shade venom'), `${side}: ${v.conditions.map(c => c.label).join(' | ')}`);
    }
    // AND the stance chip, with its control, is the owner's own.
    assert.equal(mine.conditions.find(c => c.kind === 'stance')?.canEnd, 'free');
    assert.equal(theirs.conditions.some(c => c.kind === 'stance'), false, 'the enemy sees no stance chip');
  });

  it('"saving throws made to end the effect take a −2 penalty": the roll is 2 lower', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' } });
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'saveModifier', value: -2, who: 'target' } });
    // WHEN the orc's turn ends.
    r.endTurn();
    r.d20(12);
    const end = r.endTurn();
    // THEN
    const roll = evs(end, 'RollMade').find(x => x.kind === 'save')!;
    assert.equal(roll.natural, 12);
    assert.ok(roll.breakdown.some(b => b.value === -2), JSON.stringify(roll.breakdown));
    assert.equal(ev(end, 'SaveRolled').total, 10, 'natural 12, two lower');
  });

  it('"a −2 penalty to its next saving throw against this effect" is spent by that one roll', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' } });
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'saveModifier', value: -2, once: true, who: 'target' } });
    // WHEN
    r.endTurn();
    r.d20(8, 8);
    const first = r.endTurn();
    // THEN
    assert.equal(ev(first, 'SaveRolled').total, 6, 'natural 8, two lower');
    assert.equal(ev(first, 'SaveRolled').success, false);
    r.untilTurn('orc');
    const second = r.endTurn();
    assert.equal(ev(second, 'SaveRolled').natural, 8);
    assert.equal(ev(second, 'SaveRolled').total, 8, 'the penalty was spent by the first roll');
  });

  it('"the target can end one effect on it that a save can end": the newest goes, the older stays', () => {
    // GIVEN two save-ends effects, oldest first.
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'condition', condition: 'weakened', duration: 'saveEnds', who: 'target' } });
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' } });
    // WHEN
    const gone = r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'endEffects', which: 'oneSaveEnds', who: 'target' } });
    // THEN
    assert.ok(evs(gone, 'ConditionEnded').some(e => e.kind === 'dazed' && e.reason === 'effect'));
    assert.equal(has(r.at('orc'), 'dazed'), false);
    assert.equal(has(r.at('orc'), 'weakened'), true, 'only one effect ended');
  });

  it('"until you are bloodied": the rider ends the moment the creature drops to bloodied', () => {
    // GIVEN
    const r = duel({}, { maxHp: 40 });
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'condition', condition: 'invisible', duration: { kind: 'while', state: 'notBloodied', who: 'subject', also: 'encounter' }, who: 'target' } });
    assert.equal(has(r.at('orc'), 'invisible'), true, 'the orc is whole');
    // WHEN the damage takes it past half.
    const hurt = r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 25, type: [] }, who: 'target' } });
    // THEN
    assert.equal(r.at('orc').hp <= r.at('orc').bloodiedValue, true);
    assert.ok(evs(hurt, 'ConditionEnded').some(e => e.kind === 'invisible' && e.reason === 'stateEnded'));
    assert.equal(has(r.at('orc'), 'invisible'), false);
  });

  it('a rider timed "while affected by your shade venom" ends when the labelled effect does', () => {
    // GIVEN
    const r = duel();
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'affectedBy', label: 'shade venom', duration: 'saveEnds', who: 'target' } });
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'condition', condition: 'weakened', duration: { kind: 'while', state: 'affectedBy', who: 'subject', label: 'shade venom' }, who: 'target' } });
    assert.equal(has(r.at('orc'), 'weakened'), true, 'the venom is on, so the rider holds');
    // WHEN the labelled effect ends.
    const gone = r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'endEffects', which: 'oneSaveEnds', who: 'target' } });
    // THEN
    assert.ok(evs(gone, 'ConditionEnded').some(e => e.kind === 'custom' && e.reason === 'effect'));
    assert.ok(evs(gone, 'ConditionEnded').some(e => e.kind === 'weakened' && e.reason === 'stateEnded'));
    assert.equal(has(r.at('orc'), 'weakened'), false);
  });
});
