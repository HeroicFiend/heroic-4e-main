/**
 * Rules battery — turret traps (Session F): initiative traps that roll
 * with their room, fire from their square every round, and stop for good
 * when they are broken (hit points) or disarmed (Thievery).
 * Contract: ENGINE-SEMANTICS.md "Session F — turret traps".
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, key, monster, noEv, pathTo, pc, power, rect, runner,
  type Runner,
} from './harness.js';
import { combatLogFromEvents, createEncounter, redactEventsForSide, replay, view } from '../../src/combat/index.js';
import { mapToEncounter, type ForgeMapInput } from '../../src/proving/mapToEncounter.js';
import type { Battlefield, Command, EncounterObject, EncounterSetup } from '../../src/combat/index.js';

// The real generator's turret archetypes (tests may reach into the client;
// shared SOURCE never does). tsx resolves .js → .ts.
const { TURRET_ARCHETYPES, makeDelveTurret } = await import('../../../client/src/proving/traps.js');

const pid = (r: Runner, id: string): string => r.at(id).powers[0].def.id;

/** An Arrow Turret at `at`: ranged 10 vs AC, +6, 1d8+1, 20 hp, AC 15. */
function arrowTurret(at: { x: number; y: number }, roomId: string | null = null, over: Partial<EncounterObject> = {}): EncounterObject {
  return {
    id: 'turret-arrow', kind: 'trap', label: 'Arrow Turret', cells: [at], hidden: false,
    hp: 20, maxHp: 20,
    defenses: { ac: 15, fort: 13, ref: 11, will: 30 },
    roomId, xp: 100,
    data: { level: 1, initiativeBonus: 2, turret: true },
    trap: {
      power: power({
        id: 'pw-arrow', name: 'turret attack', action: 'standard',
        area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
        attack: { vs: 'ac', bonus: 6, kind: 'ranged' },
        hit: [{ kind: 'damage', damage: { dice: '1d8+1', type: [] } }],
      }),
      trigger: 'initiative', disarmDc: 12, disarmSkill: 'Thievery', armed: true, attackBonus: 6,
    },
    ...over,
  };
}

/** A hero with a 40-point hammer: one AttackObject breaks a turret. */
const sledge = power({
  id: 'pw-sledge', name: 'Sledge', keywords: ['weapon'], basic: 'melee',
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 8, kind: 'melee' },
  hit: [{ kind: 'damage', damage: { dice: '40', type: [] } }],
});

/** Two rooms joined by a door at (6,5): hall (cleared) and lair (held). */
function delveMap(): Battlefield {
  const wall: string[] = [];
  for (let y = 1; y <= 10; y++) if (y !== 5) wall.push(key(6, y));
  return arena(12, 12, {
    blocked: wall,
    doors: [{ id: 'door-lair', cells: [{ x: 6, y: 5 }], state: 'closed', rooms: ['hall', 'lair'] }],
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(7, 1, 10, 10), status: 'held', members: [] },
    ],
  });
}

