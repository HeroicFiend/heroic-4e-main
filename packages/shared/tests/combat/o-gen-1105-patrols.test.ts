/**
 * 0.8.351 (lane O-GEN; Nov 5 decision 10) — patrols that SEARCH, CHASE, OPEN DOORS, RESUME their beat, and walk as a
 * Large body (engine/patrols.ts, proving/brainPatrol.ts).
 *
 * Map (30 × 14): entrance x0–4 y0–4 · passage A y2 x5–12 · passage B x12 y2–11 · passage C y11 x12–25 (a closed door
 * across C at (18,11)|(19,11)) · room-2 x26–29 y8–13 behind a closed door (25,11)|(26,11) · a two-wide hall H y5–6
 * x14–27 (for the Large walker) joined to B at x13. Walls are solid squares.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { seededRng } from '../../src/combat/rng.js';
import type { Battlefield, Cell, EncounterSetup, EncounterState } from '../../src/combat/types.js';
import { heroParty } from '../../src/proving/heroFixtures.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import { delveOptions } from '../../src/proving/mapToEncounter.js';
import { nextCommand } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { patrolDistanceField, PATROL_HEARING } from '../../src/combat/engine/patrols.js';
import { buildTerrain } from '../../src/combat/geometry.js';

const W = 30, H = 14;
function battlefield(opts: { midDoor?: 'closed' | 'locked' | 'none' } = {}): Battlefield {
  const floor = new Set<string>();
  const entrance: string[] = [], room2: string[] = [];
  for (let x = 0; x <= 4; x++) for (let y = 0; y <= 4; y++) { floor.add(`${x},${y}`); entrance.push(`${x},${y}`); }
  for (let x = 5; x <= 12; x++) floor.add(`${x},2`);
  for (let y = 2; y <= 11; y++) floor.add(`12,${y}`);
  for (let x = 12; x <= 25; x++) floor.add(`${x},11`);
  for (let x = 13; x <= 27; x++) for (const y of [5, 6]) floor.add(`${x},${y}`);
  for (let x = 26; x <= 29; x++) for (let y = 8; y <= 13; y++) { floor.add(`${x},${y}`); room2.push(`${x},${y}`); }
  const blocked: string[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!floor.has(`${x},${y}`)) blocked.push(`${x},${y}`);
  const doors: Battlefield['doors'] = [{ id: 'door-2', cells: [], edge: { a: { x: 25, y: 11 }, b: { x: 26, y: 11 } }, state: 'closed', rooms: ['room-2', 'room-2'] }];
  if ((opts.midDoor ?? 'closed') !== 'none') doors.push({ id: 'door-mid', cells: [], edge: { a: { x: 18, y: 11 }, b: { x: 19, y: 11 } }, state: opts.midDoor === 'locked' ? 'locked' : 'closed' });
  return {
    width: W, height: H, blocked, difficult: [], hazard: [], cover: [], superiorCover: [], doors,
    rooms: [
      { id: 'entrance', cells: entrance, status: 'cleared', members: [] },
      { id: 'room-2', cells: room2, status: 'held', members: ['guard', 'walker'] },
    ],
  } as Battlefield;
}
/** C, east to west, through the middle door: (24,11) … (14,11). */
const ROUTE_C: Cell[] = [24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14].map(x => ({ x, y: 11 }));

function setup(opts: { heroAt?: Cell; midDoor?: 'closed' | 'locked' | 'none'; route?: Cell[]; walkerAt?: Cell; large?: boolean } = {}): EncounterSetup {
  const at = opts.heroAt ?? { x: 2, y: 2 };
  const party = heroParty(3, ['striker'], [{ x: at.x, y: at.y, elev: 0 }], { idPrefix: 'hero' });
  party[0].controller = 'host';
  const guard = quickMonsterSetup(3, 'soldier', 'standard', { id: 'guard', pos: { x: 28, y: 12, elev: 0 }, roomId: 'room-2', alerted: false });
  const route = (opts.route ?? ROUTE_C).map(c => ({ ...c }));
  const walkerAt = opts.walkerAt ?? route[0];
  const walker = quickMonsterSetup(3, 'brute', 'standard', { id: 'walker', pos: { x: walkerAt.x, y: walkerAt.y, elev: 0 }, roomId: 'room-2', alerted: false });
  if (opts.large) walker.size = 'large';
  walker.patrol = { route, i: Math.max(0, route.findIndex(c => c.x === walkerAt.x && c.y === walkerAt.y)), dir: 1 };
  return { seed: 5, battlefield: battlefield({ midDoor: opts.midDoor }), combatants: [...party, guard, walker], objects: [], options: delveOptions() };
}
function start(s: EncounterSetup): EncounterState {
  return execute(createEncounter(s), { type: 'StartEncounter', actorId: 'host' }, seededRng(2)).state;
}
const pos = (s: EncounterState, id: string): string => `${s.combatants[id].pos.x},${s.combatants[id].pos.y}`;
const heroId = (s: EncounterState): string => Object.values(s.combatants).find(c => c.kind === 'pc')!.id;
/** One square of exploring, back and forth inside the entrance (out of sight of every passage but A's mouth). */
function shuffle(s: EncounterState, n: number): EncounterState {
  const rng = seededRng(9);
  for (let i = 0; i < n && s.phase === 'exploration'; i++) {
    const h = s.combatants[heroId(s)];
    const to = { x: h.pos.x === 1 ? 2 : 1, y: h.pos.y };
    const res = execute(s, { type: 'Explore', actorId: h.id, path: [to] }, rng);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    s = res.state;
  }
  return s;
}

