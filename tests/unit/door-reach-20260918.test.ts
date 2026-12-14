/**
 * 0.8.306 — "the door is out of reach": 31 of 65 engine refusals in the 48 hours to 2026-09-18 (24 OpenDoor,
 * 7 CloseDoor), the commonest refusal in the game. Players did not know how close to stand, and the seat did
 * not help: whenever the engine's own door was not to hand, the OPEN/CLOSE pill lit on a 1.25-cell radius —
 * the diagonals and a square out along the wall — where the engine refuses. A tap on a door out of reach
 * sent the command anyway and printed the engine's bare words.
 *
 * The seat asks the ONE geometry now, on both paths: the engine's `doorInReach` when its door is known, and
 * the same rule off the map's own wall when it is not. These rows check that the map-side rule IS the engine
 * rule, square for square.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { doorInReach } from '../../packages/shared/src/combat/engine.js';
import { doorWorldPosition } from '../../packages/client/src/engine/WallGeometry.js';
import { CREATURE_SIZE_CELLS } from '../../packages/client/src/engine/types.js';

const read = (rel: string): string =>
  readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const vttSrc = read('../../packages/client/src/pages/VttPage.vue');
const vttScript = vttSrc.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

const CS = 64;
interface Wall { id: string; x1: number; y1: number; x2: number; y2: number }
interface Door { id: string; wallId: string; position: number; state: string }
type Cell = { x: number; y: number };

/** The map-side reach functions, lifted out of VttPage and run against a synthetic store. */
function mapRules(walls: Wall[], doors: Door[]) {
  const pick = (name: string): string => {
    const start = vttScript.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} must still be a function declaration`);
    return vttScript.slice(start, vttScript.indexOf('\n}', start) + 2)
      .replace(/: \(typeof store\.doors\)\[number\]/g, '')
      .replace(/, me: MapToken/g, ', me')
      .replace(/\): Array<\{ x: number; y: number \}>/g, ')')
      .replace(/\): boolean/g, ')');
  };
  const src = ['provingMapDoorFlankCells', 'provingMapDoorInReach'].map(pick).join('\n');
  const store = { walls, doors, cellSize: CS };
  return new Function('store', 'doorWorldPosition', 'CREATURE_SIZE_CELLS',
    `${src}; return { provingMapDoorFlankCells, provingMapDoorInReach };`)(
    store, doorWorldPosition, CREATURE_SIZE_CELLS) as {
      provingMapDoorFlankCells: (d: Door) => Cell[];
      provingMapDoorInReach: (d: Door, me: { x: number; y: number; size: string }) => boolean;
    };
}

/** A door halfway along a vertical wall on the x = 6 boundary, rows 0…10 → the door sits in row 5. */
const vWall: Wall = { id: 'w-v', x1: 6 * CS, y1: 0, x2: 6 * CS, y2: 10 * CS };
const vDoor: Door = { id: 'd-v', wallId: 'w-v', position: 0.55, state: 'closed' };
/** A door halfway along a horizontal wall on the y = 6 boundary, columns 0…10 → the door sits in column 5. */
const hWall: Wall = { id: 'w-h', x1: 0, y1: 6 * CS, x2: 10 * CS, y2: 6 * CS };
const hDoor: Door = { id: 'd-h', wallId: 'w-h', position: 0.55, state: 'closed' };

const sorted = (cells: Cell[]): string[] => cells.map(c => `${c.x},${c.y}`).sort();
const token = (x: number, y: number, size = 'medium') => ({ x, y, size });

test('the map knows the two squares a doorway joins — vertical wall, both sides', () => {
  const { provingMapDoorFlankCells } = mapRules([vWall], [vDoor]);
  assert.deepEqual(sorted(provingMapDoorFlankCells(vDoor)), ['5,5', '6,5'], 'west and east of the boundary');
});

test('…and on a horizontal wall, north and south', () => {
  const { provingMapDoorFlankCells } = mapRules([hWall], [hDoor]);
  assert.deepEqual(sorted(provingMapDoorFlankCells(hDoor)), ['5,5', '5,6']);
});

test('a door on a wall the map does not have has no squares (and refuses nothing into existence)', () => {
  const { provingMapDoorFlankCells, provingMapDoorInReach } = mapRules([], [vDoor]);
  assert.deepEqual(provingMapDoorFlankCells(vDoor), []);
  assert.equal(provingMapDoorInReach(vDoor, token(5, 5)), false);
});

test('standing in the doorway reaches it; the diagonals and one square out do not', () => {
  const { provingMapDoorInReach } = mapRules([vWall], [vDoor]);
  assert.equal(provingMapDoorInReach(vDoor, token(5, 5)), true);
  assert.equal(provingMapDoorInReach(vDoor, token(6, 5)), true);
  for (const [x, y] of [[5, 4], [6, 4], [5, 6], [6, 6], [4, 4], [7, 6]]) {
    assert.equal(provingMapDoorInReach(vDoor, token(x, y)), false, `${x},${y} only touches a corner`);
  }
  assert.equal(provingMapDoorInReach(vDoor, token(4, 5)), false, 'one square out along the wall — the old pill lit here');
  assert.equal(provingMapDoorInReach(vDoor, token(7, 5)), false);
});

test('a Large hero reaches the doorway with any of its four squares', () => {
  const { provingMapDoorInReach } = mapRules([vWall], [vDoor]);
  assert.equal(provingMapDoorInReach(vDoor, token(4, 4, 'large')), true, 'covers (5,5)');
  assert.equal(provingMapDoorInReach(vDoor, token(5, 5, 'large')), true);
  assert.equal(provingMapDoorInReach(vDoor, token(3, 3, 'large')), false);
});

test('square for square, the map rule IS the engine rule — the pill cannot promise what the engine refuses', () => {
  for (const [wall, door, edge] of [
    [vWall, vDoor, { a: { x: 5, y: 5 }, b: { x: 6, y: 5 } }],
    [hWall, hDoor, { a: { x: 5, y: 5 }, b: { x: 5, y: 6 } }],
  ] as const) {
    const { provingMapDoorInReach } = mapRules([wall], [door]);
    const engineDoor = { id: door.id, cells: [] as Cell[], edge };
    for (const size of ['medium', 'large'] as const) {
      const cells = CREATURE_SIZE_CELLS[size] ?? 1;
      for (let x = 2; x <= 9; x++) for (let y = 2; y <= 9; y++) {
        assert.equal(
          provingMapDoorInReach(door, token(x, y, size)),
          doorInReach(engineDoor, { pos: { x, y }, sizeCells: cells }),
          `${door.id} ${size} standing at ${x},${y}`,
        );
      }
    }
  }
});

// ── the seat's wiring ──

test('the pill asks the one geometry, and the 1.25-cell radius is gone', () => {
  assert.match(vttScript, /const inReach = vDoor && meV\s*\n\s*\? engineDoorInReach\(vDoor, \{ pos: meV\.pos, sizeCells: meV\.sizeCells \}\)\s*\n\s*: provingMapDoorInReach\(d, me\);/);
  assert.doesNotMatch(vttScript, /PROVING_DOOR_REACH/, 'the old radius is not a rule any more');
  assert.doesNotMatch(vttScript, /dist <= 1\.25/);
  // The muted "Door" tag still shows at range — that is signage, not permission. Since 0.8.318 at ANY range for a
  // door the party has seen (v11's big rooms hid their doors behind the old 3.5-square limit).
  assert.doesNotMatch(vttScript, /if \(dist > 3\.5\) continue;/);
});

test('a tap on a door you are not at lights the squares and sends nothing', () => {
  const fn = vttScript.slice(vttScript.indexOf('async function provingToggleDoor'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.match(body, /const reachCells = vDoor \? doorReachSquares\(vDoor\) : local2 \? provingMapDoorFlankCells\(local2\) : \[\];/);
  assert.match(body, /const inReach = reachCells\.length === 0 \|\| reachCells\.some\(c =>/);
  assert.match(body, /provingShowDoorReach\(reachCells\);/);
  assert.match(body, /stand in one of the two squares the doorway joins/);
  assert.match(body, /stand in a square beside the door/);
  // …and the refusal path returns before the command is built.
  assert.ok(body.indexOf('provingShowDoorReach(reachCells);') < body.indexOf('const doorId ='),
    'the send happens after the reach gate');
});

test('the lit squares are the engine’s, they time out, and a real decision still wins the highlight', () => {
  assert.match(vttScript, /const provingDoorReachCells = ref<Array<\{ x: number; y: number \}>>\(\[\]\);/);
  assert.match(vttScript, /provingDoorReachTimer = window\.setTimeout\(\(\) => \{ provingDoorReachCells\.value = \[\]; provingDoorReachTimer = null; \}, 6000\);/);
  // 0.8.309: the mid-line blast's legal anchors (`areaAnchor`) joined the same chain, between the two move
  // windows and the door signage — a real decision still wins the highlight, which is what this row is for.
  assert.match(vttScript, /provingForcedMoveDecision\.value\?\.candidates \?\? provingMoveDestinationDecision\.value\?\.candidates\b/);
  // 0.8.317 (round 2): the squares a dominated creature can walk to (the dominator's decision) join it too, still
  // ahead of the door signage.
  // 0.8.335: the dominated creature's RUN squares light beside its walk squares (one de-duplicated list), still between
  // the area anchors and the door signage.
  assert.match(vttScript, /\?\? provingAreaAnchorDecision\.value\?\.options\.map\(o => \(\{ x: o\.cell\.x, y: o\.cell\.y \}\)\)\s*\n(?:\s*\/\/[^\n]*\n)*\s*\?\? \(\(provingDominatedDecision\.value\?\.moveCells\.length \|\| provingDominatedDecision\.value\?\.runCells\?\.length\)[\s\S]*?: null\)\s*\n\s*\?\? \(provingDoorReachCells\.value\.length \? provingDoorReachCells\.value : \[\]\)/);
  assert.match(vttScript, /engine\?\.renderCellHighlights\(cells\);/);
  // Standing where you were told puts the signage away.
  assert.match(vttScript, /if \(on\) provingShowDoorReach\(\[\]\);/);
});
