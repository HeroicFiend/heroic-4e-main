/**
 * Close-blast AIMING — every rules-legal placement reachable, no illegal one.
 *
 * PHB p.272 / RC p.216: a close blast N fills an N×N square that must be
 * ADJACENT to the caster's space and must not overlap it. 4e adjacency
 * includes diagonals, so a square touching the caster at a single CORNER
 * is legal. AreaTemplates.computeCloseBlast has always produced those
 * corner squares for the four diagonal compass directions, and the
 * engine's geometry.closeBlastCells has always accepted them — but the
 * ordinary VTT's mouse aiming could not reach them: moveCursor picked an
 * edge-anchored E/W or N/S branch and clamped the perpendicular anchor
 * into [caster - size + 1, caster + fp - 1], a range that always contains
 * the caster's own row-or-column coordinate, so the chosen square was
 * always flush against the caster's row or column. Certified as a defect
 * in rules-compiler/pass68-ordinary-vtt-blast.md.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  closeBlastPlacementLegal, closeBlastPlacements, nearestCloseBlastPlacement,
} from '../../packages/shared/src/rules/rangeLine.js';
import { computeCloseBlast, type BlastDirection } from '../../packages/client/src/engine/templates/AreaTemplates.js';
import { useVttTargeting, type TargetingTokenRef } from '../../packages/client/src/composables/useVttTargeting.js';
import { areaBurstCells, buildTerrain, closeBlastCells } from '../../packages/shared/src/combat/geometry.js';
import type { Battlefield } from '../../packages/shared/src/combat/types.js';

const key = (c: { x: number; y: number }) => `${c.x},${c.y}`;
const keys = (cells: Array<{ x: number; y: number }>) => new Set(cells.map(key));

/** The block {x0..x1}×{y0..y1}, as a key set. */
function block(x0: number, x1: number, y0: number, y1: number): Set<string> {
  const s = new Set<string>();
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) s.add(`${x},${y}`);
  return s;
}
function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const k of a) if (!b.has(k)) return false;
  return true;
}
function blastAt(x0: number, y0: number, size: number): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (let y = y0; y < y0 + size; y++) for (let x = x0; x < x0 + size; x++) out.push({ x, y });
  return out;
}

// ── Enumeration ───────────────────────────────────────────────────────

test('placement counts — Medium (1x1) caster', () => {
  // Anchors span [ax-size, ax+fp] on each axis: (size+fp+1)^2 candidates,
  // minus the ones that overlap the caster's own square.
  // N=3: 5x5 = 25 candidates - 3x3 = 9 overlapping -> 16.
  assert.equal(closeBlastPlacements(8, 8, 1, 3).length, 16);
  // N=5: 7x7 = 49 - 5x5 = 25 -> 24.
  assert.equal(closeBlastPlacements(8, 8, 1, 5).length, 24);
});

test('placement counts — Large (2x2) caster', () => {
  // N=3: 6x6 = 36 - 4x4 = 16 -> 20.
  assert.equal(closeBlastPlacements(8, 8, 2, 3).length, 20);
  // N=5: 8x8 = 64 - 6x6 = 36 -> 28.
  assert.equal(closeBlastPlacements(8, 8, 2, 5).length, 28);
});

test('every enumerated placement is adjacent and non-overlapping', () => {
  for (const fp of [1, 2, 3]) {
    for (const size of [1, 2, 3, 5]) {
      const list = closeBlastPlacements(8, 8, fp, size);
      assert.ok(list.length > 0, `no placements for fp=${fp} size=${size}`);
      for (const a of list) {
        assert.ok(closeBlastPlacementLegal(8, 8, fp, a.x, a.y, size),
          `enumerated an illegal placement ${key(a)} (fp=${fp} size=${size})`);
      }
      // …and nothing legal was missed inside a generous window.
      let found = 0;
      for (let y = 8 - size - 3; y <= 8 + fp + 3; y++) {
        for (let x = 8 - size - 3; x <= 8 + fp + 3; x++) {
          if (closeBlastPlacementLegal(8, 8, fp, x, y, size)) found++;
        }
      }
      assert.equal(list.length, found, `enumeration window too small for fp=${fp} size=${size}`);
    }
  }
});

test('non-adjacent and overlapping placements are refused', () => {
  // Overlaps the caster's own square.
  assert.equal(closeBlastPlacementLegal(8, 8, 1, 8, 8, 3), false);
  assert.equal(closeBlastPlacementLegal(8, 8, 1, 6, 6, 3), false);
  // Adjacent on neither edge nor corner — one square too far out.
  assert.equal(closeBlastPlacementLegal(8, 8, 1, 12, 5, 3), false);
  assert.equal(closeBlastPlacementLegal(8, 8, 1, 10, 5, 3), false);
  assert.equal(closeBlastPlacementLegal(8, 8, 1, 5, 4, 3), false);
  // The legal corner and the legal cardinal, for contrast.
  assert.equal(closeBlastPlacementLegal(8, 8, 1, 9, 5, 3), true);
  assert.equal(closeBlastPlacementLegal(8, 8, 1, 9, 7, 3), true);
  // A Large caster's own 2x2 space is likewise off limits.
  assert.equal(closeBlastPlacementLegal(8, 8, 2, 9, 9, 3), false);
  assert.equal(closeBlastPlacementLegal(8, 8, 2, 10, 7, 3), true);
});

