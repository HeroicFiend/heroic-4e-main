/**
 * 0.8.348 (lane G-GEN, Session G roadmap) — PATROLS on the exploration clock.
 *
 * A patrol is a garrison member walking a passage (`Combatant.patrol`): every exploration tick the party's moves take,
 * each unalerted patrol walks PATROL_SQUARES_PER_TICK squares of its route, back and forth, never into a wall, a
 * closed door or another creature (it turns round instead). When it sees a hero — or a hero sees it — its whole home
 * room wakes (`alertRoomOf`), which is how a patrol raises the alarm. Only setups that name a patrol carry one.
 *
 * Map (24 × 12):  entrance x0–4 y0–4 · passage A y2 x5–10 · passage B x10 y2–10 · passage C y10 x10–18 ·
 *                 room-2 x19–23 y7–11 behind a closed door (18,10)|(19,10). The patrol walks C west and B north.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import type { Battlefield, Cell, EncounterSetup, EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { PATROL_SQUARES_PER_TICK } from '../../src/combat/engine/turns.js';
import { delveOptions, mapToEncounter } from '../../src/proving/mapToEncounter.js';

const W = 24, H = 12;
function battlefield(): Battlefield {
  const floor = new Set<string>();
  const entrance: string[] = [], room2: string[] = [];
  for (let x = 0; x <= 4; x++) for (let y = 0; y <= 4; y++) { floor.add(`${x},${y}`); entrance.push(`${x},${y}`); }
  for (let x = 5; x <= 10; x++) floor.add(`${x},2`);
  for (let y = 2; y <= 10; y++) floor.add(`10,${y}`);
  for (let x = 10; x <= 18; x++) floor.add(`${x},10`);
  for (let x = 19; x <= 23; x++) for (let y = 7; y <= 11; y++) { floor.add(`${x},${y}`); room2.push(`${x},${y}`); }
  const blocked: string[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!floor.has(`${x},${y}`)) blocked.push(`${x},${y}`);
  return {
    width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [],
    doors: [{ id: 'door-2', cells: [], edge: { a: { x: 18, y: 10 }, b: { x: 19, y: 10 } }, state: 'closed', rooms: ['room-2', 'room-2'] }],
    rooms: [
      { id: 'entrance', cells: entrance, status: 'cleared', members: [] },
      { id: 'room-2', cells: room2, status: 'held', members: ['guard', 'walker'] },
    ],
  } as Battlefield;
}
/** C west then B north: (17,10) … (10,10), (10,9) … (10,5). */
const ROUTE: Cell[] = [...[17, 16, 15, 14, 13, 12, 11, 10].map(x => ({ x, y: 10 })), ...[9, 8, 7, 6, 5].map(y => ({ x: 10, y }))];

function setup(opts: { patrol?: boolean; heroAt?: Cell } = {}): EncounterSetup {
  const at = opts.heroAt ?? { x: 2, y: 2 };
  const party = heroParty(3, ['striker'], [{ x: at.x, y: at.y, elev: 0 }], { idPrefix: 'hero' });
  party[0].controller = 'host';
  const guard = quickMonsterSetup(3, 'soldier', 'standard', { id: 'guard', pos: { x: 22, y: 9, elev: 0 }, roomId: 'room-2', alerted: false });
  const walker = quickMonsterSetup(3, 'skirmisher', 'standard', { id: 'walker', pos: { x: 17, y: 10, elev: 0 }, roomId: 'room-2', alerted: false });
  if (opts.patrol !== false) walker.patrol = { route: ROUTE.map(c => ({ ...c })), i: 0, dir: 1 };
  return { seed: 5, battlefield: battlefield(), combatants: [...party, guard, walker], objects: [], options: delveOptions() };
}
function start(s: EncounterSetup): EncounterState {
  return execute(createEncounter(s), { type: 'StartEncounter', actorId: 'host' }, seededRng(2)).state;
}
const pos = (s: EncounterState, id: string): string => `${s.combatants[id].pos.x},${s.combatants[id].pos.y}`;
/** One square of exploring, back and forth inside the entrance (out of sight of the passages' far ends). */
function shuffle(s: EncounterState, n: number): EncounterState {
  const rng = seededRng(9);
  for (let i = 0; i < n && s.phase === 'exploration'; i++) {
    const h = s.combatants['hero-1'] ?? Object.values(s.combatants).find(c => c.kind === 'pc')!;
    const to = { x: h.pos.x === 1 ? 2 : 1, y: h.pos.y };
    const res = execute(s, { type: 'Explore', actorId: h.id, path: [to] }, rng);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    s = res.state;
  }
  return s;
}
const heroId = (s: EncounterState): string => Object.values(s.combatants).find(c => c.kind === 'pc')!.id;

