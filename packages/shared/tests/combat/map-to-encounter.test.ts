/**
 * Rules battery — Forge map → engine encounter (Session B).
 *
 * Two halves:
 *
 *  (a) A hand-built two-room map (the smallest thing that has a wall, an
 *      edge door, a corridor, a garrison, hindering terrain, a trap and
 *      the Ward-stone) — every conversion rule asserted field by field,
 *      then driven through the real engine: a closed door stops an
 *      Explore, opening it wakes the room, and a footfall springs the
 *      trap.
 *
 *  (b) The REAL delve generator (packages/client/src/proving/delve.ts) on
 *      three seeds. The converted battlefield has to agree with the
 *      Forge's OWN path geometry (client measurePath) cell for cell —
 *      that parity is what lets the sim battery claim it is running the
 *      map the table will actually walk.
 *
 * Contract: ENGINE-SEMANTICS.md (Battlefield, delve phase machine).
 * Run: npx tsx --test packages/shared/tests/combat/map-to-encounter.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, ev, evs, pathTo, pc, runner, type Runner } from './harness.js';
import { createEncounter } from '../../src/combat/index.js';
import {
  MAP_CONVERSION_NOTES, doorFlanks, mapToBattlefield, mapToEncounter, mapToEncounterSetup,
  reachableFrom, unreachableRooms, type ForgeMapInput,
} from '../../src/proving/mapToEncounter.js';
import type { Monster } from '../../src/monsterTypes.js';
import type { EncounterState, PcSetup } from '../../src/combat/types.js';

// The real generator + the client's own movement geometry (tests may
// reach into the client; shared SOURCE never does). tsx resolves .js → .ts.
const { buildDelve } = await import('../../../client/src/proving/delve.js');
const { measurePath } = await import('../../../client/src/engine/measurePath.js');

// ── Fixtures: the smallest interesting Forge map ──────────────────────────

const CS = 64;

function rectKeys(x0: number, y0: number, x1: number, y1: number): string[] {
  const out: string[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push(`${x},${y}`);
  return out;
}

const ROOM_A = rectKeys(1, 1, 4, 4);          // entrance room
const CORRIDOR = ['5,2', '6,2', '7,2'];        // no room owns these
const ROOM_B = rectKeys(8, 1, 11, 4);          // the lair

/** A level-1 biter: the minimum statblock the kit compiler will run. */
function biter(id: string, name: string, over: Partial<Monster> = {}): Monster {
  return {
    id, name, level: 1, role: 'brute', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 8, wis: 10, cha: 8 },
    hp: 30, bloodiedValue: 15, ac: 15, fortitude: 14, reflex: 12, will: 12,
    speed: 6, speedModifiers: [],
    initiative: 2, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 0, senses: [], languages: ['Common'], skills: {},
    powers: [{
      id: `${id}-bite`, name: 'Bite', actionType: 'standard', usage: 'at-will',
      keywords: [], attackType: 'melee', range: 'Melee 1', targets: 'One creature',
      attackBonus: 6, defense: 'AC', hitDamage: '1d8+3 damage', sortOrder: 0,
    }],
    traits: [], equipment: [], alignment: 'Unaligned', xp: 100, tags: [],
    createdBy: '', createdAt: 0, updatedAt: 0,
    ...over,
  };
}

/** The Ward-stone the delve generator raises in a finale room. */
function wardStone(): Monster {
  return biter('ward-sb', 'Ward-stone', {
    role: 'controller', origin: 'elemental', type: 'animate',
    abilities: { str: 1, con: 10, dex: 1, int: 1, wis: 1, cha: 1 },
    hp: 30, bloodiedValue: 15, ac: 13, fortitude: 15, reflex: 11, will: 15,
    speed: 0, initiative: 0, powers: [], xp: 0,
  });
}

