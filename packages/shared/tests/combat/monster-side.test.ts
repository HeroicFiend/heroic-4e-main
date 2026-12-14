/**
 * Rules battery — the monster side: group roles, triggered monster
 * powers, auras, regeneration, stationary hazards, lurkers, and the
 * alert model that brings a garrison into the initiative order.
 * Contract: ENGINE-SEMANTICS.md (Lifecycle, Auras, Marks/triggers) + MM p.7.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, has, longbow, minion, monster, noEv, pathTo, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

function meleeAtk(id: string, name: string, flat: number, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name, keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat, type: [] } }],
    ...extra,
  });
}

describe('Group roles (MM p.7)', () => {
  it('an elite monster saves at +2', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('ogre', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, groupRole: 'elite' }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ogre', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.endTurn();
    // WHEN
    r.d20(8);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'SaveRolled').success, true);
    assert.equal(r.at('ogre').saveBonus, 2);
  });

  it('a solo monster saves at +5', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('dragon', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, groupRole: 'solo' }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'dragon', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.endTurn();
    // WHEN
    r.d20(5);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'SaveRolled').success, true);
    assert.equal(r.at('dragon').saveBonus, 5);
  });

  it('a solo may still spend only one action point per encounter (RC p.235)', () => {
    // GIVEN — a solo starts with two action points
    const r = runner(encounter({ combatants: [
      monster('dragon', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, groupRole: 'solo' }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    assert.equal(r.at('dragon').actions.actionPoints, 2);
    // WHEN
    const first = r.tryDo({ type: 'SpendActionPoint', actorId: 'dragon' });
    const second = r.tryDo({ type: 'SpendActionPoint', actorId: 'dragon' });
    // THEN
    assert.equal(first.legality.legal, true);
    assert.equal(second.legality.legal, false);
    assert.equal(r.at('dragon').actions.apUsedThisEncounter, true);
  });

  it('a minion dies to any hit and has one hit point', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-swat', 'Swat', 1)] }),
      minion('rat', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    assert.equal(r.at('rat').maxHp, 1);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swat', targetIds: ['rat'] });
    // THEN
    assert.equal(ev(events, 'Died').reason, 'minion');
  });

  it('a heroic-tier swarm resists 5 damage from a ranged attack', () => {
    // GIVEN
    const shot = power({
      id: 'pw-swarmshot', name: 'Longbow Shot', keywords: ['weapon'],
      area: { kind: 'ranged', range: 20, long: 40, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 20, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [shot], weapon: longbow }),
      monster('swarm', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, passives: { traits: ['swarm'] } }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swarmshot', targetIds: ['swarm'] });
    // THEN
    assert.equal(ev(events, 'DamageApplied').intake.resisted, 5);
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });
});

describe('Triggered monster powers', () => {
  /** A dragon whose tail sweeps at anyone who misses it in melee. */
  function tailSweeper(): Runner {
    const tail = power({
      id: 'pw-tail', name: 'Tail Sweep', action: 'opportunity', usage: { kind: 'atWill' },
      area: { kind: 'melee', reach: 2 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 20, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { flat: 3, type: [] } }],
      trigger: {
        when: 'enemyMissesMe', who: 'enemy', actionCost: 'opportunity', auto: true, label: 'Tail Sweep',
        filter: { attackKind: ['melee'] }, then: { usePower: 'pw-tail' },
      },
    });
    const bow = power({
      id: 'pw-herobow', name: 'Longbow Shot', keywords: ['weapon'],
      area: { kind: 'ranged', range: 20, long: 40, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 6, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 200, powers: [meleeAtk('pw-heroswing', 'Swing', 4, { attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true } }), bow] }),
      monster('dragon', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, groupRole: 'solo', powers: [meleeAtk('pw-bite', 'Bite', 8, { basic: 'melee' }), tail] }),
    ] }));
    r.start();
    return r;
  }

  it('the tail sweeps after a melee attack misses the dragon', () => {
    // GIVEN
    const r = tailSweeper();
    // WHEN — a natural 2 misses AC 17
    r.d20(2, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-heroswing', targetIds: ['dragon'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Tail Sweep'), true);
    assert.equal(evs(events, 'AttackDeclared').some(a => a.powerName === 'Tail Sweep'), true);
  });

  it('the tail does not sweep after a ranged miss', () => {
    // GIVEN
    const r = tailSweeper();
    // WHEN
    r.d20(2);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-herobow', targetIds: ['dragon'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Tail Sweep'), false);
  });

  it('the tail does not sweep after a hit', () => {
    // GIVEN
    const r = tailSweeper();
    // WHEN
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-heroswing', targetIds: ['dragon'] });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Tail Sweep'), false);
  });

  it('a reaction shift fires when an enemy ends its move adjacent', () => {
    // GIVEN — dragonshield tactics
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      monster('kobold', {
        pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0,
        passives: {
          triggers: [{
            when: 'enemyMovesAdjacent', who: 'enemy', actionCost: 'immediateReaction', auto: true,
            label: 'Dragonshield Tactics', filter: { oncePerRound: true },
            then: { effects: [{ kind: 'shift', squares: 1, who: 'self' }] },
          }],
        },
      }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'walk' });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Dragonshield Tactics'), true);
    assert.equal(ev(events, 'Shifted').combatantId, 'kobold');
  });

  it('the reaction shift fires only once per round', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('heroA', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      pc('heroB', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 5, speed: 6 }),
      monster('kobold', {
        pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0,
        passives: {
          triggers: [{
            when: 'enemyMovesAdjacent', who: 'enemy', actionCost: 'immediateReaction', auto: true,
            label: 'Dragonshield Tactics', filter: { oncePerRound: true },
            then: { effects: [{ kind: 'shift', squares: 1, who: 'self' }] },
          }],
        },
      }),
    ] }));
    r.start();
    r.do({ type: 'Move', actorId: 'heroA', path: pathTo(cell(2, 2), cell(5, 2)), mode: 'walk' });
    r.endTurn();
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'heroB', path: pathTo(cell(2, 4), cell(5, 4)), mode: 'walk' });
    // THEN
    assert.equal(evs(events, 'TriggerFired').some(t => t.label === 'Dragonshield Tactics'), false);
  });
});

