/**
 * 0.8.317 round 2 — a DOUBLE door on the table (delve generator v11).
 *
 * The engine rules a double door as one door with two leaves (packages/shared/tests/combat/double-door-0924.test.ts).
 * The table reads the MAP's door too — the drag's path and reach (measurePath), the entrance bearings that start
 * explored, the actor panel's buttons — and each of those has to see the pair the engine sees:
 *
 *   · open, a hero walks through either square (or diagonally through the middle); shut, through neither;
 *   · the bearings stop at a shut double door and run on through an open one;
 *   · the actor panel offers ONE set of buttons for it — named once, as double doors — from any of its four squares.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { measurePath, stepCrossesWall, type MeasureOpts } from '../../packages/client/src/engine/measurePath.ts';
import { bearingsFrom } from '../../packages/client/src/engine/delveBearings.ts';
import { doorControls, doorBearing } from '../../packages/client/src/components/proving/engineUi.ts';
import { doorInReach } from '../../packages/shared/src/combat/engine/commands.ts';
import { mapToBattlefield } from '../../packages/shared/src/proving/mapToEncounter.ts';
import type { DoorDef } from '../../packages/shared/src/combat/types.ts';

const cs = 64;
// Two rooms, west (x 1..4) and east (x 5..8), rows 1..6, the wall between them on grid line x = 5, with a
// DOUBLE door on its own two-square wall at rows 3 and 4 and plain wall above and below.
const walls = [
  { id: 'w-top', x1: 5 * cs, y1: 1 * cs, x2: 5 * cs, y2: 3 * cs },
  { id: 'w-dd', x1: 5 * cs, y1: 3 * cs, x2: 5 * cs, y2: 5 * cs },
  { id: 'w-bot', x1: 5 * cs, y1: 5 * cs, x2: 5 * cs, y2: 7 * cs },
];
const door = (state: 'open' | 'closed') => ({ id: 'dd', wallId: 'w-dd', position: 0.5, span: 2, state, type: 'regular' as const });
/** Rock all round the two rooms, so the only way east is through the doorway. */
const border = new Set<string>();
for (let x = 0; x < 10; x++) { border.add(`${x},0`); border.add(`${x},7`); }
for (let y = 0; y < 8; y++) { border.add(`0,${y}`); border.add(`9,${y}`); }
const opts = (state: 'open' | 'closed'): MeasureOpts => ({
  width: 10, height: 8, blocked: new Set(border), difficult: new Set(), diag15: false,
  walls, doors: [door(state)], cellSize: cs,
});

test('an OPEN double door lets a step through either of its squares, or diagonally through the middle', () => {
  const o = opts('open');
  assert.equal(stepCrossesWall({ x: 4, y: 3 }, { x: 5, y: 3 }, o), false, 'the upper leaf');
  assert.equal(stepCrossesWall({ x: 4, y: 4 }, { x: 5, y: 4 }, o), false, 'the lower leaf');
  assert.equal(stepCrossesWall({ x: 4, y: 3 }, { x: 5, y: 4 }, o), false, 'diagonally through the middle');
  assert.equal(stepCrossesWall({ x: 4, y: 2 }, { x: 5, y: 2 }, o), true, 'the wall above still stands');
  assert.equal(stepCrossesWall({ x: 4, y: 5 }, { x: 5, y: 5 }, o), true, 'and the wall below');
  const r = measurePath({ x: 2, y: 4 }, { x: 7, y: 4 }, o);
  assert.equal(r.blocked, false);
  assert.equal(r.total, 5, 'straight across through the lower leaf');
});

test('a SHUT double door stops a step through either square', () => {
  const o = opts('closed');
  assert.equal(stepCrossesWall({ x: 4, y: 3 }, { x: 5, y: 3 }, o), true);
  assert.equal(stepCrossesWall({ x: 4, y: 4 }, { x: 5, y: 4 }, o), true);
  assert.equal(stepCrossesWall({ x: 4, y: 3 }, { x: 5, y: 4 }, o), true);
  assert.equal(measurePath({ x: 2, y: 4 }, { x: 7, y: 4 }, o).blocked, true);
});

test('a single door on a two-square wall still opens only its own square (the aperture is the span)', () => {
  const o: MeasureOpts = { ...opts('open'), doors: [{ wallId: 'w-dd', position: 0.25, state: 'open' }] };
  assert.equal(stepCrossesWall({ x: 4, y: 3 }, { x: 5, y: 3 }, o), false, 'its square');
  assert.equal(stepCrossesWall({ x: 4, y: 4 }, { x: 5, y: 4 }, o), true, 'not the other one');
});

test('the entrance bearings stop at a shut double door and run through an open one', () => {
  const tiles: Record<string, string> = {};
  for (let y = 1; y <= 6; y++) for (let x = 1; x <= 8; x++) tiles[`${x},${y}`] = 'custom:floor.webp';
  const base = { spawn: { x: 2, y: 3 }, width: 10, height: 8, tiles, walls, cellSize: cs, radius: 12 };
  const shut = bearingsFrom({ ...base, doors: [door('closed')] });
  assert.equal([...shut].some(k => Number(k.split(',')[0]) >= 5), false, 'nothing past the shut door');
  const open = bearingsFrom({ ...base, doors: [door('open')] });
  assert.ok(open.has('6,3') && open.has('6,4') && open.has('8,6'), 'the far room through the open pair');
});

test('the actor panel offers one set of buttons for a double door, named once, from any of its four squares', () => {
  const { battlefield } = mapToBattlefield({
    width: 10, height: 8, cellSize: cs, tiles: {}, walls: walls.map(w => ({ ...w, type: 'normal' })),
    doors: [door('closed')], tokens: [], rooms: [],
  });
  const dd = battlefield.doors[0];
  assert.equal(dd.edges?.length, 2);
  for (const pos of [{ x: 4, y: 3 }, { x: 4, y: 4 }, { x: 5, y: 3 }, { x: 5, y: 4 }]) {
    const me = { pos, sizeCells: 1 };
    const got = doorControls(battlefield.doors, me, d => doorInReach(d as DoorDef, me));
    assert.deepEqual(got.map(c => c.label), ['Open the double doors'], `from ${pos.x},${pos.y}`);
    assert.equal(got[0].doorId, 'dd');
  }
  const locked = { ...dd, state: 'locked' as const };
  const me = { pos: { x: 4, y: 4 }, sizeCells: 1 };
  assert.deepEqual(doorControls([locked], me, d => doorInReach(d as DoorDef, me)).map(c => c.label), ['Pick the lock', 'Force the double doors']);
  const open = { ...dd, state: 'open' as const };
  assert.deepEqual(doorControls([open], me, d => doorInReach(d as DoorDef, me)).map(c => c.label), ['Close the double doors']);
  // Out of reach: a square one off the doorway offers nothing.
  const off = { pos: { x: 3, y: 4 }, sizeCells: 1 };
  assert.deepEqual(doorControls(battlefield.doors, off, d => doorInReach(d as DoorDef, off)), []);
  // Its bearing is taken from the middle of the pair: due east of a hero standing level with the seam.
  assert.equal(doorBearing(dd, { pos: { x: 1, y: 3 }, sizeCells: 2 }), 'east');
});

test('a single door keeps its words', () => {
  const single = { id: 'd1', state: 'closed', cells: [], edge: { a: { x: 4, y: 3 }, b: { x: 5, y: 3 } } };
  const me = { pos: { x: 4, y: 3 }, sizeCells: 1 };
  assert.deepEqual(doorControls([single], me, d => doorInReach(d as DoorDef, me)).map(c => c.label), ['Open the door']);
});
