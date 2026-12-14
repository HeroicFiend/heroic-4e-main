/**
 * Rules battery — dropping to 0 hit points: dying, death saves, negative
 * bloodied, stabilising, knock-outs, coup de grace and the encounter-end
 * conditions that follow from a side going down.
 * Contract: ENGINE-SEMANTICS.md (Damage intake, HP, death) + RC p.255.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  encounter, ev, evs, has, monster, noEv, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

function meleeAtk(id: string, flat: number, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: 'Test Strike', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat, type: [] } }],
    ...extra,
  });
}

/** The orc acts first, so a hero dropped on the orc's turn reaches its own
 *  turn on the very next turn; its death save is at that turn's end. */
function orcFirst(heroOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, ...heroOver }),
  ] }));
  r.start();
  return r;
}

describe('Dropping to 0 hit points (RC p.255)', () => {
  it('a hero at 0 hit points starts dying and falls unconscious and prone', () => {
    // GIVEN
    const r = orcFirst();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 31, type: [] } } });
    // THEN
    assert.equal(ev(events, 'Dying').combatantId, 'hero');
    const hero = r.at('hero');
    assert.equal(hero.hp, 0);
    assert.equal(hero.status.dying, true);
    assert.equal(has(hero, 'dying'), true);
    assert.equal(has(hero, 'unconscious'), true);
    assert.equal(has(hero, 'prone'), true);
  });

  it('a dying hero grants combat advantage and takes −5 to its defences', () => {
    // GIVEN
    const r = orcFirst();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 31, type: [] } } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.ca, true);
    assert.equal(res.defenseTerms.some(t => t.value === -5), true);
    assert.equal(res.defenseValue, 13);
  });

  it('hit points at or below the negative bloodied value kill outright (RC p.255)', () => {
    // GIVEN — hero 31 HP, bloodied value 15
    const r = orcFirst();
    // WHEN — 47 damage takes the hero to −16
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 47, type: [] } } });
    // THEN
    assert.equal(ev(events, 'Died').reason, 'negativeBloodied');
    assert.equal(r.at('hero').status.dead, true);
  });

  it('healing a dying hero counts up from zero, not from negative hit points', () => {
    // GIVEN
    const r = orcFirst();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: -5 });
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', amount: 7, allowUnconscious: true } });
    // THEN
    assert.equal(ev(events, 'Healed').hpAfter, 7);
    assert.equal(r.at('hero').hp, 7);
    assert.equal(r.at('hero').status.dying, false);
    assert.equal(has(r.at('hero'), 'unconscious'), false);
  });
});

describe('Death saving throws (RC p.256)', () => {
  it('a dying hero rolls a death save at the end of its turn', () => {
    // GIVEN
    const r = orcFirst();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    // WHEN
    r.d20(5);
    noEv(r.endTurn(), 'DeathSave'); // starting the hero turn is not a death save
    const events = r.endTurn();
    // THEN
    assert.equal(evs(events, 'RollMade').some(x => x.kind === 'death'), true);
    const save = ev(events, 'DeathSave');
    assert.equal(save.natural, 5);
    assert.equal(save.result, 'fail');
    assert.equal(save.failures, 1);
    assert.equal(r.at('hero').status.deathFailures, 1);
  });

  it('a roll of 10 to 19 does nothing', () => {
    // GIVEN
    const r = orcFirst();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    // WHEN
    r.d20(12);
    noEv(r.endTurn(), 'DeathSave'); // starting the hero turn is not a death save
    const events = r.endTurn();
    // THEN
    const save = ev(events, 'DeathSave');
    assert.equal(save.result, 'nothing');
    assert.equal(save.failures, 0);
    assert.equal(r.at('hero').status.dying, true);
  });

  it('three failed death saves kill the hero', () => {
    // GIVEN
    const r = orcFirst();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    // WHEN
    r.d20(5); r.endTurn(); r.endTurn();     // failure 1, back to the orc
    r.d20(5); r.endTurn(); r.endTurn();     // failure 2
    r.d20(5);
    noEv(r.endTurn(), 'DeathSave'); // starting the hero turn is not a death save
    const events = r.endTurn();             // failure 3
    // THEN
    assert.equal(ev(events, 'DeathSave').failures, 3);
    assert.equal(ev(events, 'Died').reason, 'deathSaves');
    assert.equal(r.at('hero').status.dead, true);
  });

  it('a natural 20 spends a surge and brings the hero back at its surge value', () => {
    // GIVEN — surge value 7, 11 surges
    const r = orcFirst();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    // WHEN
    r.d20(20);
    noEv(r.endTurn(), 'DeathSave'); // starting the hero turn is not a death save
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'DeathSave').result, 'surge');
    const hero = r.at('hero');
    assert.equal(hero.hp, 7);
    assert.equal(hero.surges, 10);
    assert.equal(hero.status.dying, false);
    assert.equal(has(hero, 'unconscious'), false);
    assert.equal(has(hero, 'prone'), true, 'the hero is up but still prone');
  });

  it('a natural 20 does nothing without a healing surge', () => {
    // GIVEN
    const r = orcFirst({ surges: 0 });
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    // WHEN
    r.d20(20);
    noEv(r.endTurn(), 'DeathSave'); // starting the hero turn is not a death save
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'DeathSave').result, 'nothing');
    assert.equal(r.at('hero').hp, 0);
    assert.equal(r.at('hero').status.dying, true);
  });
});

