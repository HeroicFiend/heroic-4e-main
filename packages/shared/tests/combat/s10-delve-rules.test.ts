/**
 * Rules battery — Update 1, Session S10 (Phase 10): the delve's own rules.
 *   D1  the finale door is WARDED until every main room is cleared; the engine lifts the ward at the clear
 *       (decision 1a: the verifier and the engine agree by construction — the finale cannot fall first).
 *   D2  a seat's exploration step drags the brain-controlled party along, nearest first.
 *   D11 an attacker nobody had seen is Seen as it attacks, and the log says "from the dark, N squares".
 *   D12 the explore path treats an enemy's square as a wall and an ally's as passable.
 * Contract: ENGINE-SEMANTICS.md (S10 section).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, encounter, ev, evs, key, monster, pc, power, rect, runner, types,
} from './harness.js';
import type { Battlefield, EncounterSetup, EncounterState, RoomDef } from '../../src/combat/index.js';
import { describeEvent } from '../../src/combat/describe.js';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import { brainFollowerIds, exploreGraph, explorePath, exploreRefusal, followerExploreCommand, partyHeroes } from '../../src/proving/hostLoop.js';
import { delvePlan, delveSlotPlans, pickDelveTheme } from '../../src/proving/delveLayout.js';
import { populationProvenance } from '../../src/proving/provenance.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { wardRoomDoors, unreachableRooms } from '../../src/proving/mapToEncounter.js';
import { buildSyntheticDelve } from '../../src/proving/sim.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { companionSetup } from '../../src/proving/companions.js';

const EXPLORE = { exploration: true } as const;

/**
 * Three rooms: the hall (1,1)…(5,10) cleared, then a wall at x = 6 with two doors —
 * (6,2) into the MID room (7,1)…(10,4) and (6,8) into the LAIR (7,6)…(10,10). A solid
 * wall at y = 5 (x 7…10) keeps mid and lair apart, so the lair's only door is (6,8).
 */
function threeRooms(opts: { wardLair?: boolean; lairLocked?: boolean } = {}): Battlefield {
  const blocked: string[] = [];
  for (let y = 1; y <= 10; y++) if (y !== 2 && y !== 8) blocked.push(key(6, y));
  for (let x = 7; x <= 10; x++) blocked.push(key(x, 5));
  const rooms: RoomDef[] = [
    { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
    { id: 'mid', cells: rect(7, 1, 10, 4), status: 'held', members: [] },
    { id: 'lair', cells: rect(7, 6, 10, 10), status: 'held', members: [] },
  ];
  return arena(12, 12, {
    blocked,
    doors: [
      { id: 'door-mid', cells: [{ x: 6, y: 2 }], state: 'closed', lockDc: 15, forceDc: 18, rooms: ['hall', 'mid'] },
      { id: 'door-lair', cells: [{ x: 6, y: 8 }], state: opts.lairLocked ? 'locked' : 'closed', lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'], ...(opts.wardLair ? { warded: { untilCleared: ['mid'] } } : {}) },
    ],
    rooms,
  });
}

const slay = power({
  id: 'pw-slay', name: 'Slay', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 60, type: [] } }],
});

