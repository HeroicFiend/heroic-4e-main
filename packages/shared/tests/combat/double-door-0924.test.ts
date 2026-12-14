/**
 * 0.8.317 round 2 (delve generator v11) — the DOUBLE door: one door across two adjacent squares of a wall.
 *
 * The maintainer: "a bigger mansion type setting might have only double door entrances and 2 to 4 wide hallways". The
 * engine's edge door was one wall edge with a half-cell aperture everywhere it was read; a double door is ONE
 * `DoorDef` (one id, one state) that carries both of its edges in `edges` (`edge` stays the first leaf):
 *
 *   · closed or locked, BOTH edges are wall — movement, line of sight and line of effect alike;
 *   · open, both edges are clear — a creature walks through either square, or diagonally through the middle;
 *   · open / close / pick / force act on the door ONCE — one command, one event, both leaves;
 *   · a creature standing in ANY of the four squares the double doorway joins reaches it.
 *
 * Single doors are untouched: `doorEdges` of a door without `edges` is `[edge]`.
 *
 * Run: npx tsx --test packages/shared/tests/combat/double-door-0924.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { doorInReach, doorReachSquares, outOfReachReason } from '../../src/combat/engine.js';
import { buildTerrain, doorEdges, hasLineOfSight, stepBlocked } from '../../src/combat/geometry.js';
import { view } from '../../src/combat/view.js';
import { mapToBattlefield, doorEdgesOf, doorFlanks } from '../../src/proving/mapToEncounter.js';
import { exploreGraph, exploreStepOk } from '../../src/proving/hostLoop.js';
import { arena, encounter, ev, evs, pc, rect, runner } from './harness.js';
import type { Battlefield, DoorDef, WallSegment } from '../../src/combat/index.js';

type Cell = { x: number; y: number };
const c = (x: number, y: number): Cell => ({ x, y });

/** The two leaves: the wall between x = 5 and x = 6, at rows 5 and 6. */
const LEAF_A = { a: c(5, 5), b: c(6, 5) };
const LEAF_B = { a: c(5, 6), b: c(6, 6) };

/** Hall (1..5) | lair (6..10), an edge wall between them down the whole height except the double doorway. */
function hallAndLair(state: DoorDef['state'] = 'closed'): Battlefield {
  const walls: WallSegment[] = [];
  for (let y = 0; y < 12; y++) if (y !== 5 && y !== 6) walls.push({ a: c(5, y), b: c(6, y) });
  return arena(12, 12, {
    walls,
    doors: [{ id: 'dd', cells: [], edge: LEAF_A, edges: [LEAF_A, LEAF_B], state, lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] }],
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 10), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(6, 1, 10, 10), status: 'held', members: [] },
    ],
  });
}