function miniMap(over: Partial<ForgeMapInput> = {}): ForgeMapInput {
  const tiles: Record<string, string> = {};
  for (const k of [...ROOM_A, ...CORRIDOR, ...ROOM_B]) tiles[k] = 'floor:flagstone';
  return {
    width: 13, height: 6, cellSize: CS,
    tiles,
    // One vertical wall on the x = 8 grid line, sealing rows 1–4.
    walls: [{ id: 'wall-b', x1: 8 * CS, y1: 1 * CS, x2: 8 * CS, y2: 5 * CS, type: 'normal' }],
    // position 0.375 puts the door's midpoint in row 2 → flanks (7,2)|(8,2).
    doors: [{ id: 'door-b', wallId: 'wall-b', position: 0.375, type: 'regular', state: 'closed', isLocked: false }],
    terrainMarkers: [
      { cell: '3,3', type: 'difficult', visible: true },
      { cell: '10,4', type: 'hindering', visible: true },
      { cell: '9,4', type: 'cover', visible: true },
      { cell: '2,4', type: 'difficult', visible: false },   // hidden marker: ignored
    ],
    traps: [{
      id: 'trap-spears', x: 9, y: 2, w: 1, h: 1, name: 'Spear Gauntlet',
      proving: {
        level: 1, defense: 'Reflex', attackBonus: 4, damage: '1d10+1',
        rider: 'slowed', perceptionDc: 12, disarmDc: 12, xp: 100,
      },
    }],
    tokens: [
      {
        id: 'mon-brute', name: 'Brute', x: 10, y: 2, size: 'medium', hidden: true,
        alignment: 'enemy', isPlayerControlled: false, elevation: 0,
        encounterLabel: 'Delve Room 3', monsterData: JSON.stringify(biter('sb-brute', 'Brute')),
      },
      {
        id: 'mon-biter', name: 'Biter', x: 10, y: 3, size: 'medium', hidden: true,
        alignment: 'enemy', isPlayerControlled: false, elevation: 0,
        encounterLabel: 'Delve Room 3', monsterData: JSON.stringify(biter('sb-biter', 'Biter')),
      },
      {
        id: 'ward-stone', name: 'Ward-stone', x: 11, y: 1, size: 'medium', hidden: true,
        isPlayerControlled: false, elevation: 0, encounterLabel: 'Delve Ward',
        maxHp: 30, currentHp: 30, monsterData: JSON.stringify(wardStone()),
      },
      {
        id: 'ally-scout', name: 'Scout', x: 2, y: 1, size: 'medium', hidden: false,
        alignment: 'ally', isPlayerControlled: true, characterId: 'char-1', elevation: 0,
        monsterData: JSON.stringify(biter('sb-scout', 'Scout')),
      },
    ],
    rooms: [
      { id: 'A', cells: ROOM_A, kind: 'entrance' },
      { id: 'B', cells: ROOM_B, kind: 'lair' },
    ],
    ...over,
  };
}

const hero = (over: Partial<PcSetup> = {}): PcSetup => pc('hero', {
  pos: { x: 2, y: 2, elev: 0 }, speed: 6, initiativeBonus: 10, perception: 0,
  roomId: 'room-A', ...over,
});

function miniEncounter(
  mapOver: Partial<ForgeMapInput> = {},
  opts: { skipTokenIds?: string[]; heroOver?: Partial<PcSetup> } = {},
): { state: EncounterState; run: Runner } {
  const setup = mapToEncounterSetup(miniMap(mapOver), {
    seed: 11,
    party: [hero(opts.heroOver ?? {})],
    ...(opts.skipTokenIds ? { skipTokenIds: opts.skipTokenIds } : {}),
  });
  const state = createEncounter(setup);
  return { state, run: runner(state, 5) };
}

// ── (a) The conversion rules ──────────────────────────────────────────────

