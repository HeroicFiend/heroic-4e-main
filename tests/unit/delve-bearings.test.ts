/**
 * The bearings a delve starts with stop at the dungeon's own walls.
 *
 * 1K4AM2oxMO67L0ylrLUN: "I see the room names and terrain features
 * but not monsters … I saw room outlines but not contents/monsters. This was
 * during exploration." Unexplored ground in a delve is painted solid black, and
 * the drag has revealed nothing since 0.8.266 — but Start stamped a ring of
 * EXPLORED squares around the spawn with a flood fill that tested only "is
 * there a floor tile here", so it walked through walls and closed doors for
 * eight steps in every direction. Explored ground is drawn as remembered map
 * (dimmed floor, walls, terrain markings, labels; creatures hidden), so rooms
 * nobody had opened showed their outline and their name.
 *
 * `bearingsFrom` is the same courtesy told honestly: the squares a creature at
 * the entrance can actually walk to, through the walls and doors that stand.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bearingsFrom } from '../../packages/client/src/engine/delveBearings.ts';

const CS = 64;
const W = 20;
const H = 12;

/** Every square painted floor, a solid wall down x = 10 with one door in it. */
function map(doorState: 'closed' | 'open' | 'locked') {
  const tiles: Record<string, string> = {};
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) tiles[`${x},${y}`] = 'floor:stone';
  return {
    width: W, height: H, cellSize: CS, tiles,
    walls: [{ id: 'divider', x1: 10 * CS, y1: 0, x2: 10 * CS, y2: H * CS, type: 'normal' }],
    doors: [{ wallId: 'divider', position: 6 / H, state: doorState }],
  };
}

const beyond = (cells: Set<string>): string[] =>
  [...cells].filter(k => Number(k.split(',')[0]) >= 10);

test('a closed door and a wall bound the bearings — the next room is not explored', () => {
  const m = map('closed');
  const cells = bearingsFrom({ ...m, spawn: { x: 8, y: 6 } });
  assert.ok(cells.has('8,6'), 'the hero has its bearings on its own square');
  assert.ok(cells.has('4,6'), 'the room it stands in is explored');
  assert.deepEqual(beyond(cells), [], 'ground past the wall must stay dark');
});

test('a locked door is a closed door', () => {
  const cells = bearingsFrom({ ...map('locked'), spawn: { x: 8, y: 6 } });
  assert.deepEqual(beyond(cells), [], 'a locked door revealed the room behind it');
});

test('an open door is an opening — what lies through it is in the bearings', () => {
  const cells = bearingsFrom({ ...map('open'), spawn: { x: 8, y: 6 } });
  assert.ok(beyond(cells).length > 0, 'an open doorway should let the bearings through');
  assert.ok(cells.has('11,6'), 'the square past the open door');
});

test('the bearings stop at the painted floor and never include a creature’s square', () => {
  const m = map('closed');
  delete m.tiles['5,6'];        // a hole in the floor: the void beyond the dungeon
  delete m.tiles['5,5'];
  delete m.tiles['5,7'];
  const cells = bearingsFrom({ ...m, spawn: { x: 8, y: 6 }, occupied: ['7,6'] });
  assert.ok(!cells.has('5,6'), 'an unpainted square is not dungeon floor');
  assert.ok(!cells.has('7,6'), 'a creature’s square is never handed out with the bearings');
});

test('the bearings reach only as far as the radius allows', () => {
  const m = map('closed');
  const cells = bearingsFrom({ ...m, spawn: { x: 8, y: 6 }, radius: 2 });
  assert.ok(cells.has('6,6'), 'two squares out is inside the radius');
  assert.ok(!cells.has('3,6'), 'five squares out is not');
});

test('a spawn off the painted floor gets no bearings at all', () => {
  const m = map('closed');
  const cells = bearingsFrom({ ...m, spawn: { x: 40, y: 40 } });
  assert.equal(cells.size, 0);
});