describe('patrols on the exploration clock', () => {
  it('the setup carries the patrol onto the combatant, and nothing else has one', () => {
    const s = start(setup());
    assert.equal(s.phase, 'exploration');
    assert.deepEqual(s.combatants['walker'].patrol?.route.length, ROUTE.length);
    assert.equal(s.combatants['guard'].patrol, undefined);
    assert.equal(s.combatants[heroId(s)].patrol, undefined);
  });

  it(`walks ${PATROL_SQUARES_PER_TICK} squares of its route per exploration tick`, () => {
    let s = start(setup());
    assert.equal(pos(s, 'walker'), '17,10');
    s = shuffle(s, 1);
    assert.equal(pos(s, 'walker'), `${17 - PATROL_SQUARES_PER_TICK},10`);
    s = shuffle(s, 2);
    assert.equal(pos(s, 'walker'), `${17 - 3 * PATROL_SQUARES_PER_TICK},10`);
    assert.equal(s.combatants['walker'].status.alerted, false, 'unseen, it keeps walking');
  });

  it('a patrol without a route — the same monster with no patrol — stays put', () => {
    let s = start(setup({ patrol: false }));
    s = shuffle(s, 4);
    assert.equal(pos(s, 'walker'), '17,10');
  });

  it('turns round at the end of its beat, and at a creature in the way', () => {
    let s = start(setup({ heroAt: { x: 1, y: 2 } }));
    // Stand an ally's body in the passage at (10,8): the patrol must turn there, not walk through it.
    s = structuredClone(s);
    s.combatants['guard'].pos = { x: 10, y: 8, elev: 0 };
    s = shuffle(s, 5);   // 8 squares: (17,10) → (10,10) → (10,9); the 9th, (10,8), is held — it turns round
    const w = s.combatants['walker'];
    assert.ok(w.patrol!.dir === -1 || w.status.alerted, `it turned (${pos(s, 'walker')}, dir ${w.patrol!.dir})`);
    assert.notEqual(pos(s, 'walker'), '10,8');
  });

  it('seeing the party, it wakes its whole garrison and the fight begins', () => {
    // The hero waits at the corner of passages A and B, looking down B; the patrol comes up B into view.
    let s = start(setup({ heroAt: { x: 10, y: 2 } }));
    assert.equal(s.phase, 'exploration', 'nothing in view at the start');
    const rng = seededRng(4);
    for (let i = 0; i < 12 && s.phase === 'exploration'; i++) {
      const h = s.combatants[heroId(s)];
      const to = { x: h.pos.x === 10 ? 9 : 10, y: 2 };
      s = execute(s, { type: 'Explore', actorId: h.id, path: [to] }, rng).state;
    }
    assert.ok(s.phase === 'combat' || s.phase === 'surprise', `the patrol raised the alarm (phase ${s.phase})`);
    assert.equal(s.combatants['walker'].status.alerted, true);
    assert.equal(s.combatants['guard'].status.alerted, true, 'the garrison behind its closed door wakes with it');
    const room = s.battlefield.rooms.find(r => r.id === 'room-2')!;
    assert.equal(room.status, 'alerted');
  });

  it('an alerted patrol walks no more on the clock (the fight moves it, not the beat)', () => {
    let s = start(setup());
    s = structuredClone(s);
    s.combatants['walker'].status.alerted = true;
    const before = pos(s, 'walker');
    s = shuffle(s, 2);
    assert.equal(pos(s, 'walker'), before);
  });
});

describe('patrols from a delve map (mapToEncounter)', () => {
  it('a patrol token is its home room\'s garrison and carries its route', () => {
    const tiles: Record<string, string> = {};
    for (let x = 0; x < 6; x++) for (let y = 0; y < 3; y++) tiles[`${x},${y}`] = 'stone';
    const monster = JSON.stringify({ name: 'Orc', level: 3, role: 'Skirmisher', groupRole: 'Standard', hp: 40, ac: 17, fortitude: 15, reflex: 15, will: 13, speed: 6, initiative: 3, powers: [{ name: 'Axe', usage: 'At-Will', action: 'Standard', attack: { bonus: 8, vs: 'AC' }, hit: '1d8+4 damage', range: 'melee 1' }] });
    const conv = mapToEncounter({
      width: 6, height: 3, cellSize: 64, tiles, walls: [], doors: [], terrainMarkers: [], traps: [],
      tokens: [{ id: 'orc-1', name: 'Orc', x: 1, y: 1, monsterData: monster, alignment: 'enemy', patrol: { route: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }], homeRoomId: 7 } }],
      rooms: [{ id: 7, cells: ['5,0', '5,1', '5,2'] }],
    });
    const orc = conv.monsters.find(m => m.id === 'orc-1');
    assert.ok(orc, conv.warnings.join(' | '));
    assert.equal(orc!.roomId, 'room-7', 'standing in the passage, it still belongs to room 7');
    assert.deepEqual(orc!.patrol, { route: [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }], i: 0, dir: 1 });
    assert.ok(conv.battlefield.rooms.find(r => r.id === 'room-7')!.members.includes('orc-1'));
  });
});