test('all eight of the AreaTemplates compass placements are enumerated', () => {
  const dirs: BlastDirection[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  for (const fp of [1, 2]) {
    for (const size of [3, 5]) {
      const legal = closeBlastPlacements(8, 8, fp, size)
        .map(a => keys(blastAt(a.x, a.y, size)));
      for (const dir of dirs) {
        const want = keys(computeCloseBlast(8, 8, dir, size, fp));
        assert.ok(legal.some(s => sameSet(s, want)),
          `compass ${dir} (fp=${fp} size=${size}) is not a reachable placement`);
      }
    }
  }
});

// ── Cursor → placement ────────────────────────────────────────────────

test('a diagonal cursor reaches the pure CORNER placement', () => {
  // Blast 3 NE from (8,8): {9,10,11}x{5,6,7} — touches the caster at the
  // single corner (9,7)/(8,8); neither the caster's row 8 nor column 8
  // is inside it. This is the placement the old clamp could never reach.
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 12, 4), { x: 9, y: 5 });
  // Blast 5 NE from (8,8): {9..13}x{3..7}.
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 5, 14, 2), { x: 9, y: 3 });
  // The other three diagonals, Blast 3.
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 4, 4), { x: 5, y: 5 });   // NW
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 12, 12), { x: 9, y: 9 }); // SE
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 4, 12), { x: 5, y: 9 });  // SW
});

test('a cardinal cursor still reaches the edge-centred placement (pass68 regression)', () => {
  // These two sets were certified live in pass68 and must not move.
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 12, 8), { x: 9, y: 7 });  // {9..11}x{7..9}
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 5, 14, 8), { x: 9, y: 6 });  // {9..13}x{6..10}
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 8, 4), { x: 7, y: 5 });   // N
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 8, 12), { x: 7, y: 9 });  // S
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 4, 8), { x: 5, y: 7 });   // W
});

test('cursors between the compass points reach the in-between placements', () => {
  // Slightly north of due east — one row up from the East placement, and
  // NOT yet the corner: row 8 (the caster's) is still covered.
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 12, 7), { x: 9, y: 6 });  // {9..11}x{6..8}
  // Further north — now the corner.
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, 12, 6), { x: 9, y: 5 });
  // Blast 5, one row up from East.
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 5, 14, 6), { x: 9, y: 4 });  // {9..13}x{4..8}
});

test('Large casters aim from their whole footprint', () => {
  // fp=2 at (8,8) occupies {8,9}x{8,9}; the east edge is column 9, so an
  // eastward blast anchors at column 10, not 9.
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 2, 3, 13, 8), { x: 10, y: 7 });
  // NE corner for a Large caster: {10,11,12}x{5,6,7}.
  assert.deepEqual(nearestCloseBlastPlacement(8, 8, 2, 3, 13, 3), { x: 10, y: 5 });
  assert.ok(closeBlastPlacementLegal(8, 8, 2, 10, 5, 3));
});

test('the choice is deterministic — same cursor, same square', () => {
  for (const [cx, cy] of [[12, 4], [12, 8], [8, 4], [11, 6], [5, 11]]) {
    const first = nearestCloseBlastPlacement(8, 8, 1, 3, cx, cy);
    for (let i = 0; i < 5; i++) {
      assert.deepEqual(nearestCloseBlastPlacement(8, 8, 1, 3, cx, cy), first);
    }
  }
});

// ── Map edges ─────────────────────────────────────────────────────────

test('map edges: placements that hang off the grid are dropped', () => {
  // Caster on the west edge of a 30x20 grid: nothing may anchor at x<0.
  const list = closeBlastPlacements(0, 8, 1, 3, { width: 30, height: 20 });
  assert.ok(list.length > 0);
  for (const a of list) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + 3 <= 30 && a.y + 3 <= 20,
      `placement ${key(a)} hangs off the map`);
  }
  // Unbounded, the off-map ones are still enumerated — bounds are the
  // only thing that removes them.
  assert.ok(closeBlastPlacements(0, 8, 1, 3).length > list.length);
  // Aiming west from the west edge therefore yields an on-map square.
  const west = nearestCloseBlastPlacement(0, 8, 1, 3, -4, 8, { width: 30, height: 20 });
  assert.ok(west && west.x >= 0, 'aiming off the west edge must stay on the map');
});