describe('A turret joins the initiative order', () => {
  it('wakes with its room, not before: it is a member the room alerts', () => {
    // GIVEN — a lair holding an orc and a turret, the party in the hall
    const r = runner(encounter({
      battlefield: delveMap(),
      objects: [arrowTurret({ x: 9, y: 5 }, 'lair')],
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall', maxHp: 60 }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false, maxHp: 30 }),
      ],
      options: { exploration: true },
    }));
    // THEN — it is the lair's member, asleep, and out of the order
    assert.equal(r.state.battlefield.rooms.find(x => x.id === 'lair')?.members.includes('turret-arrow'), true);
    assert.equal(r.at('turret-arrow').acts, true);
    assert.equal(r.at('turret-arrow').stationary, true);
    r.start();
    assert.equal(r.at('turret-arrow').status.alerted, false);
    assert.equal(r.state.order.includes('turret-arrow'), false);
    // WHEN — the door opens and the lair wakes
    const events = r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-lair' });
    // THEN
    assert.equal(r.at('turret-arrow').status.alerted, true);
    assert.equal(r.state.order.includes('turret-arrow'), true, 'the turret rolled with its room');
    assert.equal(evs(events, 'InitiativeRolled').some(x => x.combatantId === 'turret-arrow'), true);
    assert.equal(r.state.initiative['turret-arrow'], 10 + 2, 'take-10 plus its initiative bonus');
  });

  it('a fight that starts awake has the turret in the order from round 1', () => {
    // GIVEN — table mode: no rooms, everything alerted at the bell
    const r = runner(encounter({
      objects: [arrowTurret({ x: 8, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60 }),
        monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    // WHEN
    r.start();
    // THEN
    assert.equal(r.state.order.includes('turret-arrow'), true);
    assert.equal(r.state.round, 1);
  });

  it("a plate's attacker still never joins the order", () => {
    const plate: EncounterObject = {
      id: 'obj-plate', kind: 'trap', label: 'Spear Gauntlet', cells: [{ x: 5, y: 5 }], hidden: true,
      perceptionDc: 30, data: { level: 1 },
      trap: {
        power: power({
          id: 'pw-plate', name: 'trap attack', action: 'none', area: { kind: 'melee', reach: 1 },
          targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ref', bonus: 6, kind: 'melee' },
          hit: [{ kind: 'damage', damage: { flat: 7, type: [] } }],
        }),
        trigger: 'plate', disarmDc: 12, armed: true, oneShot: true, attackBonus: 6,
      },
    };
    const r = runner(encounter({
      objects: [plate],
      combatants: [pc('hero', { initiativeBonus: 10 }), monster('orc', { pos: { x: 9, y: 9, elev: 0 } })],
    }));
    r.start();
    assert.equal(r.at('obj-plate').acts, undefined);
    assert.equal(r.state.order.includes('obj-plate'), false);
    assert.equal(view(r.state, 'party').combatants.some(c => c.id === 'obj-plate'), false);
  });
});

describe('A turret on its turn', () => {
  /** Hero at (3,5), turret at (8,5), no cover: the turret has the shot. */
  function shooting(over: { heroPos?: { x: number; y: number }; battlefield?: Battlefield } = {}): Runner {
    return runner(encounter({
      ...(over.battlefield ? { battlefield: over.battlefield } : {}),
      objects: [arrowTurret({ x: 8, y: 5 })],
      combatants: [
        pc('hero', { pos: { ...(over.heroPos ?? { x: 3, y: 5 }), elev: 0 }, initiativeBonus: 0, maxHp: 60, defenses: { ac: 18, fort: 16, ref: 13, will: 12 } }),
        // A turret never keeps a fight alive on its own: one orc in the
        // far corner is what holds the encounter open for the scenario.
        monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
      ],
    }));
  }

  it('fires its one power at the nearest hero, with the statblock bonus and nothing else', () => {
    // GIVEN — the turret goes first (init 12 vs the hero's 10)
    const r = shooting();
    r.start();
    assert.equal(r.turn(), 'turret-arrow');
    // WHEN — 12 + 6 = 18 vs AC 18
    r.d20(12).die(8, 5);
    const events = r.do({ type: 'Attack', actorId: 'turret-arrow', powerId: pid(r, 'turret-arrow'), targetIds: ['hero'] });
    // THEN
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.attackerId, 'turret-arrow');
    assert.equal(resolved.targetId, 'hero');
    assert.equal(resolved.total, 18);
    assert.equal(resolved.outcome, 'hit');
    assert.equal(resolved.ca, false, 'a turret gets no combat advantage for being a machine');
    assert.equal(ev(events, 'DamageApplied').amount, 6, '1d8+1');
    assert.equal(r.at('hero').hp, 54);
    noEv(events, 'NotAutomated');
  });

  it('shoots again the next round: nothing about it is one-shot', () => {
    const r = shooting();
    r.start();
    r.d20(12).die(8, 4);
    r.do({ type: 'Attack', actorId: 'turret-arrow', powerId: pid(r, 'turret-arrow'), targetIds: ['hero'] });
    r.endTurn();
    r.untilTurn('turret-arrow');                    // round the table once
    assert.equal(r.state.round, 2);
    r.d20(12).die(8, 4);
    const events = r.do({ type: 'Attack', actorId: 'turret-arrow', powerId: pid(r, 'turret-arrow'), targetIds: ['hero'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(r.state.objects['turret-arrow'].trap?.armed, true);
  });

  it('respects range: a hero eleven squares off is out of reach', () => {
    const r = shooting({ heroPos: { x: 8, y: 10 }, battlefield: arena(24, 24) });
    // the hero sits 10 away; move him one further and the shot is refused
    const far = runner(encounter({
      battlefield: arena(24, 24),
      objects: [arrowTurret({ x: 4, y: 4 })],
      combatants: [
        pc('hero', { pos: { x: 16, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
        monster('orc', { pos: { x: 20, y: 20, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
      ],
    }));
    far.start();
    const leg = far.check({ type: 'Attack', actorId: 'turret-arrow', powerId: pid(far, 'turret-arrow'), targetIds: ['hero'] });
    assert.equal(leg.legal, false);
    assert.equal(leg.reasons.some(x => /range|reach|out of/i.test(x)), true, leg.reasons.join('; '));
    void r;
  });

  it('respects line of sight: a hero behind a wall is not shot, and the turret just ends its turn', () => {
    // GIVEN — the hero in the hall, the turret in the lair, the door shut
    const r = runner(encounter({
      battlefield: delveMap(),
      objects: [arrowTurret({ x: 9, y: 3 }, 'lair')],
      combatants: [
        pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, roomId: 'hall', maxHp: 60 }),
        monster('orc', { pos: { x: 9, y: 8, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: true, maxHp: 30 }),
      ],
    }));
    r.start();
    // THEN — the wall between them refuses the shot
    const leg = r.check({ type: 'Attack', actorId: 'turret-arrow', powerId: pid(r, 'turret-arrow'), targetIds: ['hero'] });
    assert.equal(leg.legal, false, leg.reasons.join('; '));
    // …and the turret's own turn ends without a roll
    r.untilTurn('turret-arrow');
    const before = r.state.rngLog.length;
    const events = r.endTurn();
    noEv(events, 'AttackResolved');
    assert.equal(r.state.rngLog.length, before, 'no dice spent on a shot it cannot take');
  });

  it('never moves, never charges, never opens a door', () => {
    const r = runner(encounter({
      battlefield: delveMap(),
      objects: [arrowTurret({ x: 9, y: 5 }, 'lair')],
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'hall', maxHp: 60 }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: true, maxHp: 30 }),
      ],
    }));
    r.start();
    assert.equal(r.check({ type: 'Move', actorId: 'turret-arrow', path: [cell(9, 6)], mode: 'walk' }).legal, false);
    assert.equal(r.check({ type: 'Charge', actorId: 'turret-arrow', path: [cell(9, 6), cell(8, 6)], targetId: 'hero' }).legal, false);
    assert.equal(r.at('turret-arrow').speed, 0);
  });
});

describe('Breaking and disarming a turret', () => {
  /** The hero stands beside the turret with a hammer that ends it in one. */
  function beside(): Runner {
    return runner(encounter({
      objects: [arrowTurret({ x: 5, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers: [sledge], skills: { Thievery: 8 } }),
        monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
      ],
    }));
  }

  it('broken at 0 hit points, it leaves the order in the same breath and never acts again', () => {
    // GIVEN
    const r = beside();
    r.start();
    assert.equal(r.state.order.includes('turret-arrow'), true);
    // WHEN — 19 + 8 = 27 vs AC 15, 40 damage vs 20 hp
    r.d20(19);
    const events = r.do({ type: 'AttackObject', actorId: 'hero', powerId: 'pw-sledge', objectId: 'turret-arrow' });
    // THEN
    const dmg = ev(events, 'ObjectDamaged');
    assert.equal(dmg.objectId, 'turret-arrow');
    assert.equal(dmg.destroyed, true);
    assert.equal(ev(events, 'CombatantRemoved').combatantId, 'turret-arrow');
    assert.equal(ev(events, 'CombatantRemoved').reason, 'destroyed');
    assert.equal(evs(events, 'OrderSet').length, 1, 'the order is republished without it');
    assert.equal(r.state.order.includes('turret-arrow'), false);
    assert.equal(r.at('turret-arrow').status.removed, true);
    // …and it never comes back round
    for (let i = 0; i < 6; i++) { if (r.turn()) r.endTurn(); }
    assert.equal(evs(r.log, 'TurnStarted').some(t => t.combatantId === 'turret-arrow'), false);
    assert.equal(view(r.state, 'party').combatants.some(c => c.id === 'turret-arrow'), false);
  });

  it('disarmed from an adjacent square, it stops for good', () => {
    // GIVEN
    const r = beside();
    r.start();
    // WHEN — Thievery 14 + 8 = 22 vs DC 12
    r.d20(14);
    const events = r.do({ type: 'DisarmTrap', actorId: 'hero', objectId: 'turret-arrow' });
    // THEN
    const dis = ev(events, 'TrapDisarmed');
    assert.equal(dis.objectId, 'turret-arrow');
    assert.equal(dis.success, true);
    assert.equal(r.state.objects['turret-arrow'].trap?.armed, false);
    assert.equal(r.state.objects['turret-arrow'].destroyed, undefined, 'a disarmed turret is not rubble');
    assert.equal(ev(events, 'CombatantRemoved').reason, 'disarmed');
    assert.equal(r.state.order.includes('turret-arrow'), false);
    for (let i = 0; i < 6; i++) { if (r.turn()) r.endTurn(); }
    assert.equal(evs(r.log, 'TurnStarted').some(t => t.combatantId === 'turret-arrow'), false);
  });

  it('a disarm missed by five or more fires the turret on the disarmer at once', () => {
    // GIVEN
    const r = beside();
    r.start();
    // WHEN — Thievery 1 + 8 = 9 vs DC 12 (missed by 3 would be safe; this is 3 under… force worse)
    r.at('hero').skills = { Thievery: 0 };
    r.d20(1).d20(15).die(8, 6);
    const events = r.do({ type: 'DisarmTrap', actorId: 'hero', objectId: 'turret-arrow' });
    // THEN
    assert.equal(ev(events, 'TrapDisarmed').success, false);
    assert.equal(ev(events, 'TrapSprung').objectId, 'turret-arrow');
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.attackerId, 'turret-arrow');
    assert.equal(resolved.targetId, 'hero');
    assert.equal(r.state.objects['turret-arrow'].trap?.armed, true, 'a turret is not one-shot: it keeps firing');
    assert.equal(r.state.order.includes('turret-arrow'), true);
  });

  it('is never a target of an ordinary attack — it is attacked as an object, like the Ward-stone', () => {
    const r = beside();
    r.start();
    const atk = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-sledge', targetIds: ['turret-arrow'] });
    assert.equal(atk.legal, false);
    assert.equal(atk.reasons.some(x => /cannot be targeted/.test(x)), true, atk.reasons.join('; '));
    assert.equal(r.check({ type: 'AttackObject', actorId: 'hero', powerId: 'pw-sledge', objectId: 'turret-arrow' }).legal, true);
  });
});

describe('What the party may see of a turret', () => {
  it('the tracker names it, wound only: no hit points, no defences (§19)', () => {
    const r = runner(encounter({
      objects: [arrowTurret({ x: 8, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers: [sledge] }),
        monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
      ],
    }));
    r.start();
    const before = view(r.state, 'party');
    const row = before.combatants.find(c => c.id === 'turret-arrow');
    assert.ok(row, 'the turret is in the party view');
    assert.equal(row.kind, 'object');
    assert.equal(row.name, 'Arrow Turret');
    assert.equal(row.wound, 'healthy');
    assert.equal(row.hp, undefined);
    assert.equal(row.maxHp, undefined);
    assert.equal(row.defenses, undefined);
    assert.equal(row.effectiveDefenses, undefined);
    assert.equal(before.order.includes('turret-arrow'), true);
    const obj = before.objects.find(o => o.id === 'turret-arrow');
    assert.ok(obj);
    assert.equal(obj.hp, undefined, 'no hit-point number reaches the party');
    assert.equal(obj.maxHp, undefined);
    assert.equal(obj.wound, 'healthy');
    assert.equal(obj.attackable, true);
    // …and the Ward-stone is untouched by the new rule
    assert.equal(view(r.state, 'enemy').objects.find(o => o.id === 'turret-arrow')?.hp, 20, 'the DM side still sees the numbers');
  });

  it('the wound state tracks real damage, and a broken turret reads as down', () => {
    const r = runner(encounter({
      objects: [arrowTurret({ x: 5, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers: [power({ id: 'pw-tap', name: 'Tap', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 8, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '12', type: [] } }] })] }),
        monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
      ],
    }));
    r.start();
    r.d20(19);
    r.do({ type: 'AttackObject', actorId: 'hero', powerId: 'pw-tap', objectId: 'turret-arrow' });
    const v = view(r.state, 'party');
    assert.equal(v.objects.find(o => o.id === 'turret-arrow')?.wound, 'bloodied', '8 of 20 hp left');
    assert.equal(v.combatants.find(c => c.id === 'turret-arrow')?.wound, 'bloodied');
  });

  it('a turret that fires from a room nobody has walked into is revealed by acting', () => {
    // GIVEN — the party in the hall, the lair awake behind an OPEN door,
    // the turret out of the hero's sight until it grinds into life
    const r = runner(encounter({
      battlefield: delveMap(),
      objects: [arrowTurret({ x: 8, y: 8 }, 'lair')],
      combatants: [
        pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0, roomId: 'hall', maxHp: 60 }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: true, maxHp: 30 }),
      ],
    }));
    r.start();
    assert.equal(r.at('turret-arrow').status.seenBy.includes('party'), true, 'its room woke, so it is on the board');
    assert.equal(view(r.state, 'party').combatants.some(c => c.id === 'turret-arrow'), true);
  });
});