describe('Forge map → Battlefield', () => {
  it('a cell with no tile is solid; a floor tile is not', () => {
    // GIVEN
    const { battlefield, warnings } = mapToBattlefield(miniMap());
    // THEN
    const blocked = new Set(battlefield.blocked);
    assert.equal(blocked.has('0,0'), true, 'the map border is rock');
    assert.equal(blocked.has('5,1'), true, 'beside the corridor is rock');
    assert.equal(blocked.has('2,2'), false, 'room A is floor');
    assert.equal(blocked.has('6,2'), false, 'the corridor is floor');
    assert.deepEqual(warnings, []);
  });

  it("a 'wall:' tile is solid too (the live walkability rule)", () => {
    // GIVEN
    const map = miniMap();
    map.tiles['3,3'] = 'wall:granite';
    // WHEN
    const { battlefield } = mapToBattlefield(map);
    // THEN
    assert.equal(battlefield.blocked.includes('3,3'), true);
  });

  it('terrain markers become difficult / hazard / cover, and hidden ones are ignored', () => {
    // GIVEN
    const { battlefield } = mapToBattlefield(miniMap());
    // THEN
    assert.deepEqual(battlefield.difficult, ['3,3']);
    assert.deepEqual(battlefield.hazard, ['10,4']);
    assert.deepEqual(battlefield.cover, ['9,4']);
    assert.deepEqual(battlefield.hazardDamage?.['10,4'], { amount: 5, type: 'fire' });
    assert.equal(battlefield.difficult.includes('2,4'), false, 'an invisible marker is not terrain');
  });

  it('the caller can set what hindering terrain does', () => {
    // GIVEN
    const { battlefield } = mapToBattlefield(miniMap(), { hazardDamage: { amount: 9, type: 'acid' } });
    // THEN
    assert.deepEqual(battlefield.hazardDamage?.['10,4'], { amount: 9, type: 'acid' });
  });

  it('a pixel wall becomes one engine segment per cell of its length', () => {
    // GIVEN — a vertical wall on the x = 8 line covering rows 1–4
    const { battlefield } = mapToBattlefield(miniMap());
    const segs = (battlefield.walls ?? []).map(w => `${w.a.x},${w.a.y}|${w.b.x},${w.b.y}`);
    // THEN
    assert.equal(segs.includes('7,1|8,1'), true);
    assert.equal(segs.includes('7,3|8,3'), true);
    assert.equal(segs.includes('7,4|8,4'), true);
    assert.equal(segs.length, 3, 'four rows minus the door row');
  });

  it('the door owns its edge: the wall under it is removed', () => {
    // GIVEN
    const { battlefield } = mapToBattlefield(miniMap());
    const segs = (battlefield.walls ?? []).map(w => `${w.a.x},${w.a.y}|${w.b.x},${w.b.y}`);
    // THEN — otherwise opening the door would leave a wall standing
    assert.equal(segs.includes('7,2|8,2'), false);
  });

  it('a door converts to an edge door between its two flank cells', () => {
    // GIVEN
    const { battlefield } = mapToBattlefield(miniMap());
    const door = battlefield.doors[0];
    // THEN
    assert.equal(door.id, 'door-b');
    assert.deepEqual(door.cells, [], 'an edge door occupies no cell');
    assert.deepEqual(door.edge, { a: { x: 7, y: 2 }, b: { x: 8, y: 2 } });
    assert.equal(door.state, 'closed');
  });

  it('the flank math matches the delve generator (flanksOf)', () => {
    // GIVEN — the same wall/position the generator would emit
    const horizontal = doorFlanks({ x1: 4 * CS, y1: 6 * CS, x2: 5 * CS, y2: 6 * CS }, 0.5, CS);
    const vertical = doorFlanks({ x1: 6 * CS, y1: 3 * CS, x2: 6 * CS, y2: 4 * CS }, 0.5, CS);
    // THEN
    assert.deepEqual(horizontal, { a: { x: 4, y: 5 }, b: { x: 4, y: 6 } });
    assert.deepEqual(vertical, { a: { x: 5, y: 3 }, b: { x: 6, y: 3 } });
  });

  it('a door between a room and a corridor reports that room on both sides', () => {
    // GIVEN — flank (7,2) is corridor (no room owns it), flank (8,2) is room B
    const { battlefield } = mapToBattlefield(miniMap());
    // THEN — the documented rule: the one room found fills both slots, so
    // opening the door still makes the lair wary (and wakes it if it was).
    assert.deepEqual(battlefield.doors[0].rooms, ['room-B', 'room-B']);
  });

  it('a door between two rooms reports both', () => {
    // GIVEN — the corridor is claimed by a third room
    const map = miniMap({
      rooms: [
        { id: 'A', cells: ROOM_A, kind: 'entrance' },
        { id: 'B', cells: ROOM_B, kind: 'lair' },
        { id: 'C', cells: CORRIDOR, kind: 'hall' },
      ],
    });
    // WHEN
    const { battlefield } = mapToBattlefield(map);
    // THEN
    assert.deepEqual(battlefield.doors[0].rooms, ['room-C', 'room-B']);
  });

  it('a locked door carries its DCs', () => {
    // GIVEN
    const map = miniMap();
    map.doors[0] = { ...map.doors[0], isLocked: true, lockDC: 17 };
    // WHEN
    const { battlefield } = mapToBattlefield(map);
    // THEN
    assert.equal(battlefield.doors[0].state, 'locked');
    assert.equal(battlefield.doors[0].lockDc, 17);
    assert.equal(battlefield.doors[0].forceDc, 17);
  });

  it('an unlocked door with no DC defaults to 20', () => {
    // GIVEN
    const { battlefield } = mapToBattlefield(miniMap());
    // THEN
    assert.equal(battlefield.doors[0].lockDc, 20);
    assert.equal(battlefield.doors[0].forceDc, 20);
  });

  it('every input room becomes a held RoomDef', () => {
    // GIVEN
    const { battlefield } = mapToBattlefield(miniMap());
    // THEN
    assert.deepEqual(battlefield.rooms.map(r => r.id), ['room-A', 'room-B']);
    assert.equal(battlefield.rooms.every(r => r.status === 'held'), true);
    assert.deepEqual(battlefield.rooms[1].cells, ROOM_B);
  });

  it('an ethereal wall is dropped (the engine has no sight-only wall)', () => {
    // GIVEN
    const map = miniMap();
    map.walls[0] = { ...map.walls[0], type: 'ethereal' };
    // WHEN
    const { battlefield, warnings } = mapToBattlefield(map);
    // THEN
    assert.deepEqual(battlefield.walls ?? [], []);
    assert.equal(warnings.some(w => w.includes('ethereal')), true, 'the door on it is reported');
  });

  it('a diagonal wall is skipped with a warning', () => {
    // GIVEN
    const map = miniMap();
    map.walls.push({ id: 'wall-diag', x1: 0, y1: 0, x2: 3 * CS, y2: 2 * CS, type: 'normal' });
    // WHEN
    const { warnings } = mapToBattlefield(map);
    // THEN
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].includes('not axis-aligned'), true);
  });

  it('a door on a wall that is not on the map is skipped with a warning', () => {
    // GIVEN
    const map = miniMap();
    map.doors.push({ id: 'door-ghost', wallId: 'nope', position: 0.5, state: 'closed' });
    // WHEN
    const { battlefield, warnings } = mapToBattlefield(map);
    // THEN
    assert.equal(battlefield.doors.length, 1);
    assert.equal(warnings.some(w => w.includes('door-ghost')), true);
  });

  it('an unknown terrain marker is reported once, not silently dropped', () => {
    // GIVEN
    const map = miniMap();
    map.terrainMarkers = [{ cell: '2,2', type: 'quicksand' }, { cell: '2,3', type: 'quicksand' }];
    // WHEN
    const { warnings } = mapToBattlefield(map);
    // THEN
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].includes('quicksand'), true);
  });

  it('the conversion is deterministic', () => {
    // GIVEN / WHEN
    const a = mapToEncounter(miniMap(), {});
    const b = mapToEncounter(miniMap(), {});
    // THEN
    assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
  });
});