describe('Monster auras (MM p.7)', () => {
  const fireAura = {
    id: 'au-fire', label: 'Fire Aura', radius: 1,
    effects: {
      onStartTurn: [{ kind: 'damage' as const, damage: { flat: 5, type: ['fire'] } }],
      onEnter: [{ kind: 'damage' as const, damage: { flat: 5, type: ['fire'] } }],
      filter: 'enemy' as const,
    },
  };

  it('an aura ticks for an enemy that starts its turn inside', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      monster('brazier', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, passives: { auras: [fireAura] } }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 31 }),
    ] }));
    r.start();
    // WHEN
    const events = r.endTurn();
    // THEN
    const ticked = ev(events, 'AuraTicked');
    assert.equal(ticked.combatantId, 'hero');
    assert.equal(ticked.when, 'start');
    assert.equal(evs(events, 'DamageApplied').some(d => d.targetId === 'hero' && d.amount === 5), true);
    assert.equal(r.at('hero').hp, 26);
  });

  it('an aura does not reach two squares away', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      monster('brazier', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, passives: { auras: [fireAura] } }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 31 }),
    ] }));
    r.start();
    // WHEN
    const events = r.endTurn();
    // THEN
    noEv(events, 'AuraTicked');
    assert.equal(r.at('hero').hp, 31);
  });

  it('entering an aura applies its enter effect once per turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 31 }),
      monster('brazier', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, passives: { auras: [fireAura] } }),
    ] }));
    r.start();
    // WHEN — step into the aura, out again, and back in
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2), cell(4, 2), cell(5, 2), cell(4, 2), cell(5, 2)], mode: 'walk' });
    // THEN
    assert.equal(evs(events, 'AuraEntered').length, 1);
    assert.equal(r.at('hero').hp, 26);
  });

  it('an aura is off while its owner is unconscious', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      monster('brazier', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, passives: { auras: [fireAura] } }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 31 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'brazier', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
    // WHEN
    const events = r.endTurn();
    // THEN
    noEv(events, 'AuraTicked');
    assert.equal(r.at('hero').hp, 31);
  });
});