test('map edges: when nothing fits, the unclipped set is returned rather than nothing', () => {
  // A Blast 5 from a caster in a 3x3 room has no fully-on-map placement;
  // aiming must still work (the renderer/engine clips the off-map cells,
  // the way geometry.closeBlastCells does) instead of going dead.
  const tiny = { width: 3, height: 3 };
  const list = closeBlastPlacements(1, 1, 1, 5, tiny);
  assert.equal(list.length, closeBlastPlacements(1, 1, 1, 5).length);
  assert.notEqual(nearestCloseBlastPlacement(1, 1, 1, 5, 2, 0, tiny), null);
});

// ── The composable itself ─────────────────────────────────────────────

function targeting(
  tokens: TargetingTokenRef[],
  bounds?: { width: number; height: number },
  terrain?: ReturnType<typeof buildTerrain>,
) {
  const t = useVttTargeting({
    tokens: () => tokens,
    showTemplate: () => {},
    clearTemplate: () => {},
    ...(bounds ? { bounds: () => bounds } : {}),
    ...(terrain ? { terrain: () => terrain } : {}),
  });
  return t;
}

const caster: TargetingTokenRef = { id: 'caster', name: 'Dragonborn', x: 8, y: 8, isPlayerControlled: true };
const eastToken: TargetingTokenRef = { id: 'east', name: 'Kobold Near', x: 9, y: 8 };
const breath = { name: 'Dragon Breath', target: 'Each creature in blast' } as never;

test('moveCursor: a diagonal aim locks the corner placement', () => {
  const t = targeting([caster, eastToken]);
  assert.equal(t.startTargeting(breath, 'Close blast 3', caster), true);
  t.moveCursor(12, 4);                       // NE, 4 squares out
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 11, 5, 7)));
  assert.equal(t.clickCell(12, 4), true);
  assert.equal(t.state.value!.locked, true);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 11, 5, 7)));
});

test('moveCursor: Blast 5 diagonal aim locks the corner placement', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 5', caster);
  t.moveCursor(14, 2);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 13, 3, 7)));
});

test('moveCursor: due-east aim is unchanged (pass68 regression)', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 3', caster);
  t.moveCursor(12, 8);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 11, 7, 9)));
  t.clickCell(12, 8);
  assert.deepEqual(t.state.value!.affectedIds, ['east']);
});

test('discrimination: a token due east is NOT caught by a NE corner blast', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 3', caster);
  t.moveCursor(12, 4);
  t.clickCell(12, 4);
  // The corner square covers rows 5-7; the kobold stands on row 8.
  assert.deepEqual(t.state.value!.affectedIds, []);
  assert.deepEqual(t.state.value!.selectedIds, []);
});

test('the composable never paints an illegal placement', () => {
  const t = targeting([caster]);
  t.startTargeting(breath, 'Close blast 3', caster);
  for (let cy = 0; cy <= 16; cy++) {
    for (let cx = 0; cx <= 16; cx++) {
      t.moveCursor(cx, cy);
      const cells = t.state.value!.cells;
      assert.equal(cells.length, 9, `cursor ${cx},${cy} painted ${cells.length} cells`);
      const xs = cells.map(c => c.x), ys = cells.map(c => c.y);
      const anchor = { x: Math.min(...xs), y: Math.min(...ys) };
      assert.ok(closeBlastPlacementLegal(8, 8, 1, anchor.x, anchor.y, 3),
        `cursor ${cx},${cy} painted the illegal placement ${key(anchor)}`);
    }
  }
});

// ── Delve preview trimming (the engine's own rule) ────────────────────
//
// The Proving Grounds engine resolves a close blast through
// geometry.closeBlastCells, which drops cells that are off the map, on
// blocking terrain or a closed door, or have no line of EFFECT from the
// nearest cell of the caster's footprint. The client used to paint the
// full N×N square regardless, so a delve seat was promised cells the
// resolution then trimmed — the two-seat journey recorded 18 of 25 cells
// trimmed and three blasts that resolved against nobody. With a
// battlefield in hand the preview now runs the same function.

/** A small battlefield: open but for one blocked cell and one wall
 *  segment on the east side of the caster. */
function walledField(): Battlefield {
  return {
    width: 12, height: 12,
    blocked: ['4,2'],
    difficult: [], hazard: [], cover: [], superiorCover: [],
    concealment: [], totalConcealment: [],
    walls: [],
    doors: [], rooms: [],
  };
}

/** The same field, but the blocker is a wall SEGMENT on the edge between
 *  the caster's own cell (2,2) and the cell due east of it (3,2) — line
 *  of effect eastward has to cross it. */
function wallSegmentField(): Battlefield {
  const bf = walledField();
  bf.blocked = [];
  bf.walls = [{ a: { x: 2, y: 2 }, b: { x: 3, y: 2 } }];
  return bf;
}

const smallCaster: TargetingTokenRef = { id: 'caster', name: 'Caster', x: 2, y: 2, isPlayerControlled: true };