describe('A turret never keeps a fight alive', () => {
  it('a room whose monsters are dead is cleared with the turret still standing', () => {
    // GIVEN — one orc and one turret in the lair, the hero inside with it
    const r = runner(encounter({
      battlefield: delveMap(),
      objects: [arrowTurret({ x: 9, y: 9 }, 'lair')],
      combatants: [
        pc('hero', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, roomId: 'lair', maxHp: 60, powers: [sledge] }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: true, maxHp: 20 }),
      ],
      options: { exploration: true },
    }));
    r.start();
    assert.equal(r.turn(), 'hero');
    // WHEN — the orc goes down
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sledge', targetIds: ['orc'] });
    // THEN — the room is credited even though the turret is untouched
    assert.equal(ev(events, 'RoomCleared').roomId, 'lair');
    assert.equal(r.state.objects['turret-arrow'].destroyed, undefined);
    assert.equal(r.at('turret-arrow').status.removed, undefined);
    assert.equal(ev(events, 'EncounterCleared').xp >= 0, true);
    assert.equal(r.state.phase, 'ended', 'nothing else is awake: the delve is out of combat');
  });

  it('its XP is not slipped into the room award', () => {
    const r = runner(encounter({
      battlefield: delveMap(),
      objects: [arrowTurret({ x: 9, y: 9 }, 'lair')],
      combatants: [
        pc('hero', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, roomId: 'lair', maxHp: 60, powers: [sledge] }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: true, maxHp: 20, xp: 100 }),
      ],
      options: { exploration: true },
    }));
    r.start();
    r.d20(19);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-sledge', targetIds: ['orc'] });
    assert.equal(ev(events, 'RoomCleared').xp, 100, 'the orc only');
  });
});