describe('O-GEN patrols: doors on the beat', () => {
  it('a closed door on its route is opened and walked through (0.8.348 turned it round)', () => {
    let s = start(setup());
    assert.equal(s.battlefield.doors.find(d => d.id === 'door-mid')!.state, 'closed');
    s = shuffle(s, 4);   // 8 squares of clock: 24 → 19, open (1), 19 → 18 …
    assert.equal(s.battlefield.doors.find(d => d.id === 'door-mid')!.state, 'open', 'the patrol opened the door on its beat');
    assert.ok(s.combatants['walker'].pos.x <= 18, `it walked through (${pos(s, 'walker')})`);
    assert.equal(s.combatants['walker'].status.alerted, false);
  });

  it('a LOCKED door on its route still turns it round', () => {
    let s = start(setup({ midDoor: 'locked' }));
    s = shuffle(s, 4);
    assert.equal(s.battlefield.doors.find(d => d.id === 'door-mid')!.state, 'locked');
    assert.ok(s.combatants['walker'].pos.x >= 19, `it never crossed (${pos(s, 'walker')})`);
  });
});

describe('O-GEN patrols: search, and resume the beat', () => {
  it('hears a hero open a door within earshot, and keeps the square', () => {
    // The walker's beat is the east end of C (24,11)–(21,11); the hero, at the middle door's west square (18,11) and
    // out of the walker's sight behind the closed leaf, opens it.
    let s = start(setup({ heroAt: { x: 18, y: 11 }, walkerAt: { x: 24, y: 11 }, route: ROUTE_C.slice(0, 4) }));
    assert.equal(s.phase, 'exploration');
    const res = execute(s, { type: 'OpenDoor', actorId: heroId(s), doorId: 'door-mid' }, seededRng(3));
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    s = res.state;
    const w = s.combatants['walker'];
    // The open door puts the two in each other's sight down C — a fight — or the walker heard it and searches there.
    assert.ok(w.status.alerted || (w.patrol!.mode === 'search' && w.patrol!.lastSeen?.x === 18), `heard it (${JSON.stringify({ alerted: w.status.alerted, mode: w.patrol!.mode, last: w.patrol!.lastSeen })})`);
    assert.deepEqual(w.patrol!.lastSeen, { x: 18, y: 11 }, 'the square it heard (or saw) the hero on');
  });

  it('a hero door heard from behind a wall: the patrol walks to it on the clock', () => {
    // The hero opens room-2's door? No — the middle door from its WEST side is in the walker's line down C. Use a
    // walker in the hall H instead (out of C's line), within earshot of the middle door.
    const route = [{ x: 22, y: 5 }, { x: 21, y: 5 }, { x: 20, y: 5 }, { x: 19, y: 5 }];
    let s = start(setup({ heroAt: { x: 18, y: 11 }, walkerAt: route[0], route }));
    s = execute(s, { type: 'OpenDoor', actorId: heroId(s), doorId: 'door-mid' }, seededRng(3)).state;
    const w0 = s.combatants['walker'];
    assert.equal(w0.status.alerted, false, 'the hall is out of sight of C');
    // 0.8.353 (O-GEN2): the sound travels by the floor now — 19 squares round by C, B and H, past a door's 12 — so the
    // walker six squares away through rock does NOT hear it (0.8.351 heard it through the rock). The walk round by the
    // passages is still the search's: point it there by hand, as a sound it did hear would.
    assert.equal(w0.patrol!.mode ?? 'route', 'route', 'not heard through the rock');
    s = structuredClone(s);
    s.combatants['walker'].patrol!.mode = 'search';
    s.combatants['walker'].patrol!.lastSeen = { x: 18, y: 11 };
    // The hero steps back west along C, a square at a time; the walker comes round by H, B and C.
    const rng = seededRng(5);
    let met = false;
    for (let i = 0; i < 20 && !met; i++) {
      const h = s.combatants[heroId(s)];
      const to = { x: h.pos.x <= 14 ? h.pos.x + 1 : h.pos.x - 1, y: 11 };
      s = execute(s, { type: 'Explore', actorId: h.id, path: [to] }, rng).state;
      met = s.phase !== 'exploration';
    }
    assert.ok(met, `the search found the hero (walker ${pos(s, 'walker')}, mode ${s.combatants['walker'].patrol!.mode})`);
    assert.equal(s.combatants['walker'].status.alerted, true);
  });

  it('a search that finds nobody walks back to the beat and takes it up again', () => {
    let s = start(setup());
    s = structuredClone(s);
    // It heard something at the top of B (12,4) — out of the hero's sight in the entrance.
    s.combatants['walker'].patrol!.mode = 'search';
    s.combatants['walker'].patrol!.lastSeen = { x: 12, y: 5 };
    const seen: string[] = [];
    for (let i = 0; i < 30 && s.phase === 'exploration'; i++) {
      s = shuffle(s, 1);
      seen.push(`${s.combatants['walker'].patrol!.mode ?? 'route'}@${pos(s, 'walker')}`);
    }
    const w = s.combatants['walker'];
    assert.ok(seen.some(x => x.startsWith('return')), `it turned back (${seen.join(' ')})`);
    assert.ok(seen.some(x => x.startsWith('search@12,') || x.startsWith('return@12,')), `it got to B (${seen.join(' ')})`);
    assert.equal(w.patrol!.mode, 'route', `it resumed its beat (${seen.join(' ')})`);
    assert.ok(ROUTE_C.some(c => c.x === w.pos.x && c.y === w.pos.y), 'on its route');
    assert.deepEqual(w.patrol!.route[w.patrol!.i], { x: w.pos.x, y: w.pos.y }, 'the beat picks up from the square it stands on');
  });

  it('only patrols within earshot hear, and an alerted one is not sent searching', () => {
    let s = start(setup());
    s = structuredClone(s);
    s.combatants[heroId(s)].pos = { x: 2, y: 2, elev: 0 };
    s.combatants['walker'].pos = { x: 24, y: 11, elev: 0 };
    assert.ok(Math.max(24 - 2, 11 - 2) > PATROL_HEARING);
    // The entrance has no door; spring nothing — read the rule through the distance only.
    s.combatants['walker'].patrol!.mode = undefined;
    s = shuffle(s, 1);
    assert.equal(s.combatants['walker'].patrol!.mode ?? 'route', 'route');
  });
});