test('delve preview: blocking terrain and line of effect trim the square', () => {
  const terrain = buildTerrain(walledField());
  const t = targeting([smallCaster], { width: 12, height: 12 }, terrain);
  t.startTargeting(breath, 'Close blast 3', smallCaster);
  t.moveCursor(6, 2);                       // due east
  const cells = t.state.value!.cells;

  // Something really was trimmed — the untrimmed square is 9 cells.
  assert.ok(cells.length < 9, `expected trimming, got all ${cells.length} cells`);
  // The blocked cell itself is gone…
  assert.ok(!keys(cells).has('4,2'), 'a blocked cell must not be previewed');
  // …and so is the cell it shadows on the same row.
  assert.ok(!keys(cells).has('5,2'), 'a cell with no line of effect must not be previewed');
  // The near cell, in the clear, survives.
  assert.ok(keys(cells).has('3,2'), 'an unobstructed cell must still be previewed');
});

test('delve preview: a wall segment removes the cells behind it', () => {
  // Aim south-east: the square {3,4,5}x{3,4,5} sits past the wall on the
  // caster's own east edge, so the cells whose line of effect runs
  // straight through that edge drop out.
  const t = targeting([smallCaster], { width: 12, height: 12 }, buildTerrain(wallSegmentField()));
  t.startTargeting(breath, 'Close blast 3', smallCaster);
  t.moveCursor(6, 6);
  const withWall = keys(t.state.value!.cells);

  // The same aim on the same field with the wall taken away.
  const open = wallSegmentField();
  open.walls = [];
  const t2 = targeting([smallCaster], { width: 12, height: 12 }, buildTerrain(open));
  t2.startTargeting(breath, 'Close blast 3', smallCaster);
  t2.moveCursor(6, 6);
  const noWall = keys(t2.state.value!.cells);

  assert.equal(noWall.size, 9, 'the unobstructed aim should paint the whole square');
  assert.equal(withWall.size, 7, 'the wall should remove exactly the two shadowed cells');
  assert.ok(!withWall.has('4,3'), 'a cell behind the wall must not be previewed');
  assert.ok(!withWall.has('5,3'), 'a cell behind the wall must not be previewed');
  assert.ok(withWall.has('3,3'), 'the cell beside the wall keeps line of effect');
  for (const k of withWall) assert.ok(noWall.has(k), `${k} appeared only with the wall`);
});

test('delve preview equals closeBlastCells for three placements', () => {
  const bf = walledField();
  const terrain = buildTerrain(bf);
  const t = targeting([smallCaster], { width: 12, height: 12 }, terrain);
  // Three different placements around the same caster: due east, the SE
  // corner, and due south.
  const aims: Array<[number, number]> = [[6, 2], [6, 6], [2, 6]];
  let trimmedSomewhere = false;
  for (const [cx, cy] of aims) {
    t.cancel();
    t.startTargeting(breath, 'Close blast 3', smallCaster);
    t.moveCursor(cx, cy);
    const preview = t.state.value!.cells;
    // Recover the placement the aiming chose, then ask the engine.
    const anchor = nearestCloseBlastPlacement(2, 2, 1, 3, cx, cy, { width: 12, height: 12 })!;
    const engine = closeBlastCells(terrain, { x: 2, y: 2 }, 1, anchor, 3);
    assert.equal(engine.legal, true, `engine refused the aimed placement for cursor ${cx},${cy}`);
    assert.ok(sameSet(keys(preview), keys(engine.cells)),
      `preview != engine for cursor ${cx},${cy}: ${[...keys(preview)].sort()} vs ${[...keys(engine.cells)].sort()}`);
    if (preview.length < 9) trimmedSomewhere = true;
  }
  assert.ok(trimmedSomewhere, 'no placement was trimmed — the comparison would be vacuous');
});

test('ordinary VTT (no engine battlefield) keeps the untrimmed square', () => {
  // Same caster, same blocked cell in the map store — but no terrain dep,
  // so nothing trims and the full N×N is painted.
  const t = targeting([smallCaster], { width: 12, height: 12 });
  t.startTargeting(breath, 'Close blast 3', smallCaster);
  t.moveCursor(6, 2);
  assert.equal(t.state.value!.cells.length, 9);
  assert.ok(keys(t.state.value!.cells).has('4,2'));
});

// ── Touch placement ───────────────────────────────────────────────────
//
// A touch pointerdown arrives with no preceding pointermove, so the VTT's
// onPointerDown reached clickCell with an empty preview. Every other
// targeting form reads the clicked cell directly; only the close blast
// waited for a cursor to have passed by first, which made a blast
// unplaceable by finger. clickCell now aims at the tapped cell before
// locking it.