function delve(state: DoorDef['state'], heroPos: Cell, heroOver: Parameters<typeof pc>[1] = {}) {
  const r = runner(encounter({
    battlefield: hallAndLair(state),
    combatants: [
      pc('hero', { pos: { ...heroPos, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall', ...heroOver }),
    ],
    options: { exploration: true },
  }));
  r.start();
  return r;
}

const door = (r: ReturnType<typeof delve>): DoorDef => r.state.battlefield.doors.find(d => d.id === 'dd')!;

describe('a double door is two edges of one door', () => {
  it('doorEdges reads both leaves of a double door and the one edge of a single door', () => {
    const dd = hallAndLair().doors[0];
    assert.deepEqual(doorEdges(dd), [LEAF_A, LEAF_B]);
    assert.deepEqual(doorEdges({ edge: LEAF_A }), [LEAF_A]);
    assert.deepEqual(doorEdges({ cells: [c(3, 3)] } as unknown as DoorDef), []);
  });

  it('closed, both leaves are wall: no step across either, no sight through either', () => {
    const t = buildTerrain(hallAndLair('closed'));
    assert.equal(stepBlocked(t, c(5, 5), c(6, 5)), true, 'first leaf');
    assert.equal(stepBlocked(t, c(5, 6), c(6, 6)), true, 'second leaf');
    assert.equal(stepBlocked(t, c(5, 5), c(6, 6)), true, 'diagonally through the middle');
    assert.equal(hasLineOfSight(t, c(2, 5), 1, c(9, 5), 1), false);
    assert.equal(hasLineOfSight(t, c(2, 6), 1, c(9, 6), 1), false);
  });

  it('locked is closed too', () => {
    const t = buildTerrain(hallAndLair('locked'));
    assert.equal(stepBlocked(t, c(5, 6), c(6, 6)), true);
  });

  it('open, both leaves are clear — either square, and the diagonal through the middle', () => {
    const t = buildTerrain(hallAndLair('open'));
    assert.equal(stepBlocked(t, c(5, 5), c(6, 5)), false);
    assert.equal(stepBlocked(t, c(5, 6), c(6, 6)), false);
    assert.equal(stepBlocked(t, c(5, 5), c(6, 6)), false, 'diagonal through the middle of the doorway');
    assert.equal(stepBlocked(t, c(5, 4), c(6, 4)), true, 'the wall beside the doorway still stands');
    assert.equal(stepBlocked(t, c(5, 7), c(6, 7)), true, 'on both sides');
    assert.equal(hasLineOfSight(t, c(2, 5), 1, c(9, 5), 1), true);
    assert.equal(hasLineOfSight(t, c(2, 6), 1, c(9, 6), 1), true);
  });
});

describe('a double door is worked as ONE door', () => {
  it('any of the four doorway squares reaches it; nothing else does', () => {
    const dd = hallAndLair().doors[0];
    assert.deepEqual(doorReachSquares(dd).map(s => `${s.x},${s.y}`).sort(), ['5,5', '5,6', '6,5', '6,6']);
    for (const s of [c(5, 5), c(5, 6), c(6, 5), c(6, 6)]) assert.equal(doorInReach(dd, { pos: s, sizeCells: 1 }), true, `${s.x},${s.y}`);
    for (const s of [c(4, 5), c(5, 4), c(5, 7), c(7, 6), c(4, 7)]) assert.equal(doorInReach(dd, { pos: s, sizeCells: 1 }), false, `${s.x},${s.y}`);
    assert.match(outOfReachReason(dd), /stand in one of the four squares the double doorway joins/);
    // A single door keeps its words.
    assert.match(outOfReachReason({ cells: [], edge: LEAF_A }), /stand in one of the two squares the doorway joins/);
  });

  it('opened from the SECOND leaf, the door opens once and both squares let the hero through', () => {
    const r = delve('closed', c(5, 6));
    const refused = r.check({ type: 'OpenDoor', actorId: 'hero', doorId: 'dd' });
    assert.equal(refused.legal, true, refused.reasons.join('; '));
    const events = r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'dd' });
    assert.equal(evs(events, 'DoorOpened').length, 1, 'one door, one event');
    assert.equal(door(r).state, 'open');
    // Through the second leaf…
    r.do({ type: 'Explore', actorId: 'hero', path: [c(6, 6)] });
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 6 });
    // …back through the first…
    r.do({ type: 'Explore', actorId: 'hero', path: [c(6, 5), c(5, 5)] });
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 5, y: 5 });
    // …and diagonally through the middle.
    r.do({ type: 'Explore', actorId: 'hero', path: [c(6, 6)] });
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 6 });
  });

  it('closing it once closes both leaves', () => {
    const r = delve('open', c(6, 5));
    const events = r.do({ type: 'CloseDoor', actorId: 'hero', doorId: 'dd' });
    assert.equal(evs(events, 'DoorClosed').length, 1);
    const t = buildTerrain(r.state.battlefield);
    assert.equal(stepBlocked(t, c(5, 5), c(6, 5)), true);
    assert.equal(stepBlocked(t, c(5, 6), c(6, 6)), true);
    assert.equal(r.check({ type: 'Explore', actorId: 'hero', path: [c(5, 5)] }).legal, false, 'not back through the first leaf');
    assert.equal(r.check({ type: 'Explore', actorId: 'hero', path: [c(6, 6), c(5, 6)] }).legal, false, 'nor the second');
    assert.equal(r.check({ type: 'Explore', actorId: 'hero', path: [c(5, 6)] }).legal, false, 'nor diagonally through the middle');
    assert.equal(r.check({ type: 'Explore', actorId: 'hero', path: [c(6, 6)] }).legal, true, 'its own side of the door is still open floor');
  });

  it('a locked double door refuses to open, then one pick opens both leaves', () => {
    const r = delve('locked', c(5, 6), { skills: { Thievery: 5 } });
    assert.equal(r.check({ type: 'OpenDoor', actorId: 'hero', doorId: 'dd' }).legal, false);
    assert.equal(r.check({ type: 'Explore', actorId: 'hero', path: [c(6, 6)] }).legal, false, 'the second leaf is locked too');
    r.d20(12);
    const events = r.do({ type: 'PickLock', actorId: 'hero', doorId: 'dd' });
    assert.equal(evs(events, 'LockPicked').length, 1);
    assert.equal(ev(events, 'LockPicked').success, true);
    assert.equal(evs(events, 'DoorOpened').length, 1);
    assert.equal(door(r).state, 'open');
    r.do({ type: 'Explore', actorId: 'hero', path: [c(6, 6)] });
    r.do({ type: 'Explore', actorId: 'hero', path: [c(6, 5), c(5, 5)] });
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 5, y: 5 });
  });

  it('one shove forces both leaves', () => {
    const r = delve('locked', c(6, 5), { skills: { Athletics: 6 } });
    r.d20(14);
    const events = r.do({ type: 'ForceDoor', actorId: 'hero', doorId: 'dd' });
    assert.equal(evs(events, 'DoorForced').length, 1);
    assert.equal(ev(events, 'DoorForced').success, true);
    assert.equal(door(r).state, 'open');
    const t = buildTerrain(r.state.battlefield);
    assert.equal(stepBlocked(t, c(6, 5), c(5, 5)), false);
    assert.equal(stepBlocked(t, c(6, 6), c(5, 6)), false);
  });

  it('a failed pick leaves both leaves locked', () => {
    const r = delve('locked', c(5, 5), { skills: { Thievery: 0 } });
    r.d20(2);
    const events = r.do({ type: 'PickLock', actorId: 'hero', doorId: 'dd' });
    assert.equal(ev(events, 'LockPicked').success, false);
    assert.equal(door(r).state, 'locked');
    const t = buildTerrain(r.state.battlefield);
    assert.equal(stepBlocked(t, c(5, 5), c(6, 5)), true);
    assert.equal(stepBlocked(t, c(5, 6), c(6, 6)), true);
  });

  it('the party view carries both leaves (the table draws one double door and lights four squares)', () => {
    const r = delve('closed', c(3, 3));
    const v = view(r.state, 'party');
    const d = v.battlefield.doors.find(x => x.id === 'dd')!;
    assert.deepEqual(d.edges, [LEAF_A, LEAF_B]);
  });

  it("the delve walker's graph knows the door stands on both edges", () => {
    const r = delve('closed', c(3, 3));
    const g = exploreGraph(r.state);
    assert.equal(exploreStepOk(g, c(5, 5), c(6, 5)).door?.id, 'dd');
    assert.equal(exploreStepOk(g, c(5, 6), c(6, 6)).door?.id, 'dd');
  });
});