function wardedDelve(opts: { lairLocked?: boolean; heroPos?: { x: number; y: number } } = {}) {
  const r = runner(encounter({
    battlefield: threeRooms({ wardLair: true, lairLocked: opts.lairLocked }),
    combatants: [
      pc('hero', { pos: { x: opts.heroPos?.x ?? 5, y: opts.heroPos?.y ?? 8, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall', powers: [slay], skills: { Thievery: 20, Athletics: 20 } }),
      monster('orc-mid', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, roomId: 'mid', alerted: false }),
      monster('orc-lair', { pos: { x: 9, y: 8, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
    ],
    options: EXPLORE,
  }));
  r.start();
  return r;
}

describe('S10 D1 — the finale door is warded until every main room is cleared (decision 1a)', () => {
  it('OpenDoor on the warded door is refused with the ward as the reason while the mid room stands', () => {
    const r = wardedDelve();
    const leg = r.check({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-lair' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /a ward holds this door/.test(x) && /1 room still stands/.test(x)), leg.reasons.join(' | '));
    // The other door opens as ever.
    assert.equal(r.check({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-mid' }).legal, false, 'out of reach from (5,8) — the reach rule, not the ward');
    const res = r.tryDo({ type: 'Explore', actorId: 'hero', path: [{ x: 5, y: 7 }, { x: 5, y: 6 }, { x: 5, y: 5 }, { x: 5, y: 4 }, { x: 5, y: 3 }] });
    assert.equal(res.legality.legal, true, res.legality.reasons.join(' | '));
    assert.equal(r.check({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-mid' }).legal, true);
  });

  it('a locked AND warded door refuses PickLock and ForceDoor with the ward named too', () => {
    const r = wardedDelve({ lairLocked: true });
    for (const type of ['PickLock', 'ForceDoor'] as const) {
      const leg = r.check({ type, actorId: 'hero', doorId: 'door-lair' });
      assert.equal(leg.legal, false, type);
      assert.ok(leg.reasons.some(x => /a ward holds this door/.test(x)), `${type}: ${leg.reasons.join(' | ')}`);
    }
  });

  it('clearing the last room the ward waits on lifts it (DoorWardLifted) and the door opens like any other', () => {
    const r = wardedDelve({ heroPos: { x: 5, y: 2 } });
    // Opening the door is the contact (the orc stands in line with it): combat, walk in, kill the orc.
    const opened = r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-mid' });
    assert.ok(evs(opened, 'Alerted').length >= 1);
    assert.equal(r.state.phase, 'combat');
    r.untilTurn('hero');
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 6, y: 2 }, { x: 7, y: 2 }], mode: 'walk' });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-slay', targetIds: ['orc-mid'] });
    assert.equal(evs(events, 'RoomCleared').length, 1);
    const lifted = ev(events, 'DoorWardLifted');
    assert.equal(lifted.doorId, 'door-lair');
    assert.deepEqual(lifted.rooms, ['mid']);
    const door = r.state.battlefield.doors.find(d => d.id === 'door-lair')!;
    assert.equal(door.warded, undefined, 'the ward is gone from the door');
    assert.ok(types(events).indexOf('RoomCleared') < types(events).indexOf('DoorWardLifted'), 'the lift follows the clear');
    // Back at the lair door: it opens.
    r.do({ type: 'Explore', actorId: 'hero', path: [{ x: 6, y: 2 }, { x: 5, y: 2 }, { x: 5, y: 3 }, { x: 5, y: 4 }, { x: 5, y: 5 }, { x: 5, y: 6 }, { x: 5, y: 7 }] });
    assert.equal(r.check({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-lair' }).legal, true);
    const line = describeEvent(r.state, { seq: 1, round: 0, body: lifted } as never, { side: 'party' });
    assert.ok(line && /ward on the far door fades/.test(line.text), line?.text);
  });

  it('a warded door is a wall to the explore path until the ward lifts (the sim and the companion never plan through it)', () => {
    const r = wardedDelve();
    const goal = new Set(rect(7, 6, 10, 10));
    assert.equal(explorePath(r.state, exploreGraph(r.state), { x: 5, y: 8 }, goal), null, 'no way in while the ward holds');
    // Lift it by hand (the engine's own path is the row above) and the door is a door again.
    const st: EncounterState = JSON.parse(JSON.stringify(r.state));
    st.history.thisEncounter.roomsCleared.push('mid');
    const p = explorePath(st, exploreGraph(st), { x: 5, y: 8 }, goal);
    assert.ok(p && p.length > 0, 'a path through the lair door once mid is cleared');
  });

  it('wardRoomDoors wards the finale\'s doors when sealing them keeps every waited-on room reachable', () => {
    const bf = threeRooms();
    const res = wardRoomDoors(bf, 'lair', ['mid', 'lair'], { x: 2, y: 5 });
    assert.deepEqual(res.warded, ['door-lair']);
    assert.equal(res.reason, null);
    assert.deepEqual(bf.doors.find(d => d.id === 'door-lair')!.warded, { untilCleared: ['mid'] });
    assert.equal(bf.doors.find(d => d.id === 'door-mid')!.warded, undefined);
  });

  it('wardRoomDoors refuses when the finale is the only way to a room the ward waits on', () => {
    // The mid room reachable only THROUGH the lair: seal the hall→mid door away (a wall), keep a lair→mid door.
    const bf = threeRooms();
    bf.doors = [
      { id: 'door-lair', cells: [{ x: 6, y: 8 }], state: 'closed', rooms: ['hall', 'lair'] },
      { id: 'door-lair-mid', cells: [{ x: 8, y: 5 }], state: 'closed', rooms: ['lair', 'mid'] },
    ];
    bf.blocked = bf.blocked.filter(k => k !== key(8, 5)).concat([key(6, 2)]);
    assert.deepEqual(unreachableRooms(bf, { x: 2, y: 5 }), [], 'every room reachable with doors open');
    const res = wardRoomDoors(bf, 'lair', ['mid', 'lair'], { x: 2, y: 5 });
    assert.deepEqual(res.warded, []);
    assert.ok(res.reason && /would bar mid/.test(res.reason), res.reason ?? '');
    assert.ok(bf.doors.every(d => !d.warded), 'nothing warded');
  });
});

describe('S10 D11 — an attack from the dark reveals the attacker and says how far (QdAVz90w87a5JE73piJm)', () => {
  const bolt = power({
    id: 'pw-bolt', name: 'Bolt', keywords: ['weapon'],
    area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 10, kind: 'ranged' },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
  });
  function ambush(seen: boolean) {
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
        monster('bolter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 10, powers: [bolt] }),
      ],
    }));
    r.start();
    if (!seen) r.at('bolter').status.seenBy = ['enemy'];
    r.untilTurn('bolter');
    return r;
  }
  it('the party sees the attacker as the attack is declared, and the declaration carries the distance', () => {
    const r = ambush(false);
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'bolter', powerId: 'pw-bolt', targetIds: ['hero'] });
    const seen = evs(events, 'Seen').find(s => s.combatantId === 'bolter' && s.bySide === 'party');
    assert.ok(seen, 'a Seen for the party');
    assert.equal(seen!.how, 'attacked');
    assert.equal(seen!.byId, null);
    const decl = ev(events, 'AttackDeclared');
    assert.equal(decl.fromTheDark, 5);
    assert.ok(types(events).indexOf('Seen') < types(events).indexOf('AttackDeclared'), 'seen before the declaration names it');
    assert.ok(r.at('bolter').status.seenBy.includes('party'));
    const line = describeEvent(r.state, events.find(e => e.body.type === 'AttackDeclared')!, { side: 'party' });
    assert.ok(line && /attacks from the dark — 5 squares away/.test(line.text), line?.text);
    const spotted = describeEvent(r.state, events.find(e => e.body.type === 'Seen')!, { side: 'party' });
    assert.equal(spotted, null, 'no second "Spotted" line');
  });
  it('an attacker the party already sees declares as before — no distance, no Seen', () => {
    const r = ambush(true);
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'bolter', powerId: 'pw-bolt', targetIds: ['hero'] });
    assert.equal(ev(events, 'AttackDeclared').fromTheDark, undefined);
    assert.equal(evs(events, 'Seen').length, 0);
  });
});

describe('S10 D12 — the explore path treats an enemy\'s square as a wall and an ally\'s as passable', () => {
  function hall(extra: Parameters<typeof monster>[1] & { side?: 'party' | 'enemy' }) {
    // A 1-wide corridor (y = 5, x 1…10) with rock above and below.
    const blocked: string[] = [];
    for (let x = 0; x < 12; x++) for (let y = 0; y < 12; y++) if (y !== 5) blocked.push(key(x, y));
    const bf = arena(12, 12, { blocked, rooms: [{ id: 'corridor', cells: rect(1, 5, 10, 5), status: 'cleared', members: [] }] });
    const state = createEncounter({
      seed: 1, battlefield: bf, objects: [],
      combatants: [
        pc('hero', { pos: { x: 1, y: 5, elev: 0 }, roomId: 'corridor' }),
        { ...monster('blocker', { pos: { x: 5, y: 5, elev: 0 }, roomId: 'corridor', alerted: false, ...extra }), ...(extra.side ? { side: extra.side } : {}) },
      ],
      options: { mode: 'delve', exploration: true, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    });
    return execute(state, { type: 'StartEncounter', actorId: 'host' }, seededRng(1)).state;
  }
  it('an enemy the party has SEEN in the corridor is a wall: no path past it', () => {
    const state = hall({});
    state.combatants['blocker'].status.seenBy = ['enemy', 'party'];
    assert.equal(explorePath(state, exploreGraph(state), { x: 1, y: 5 }, new Set([key(9, 5)])), null);
  });
  it('an enemy the party has NOT seen does not shape the path; the engine\'s refusal on the step is where the walk stops short', () => {
    const state = hall({});
    assert.deepEqual(state.combatants['blocker'].status.seenBy, ['enemy'], 'unseen at the start');
    const p = explorePath(state, exploreGraph(state), { x: 1, y: 5 }, new Set([key(9, 5)]));
    assert.ok(p && p.some(c => c.x === 5 && c.y === 5), 'the planner walks through what it cannot see');
    const res = execute(state, { type: 'Explore', actorId: 'hero', path: p! }, seededRng(2));
    assert.equal(res.legality.legal, false);
    const shorter = exploreRefusal(p!, res.legality.reasons);
    assert.ok(shorter && shorter.length === 3 && shorter[2].x === 4, `stops on (4,5): ${JSON.stringify(shorter)} — ${res.legality.reasons.join(' | ')}`);
    const again = execute(state, { type: 'Explore', actorId: 'hero', path: shorter! }, seededRng(2));
    assert.equal(again.legality.legal, true, again.legality.reasons.join(' | '));
    assert.equal(exploreRefusal(p!, ['the door is closed']), null, 'only an occupied square truncates');
  });
  it('an ally in the corridor is passable (never a place to stop)', () => {
    const state = hall({ side: 'party' });
    const p = explorePath(state, exploreGraph(state), { x: 1, y: 5 }, new Set([key(9, 5)]));
    assert.ok(p && p.some(c => c.x === 5 && c.y === 5), 'walks through the ally');
    assert.equal(explorePath(state, exploreGraph(state), { x: 1, y: 5 }, new Set([key(5, 5)])), null, 'never ends on the ally');
  });
  it('a way round an enemy is taken when there is one', () => {
    const r = wardedDelve();
    // An orc standing on the hall floor between the hero and the mid door.
    const st = JSON.parse(JSON.stringify(r.state)) as EncounterState;
    st.combatants['orc-mid'].pos = { x: 5, y: 5, elev: 0 };
    st.combatants['orc-mid'].status.seenBy = ['enemy', 'party'];
    const p = explorePath(st, exploreGraph(st), { x: 5, y: 8 }, new Set([key(5, 3)]));
    assert.ok(p, 'a path exists');
    assert.ok(p!.every(c => !(c.x === 5 && c.y === 5)), 'and it never crosses the orc');
  });
});

describe('S10 D2 — a seat\'s exploration step drags the brain-controlled party along (w4XWsCKOQ0cOTgyROBEm)', () => {
  it('brainFollowerIds lists the companion and a bot hero, nearest to the leader first, never a seat', () => {
    const delve = buildSyntheticDelve({ seed: 11, level: 2, partySize: 2, tier: 'adventurer', party: (pos) => heroParty(2, ['striker', 'leader'], pos, { idPrefix: 'hero' }) });
    const comp = companionSetup('shield-sister', 2, { id: 'comp-1', pos: { x: 2, y: 4, elev: 0 } })!;
    const party = delve.setup.combatants.map((c, i) => (c.kind === 'pc' ? { ...c, controller: i === 0 ? 'host' as const : 'brain' as const } : c));
    let state = createEncounter({ ...delve.setup, combatants: [...party, comp] });
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, seededRng(3)).state;
    const lead = partyHeroes(state).find(h => h.controller === 'host')!;
    const ids = brainFollowerIds(state, lead.id);
    assert.equal(ids.length, 2);
    assert.ok(ids.includes('comp-1'));
    assert.ok(!ids.includes(lead.id));
    const dist = (id: string) => Math.max(Math.abs(state.combatants[id].pos.x - lead.pos.x), Math.abs(state.combatants[id].pos.y - lead.pos.y));
    assert.ok(dist(ids[0]) <= dist(ids[1]), 'nearest first');
  });
  it('after the seat explores, each follower gets an Explore the engine accepts, planned from the fresh state', () => {
    const delve = buildSyntheticDelve({ seed: 7, level: 2, partySize: 1, tier: 'adventurer', party: (pos) => heroParty(2, ['striker'], pos, { idPrefix: 'hero' }) });
    const comp = companionSetup('shield-sister', 2, { id: 'comp-1', pos: { x: 2, y: 4, elev: 0 } })!;
    let state = createEncounter({ ...delve.setup, combatants: [...delve.setup.combatants, comp] });
    const rng = seededRng(3);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng).state;
    const hero = partyHeroes(state).find(h => h.kind === 'pc')!;
    hero.controller = 'host';
    state = execute(state, { type: 'Explore', actorId: hero.id, path: [1, 2, 3, 4].map(dx => ({ x: hero.pos.x + dx, y: hero.pos.y })) }, rng).state;
    for (const id of brainFollowerIds(state, hero.id)) {
      const f = followerExploreCommand(state, hero.id, id);
      assert.ok(f, `${id} follows`);
      const res = execute(state, f!.command, rng);
      assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
      state = res.state;
    }
    const after = state.combatants['comp-1'];
    const lead = state.combatants[hero.id];
    assert.ok(Math.max(Math.abs(after.pos.x - lead.pos.x), Math.abs(after.pos.y - lead.pos.y)) <= 2, 'the companion is beside the hero again');
  });
});

describe('S10 D8 — population provenance: the record\'s rooms and garrisons are the seed\'s (Session H)', () => {
  const SEED = 3451073665, LEVEL = 5, PARTY = 1, TIER = 'adventurer';
  /** The setup `buildDelve` would hand the engine for this seed, built the generator's way from the shared plan. */
  function seedsSetup(): { setup: EncounterSetup['combatants'] extends infer _ ? EncounterSetup : never; rooms: string[] } {
    const plan = delvePlan(SEED);
    assert.equal(pickDelveTheme(SEED).style, plan.style);
    const combat = plan.rooms.filter(r => r.kind !== 'entrance').sort((a, b) => a.depth - b.depth || a.id - b.id).slice(0, 3);
    const rooms = combat.map(r => `room-${r.id}`);
    const slots = delveSlotPlans({ seed: SEED, level: LEVEL, partySize: PARTY, tier: TIER });
    const combatants: EncounterSetup['combatants'] = [pc('hero', { pos: { x: plan.rooms[0].x, y: plan.rooms[0].y, elev: 0 } })];
    combat.forEach((room, i) => {
      let n = 0;
      for (const slot of slots[i]) for (let k = 0; k < slot.count; k++) {
        const [x, y] = room.cells[n++].split(',').map(Number);
        combatants.push(quickMonsterSetup(slot.levelMin, 'brute', slot.groupRole, { id: `${rooms[i]}-m${n}`, pos: { x, y, elev: 0 }, roomId: rooms[i], alerted: false }));
      }
    });
    const bf: Battlefield = { width: plan.width, height: plan.height, blocked: [], difficult: [], hazard: [], cover: [], superiorCover: [], doors: [], rooms: plan.rooms.map(r => ({ id: `room-${r.id}`, cells: [...r.cells], status: 'held' as const, members: [] })) };
    return { setup: { seed: SEED, battlefield: bf, combatants, objects: [], options: { mode: 'delve', exploration: true } as never }, rooms };
  }
  const run = (rooms: string[]) => ({ seed: SEED, level: LEVEL, partySize: PARTY, tier: TIER, delveGenVersion: 7, rooms });
  it('the seed\'s own setup passes, and says what it checked', () => {
    const { setup, rooms } = seedsSetup();
    const v = populationProvenance(setup, run(rooms));
    assert.deepEqual(v.problems, []);
    assert.equal(v.checked.rooms, 3);
    assert.ok(v.checked.monsters >= 3);
  });
  it('a room whose floor is not the plan\'s is refused', () => {
    const { setup, rooms } = seedsSetup();
    setup.battlefield.rooms.find(r => r.id === rooms[2])!.cells.pop();
    assert.ok(populationProvenance(setup, run(rooms)).problems.some(x => /floor is not the seed's/.test(x)));
  });
  it('a monster below its slot\'s level band, or off the curve, is refused', () => {
    const { setup, rooms } = seedsSetup();
    const m = setup.combatants.find(c => c.kind === 'monster') as MonsterSetupLike;
    m.level = 1;
    const v = populationProvenance(setup, run(rooms));
    assert.ok(v.problems.some(x => /outside the slot's/.test(x)), v.problems.join(' | '));
    const { setup: s2 } = seedsSetup();
    const m2 = s2.combatants.find(c => c.kind === 'monster') as MonsterSetupLike;
    m2.maxHp = 1; m2.defenses = { ac: 5, fort: 5, ref: 5, will: 5 };
    assert.ok(populationProvenance(s2, run(rooms)).problems.some(x => /off the curve/.test(x)));
  });
  it('an extra body, or a role the plan did not call for, is refused; a thin room with fewer is not', () => {
    const { setup, rooms } = seedsSetup();
    const first = setup.combatants.find(c => c.kind === 'monster') as MonsterSetupLike;
    setup.combatants.push({ ...first, id: 'extra', groupRole: 'solo' } as never);
    assert.ok(populationProvenance(setup, run(rooms)).problems.some(x => /did not call for/.test(x)));
    const { setup: s2 } = seedsSetup();
    const idx = s2.combatants.findIndex(c => c.kind === 'monster');
    s2.combatants.splice(idx, 1);
    assert.deepEqual(populationProvenance(s2, run(rooms)).problems, []);
  });
  it('a record from an older generator is not judged, and says so', () => {
    const { setup, rooms } = seedsSetup();
    const v = populationProvenance(setup, { ...run(rooms), delveGenVersion: 6 });
    assert.deepEqual(v.problems, []);
    assert.ok(v.note && /v7/.test(v.note));
  });
});

type MonsterSetupLike = { level: number; maxHp: number; defenses: { ac: number; fort: number; ref: number; will: number }; groupRole: string };