describe('Stabilising and Second Wind', () => {
  it('a Heal check of 15 or better stabilises a dying ally (RC p.256)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('medic', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, skills: { Heal: 5 } }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Stabilize', actorId: 'medic', targetId: 'hero' });
    // THEN
    assert.equal(ev(events, 'Stabilized').combatantId, 'hero');
    assert.equal(r.at('hero').status.stable, true);
  });

  it('a stable hero rolls no death save on its turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('medic', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, skills: { Heal: 5 } }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    r.d20(15);
    r.do({ type: 'Stabilize', actorId: 'medic', targetId: 'hero' });
    // WHEN
    const events = r.endTurn();
    // THEN
    noEv(events, 'DeathSave');
    assert.equal(r.at('hero').status.stable, true);
  });

  it('damage clears the stable flag', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('medic', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, skills: { Heal: 5 } }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    r.d20(15);
    r.do({ type: 'Stabilize', actorId: 'medic', targetId: 'hero' });
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 3, type: [] } } });
    // THEN
    assert.equal(r.at('hero').status.stable, false);
  });

  it('Second Wind is illegal while dying (RC p.246)', () => {
    // GIVEN
    const r = orcFirst();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    r.d20(12);
    r.endTurn();
    // WHEN
    const res = r.tryDo({ type: 'SecondWind', actorId: 'hero' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /dying|cannot act|unconscious/i);
  });

  it('a heal that allows unconscious targets revives a dying ally', () => {
    // GIVEN
    const wordOfLife = power({
      id: 'pw-word', name: 'Healing Word', action: 'minor', usage: { kind: 'encounter', uses: 2 },
      area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' },
      effect: [{ kind: 'heal', surge: true, dice: '1d6', who: 'target', allowUnconscious: true }],
      oncePerRound: true,
    });
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, powers: [wordOfLife] }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    // WHEN
    r.die(6, 4);
    const events = r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-word', targetIds: ['hero'] });
    // THEN — surge value 7 plus a 4
    assert.equal(ev(events, 'Healed').hpAfter, 11);
    assert.equal(r.at('hero').status.dying, false);
  });
});