describe('the Forge map → engine conversion builds ONE double door', () => {
  const cs = 64;
  // A horizontal two-square wall on grid line y = 5 from x = 3 to x = 5: the squares (3,4)/(3,5) and (4,4)/(4,5).
  const wall = { id: 'w-dd', x1: 3 * cs, y1: 5 * cs, x2: 5 * cs, y2: 5 * cs, type: 'normal' };
  const tiles: Record<string, string> = {};
  for (let y = 1; y <= 8; y++) for (let x = 1; x <= 7; x++) tiles[`${x},${y}`] = 'custom:floor.webp';

  it('doorEdgesOf: span 2 covers both squares in order; span 1 is exactly doorFlanks', () => {
    assert.deepEqual(doorEdgesOf(wall, 0.5, cs, 2), [{ a: c(3, 4), b: c(3, 5) }, { a: c(4, 4), b: c(4, 5) }]);
    assert.deepEqual(doorEdgesOf(wall, 0.25, cs), [doorFlanks(wall, 0.25, cs)]);
    const vertical = { x1: 6 * cs, y1: 2 * cs, x2: 6 * cs, y2: 4 * cs };
    assert.deepEqual(doorEdgesOf(vertical, 0.5, cs, 2), [{ a: c(5, 2), b: c(6, 2) }, { a: c(5, 3), b: c(6, 3) }]);
  });

  it('the wall under both leaves is removed and the door carries both edges', () => {
    const { battlefield, warnings } = mapToBattlefield({
      width: 9, height: 10, cellSize: cs, tiles, walls: [wall],
      doors: [{ id: 'dd', wallId: 'w-dd', position: 0.5, state: 'closed', span: 2 }],
      tokens: [], rooms: [{ id: 1, cells: ['3,5', '4,5', '3,6', '4,6'] }],
    });
    assert.deepEqual(warnings, []);
    const d = battlefield.doors[0];
    assert.deepEqual(d.edges, [{ a: c(3, 4), b: c(3, 5) }, { a: c(4, 4), b: c(4, 5) }]);
    assert.deepEqual(d.edge, d.edges![0]);
    assert.deepEqual(d.rooms, ['room-1', 'room-1']);
    assert.equal((battlefield.walls ?? []).length, 0, 'no plain wall is left under either leaf');
    const t = buildTerrain(battlefield);
    assert.equal(stepBlocked(t, c(3, 4), c(3, 5)), true);
    assert.equal(stepBlocked(t, c(4, 4), c(4, 5)), true);
    const opened = buildTerrain({ ...battlefield, doors: battlefield.doors.map(x => ({ ...x, state: 'open' as const })) });
    assert.equal(stepBlocked(opened, c(3, 4), c(3, 5)), false);
    assert.equal(stepBlocked(opened, c(4, 4), c(4, 5)), false);
  });

  it('a single door converts exactly as before — no edges field', () => {
    const unit = { id: 'w-1', x1: 3 * cs, y1: 5 * cs, x2: 4 * cs, y2: 5 * cs, type: 'normal' };
    const { battlefield } = mapToBattlefield({
      width: 9, height: 10, cellSize: cs, tiles, walls: [unit],
      doors: [{ id: 'd1', wallId: 'w-1', position: 0.5, state: 'closed' }],
      tokens: [], rooms: [],
    });
    const d = battlefield.doors[0];
    assert.equal('edges' in d, false);
    assert.deepEqual(d.edge, { a: c(3, 4), b: c(3, 5) });
    assert.deepEqual(Object.keys(d), ['id', 'cells', 'edge', 'state', 'lockDc', 'forceDc']);
  });
});