describe('A turret replays', () => {
  it('a fight with a turret in it replays field for field', () => {
    // GIVEN — the setup spelled out so replay can reuse it
    const setup: EncounterSetup = {
      seed: 17,
      battlefield: arena(),
      combatants: [
        pc('hero', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [sledge] }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1, maxHp: 20 }),
      ],
      objects: [arrowTurret({ x: 8, y: 5 })],
      options: {
        mode: 'delve', exploration: false,
        autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true },
        knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true,
      },
    };
    const r = runner(createEncounter(setup), 9);
    const commands: Command[] = [];
    const play = (cmd: Command): void => { commands.push(cmd); r.do(cmd); };
    play({ type: 'StartEncounter', actorId: 'host' });
    let heroTurns = 0;
    for (let i = 0; i < 10 && r.turn(); i++) {
      const id = r.turn() as string;
      if (id === 'turret-arrow') {
        const leg = r.check({ type: 'Attack', actorId: id, powerId: pid(r, id), targetIds: ['hero'] });
        if (leg.legal) play({ type: 'Attack', actorId: id, powerId: pid(r, id), targetIds: ['hero'] });
      }
      // The second hero turn breaks the turret: the record carries a
      // CombatantRemoved and a fresh OrderSet for the replay to reproduce.
      if (id === 'hero' && ++heroTurns === 2 && !r.state.objects['turret-arrow'].destroyed) {
        play({ type: 'AttackObject', actorId: id, powerId: 'pw-sledge', objectId: 'turret-arrow' });
      }
      play({ type: 'EndTurn', actorId: id });
    }
    assert.equal(r.state.objects['turret-arrow'].destroyed, true, 'the scenario really did break it');
    // WHEN
    const replayed = replay(setup, commands, r.state.rngLog);
    // THEN
    assert.deepEqual(replayed.rejected, []);
    assert.deepStrictEqual(replayed.state, r.state);
  });
});