describe('O-GEN patrols: a fight elsewhere is heard, and the beat resumes after it', () => {
  it('a fight breaking out within earshot sends the unalerted patrol to the spot once the fight is over', () => {
    // A lone guard in the passage at (12,6) — its own "room" — starts a fight with the hero at (12,3).
    const su = setup({ heroAt: { x: 12, y: 3 }, walkerAt: { x: 24, y: 11 }, route: ROUTE_C.slice(0, 5), midDoor: 'none' });
    su.battlefield.rooms.push({ id: 'post', cells: ['12,6'], status: 'held', members: ['picket'] } as Battlefield['rooms'][number]);
    su.combatants.push(quickMonsterSetup(1, 'artillery', 'minion', { id: 'picket', pos: { x: 12, y: 6, elev: 0 }, roomId: 'post', alerted: false }));
    let s = start(su);
    s = execute(s, { type: 'Explore', actorId: heroId(s), path: [{ x: 12, y: 4 }] }, seededRng(8)).state;
    assert.ok(s.phase === 'combat' || s.phase === 'surprise', `the picket and the hero see each other (${s.phase})`);
    const w = s.combatants['walker'];
    assert.equal(w.status.alerted, false, 'the patrol is not in that fight');
    assert.equal(w.patrol!.mode, 'search', 'it heard the fight');
    const during = pos(s, 'walker');
    // End the fight: the picket falls.
    s = execute(s, { type: 'SetHp', actorId: 'host', targetId: 'picket', hp: 0 }, seededRng(1)).state;
    for (let i = 0; i < 10 && s.phase !== 'exploration'; i++) {
      const turn = s.order[s.turnIndex];
      s = execute(s, { type: 'EndTurn', actorId: turn }, seededRng(1)).state;
    }
    assert.equal(s.phase, 'exploration', 'the fight is over');
    assert.equal(pos(s, 'walker'), during, 'nobody walks the beat during a fight');
    // The hero steps back and forth at the top of B; the patrol comes up C and B toward the fight's square.
    const before = s.combatants['walker'].pos.x;
    const rng = seededRng(4);
    for (let i = 0; i < 3 && s.phase === 'exploration'; i++) {
      const h = s.combatants[heroId(s)];
      const r = execute(s, { type: 'Explore', actorId: h.id, path: [{ x: 12, y: h.pos.y === 4 ? 3 : 4 }] }, rng);
      assert.equal(r.legality.legal, true, r.legality.reasons.join('|'));
      s = r.state;
    }
    const after = s.combatants['walker'];
    assert.ok(after.status.alerted || after.pos.x < before, `it came looking (${pos(s, 'walker')}, ${s.phase})`);
  });
});