test('touch: the first tap aims and does NOT lock', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 3', caster);
  assert.deepEqual(t.state.value!.cells, [], 'precondition: nothing previewed yet');

  // One tap: the placement is PAINTED so the player can see it…
  assert.equal(t.clickCell(12, 4, { touch: true }), false, 'the first tap must not lock');
  assert.equal(t.state.value!.locked, false);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 11, 5, 7)),
    'the first tap should preview the nearest legal placement');
  assert.equal(t.aoeAwaitingTap.value, true, 'the bar should ask for a confirming tap');

  // …and only a second tap on the SAME cell commits it.
  assert.equal(t.clickCell(12, 4, { touch: true }), true, 'the second tap must lock');
  assert.equal(t.state.value!.locked, true);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 11, 5, 7)));
  assert.equal(t.aoeAwaitingTap.value, false, 'nothing is pending once locked');
});

test('touch: a tap on a different cell re-aims instead of locking', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 3', caster);
  t.clickCell(12, 4, { touch: true });                     // aim NE
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 11, 5, 7)));

  // Somewhere else: the preview MOVES and still does not lock.
  assert.equal(t.clickCell(12, 8, { touch: true }), false, 're-aiming must not lock');
  assert.equal(t.state.value!.locked, false);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 11, 7, 9)), 'the preview should follow the new tap');
  assert.equal(t.aoeAwaitingTap.value, true);

  // The confirming tap now belongs to the NEW cell, not the old one.
  assert.equal(t.clickCell(12, 8, { touch: true }), true);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 11, 7, 9)));
});

test('touch: aim then cancel leaves nothing placed', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 3', caster);
  t.clickCell(12, 4, { touch: true });
  assert.equal(t.aoeAwaitingTap.value, true);
  t.cancel();
  assert.equal(t.state.value, null, 'cancel clears the whole targeting state');
  assert.equal(t.aoeAwaitingTap.value, false);
  assert.equal(t.active.value, false);
});

test('touch: two taps equal one mouse move-and-click', () => {
  // The sequence equivalence the fix rests on: whatever a mouse reaches
  // by hovering and clicking, two taps reach as well — same cells, same
  // lock, same affected tokens.
  for (let cy = 0; cy <= 16; cy += 2) {
    for (let cx = 0; cx <= 16; cx += 2) {
      const mouse = targeting([caster, eastToken]);
      mouse.startTargeting(breath, 'Close blast 3', caster);
      mouse.moveCursor(cx, cy);
      const mouseLocked = mouse.clickCell(cx, cy);

      const touch = targeting([caster, eastToken]);
      touch.startTargeting(breath, 'Close blast 3', caster);
      const firstTap = touch.clickCell(cx, cy, { touch: true });
      const touchLocked = touch.clickCell(cx, cy, { touch: true });

      assert.equal(firstTap, false, `the first tap must never lock (${cx},${cy})`);
      assert.equal(touchLocked, mouseLocked, `lock result differs at ${cx},${cy}`);
      assert.ok(sameSet(keys(touch.state.value!.cells), keys(mouse.state.value!.cells)),
        `two taps and move+click differ at ${cx},${cy}`);
      assert.deepEqual(touch.state.value!.affectedIds, mouse.state.value!.affectedIds,
        `affected tokens differ at ${cx},${cy}`);
    }
  }
});

test('touch: Blast 5 places on the second tap too', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 5', caster);
  assert.equal(t.clickCell(14, 2, { touch: true }), false);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 13, 3, 7)), 'previewed after one tap');
  assert.equal(t.clickCell(14, 2, { touch: true }), true);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 13, 3, 7)));
});

test('mouse is unchanged: hover then one click locks', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 3', caster);
  t.moveCursor(12, 4);                                  // a real hover
  assert.equal(t.aoeAwaitingTap.value, false, 'a hovering mouse never waits for a second click');
  assert.equal(t.clickCell(12, 4), true, 'one click must still lock for a mouse');
  assert.equal(t.state.value!.locked, true);
  assert.ok(sameSet(keys(t.state.value!.cells), block(9, 11, 5, 7)));
});

test('a click with no hover at all is treated as a tap', () => {
  // The second signal: no pointerType from the caller, but the template
  // has never been hovered, so the click cannot have been previewed.
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 3', caster);
  assert.equal(t.clickCell(12, 4), false, 'an unhovered click must aim, not lock');
  assert.equal(t.clickCell(12, 4), true, 'and lock on the second');
});

test('touch: a tap still cannot place an illegal square', () => {
  for (let cy = 0; cy <= 16; cy++) {
    for (let cx = 0; cx <= 16; cx++) {
      const t = targeting([caster]);
      t.startTargeting(breath, 'Close blast 3', caster);
      t.clickCell(cx, cy, { touch: true });        // aim
      t.clickCell(cx, cy, { touch: true });        // lock
      const cells = t.state.value!.cells;
      assert.equal(cells.length, 9);
      const anchor = { x: Math.min(...cells.map(c => c.x)), y: Math.min(...cells.map(c => c.y)) };
      assert.ok(closeBlastPlacementLegal(8, 8, 1, anchor.x, anchor.y, 3),
        `tap at ${cx},${cy} locked the illegal placement ${key(anchor)}`);
    }
  }
});