describe('A turret is still invisible to the rest of the rules', () => {
  it('it occupies no square, flanks with nobody and takes no opportunity attack', () => {
    // GIVEN — the turret between two heroes: no flanking, walkable square
    const r = runner(encounter({
      objects: [arrowTurret({ x: 5, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60 }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 30 }),
      ],
    }));
    r.start();
    assert.equal(r.check({ type: 'Move', actorId: 'hero', path: [cell(5, 5)], mode: 'walk' }).legal, true, 'the turret cell is walkable');
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    assert.ok(!leg.preview?.perTarget?.[0]?.ca, 'a turret is not a flanking partner');
    // Walking past the turret provokes nothing from it
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(4, 5), cell(4, 8)), mode: 'walk' });
    assert.equal(evs(events, 'DecisionOpened').some(d => d.decision.forId === 'turret-arrow'), false);
  });

  it('a burst next to a turret cannot destroy it by accident', () => {
    const blast = power({
      id: 'pw-blast', name: 'Blast', area: { kind: 'closeBurst', size: 2 },
      targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'ref', bonus: 8, kind: 'close' },
      hit: [{ kind: 'damage', damage: { dice: '40', type: [] } }],
    });
    const r = runner(encounter({
      objects: [arrowTurret({ x: 5, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers: [blast] }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 30 }),
      ],
    }));
    r.start();
    r.d20(19, 19);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-blast', targetIds: [] });
    assert.equal(evs(events, 'AttackResolved').some(a => a.targetId === 'turret-arrow'), false);
    assert.equal(r.state.objects['turret-arrow'].hp, 20);
  });
});