describe('Monster regeneration (MM p.7)', () => {
  it('regeneration heals at the start of the monster turn while it lives', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('troll', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 30, hp: 20, passives: { regeneration: { amount: 5 } } }),
    ] }));
    r.start();
    // WHEN
    const events = r.endTurn();
    // THEN
    const regen = ev(events, 'Regenerated');
    assert.equal(regen.combatantId, 'troll');
    assert.equal(regen.amount, 5);
    assert.equal(r.at('troll').hp, 25);
  });

  it('a bloodied-only regeneration does nothing above the bloodied value', () => {
    // GIVEN — 25 of 30 HP, bloodied at 15
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('troll', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 30, hp: 25, passives: { regeneration: { amount: 5, whileBloodiedOnly: true } } }),
    ] }));
    r.start();
    // WHEN
    const events = r.endTurn();
    // THEN
    noEv(events, 'Regenerated');
    assert.equal(r.at('troll').hp, 25);
  });

  it('a bloodied-only regeneration works once the monster is bloodied', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('troll', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 30, hp: 10, passives: { regeneration: { amount: 5, whileBloodiedOnly: true } } }),
    ] }));
    r.start();
    // WHEN
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'Regenerated').amount, 5);
    assert.equal(r.at('troll').hp, 15);
  });

  it('a dead monster does not regenerate', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-crush', 'Crush', 40)] }),
      monster('troll', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5, maxHp: 30, hp: 20, passives: { regeneration: { amount: 5 } } }),
      monster('goblin', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-crush', targetIds: ['troll'] });
    // WHEN
    const events = r.endTurn();
    // THEN
    noEv(events, 'Regenerated');
    assert.equal(r.at('troll').status.dead, true);
  });
});

describe('Stationary, hidden and unalerted monsters', () => {
  it('a stationary combatant never takes a turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('pillar', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, stationary: true }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = [...r.endTurn(), ...r.endTurn(), ...r.endTurn()];
    // THEN
    assert.equal(evs(events, 'TurnStarted').some(t => t.combatantId === 'pillar'), false);
  });

  it('a hidden lurker cannot be targeted', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-poke', 'Poke', 4)] }),
      monster('lurker', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, hidden: true }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-poke', targetIds: ['lurker'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.equal(r.at('lurker').status.hidden, true);
  });

  it('a lurker is revealed when it attacks', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      monster('lurker', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, hidden: true, powers: [meleeAtk('pw-stab', 'Backstab', 8)] }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'lurker', powerId: 'pw-stab', targetIds: ['hero'] });
    // THEN
    assert.equal(ev(events, 'Revealed').combatantId, 'lurker');
    assert.equal(r.at('lurker').status.hidden, false);
  });

  it('an unalerted monster is not in the initiative order', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 5 }),
      monster('sleeper', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1, alerted: false }),
    ] }));
    // WHEN
    const events = r.start();
    // THEN
    assert.deepEqual(ev(events, 'OrderSet').order, ['hero', 'orc']);
    assert.equal(r.at('sleeper').status.alerted, false);
  });

  it('Alert inserts a monster into the running order mid-combat', () => {
    // GIVEN
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 5 }),
        monster('sleeper', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1, alerted: false }),
      ],
      options: { autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true } },
    }));
    r.d20(12, 12, 12);
    r.start();
    const before = r.state.order.length;
    // WHEN
    r.d20(9);
    const events = r.do({ type: 'Alert', actorId: 'host', combatantIds: ['sleeper'], reason: 'manual' });
    // THEN
    assert.equal(ev(events, 'Alerted').combatantIds.includes('sleeper'), true);
    assert.equal(evs(events, 'InitiativeRolled').some(i => i.combatantId === 'sleeper'), true);
    assert.equal(r.state.order.length, before + 1);
    assert.equal(r.at('sleeper').status.alerted, true);
  });
});

describe('Monsters under conditions', () => {
  it('a prone monster must crawl or stand like anyone else', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6 }),
      pc('hero', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'knockProne' } });
    // WHEN
    const walk = r.tryDo({ type: 'Move', actorId: 'orc', path: [cell(4, 2)], mode: 'walk' });
    const stand = r.do({ type: 'StandUp', actorId: 'orc' });
    // THEN
    assert.equal(walk.legality.legal, false);
    assert.equal(evs(stand, 'StoodUp').length, 1);
    assert.equal(has(r.at('orc'), 'prone'), false);
  });
});