describe('O-GEN patrols: a Large body (2x2)', () => {
  /** Along the two-wide hall H, top-left squares (26,5) … (14,5). */
  const ROUTE_H: Cell[] = [26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14].map(x => ({ x, y: 5 }));

  it('walks its whole footprint down a two-wide hall', () => {
    let s = start(setup({ route: ROUTE_H, large: true }));
    assert.equal(s.combatants['walker'].sizeCells, 2);
    s = shuffle(s, 3);
    assert.equal(pos(s, 'walker'), `${26 - 6},5`, 'six squares in three ticks, footprint and all');
  });

  it('cannot squeeze its 2x2 body into a one-wide passage: the distance field has no square for it there', () => {
    const s = start(setup({ route: ROUTE_H, large: true }));
    const t = buildTerrain(s.battlefield);
    const field = patrolDistanceField(s, t, 2, [{ x: 14, y: 5 }]);
    assert.ok(field.has('20,5'), 'the hall is open to it');
    assert.ok(!field.has('12,8'), 'passage B (one wide) is not');
    const small = patrolDistanceField(s, t, 1, [{ x: 14, y: 5 }]);
    assert.ok(small.has('12,8'), 'a Medium body fits B');
  });
});

describe('O-GEN patrols: the chase in a fight (brain)', () => {
  it('an alerted patrol that has lost sight of the party makes for the square it last saw one on, by the way', () => {
    let s = start(setup({ heroAt: { x: 2, y: 2 }, midDoor: 'none' }));
    s = structuredClone(s);
    // Put the walker in a fight it cannot see the hero in: alert it by hand, the hero last seen at the top of B.
    const res = execute(s, { type: 'Alert', actorId: 'host', roomId: 'room-2', reason: 'manual' }, seededRng(6));
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    s = res.state;
    assert.ok(s.phase === 'combat' || s.phase === 'surprise', `a fight (${s.phase})`);
    s = structuredClone(s);
    const w = s.combatants['walker'];
    w.pos = { x: 22, y: 11, elev: 0 };
    w.patrol!.lastSeen = { x: 12, y: 4 };
    s.turnIndex = s.order.indexOf('walker');
    w.actions.standard = 1; w.actions.move = 1; w.actions.minor = 1;
    const step = nextCommand(s, 'walker', mulberry32(1));
    assert.ok(step, 'it plans something');
    assert.equal(step!.command.type, 'Move', step!.rationale);
    assert.match(step!.rationale, /searches toward|hunts/);
    const path = (step!.command as { path: Cell[] }).path;
    const end = path[path.length - 1];
    assert.ok(end.x < 22, `it heads west down C toward B (${end.x},${end.y})`);
  });
});

describe('O-GEN: any creature stuck a wall away makes its way round (brain fallback)', () => {
  it('a monster in the hall with the hero a wall below it sets off round by B instead of standing at the wall', () => {
    let s = start(setup({ heroAt: { x: 2, y: 2 }, midDoor: 'none' }));
    s = execute(s, { type: 'Alert', actorId: 'host', roomId: 'room-2', reason: 'manual' }, seededRng(6)).state;
    assert.ok(s.phase === 'combat' || s.phase === 'surprise');
    s = structuredClone(s);
    const w = s.combatants['walker'];
    delete w.patrol;                                    // an ordinary monster now
    // Straight above the hero, a wall between: every square it can reach is FARTHER as the crow flies (the hall runs
    // west to B), so the old rules stood it at the wall.
    w.pos = { x: 24, y: 6, elev: 0 };
    const h = s.combatants[heroId(s)];
    h.pos = { x: 24, y: 11, elev: 0 };
    if (!h.status.seenBy.includes('enemy')) h.status.seenBy.push('enemy');
    s.turnIndex = s.order.indexOf('walker');
    w.actions.standard = 1; w.actions.move = 1; w.actions.minor = 1;
    const step = nextCommand(s, 'walker', mulberry32(1));
    assert.ok(step && step.command.type === 'Move', `it moves (${step?.rationale})`);
    assert.match(step!.rationale, /makes its way toward/, JSON.stringify(step!.command));
    const path = (step!.command as { path: Cell[] }).path;
    assert.ok(path[path.length - 1].x < 24, `it sets off west along the hall, toward B (${JSON.stringify(path[path.length - 1])})`);
  });
});