// ── The converter: a turret TOKEN → the engine object + its attacker ──────

describe('A turret token converts', () => {
  const CS = 64;
  const floor = (): Record<string, string> => {
    const t: Record<string, string> = {};
    for (let y = 1; y <= 4; y++) for (let x = 1; x <= 6; x++) t[`${x},${y}`] = 'floor:flagstone';
    return t;
  };

  function mapWith(token: unknown): ForgeMapInput {
    return {
      width: 8, height: 6, cellSize: CS,
      tiles: floor(), walls: [], doors: [], terrainMarkers: [], traps: [],
      tokens: [token as ForgeMapInput['tokens'][number]],
      rooms: [{ id: 'B', cells: Object.keys(floor()), kind: 'lair' }],
    };
  }

  it('the client token and the shared converter agree, statblock for statblock', () => {
    // GIVEN — the real generator's Whirling Blades at level 5
    const arch = TURRET_ARCHETYPES.find(a => a.key === 'blades')!;
    const token = makeDelveTurret(arch, 5, 3, 2, 'seed-0', 'host-uid');
    assert.equal(token.encounterLabel, 'Delve Turret');
    assert.equal(token.monsterData, undefined, 'a turret is never a monster token');
    // WHEN
    const conv = mapToEncounter(mapWith(token), {});
    // THEN — the object
    assert.deepEqual(conv.warnings, []);
    assert.equal(conv.monsters.length, 0, 'a turret is not a monster');
    const o = conv.objects.find(x => x.id === token.id);
    assert.ok(o, 'the turret became an object');
    assert.equal(o.kind, 'trap');
    assert.equal(o.label, 'Whirling Blades');
    assert.equal(o.hidden, false, 'a turret is visible: no Perception gate');
    assert.equal(o.perceptionDc, undefined);
    assert.equal(o.roomId, 'room-B');
    assert.equal(o.hp, 15 + 5 * 5);
    assert.equal(o.maxHp, 40);
    assert.deepEqual(o.defenses, { ac: 19, fort: 17, ref: 15, will: 30 });
    assert.equal(o.xp, 100 + 4 * 33);
    assert.equal(o.trap?.trigger, 'initiative');
    assert.equal(o.trap?.armed, true);
    assert.equal(o.trap?.oneShot, undefined, 'a turret is never spent by one swing');
    assert.equal(o.trap?.disarmSkill, 'Thievery');
    assert.equal(o.trap?.disarmDc, 12 + Math.floor(5 / 2));
    assert.equal(o.trap?.attackBonus, 5 + 5, 'level + 5 vs AC');
    assert.deepEqual(o.trap?.power.area, { kind: 'melee', reach: 1 });
    assert.equal(o.trap?.power.attack?.vs, 'ac');
    assert.equal(o.trap?.power.action, 'standard');
    assert.equal(o.trap?.power.hit.some(e => e.kind === 'knockProne'), true, 'hit: the target falls prone');
    assert.equal(o.data?.initiativeBonus, 2 + 2);
    // …and the attacker the engine builds from it
    const state = createEncounter({
      seed: 3, battlefield: { width: 8, height: 6, blocked: [], difficult: [], hazard: [], cover: [], superiorCover: [], doors: [], rooms: [{ id: 'room-B', cells: Object.keys(floor()), status: 'held', members: [] }] },
      combatants: [pc('hero', { pos: { x: 1, y: 1, elev: 0 } })], objects: conv.objects,
      options: { mode: 'delve', exploration: true, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    });
    const a = state.combatants[token.id];
    assert.ok(a);
    assert.equal(a.kind, 'object');
    assert.equal(a.acts, true);
    assert.equal(a.stationary, true);
    assert.equal(a.speed, 0);
    assert.equal(a.level, 5);
    assert.equal(a.initiativeBonus, 4);
    assert.equal(a.roomId, 'room-B');
    assert.equal(a.status.hidden, false);
    assert.equal(a.status.alerted, false, 'it waits for its room');
    assert.equal(a.powers[0].def.attack?.bonus, 10);
  });

  it('the Arrow Turret shoots to 10 and the Flame Statue burns for five a round', () => {
    const arrow = TURRET_ARCHETYPES.find(a => a.key === 'arrow')!;
    const flame = TURRET_ARCHETYPES.find(a => a.key === 'flame')!;
    const ao = mapToEncounter(mapWith(makeDelveTurret(arrow, 3, 2, 2, 'a', 'u')), {}).objects[0];
    assert.deepEqual(ao.trap?.power.area, { kind: 'ranged', range: 10 });
    assert.equal(ao.trap?.attackBonus, 8, 'level 3 + 5 vs AC');
    assert.equal(ao.trap?.power.attack?.vs, 'ac');
    const fo = mapToEncounter(mapWith(makeDelveTurret(flame, 3, 2, 2, 'f', 'u')), {}).objects[0];
    assert.deepEqual(fo.trap?.power.area, { kind: 'ranged', range: 5 });
    assert.equal(fo.trap?.attackBonus, 6, 'level 3 + 3 vs a non-AC defence');
    assert.equal(fo.trap?.power.attack?.vs, 'ref');
    const ongoing = fo.trap?.power.hit.find(e => e.kind === 'ongoing');
    assert.ok(ongoing && ongoing.kind === 'ongoing');
    assert.equal(ongoing.amount, 5);
    assert.equal(ongoing.type, 'fire');
    assert.equal(fo.trap?.power.keywords.includes('fire'), true);
  });

  it('a turret token with no payload is reported, not silently dropped', () => {
    const broken = { id: 'turret-x', name: 'Broken Turret', x: 2, y: 2, encounterLabel: 'Delve Turret' };
    const conv = mapToEncounter(mapWith(broken), {});
    assert.equal(conv.objects.length, 0);
    assert.equal(conv.warnings.some(w => /turret turret-x/.test(w)), true, conv.warnings.join('; '));
  });
});

describe('The feed keeps a turret honest', () => {
  it("names it as the attacker, and never tells the seat what is left in it", () => {
    const r = runner(encounter({
      objects: [arrowTurret({ x: 5, y: 5 })],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60, powers: [power({ id: 'pw-tap', name: 'Tap', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 8, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '9', type: [] } }] })] }),
        monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: -8, maxHp: 30 }),
      ],
    }));
    r.start();
    r.d20(19);
    const events = r.do({ type: 'AttackObject', actorId: 'hero', powerId: 'pw-tap', objectId: 'turret-arrow' });
    const seatSees = redactEventsForSide(r.state, events, 'party');
    const dmg = seatSees.map(x => x.body).find(bx => bx.type === 'ObjectDamaged');
    assert.ok(dmg && dmg.type === 'ObjectDamaged');
    assert.equal(dmg.amount, 9, 'the seat hears the hit');
    assert.equal(dmg.hpAfter, -1, 'but never how much is left');
    // The DM stream keeps the number.
    const full = events.map(x => x.body).find(bx => bx.type === 'ObjectDamaged');
    assert.ok(full && full.type === 'ObjectDamaged');
    assert.equal(full.hpAfter, 11);
    // …and the turret's own swing names it in the log
    r.endTurn();
    r.untilTurn('turret-arrow');
    r.d20(15).die(8, 3);
    const shot = r.do({ type: 'Attack', actorId: 'turret-arrow', powerId: pid(r, 'turret-arrow'), targetIds: ['hero'] });
    const drafts = combatLogFromEvents(r.state, shot, { side: 'party' });
    const lines = drafts.map(d => `${d.entry.actor.name}: ${d.entry.power?.name ?? d.entry.note ?? ''}`).join(' | ');
    assert.equal(/Arrow Turret/.test(lines), true, lines);
    assert.equal(drafts.some(d => d.entry.actor.hidden), false, 'never "something in the dark"');
  });
});