describe('Forge map → monsters and objects', () => {
  it('enemy tokens compile into MonsterSetups placed on their cell', () => {
    // GIVEN
    const conv = mapToEncounter(miniMap(), {});
    // THEN
    assert.deepEqual(conv.monsters.map(m => m.id), ['mon-brute', 'mon-biter']);
    assert.deepEqual(conv.monsters[0].pos, { x: 10, y: 2, elev: 0 });
    assert.equal(conv.monsters[0].name, 'Brute', 'the token name wins over the statblock name');
    assert.equal(conv.monsters[0].powers.some(p => p.name === 'Bite'), true);
    assert.deepEqual(conv.warnings, []);
  });

  it('the token fog flag is not stealth', () => {
    // GIVEN — every delve token ships hidden: true (DM fog)
    const conv = mapToEncounter(miniMap(), {});
    // THEN
    assert.equal(conv.monsters.every(m => m.hidden === false), true);
  });

  it('a garrison starts unalerted, and joins its room', () => {
    // GIVEN
    const conv = mapToEncounter(miniMap(), {});
    const roomB = conv.battlefield.rooms.find(r => r.id === 'room-B');
    // THEN
    assert.equal(conv.monsters.every(m => m.alerted === false), true);
    assert.equal(conv.monsters.every(m => m.roomId === 'room-B'), true);
    assert.deepEqual(roomB?.members, ['mon-brute', 'mon-biter']);
    assert.deepEqual(conv.battlefield.rooms.find(r => r.id === 'room-A')?.members, []);
  });

  it('the caller can start the dungeon awake', () => {
    // GIVEN
    const conv = mapToEncounter(miniMap(), { alerted: true });
    // THEN
    assert.equal(conv.monsters.every(m => m.alerted === true), true);
  });

  it('ally / player-controlled tokens are never converted to monsters', () => {
    // GIVEN
    const conv = mapToEncounter(miniMap(), {});
    // THEN
    assert.equal(conv.monsters.some(m => m.id === 'ally-scout'), false);
    assert.deepEqual(conv.warnings, []);
  });

  it('skipTokenIds leaves those tokens out', () => {
    // GIVEN
    const conv = mapToEncounter(miniMap(), { skipTokenIds: ['mon-biter'] });
    // THEN
    assert.deepEqual(conv.monsters.map(m => m.id), ['mon-brute']);
    assert.deepEqual(conv.battlefield.rooms.find(r => r.id === 'room-B')?.members, ['mon-brute']);
  });

  it('an unreadable statblock is a warning, not a crash', () => {
    // GIVEN
    const map = miniMap();
    map.tokens[0] = { ...map.tokens[0], monsterData: '{ not json' };
    // WHEN
    const conv = mapToEncounter(map, {});
    // THEN
    assert.deepEqual(conv.monsters.map(m => m.id), ['mon-biter']);
    assert.equal(conv.warnings.length, 1);
    assert.equal(conv.warnings[0].includes('mon-brute'), true);
  });

  it('the Ward-stone is an objective, never a combatant', () => {
    // GIVEN
    const conv = mapToEncounter(miniMap(), {});
    const ward = conv.objects.find(o => o.kind === 'ward');
    // THEN
    assert.equal(conv.monsters.some(m => m.id === 'ward-stone'), false);
    assert.ok(ward);
    assert.equal(ward.label, 'Ward-stone');
    assert.equal(ward.hidden, false);
    assert.deepEqual(ward.cells, [{ x: 11, y: 1 }]);
    assert.equal(ward.hp, 30);
    assert.equal(ward.maxHp, 30);
    assert.deepEqual(ward.defenses, { ac: 13, fort: 15, ref: 11, will: 15 });
    assert.deepEqual(ward.buff, { attack: 1, side: 'enemy' });
    assert.equal(ward.roomId, 'room-B');
  });

  it('the ward buff is the caller\'s to set', () => {
    // GIVEN
    const conv = mapToEncounter(miniMap(), { wardBuff: 2 });
    // THEN
    assert.equal(conv.objects.find(o => o.kind === 'ward')?.buff?.attack, 2);
  });

  it('an automated trap becomes a hidden, armed plate with an attack power', () => {
    // GIVEN
    const conv = mapToEncounter(miniMap(), {});
    const trap = conv.objects.find(o => o.kind === 'trap');
    // THEN
    assert.ok(trap);
    assert.equal(trap.label, 'Spear Gauntlet');
    assert.equal(trap.hidden, true);
    assert.equal(trap.perceptionDc, 12);
    assert.equal(trap.xp, 100);
    assert.equal(trap.roomId, 'room-B');
    assert.deepEqual(trap.cells, [{ x: 9, y: 2 }]);
    assert.equal(trap.trap?.trigger, 'plate');
    assert.equal(trap.trap?.armed, true);
    assert.equal(trap.trap?.oneShot, true);
    assert.equal(trap.trap?.disarmSkill, 'Thievery');
    assert.equal(trap.trap?.disarmDc, 12);
    assert.equal(trap.trap?.attackBonus, 4);
    assert.deepEqual(trap.trap?.power.attack, { vs: 'ref', bonus: 4, kind: 'melee' });
    assert.deepEqual(trap.trap?.power.hit[0], { kind: 'damage', damage: { dice: '1d10+1', type: [] } });
    assert.deepEqual(trap.trap?.power.hit[1], { kind: 'condition', condition: 'slowed', duration: 'saveEnds' });
  });

  it('a multi-cell trap covers its whole rect', () => {
    // GIVEN
    const map = miniMap();
    map.traps![0] = { ...map.traps![0], w: 2, h: 2 };
    // WHEN
    const conv = mapToEncounter(map, {});
    // THEN
    assert.deepEqual(conv.objects.find(o => o.kind === 'trap')?.cells, [
      { x: 9, y: 2 }, { x: 10, y: 2 }, { x: 9, y: 3 }, { x: 10, y: 3 },
    ]);
  });

  it('a prone rider becomes knockProne', () => {
    // GIVEN
    const map = miniMap();
    map.traps![0] = { ...map.traps![0], proving: { ...map.traps![0].proving!, rider: 'prone' } };
    // WHEN
    const conv = mapToEncounter(map, {});
    // THEN
    assert.deepEqual(conv.objects.find(o => o.kind === 'trap')?.trap?.power.hit[1], { kind: 'knockProne' });
  });

  it('a DM-table trap with no automation is skipped with a warning', () => {
    // GIVEN
    const map = miniMap();
    map.traps = [{ id: 'trap-dm', x: 3, y: 3, name: 'Pit' }];
    // WHEN
    const conv = mapToEncounter(map, {});
    // THEN
    assert.equal(conv.objects.some(o => o.kind === 'trap'), false);
    assert.equal(conv.warnings.some(w => w.includes('trap-dm')), true);
  });

  it('roomIds maps plan room ids to engine room ids', () => {
    // GIVEN
    const conv = mapToEncounter(miniMap(), {});
    // THEN
    assert.deepEqual(conv.roomIds, { A: 'room-A', B: 'room-B' });
  });

  it('the notes record what the engine model cannot hold', () => {
    // THEN — Session C reads these before trusting a converted map
    assert.equal(MAP_CONVERSION_NOTES.length > 0, true);
    assert.equal(MAP_CONVERSION_NOTES.some(n => n.includes('ethereal')), true);
  });
});