test('touch: a tap respects the delve trimming too', () => {
  const terrain = buildTerrain(walledField());
  const tap = targeting([smallCaster], { width: 12, height: 12 }, terrain);
  tap.startTargeting(breath, 'Close blast 3', smallCaster);
  tap.clickCell(6, 2, { touch: true });          // aim
  tap.clickCell(6, 2, { touch: true });          // lock

  const mouse = targeting([smallCaster], { width: 12, height: 12 }, terrain);
  mouse.startTargeting(breath, 'Close blast 3', smallCaster);
  mouse.moveCursor(6, 2);
  mouse.clickCell(6, 2);

  assert.ok(sameSet(keys(tap.state.value!.cells), keys(mouse.state.value!.cells)));
  assert.ok(!keys(tap.state.value!.cells).has('4,2'), 'the tap must not lock a blocked cell');
});

test('a locked template ignores further taps', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(breath, 'Close blast 3', caster);
  t.clickCell(12, 4, { touch: true });          // aim
  t.clickCell(12, 4, { touch: true });          // lock
  assert.equal(t.state.value!.locked, true);
  const locked = keys(t.state.value!.cells);
  assert.equal(t.clickCell(4, 12, { touch: true }), false, 'a tap must not re-place a locked blast');
  assert.ok(sameSet(keys(t.state.value!.cells), locked));
});

// ── A placement that trims to nothing ─────────────────────────────────
//
// Trimming the preview by line of effect introduced a state the untrimmed
// square could never reach: a legal placement whose cells are ALL behind a
// wall or a closed door, leaving zero squares. Locking that froze a
// template covering nothing — the aoe bar still offered Confirm, and the
// click sent an attack with no cells: AttackDeclared 0, pool unchanged, no
// CommandRejected, no toast, no console error (two-seat journey rerun).
// Aiming there must stay in aiming mode and say why.

/** A caster sealed in by blocked cells on every side: every legal
 *  placement of a Blast 3 is either on the ring or shadowed by it. */
function sealedField(): Battlefield {
  const blocked: string[] = [];
  for (let y = 3; y <= 5; y++) {
    for (let x = 3; x <= 5; x++) if (!(x === 4 && y === 4)) blocked.push(`${x},${y}`);
  }
  return {
    width: 12, height: 12,
    blocked,
    difficult: [], hazard: [], cover: [], superiorCover: [],
    concealment: [], totalConcealment: [], walls: [], doors: [], rooms: [],
  };
}

const sealedCaster: TargetingTokenRef = { id: 'caster', name: 'Sealed', x: 4, y: 4, isPlayerControlled: true };

test('sealed caster: the engine trims every legal placement to nothing', () => {
  // The precondition the rest of these tests rest on — established from
  // the engine's own function, not assumed.
  const terrain = buildTerrain(sealedField());
  const places = closeBlastPlacements(4, 4, 1, 3, { width: 12, height: 12 });
  assert.equal(places.length, 16, 'the placements themselves are still legal');
  for (const a of places) {
    const r = closeBlastCells(terrain, { x: 4, y: 4 }, 1, a, 3);
    assert.equal(r.legal, true, `placement ${a.x},${a.y} should still be rules-legal`);
    assert.equal(r.cells.length, 0, `placement ${a.x},${a.y} should trim to nothing`);
  }
});

test('a placement that trims to nothing is never locked', () => {
  const terrain = buildTerrain(sealedField());
  for (const [cx, cy] of [[8, 4], [4, 8], [0, 0], [7, 1], [4, 3], [5, 5]]) {
    const t = targeting([sealedCaster], { width: 12, height: 12 }, terrain);
    t.startTargeting(breath, 'Close blast 3', sealedCaster);
    t.moveCursor(cx, cy);
    assert.equal(t.state.value!.cells.length, 0, `cursor ${cx},${cy}`);
    assert.equal(t.state.value!.valid, false, `an empty preview must not be valid (${cx},${cy})`);
    assert.equal(t.clickCell(cx, cy), false, `cursor ${cx},${cy} must not lock`);
    assert.equal(t.state.value!.locked, false, `cursor ${cx},${cy} must stay in aiming mode`);
  }
});

test('a tap on a fully-blocked placement does not lock either', () => {
  // The touch path reaches lock through the same branch.
  const t = targeting([sealedCaster], { width: 12, height: 12 }, buildTerrain(sealedField()));
  t.startTargeting(breath, 'Close blast 3', sealedCaster);
  assert.equal(t.clickCell(8, 4, { touch: true }), false, 'first tap: nothing to preview');
  assert.equal(t.clickCell(8, 4, { touch: true }), false, 'second tap must not lock an empty set either');
  assert.equal(t.state.value!.locked, false);
  assert.equal(t.aoeAwaitingTap.value, false, 'a blocked placement is never pending confirmation');
});