describe('Monsters dropping (RC p.255)', () => {
  it('a monster at 0 hit points dies outright in a delve', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-slay', 40)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('goblin', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-slay', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'Died').reason, 'damage');
    noEv(events, 'DecisionOpened');
  });

  it('a dead monster never gets a turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-slay2', 40)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('goblin', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-slay2', targetIds: ['orc'] });
    // WHEN
    r.endTurn();
    // THEN
    assert.equal(r.turn(), 'goblin');
  });

  it('the ask knock-out policy opens a decision when melee drops a monster', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-ko', 40)] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { knockOutPolicy: 'ask' },
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ko', targetIds: ['orc'] });
    // THEN
    const opened = ev(events, 'DecisionOpened');
    assert.equal(opened.decision.kind, 'knockOut');
    assert.equal(r.at('orc').status.dead, false);
  });

  it('choosing unconscious leaves the monster alive at 0 hit points', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-ko2', 40)] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { knockOutPolicy: 'ask' },
    }));
    r.start();
    r.d20(15);
    const opened = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ko2', targetIds: ['orc'] }), 'DecisionOpened');
    // WHEN
    const events = r.do({ type: 'KnockOut', actorId: 'hero', decisionId: opened.decision.id, choice: 'unconscious' });
    // THEN
    assert.equal(ev(events, 'KnockedOut').combatantId, 'orc');
    const orc = r.at('orc');
    assert.equal(orc.status.dead, false);
    assert.equal(orc.hp, 0);
    assert.equal(has(orc, 'unconscious'), true);
  });

  it('choosing kill finishes the monster off', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-ko3', 40)] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
        monster('goblin', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { knockOutPolicy: 'ask' },
    }));
    r.start();
    r.d20(15);
    const opened = ev(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ko3', targetIds: ['orc'] }), 'DecisionOpened');
    // WHEN
    const events = r.do({ type: 'KnockOut', actorId: 'hero', decisionId: opened.decision.id, choice: 'kill' });
    // THEN
    assert.equal(ev(events, 'Died').reason, 'killedInstead');
    assert.equal(r.at('orc').status.dead, true);
  });
});

describe('Coup de grace (RC p.240)', () => {
  it('a declared coup de grace on a helpless target automatically crits', () => {
    // GIVEN — 1[W] + Str with a longsword against a helpless orc
    const cdg = power({
      id: 'pw-cdg', name: 'Execution', keywords: ['weapon'],
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [cdg] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'helpless', duration: 'encounter' } });
    // WHEN
    r.d20(11);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cdg', targetIds: ['orc'], options: { coupDeGrace: true } });
    // THEN
    assert.equal(ev(events, 'CoupDeGrace').targetId, 'orc');
    assert.equal(ev(events, 'AttackResolved').outcome, 'crit');
    assert.equal(ev(events, 'DamageApplied').amount, 12);
  });

  it('a coup de grace that deals the bloodied value kills outright', () => {
    // GIVEN — orc 30 HP, bloodied value 15; 20 damage
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-cdg2', 20)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'helpless', duration: 'encounter' } });
    // WHEN
    r.d20(11);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cdg2', targetIds: ['orc'], options: { coupDeGrace: true } });
    // THEN
    assert.equal(ev(events, 'Died').reason, 'coupDeGrace');
    assert.equal(r.at('orc').status.dead, true);
  });

  it('a coup de grace cannot be declared against a creature that is not helpless', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-cdg3', 20)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-cdg3', targetIds: ['orc'], options: { coupDeGrace: true } });
    // THEN
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /not helpless/.test(x)), leg.reasons.join('; '));
  });
});

describe('Effects that end when their source goes down', () => {
  it('a mark ends when the marker dies', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-kill', 40)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'mark', duration: 'encounter' }, sourceId: 'orc' });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-kill', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'MarkEnded').reason, 'sourceDown');
    assert.equal(r.at('hero').marks.markedBy, null);
  });

  it('a grab ends when the grabber drops', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-kill2', 40)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'grab' }, sourceId: 'orc' });
    // WHEN
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-kill2', targetIds: ['orc'] });
    // THEN
    assert.equal(has(r.at('hero'), 'grabbed'), false);
    assert.deepEqual(r.at('orc').status.grabbing, []);
  });
});

describe('Encounter end conditions', () => {
  it('the whole party going down ends the encounter in a wipe', () => {
    // GIVEN — autoWipe is the delve convenience; RAW keeps rolling death saves
    const r = runner(encounter({
      combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { autoWipe: true },
    }));
    r.start();
    // WHEN
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 31, type: [] } } });
    // THEN
    assert.equal(ev(events, 'EncounterEnded').outcome, 'wipe');
    assert.equal(r.state.phase, 'ended');
    assert.equal(r.state.outcome, 'wipe');
  });

  it('killing the last enemy clears the encounter and wins it', () => {
    // GIVEN — no exploration phase, so a clear ends the encounter
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-final', 40)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-final', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'EncounterCleared').length, 1);
    assert.equal(ev(events, 'EncounterEnded').outcome, 'victory');
    assert.equal(r.state.phase, 'ended');
  });
});