// ── (a) The converted map, run through the real engine ────────────────────

describe('The converted map drives the delve phase machine', () => {
  it('mapToEncounterSetup opens in the exploration phase with delve defaults', () => {
    // GIVEN
    const { state, run } = miniEncounter();
    assert.equal(state.options.mode, 'delve');
    assert.equal(state.options.exploration, true);
    assert.equal(state.options.knockOutPolicy, 'kill');
    assert.equal(state.options.autoWipe, true);
    assert.equal(state.options.autoRolls?.saves, true);
    // WHEN
    run.start();
    // THEN
    assert.equal(run.state.phase, 'exploration');
    assert.equal(run.at('mon-brute').status.alerted, false);
  });

  it('the caller can override the delve defaults', () => {
    // GIVEN
    const setup = mapToEncounterSetup(miniMap(), {
      seed: 1, party: [hero()], options: { exploration: false, maxRounds: 5 },
    });
    // THEN
    assert.equal(setup.options.exploration, false);
    assert.equal(setup.options.maxRounds, 5);
    assert.equal(setup.options.mode, 'delve');
  });

  it('a closed door stops an Explore through it', () => {
    // GIVEN
    const { run } = miniEncounter();
    run.start();
    const path = pathTo(cell(2, 2), cell(8, 2));
    // WHEN
    const shut = run.check({ type: 'Explore', actorId: 'hero', path });
    // THEN — an edge door reads as a wall segment while it is closed
    assert.equal(shut.legal, false);
    assert.equal(shut.reasons.join(' ').includes('wall'), true, `reasons: ${shut.reasons.join('; ')}`);
    // …and the very same walk is legal once it is open
    const open = miniEncounter({ doors: [{ id: 'door-b', wallId: 'wall-b', position: 0.375, state: 'open' }] });
    open.run.start();
    assert.equal(open.run.check({ type: 'Explore', actorId: 'hero', path }).legal, true);
  });

  it('the corridor up to the door is walkable, and the lair stays asleep behind it', () => {
    // GIVEN
    const { run } = miniEncounter();
    run.start();
    // WHEN
    const events = run.do({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 2), cell(7, 2)) });
    // THEN
    assert.deepEqual(run.at('hero').pos, { x: 7, y: 2, elev: 0 });
    assert.equal(evs(events, 'Alerted').length, 0, 'a closed door blocks sight');
    assert.equal(run.at('mon-brute').status.alerted, false);
    assert.equal(run.state.phase, 'exploration');
  });

  it('opening the door from a flank cell wakes the room and starts the fight', () => {
    // GIVEN — the hero is in the corridor square beside the door
    const { run } = miniEncounter();
    run.start();
    run.do({ type: 'Explore', actorId: 'hero', path: pathTo(cell(2, 2), cell(7, 2)) });
    assert.equal(run.check({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-b' }).legal, true);
    // WHEN
    let events = run.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-b' });
    assert.equal(ev(events, 'DoorOpened').doorId, 'door-b');
    // …and, if sight alone did not do it, stepping across the threshold does
    if (!run.at('mon-brute').status.alerted) {
      events = [...events, ...run.do({ type: 'Explore', actorId: 'hero', path: [cell(8, 2)] })];
    }
    // THEN
    const alerted = evs(events, 'Alerted').find(a => a.combatantIds.includes('mon-brute'));
    assert.ok(alerted, 'the garrison was alerted');
    assert.equal(alerted.combatantIds.includes('mon-biter'), true, 'the whole room wakes together');
    assert.equal(alerted.roomId, 'room-B');
    assert.equal(run.at('mon-brute').status.alerted, true);
    assert.equal(['combat', 'surprise'].includes(run.state.phase), true, `phase ${run.state.phase}`);
    assert.equal(run.state.battlefield.rooms.find(r => r.id === 'room-B')?.status, 'alerted');
  });

  it('an open door is walkable', () => {
    // GIVEN
    const map = miniMap();
    map.doors[0] = { ...map.doors[0], state: 'open' };
    const setup = mapToEncounterSetup(map, { seed: 3, party: [hero({ pos: { x: 7, y: 2, elev: 0 } })] });
    const run = runner(createEncounter(setup), 5);
    run.start();
    // WHEN / THEN
    assert.equal(run.check({ type: 'Explore', actorId: 'hero', path: [cell(8, 2)] }).legal, true);
  });

  it('a footfall springs the plate', () => {
    // GIVEN — an empty lair (the garrison is skipped) and the hero on the
    // threshold, one square from the trap at (9,2)
    const { run } = miniEncounter(
      { doors: [{ id: 'door-b', wallId: 'wall-b', position: 0.375, state: 'open' }] },
      { skipTokenIds: ['mon-brute', 'mon-biter'], heroOver: { pos: { x: 8, y: 2, elev: 0 } } },
    );
    run.start();
    run.d20(19);
    // WHEN
    const events = run.do({ type: 'Explore', actorId: 'hero', path: [cell(9, 2)] });
    // THEN
    const sprung = ev(events, 'TrapSprung');
    assert.equal(sprung.objectId, 'trap-spears');
    assert.deepEqual(sprung.targetIds, ['hero']);
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(evs(events, 'DamageApplied').length, 1);
    assert.equal(run.at('hero').hp < run.at('hero').maxHp, true);
    // …and the rider lands as a real condition (Session D: the trap swings
    // through the attack pipeline as its own stationary attacker)
    assert.equal(evs(events, 'NotAutomated').length, 0);
    assert.equal(run.at('hero').conditions.some(c => c.kind === 'slowed'), true);
    assert.equal(ev(events, 'AttackResolved').attackerId, 'trap-spears');
    assert.equal(ev(events, 'AttackResolved').ca, false);
    // one-shot: it does not fire again
    assert.equal(run.state.objects['trap-spears'].trap?.armed, false);
  });

  it('a sharp-eyed hero spots the plate on approach and disarms it', () => {
    // GIVEN — passive Perception 10 + 8 = 18 against the trap's DC 12
    const { run } = miniEncounter(
      { doors: [{ id: 'door-b', wallId: 'wall-b', position: 0.375, state: 'open' }] },
      {
        skipTokenIds: ['mon-brute', 'mon-biter'],
        heroOver: { pos: { x: 8, y: 1, elev: 0 }, perception: 8, skills: { Perception: 8, Thievery: 8 } },
      },
    );
    run.start();
    // WHEN — walking within three squares reveals it
    const walk = run.do({ type: 'Explore', actorId: 'hero', path: [cell(8, 2)] });
    // THEN
    assert.equal(ev(walk, 'TrapRevealed').objectId, 'trap-spears');
    assert.equal(run.state.objects['trap-spears'].hidden, false);
    // WHEN — Thievery +8 against DC 12
    run.d20(15);
    const events = run.do({ type: 'DisarmTrap', actorId: 'hero', objectId: 'trap-spears' });
    // THEN
    const done = ev(events, 'TrapDisarmed');
    assert.equal(done.dc, 12);
    assert.equal(done.success, true);
    assert.equal(run.state.objects['trap-spears'].trap?.armed, false);
  });

  it('hindering terrain damages whoever steps in it', () => {
    // GIVEN — the hazard is at (10,4), the hero starts beside it
    const { run } = miniEncounter(
      { doors: [{ id: 'door-b', wallId: 'wall-b', position: 0.375, state: 'open' }] },
      { skipTokenIds: ['mon-brute', 'mon-biter'], heroOver: { pos: { x: 9, y: 4, elev: 0 } } },
    );
    run.start();
    // WHEN
    const events = run.do({ type: 'Explore', actorId: 'hero', path: [cell(10, 4)] });
    // THEN
    assert.equal(ev(events, 'HazardEntered').cell.x, 10);
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });
});

// ── (b) The real generator, three seeds ───────────────────────────────────

const SEEDS = [1, 2, 3];
const stubFetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };

type Delve = Awaited<ReturnType<typeof buildDelve>>;

const delveCache = new Map<string, Delve>();
/** 0.8.317: `genVersion` absent = the live default (v11); the held-out-secret check below pins the layouts it names. */
async function delveFor(seed: number, genVersion?: number): Promise<Delve> {
  const key = `${seed}/${genVersion ?? 'live'}`;
  const hit = delveCache.get(key);
  if (hit) return hit;
  const built = await buildDelve({
    seed, level: 1, partySize: 1, tier: 'adventurer',
    hostUid: 'net', name: 't', fetchers: stubFetchers,
    ...(genVersion ? { genVersion } : {}),
  });
  delveCache.set(key, built);
  return built;
}

function inputOf(delve: Delve): ForgeMapInput {
  const md = delve.mapData;
  return {
    width: md.grid.width, height: md.grid.height, cellSize: md.grid.cellSize,
    tiles: md.tiles, walls: md.walls, doors: md.doors,
    terrainMarkers: md.terrainMarkers, traps: md.traps, tokens: md.tokens,
    rooms: delve.roomCells, elevations: md.elevations,
  };
}

describe('The real delve generator converts and runs', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}: createEncounter accepts the converted delve`, async () => {
      // GIVEN
      const delve = await delveFor(seed);
      const spawn = delve.spawnCells[0];
      // WHEN
      const setup = mapToEncounterSetup(inputOf(delve), {
        seed, party: [pc('hero', { pos: { x: spawn.x, y: spawn.y, elev: 0 } })],
      });
      const state = createEncounter(setup);
      // THEN
      assert.equal(state.battlefield.width, delve.mapData.grid.width);
      assert.equal(Object.keys(state.combatants).length > 1, true, 'the delve fielded monsters');
      assert.equal(state.phase, 'setup');
      const run = runner(state, seed);
      run.start();
      assert.equal(run.state.phase, 'exploration');
    });

    it(`seed ${seed}: every statblock on the map compiles`, async () => {
      // GIVEN
      const delve = await delveFor(seed);
      // WHEN
      const conv = mapToEncounter(inputOf(delve), {});
      // THEN — nothing about a token/monster may end up in warnings
      const monsterWarnings = conv.warnings.filter(w => /token|statblock|ward/i.test(w));
      assert.deepEqual(monsterWarnings, []);
      assert.equal(conv.monsters.length, delve.mapData.tokens.filter(t => t.encounterLabel !== 'Delve Ward').length);
    });

    it(`seed ${seed}: every fight room becomes an engine room with a garrison`, async () => {
      // GIVEN
      const delve = await delveFor(seed);
      const conv = mapToEncounter(inputOf(delve), {});
      // THEN
      for (const planned of delve.rooms) {
        const engineId = conv.roomIds[String(planned.roomId)];
        assert.equal(engineId, `room-${planned.roomId}`);
        const room = conv.battlefield.rooms.find(r => r.id === engineId);
        assert.ok(room, `room ${engineId} exists`);
        assert.equal(room.members.length >= 1, true, `${engineId} has a garrison`);
        assert.equal(room.status, 'held');
        // Every token the delve assigned to the room is garrisoned there.
        for (const id of planned.tokenIds) assert.equal(room.members.includes(id), true, `${id} garrisons ${engineId}`);
      }
    });

    it(`seed ${seed}: every door stands between two floor cells`, async () => {
      // GIVEN
      const delve = await delveFor(seed);
      const conv = mapToEncounter(inputOf(delve), {});
      const blocked = new Set(conv.battlefield.blocked);
      // THEN — a door whose flank is rock can never be opened or walked
      for (const d of conv.battlefield.doors) {
        assert.ok(d.edge, `${d.id} is an edge door`);
        assert.equal(blocked.has(`${d.edge.a.x},${d.edge.a.y}`), false, `${d.id} flank a is floor`);
        assert.equal(blocked.has(`${d.edge.b.x},${d.edge.b.y}`), false, `${d.id} flank b is floor`);
        assert.equal(Math.abs(d.edge.a.x - d.edge.b.x) + Math.abs(d.edge.a.y - d.edge.b.y), 1);
      }
    });

    it(`seed ${seed}: the converted terrain walks exactly like the Forge's own`, async () => {
      // GIVEN — the engine's reachable set vs the client's A* over the SAME
      // walls and doors (all doors open: a delve party can open any of them)
      const delve = await delveFor(seed);
      const md = delve.mapData;
      const conv = mapToEncounter(inputOf(delve), {});
      const spawn = delve.spawnCells[0];
      const engineReach = reachableFrom(conv.battlefield, spawn);
      const blocked = new Set(conv.battlefield.blocked);
      const clientOpts = {
        width: md.grid.width, height: md.grid.height,
        blocked, difficult: new Set<string>(), diag15: false,
        // Squeeze cells: the converter blocks them (the engine has no size
        // gate on a cell), which is the client's own Medium-creature rule.
        narrow: new Set((md.terrainMarkers ?? []).filter(m => m.type === 'squeeze').map(m => m.cell)),
        fitsNarrow: false,
        walls: md.walls, doors: md.doors.map(d => ({ wallId: d.wallId, position: d.position, state: 'open' })),
        cellSize: md.grid.cellSize,
      };
      // THEN — same verdict for every room on the map
      for (const room of delve.roomCells) {
        const open = room.cells.filter(k => !blocked.has(k));
        if (open.length === 0) continue;
        const engineSees = open.some(k => engineReach.has(k));
        const clientSees = open.some(k => {
          const [x, y] = k.split(',').map(Number);
          return !measurePath(spawn, { x, y }, clientOpts).blocked;
        });
        assert.equal(engineSees, clientSees, `room ${room.id}: engine ${engineSees} vs Forge ${clientSees}`);
      }
    });
  }

  // 0.8.317: seed 3 under v10 (the layout this test was written on; v10 still lays the week-39 Gauntlet and every
  // lobby opened before the deploy), and under v11 seed 7 (a cave) and seed 4 (a manor, double doors) — each hides
  // a secret room, so the held-out check runs on both live generators.
  for (const [seed, genVersion] of [[3, 10], [7, 11], [4, 11]] as const) {
    it(`a delve the generator left connected is walkable end to end (seed ${seed}, v${genVersion})`, async () => {
      // GIVEN — the seed is connected apart from the secret room, whose door is
      // deliberately held out of the map until a Perception check finds it
      const delve = await delveFor(seed, genVersion);
      assert.ok(delve.secret, `seed ${seed} v${genVersion} holds a secret room out of the map`);
      const conv = mapToEncounter(inputOf(delve), {});
      const spawn = delve.spawnCells[0];
      // WHEN
      const reach = reachableFrom(conv.battlefield, spawn);
      const stranded = unreachableRooms(conv.battlefield, spawn);
      // THEN — all three fight rooms are reachable from the spawn square
      for (const planned of delve.rooms) {
        const room = conv.battlefield.rooms.find(r => r.id === `room-${planned.roomId}`);
        assert.ok(room);
        assert.equal(room.cells.some(k => reach.has(k)), true, `fight room ${planned.order} is reachable`);
        for (const id of room.members) {
          const m = conv.monsters.find(x => x.id === id);
          assert.ok(m);
          assert.equal(reach.has(`${m.pos.x},${m.pos.y}`), true, `${m.name} can be reached`);
        }
      }
      // …and the only room the party cannot walk to is the hidden treasure
      // room the generator gated on purpose.
      assert.deepEqual(stranded, [`room-${delve.secret?.roomId}`]);
    });
  }
});