test('aoeBlocked drives the aoe-bar hint, and only once aimed', () => {
  const t = targeting([sealedCaster], { width: 12, height: 12 }, buildTerrain(sealedField()));
  t.startTargeting(breath, 'Close blast 3', sealedCaster);
  // Before the cursor has been anywhere the bar must NOT cry blocked —
  // "not aimed yet" and "aimed at nothing" look identical from cells alone.
  assert.equal(t.aoeBlocked.value, false, 'not aimed yet must not read as blocked');
  t.moveCursor(8, 4);
  assert.equal(t.aoeBlocked.value, true, 'an aimed, fully-trimmed placement is blocked');
  t.cancel();
  assert.equal(t.aoeBlocked.value, false, 'cancelling clears it');
});

test('aoeBlocked stays false when the blast can reach something', () => {
  // Same wall, but the caster is out in the open beside it.
  const t = targeting([smallCaster], { width: 12, height: 12 }, buildTerrain(walledField()));
  t.startTargeting(breath, 'Close blast 3', smallCaster);
  t.moveCursor(6, 2);
  assert.ok(t.state.value!.cells.length > 0);
  assert.equal(t.state.value!.valid, true);
  assert.equal(t.aoeBlocked.value, false);
  assert.equal(t.clickCell(6, 2), true, 'a partly-trimmed placement still locks');
  assert.equal(t.state.value!.locked, true);
});

test('ordinary VTT is unchanged: no terrain, so never blocked', () => {
  // The same sealed-in caster with no engine battlefield: the untrimmed
  // square is never empty, so aiming and locking behave exactly as before.
  const t = targeting([sealedCaster], { width: 12, height: 12 });
  t.startTargeting(breath, 'Close blast 3', sealedCaster);
  t.moveCursor(8, 4);
  assert.equal(t.state.value!.cells.length, 9);
  assert.equal(t.state.value!.valid, true);
  assert.equal(t.aoeBlocked.value, false);
  assert.equal(t.clickCell(8, 4), true);
  assert.equal(t.state.value!.locked, true);
});

// ── Area bursts get the same two-tap courtesy ─────────────────────────
//
// A burst is the larger of the two cursor-placed templates, so committing
// one sight-unseen was the worse surprise of the pair. Touch aims on the
// first tap and locks on a second tap of the same cell; a tap elsewhere
// re-aims. Mouse is unchanged, and a burst trimmed to nothing by the
// engine's own areaBurstCells must not lock either.

const burst = { name: 'Fireball', target: 'Each creature in burst' } as never;
/** A 5x5 burst centred two squares east of the caster. */
function burstBlock(cx: number, cy: number, n: number): Set<string> {
  return block(cx - n, cx + n, cy - n, cy + n);
}

test('burst touch: the first tap aims and does NOT lock', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(burst, 'Area burst 1 within 10', caster);
  assert.deepEqual(t.state.value!.cells, []);
  assert.equal(t.clickCell(12, 8, { touch: true }), false, 'the first tap must not lock a burst');
  assert.equal(t.state.value!.locked, false);
  assert.ok(sameSet(keys(t.state.value!.cells), burstBlock(12, 8, 1)), 'the burst should be previewed');
  assert.equal(t.aoeAwaitingTap.value, true);
  assert.equal(t.clickCell(12, 8, { touch: true }), true, 'the second tap must lock');
  assert.equal(t.state.value!.locked, true);
  assert.ok(sameSet(keys(t.state.value!.cells), burstBlock(12, 8, 1)));
  assert.equal(t.aoeAwaitingTap.value, false);
});

test('burst touch: a tap elsewhere re-aims instead of locking', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(burst, 'Area burst 1 within 10', caster);
  t.clickCell(12, 8, { touch: true });
  assert.ok(sameSet(keys(t.state.value!.cells), burstBlock(12, 8, 1)));
  assert.equal(t.clickCell(10, 5, { touch: true }), false, 're-aiming must not lock');
  assert.equal(t.state.value!.locked, false);
  assert.ok(sameSet(keys(t.state.value!.cells), burstBlock(10, 5, 1)), 'the burst should follow the new tap');
  assert.equal(t.clickCell(10, 5, { touch: true }), true, 'the confirming tap belongs to the new cell');
  assert.ok(sameSet(keys(t.state.value!.cells), burstBlock(10, 5, 1)));
});

test('burst touch: aim then cancel leaves nothing placed', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(burst, 'Area burst 1 within 10', caster);
  t.clickCell(12, 8, { touch: true });
  assert.equal(t.aoeAwaitingTap.value, true);
  t.cancel();
  assert.equal(t.state.value, null);
  assert.equal(t.aoeAwaitingTap.value, false);
  assert.equal(t.active.value, false);
});

test('burst mouse is unchanged: hover then one click locks', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(burst, 'Area burst 1 within 10', caster);
  t.moveCursor(12, 8);
  assert.equal(t.aoeAwaitingTap.value, false, 'a hovering mouse never waits for a second click');
  assert.equal(t.clickCell(12, 8), true, 'one click must still lock a burst for a mouse');
  assert.equal(t.state.value!.locked, true);
  assert.ok(sameSet(keys(t.state.value!.cells), burstBlock(12, 8, 1)));
});

test('burst: out of range is still refused outright', () => {
  const t = targeting([caster, eastToken]);
  t.startTargeting(burst, 'Area burst 1 within 3', caster);
  // 10 squares east of a caster at (8,8) is well beyond "within 3".
  assert.equal(t.clickCell(18, 8, { touch: true }), false);
  assert.equal(t.state.value!.locked, false);
  assert.equal(t.aoeAwaitingTap.value, false, 'an out-of-range tap never goes pending');
});

test('burst: the delve preview is trimmed by the engine rule', () => {
  // Centre the burst on the far side of the blocked cell: the squares it
  // cannot reach drop out, exactly as areaBurstCells would drop them.
  const terrain = buildTerrain(walledField());
  const t = targeting([smallCaster], { width: 12, height: 12 }, terrain);
  t.startTargeting(burst, 'Area burst 1 within 10', smallCaster);
  t.moveCursor(5, 2);
  const cells = t.state.value!.cells;
  assert.ok(cells.length < 9, `expected trimming, got ${cells.length}`);
  assert.ok(!keys(cells).has('4,2'), 'the blocked cell is not in the burst');
  assert.ok(sameSet(keys(cells), keys(areaBurstCells(terrain, { x: 5, y: 2 }, 1))),
    'the preview must equal the engine burst');
});

/** A solid 5x5 slab of rock — a burst centred inside it reaches nothing,
 *  since every square it would cover is itself solid. */
function slabField(): Battlefield {
  const blocked: string[] = [];
  for (let y = 2; y <= 6; y++) for (let x = 2; x <= 6; x++) blocked.push(`${x},${y}`);
  return {
    width: 12, height: 12, blocked,
    difficult: [], hazard: [], cover: [], superiorCover: [],
    concealment: [], totalConcealment: [], walls: [], doors: [], rooms: [],
  };
}

test('burst: a placement trimmed to nothing never locks', () => {
  const terrain = buildTerrain(slabField());
  // Precondition from the engine's own function, not assumed.
  assert.equal(areaBurstCells(terrain, { x: 4, y: 4 }, 1).length, 0,
    'a burst centred in solid rock should reach nothing');

  const caster9 = { id: 'c9', name: 'Caster', x: 9, y: 9, isPlayerControlled: true };
  const t = targeting([caster9], { width: 12, height: 12 }, terrain);
  t.startTargeting(burst, 'Area burst 1 within 10', caster9);
  t.moveCursor(4, 4);
  assert.equal(t.state.value!.cells.length, 0, 'a burst centred in solid rock covers nothing');
  assert.equal(t.state.value!.valid, false, 'an empty burst must not read as valid');
  assert.equal(t.aoeBlocked.value, true);
  assert.equal(t.clickCell(4, 4, { touch: true }), false, 'first tap on an empty burst');
  assert.equal(t.clickCell(4, 4, { touch: true }), false, 'second tap must not lock it either');
  assert.equal(t.state.value!.locked, false);
  // A mouse cannot lock it either — the refusal is not touch-specific.
  assert.equal(t.clickCell(4, 4), false, 'a mouse click must not lock an empty burst');
  assert.equal(t.state.value!.locked, false);
});

test('burst: ordinary VTT keeps the untrimmed square', () => {
  const t = targeting([sealedCaster], { width: 12, height: 12 });
  t.startTargeting(burst, 'Area burst 1 within 10', sealedCaster);
  t.moveCursor(3, 3);
  assert.equal(t.state.value!.cells.length, 9);
  assert.equal(t.aoeBlocked.value, false);
  assert.equal(t.clickCell(3, 3), true, 'mouse click still locks with no terrain');
});

test('walls are deliberately unchanged: one tap per segment, Done to finish', () => {
  const t = targeting([caster], { width: 12, height: 12 });
  t.startTargeting(burst, 'Area wall 4 within 10', caster);
  assert.equal(t.state.value!.parsed.form, 'wall');
  // Each tap appends one cell and repaints; nothing waits for a second tap.
  assert.equal(t.clickCell(9, 8, { touch: true }), false);
  assert.equal(t.aoeAwaitingTap.value, false, 'walls never go pending');
  assert.equal(t.state.value!.wallCells.length, 1);
  assert.equal(t.clickCell(10, 8, { touch: true }), false);
  assert.equal(t.state.value!.wallCells.length, 2, 'the second tap extends, it does not confirm');
  assert.ok(sameSet(keys(t.state.value!.cells), new Set(['9,8', '10,8'])), 'the accumulated wall is visible');
  // Done still finishes early.
  assert.equal(t.finishWall(), true);
  assert.equal(t.state.value!.locked, true);
});
