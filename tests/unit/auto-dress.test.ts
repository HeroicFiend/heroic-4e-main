import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dressRoom,
  punchWallBand,
  corridorPath,
  planCorridor,
  type RoomRect,
} from '../../packages/client/src/engine/autoDress.ts';
import { getTheme } from '../../packages/client/src/data/themes.ts';
import { ART_PACK_INSTALLED } from '../../packages/client/src/data/assetManifest.ts';

// Prop placement draws from the licensed art pack's lists; a public copy of the source has none (floors and walls
// are still checked there).
const needsArt = { skip: ART_PACK_INSTALLED ? false : 'no art pack on this copy' } as const;

const crypt = getTheme('crypt')!;
const room: RoomRect = { minX: 2, minY: 3, maxX: 11, maxY: 12 }; // 10x10

test('floor covers every interior cell exactly once', () => {
  const { floor } = dressRoom(crypt, room, { seed: 5 });
  assert.equal(floor.length, 100);
  const seen = new Set<string>();
  for (const t of floor) {
    const k = `${t.x},${t.y}`;
    assert.ok(!seen.has(k), `duplicate floor cell ${k}`);
    seen.add(k);
    assert.ok(t.x >= 2 && t.x <= 11 && t.y >= 3 && t.y <= 12);
    assert.ok(t.type === crypt.floor || crypt.floorVariants.includes(t.type));
  }
});

test('wall ring fully surrounds the room with wall: tiles', () => {
  const { wallRing } = dressRoom(crypt, room, { seed: 5 });
  // 12x12 outer box minus 10x10 interior = 44 ring cells
  assert.equal(wallRing.length, 44);
  for (const t of wallRing) {
    assert.equal(t.type, `wall:${crypt.wallTexture}`);
    const inside = t.x >= 2 && t.x <= 11 && t.y >= 3 && t.y <= 12;
    assert.ok(!inside, `ring cell inside room at ${t.x},${t.y}`);
    assert.ok(t.x >= 1 && t.x <= 12 && t.y >= 2 && t.y <= 13, 'ring cell not adjacent');
  }
});

test('wall ring is clamped to grid bounds', () => {
  const corner: RoomRect = { minX: 0, minY: 0, maxX: 3, maxY: 3 };
  const { wallRing } = dressRoom(crypt, corner, { seed: 1, gridW: 30, gridH: 20 });
  for (const t of wallRing) {
    assert.ok(t.x >= 0 && t.y >= 0 && t.x < 30 && t.y < 20, `out of grid at ${t.x},${t.y}`);
  }
});

test('empty furnish level places no props but keeps floor and walls', () => {
  const r = dressRoom(crypt, room, { seed: 5, furnish: 'empty' });
  assert.equal(r.props.length, 0);
  assert.equal(r.floor.length, 100);
  assert.equal(r.wallRing.length, 44);
});

test('sparse places fewer props than full', needsArt, () => {
  const sparse = dressRoom(crypt, room, { seed: 5, furnish: 'sparse' });
  const full = dressRoom(crypt, room, { seed: 5, furnish: 'full' });
  assert.ok(full.props.length > sparse.props.length,
    `full (${full.props.length}) should exceed sparse (${sparse.props.length})`);
});

test('full furnish places a centered centerpiece in a big room', needsArt, () => {
  const { props } = dressRoom(crypt, room, { seed: 5, furnish: 'full' });
  const center = props.filter((p) => p.role === 'centerpiece');
  assert.equal(center.length, 1);
  // 10x10 room starting at (2,3): 2x2 centerpiece anchors at (6,7)
  assert.equal(center[0].cx, 6);
  assert.equal(center[0].cy, 7);
  assert.equal(center[0].rotation, 0);
});

test('props stay within room bounds and never overlap', needsArt, () => {
  const { props } = dressRoom(crypt, room, { seed: 9 });
  assert.ok(props.length > 0);
  const occupied = new Set<string>();
  for (const p of props) {
    for (let dy = 0; dy < p.sizeCells; dy++) {
      for (let dx = 0; dx < p.sizeCells; dx++) {
        const gx = p.cx + dx;
        const gy = p.cy + dy;
        assert.ok(gx >= 2 && gx <= 11 && gy >= 3 && gy <= 12, `out of bounds ${gx},${gy}`);
        const k = `${gx},${gy}`;
        assert.ok(!occupied.has(k), `overlap at ${k}`);
        occupied.add(k);
      }
    }
  }
});

test('clutter gets rotation and sub-cell scale; furniture stays aligned', () => {
  const { props } = dressRoom(crypt, room, { seed: 9, furnish: 'full' });
  for (const p of props) {
    if (p.role === 'clutter') {
      assert.ok(p.renderScale >= 0.4 && p.renderScale <= 0.7);
      assert.ok(p.rotation >= 0 && p.rotation < Math.PI * 2);
    } else {
      assert.equal(p.rotation, 0, `${p.role} should not rotate`);
      assert.ok(p.renderScale >= 0.6, `${p.role} too small`);
    }
  }
});

test('kept-clear cells never receive a prop footprint', () => {
  const keepClear = ['6,3', '6,4', '7,3'];
  const { props } = dressRoom(crypt, room, { seed: 2, keepClear });
  const clear = new Set(keepClear);
  for (const p of props) {
    for (let dy = 0; dy < p.sizeCells; dy++) {
      for (let dx = 0; dx < p.sizeCells; dx++) {
        assert.ok(!clear.has(`${p.cx + dx},${p.cy + dy}`), 'prop on kept-clear cell');
      }
    }
  }
});

test('dressing is deterministic for the same seed', () => {
  const a = dressRoom(crypt, room, { seed: 42 });
  const b = dressRoom(crypt, room, { seed: 42 });
  assert.deepEqual(a, b);
});

test('different seeds generally produce different layouts', needsArt, () => {
  const a = dressRoom(crypt, room, { seed: 1 });
  const b = dressRoom(crypt, room, { seed: 2 });
  assert.notDeepEqual(a.props, b.props);
});

test('tiny rooms skip the centerpiece but still work', () => {
  const tiny: RoomRect = { minX: 0, minY: 0, maxX: 2, maxY: 2 }; // 3x3
  const r = dressRoom(crypt, tiny, { seed: 7, furnish: 'full' });
  assert.equal(r.floor.length, 9);
  assert.ok(r.props.every((p) => p.role !== 'centerpiece'));
});

test('accepts an inverted rectangle (min/max swapped)', () => {
  const inverted: RoomRect = { minX: 11, minY: 12, maxX: 2, maxY: 3 };
  const { floor } = dressRoom(crypt, inverted, { seed: 1 });
  assert.equal(floor.length, 100);
});

test('punchWallBand carries floor through a band next to a horizontal wall', () => {
  const cs = 64;
  // Room floor at row 5, wall line at y = 5*64 (top edge), band at row 4.
  const tiles: Record<string, string> = {
    '10,5': 'custom:floor_made_up.webp',
    '10,4': 'wall:wall_made_up_brick.webp',
  };
  const wall = { x1: 8 * cs, y1: 5 * cs, x2: 14 * cs, y2: 5 * cs };
  const punch = punchWallBand(tiles, wall, 10.5 * cs, 5 * cs, cs);
  assert.deepEqual(punch, { x: 10, y: 4, type: 'custom:floor_made_up.webp' });
});

test('punchWallBand handles vertical walls and either-side bands', () => {
  const cs = 64;
  // Floor to the LEFT of a vertical wall at x = 6*64, band to the right.
  const tiles: Record<string, string> = {
    '5,8': 'custom:soil_made_up.webp',
    '6,8': 'wall:wall_made_up_smooth.webp',
  };
  const wall = { x1: 6 * cs, y1: 6 * cs, x2: 6 * cs, y2: 12 * cs };
  const punch = punchWallBand(tiles, wall, 6 * cs, 8.5 * cs, cs);
  assert.deepEqual(punch, { x: 6, y: 8, type: 'custom:soil_made_up.webp' });
});

test('punchWallBand returns null when there is no band to punch', () => {
  const cs = 64;
  const tiles: Record<string, string> = {
    '10,5': 'custom:floor_made_up.webp',
    // row 4 is void — plain rooms without themed walls
  };
  const wall = { x1: 8 * cs, y1: 5 * cs, x2: 14 * cs, y2: 5 * cs };
  assert.equal(punchWallBand(tiles, wall, 10.5 * cs, 5 * cs, cs), null);
  // both sides band → nothing sensible to punch
  const tiles2: Record<string, string> = {
    '10,5': 'wall:wall_made_up_brick.webp',
    '10,4': 'wall:wall_made_up_brick.webp',
  };
  assert.equal(punchWallBand(tiles2, wall, 10.5 * cs, 5 * cs, cs), null);
});

test('corridorPath makes an L: horizontal leg then vertical, no duplicates', () => {
  const p = corridorPath({ x: 2, y: 5 }, { x: 6, y: 8 });
  assert.deepEqual(p[0], { x: 2, y: 5 });
  assert.deepEqual(p[p.length - 1], { x: 6, y: 8 });
  assert.equal(p.length, 5 + 3); // 5 horizontal cells + 3 more vertical
  const seen = new Set(p.map((c) => `${c.x},${c.y}`));
  assert.equal(seen.size, p.length, 'duplicate cell in path');
  // works in reverse directions too
  const q = corridorPath({ x: 6, y: 8 }, { x: 2, y: 5 });
  assert.deepEqual(q[0], { x: 6, y: 8 });
  assert.deepEqual(q[q.length - 1], { x: 2, y: 5 });
  // single cell
  assert.equal(corridorPath({ x: 3, y: 3 }, { x: 3, y: 3 }).length, 1);
});

test('planCorridor floors the path, bands the surround, walls the sides', () => {
  const cs = 64;
  const path = corridorPath({ x: 2, y: 5 }, { x: 6, y: 5 }); // straight 5-cell
  const r = planCorridor(path, 'custom:f.webp', 'wall:w.webp', () => false, [], cs);
  assert.equal(r.floor.length, 5);
  // band: 5x3 box minus 5 path = 10... plus end caps: (7x3 - 5) = 16
  assert.equal(r.band.length, 16);
  for (const b of r.band) assert.equal(b.type, 'wall:w.webp');
  // two long side walls + two end caps
  const horiz = r.walls.filter((w) => w.y1 === w.y2);
  const vert = r.walls.filter((w) => w.x1 === w.x2);
  assert.equal(horiz.length, 2);
  assert.equal(vert.length, 2);
  const top = horiz.find((w) => w.y1 === 5 * cs)!;
  assert.equal(Math.abs(top.x2 - top.x1), 5 * cs);
  assert.equal(r.crossings.length, 0);
});

test('planCorridor keeps junctions open into existing floor and skips dup walls', () => {
  const cs = 64;
  // Room floor occupies x>=7; corridor runs 4..6 at y=5 and meets it.
  const roomFloor = (x: number, _y: number) => x >= 7;
  const roomWall = [{ id: 'rw', x1: 7 * cs, y1: 3 * cs, x2: 7 * cs, y2: 8 * cs }];
  const path = corridorPath({ x: 4, y: 5 }, { x: 6, y: 5 });
  const r = planCorridor(path, 'f', 'wall:w.webp', roomFloor, roomWall, cs);
  // no end-cap wall at the junction side (x=7 boundary belongs to the room wall)
  const capAtJunction = r.walls.find((w) => w.x1 === 7 * cs && w.x2 === 7 * cs);
  assert.equal(capAtJunction, undefined, 'should not duplicate the room wall');
  // no band cells inside the room floor
  for (const b of r.band) assert.ok(!roomFloor(b.x, b.y), 'band painted into room');
});

test('planCorridor reports a crossing where the path passes through a wall', () => {
  const cs = 64;
  // Wall spans vertically at x=5 (cells 3..8); path crosses from cell 4 to 5 at y=6.
  const wall = [{ id: 'w1', x1: 5 * cs, y1: 3 * cs, x2: 5 * cs, y2: 8 * cs }];
  const path = corridorPath({ x: 3, y: 6 }, { x: 7, y: 6 });
  const r = planCorridor(path, 'f', null, () => false, wall, cs);
  assert.equal(r.crossings.length, 1);
  assert.equal(r.crossings[0].wallId, 'w1');
  // crossing at y=6.5 cells along a 3..8 wall → t = 3.5/5
  assert.ok(Math.abs(r.crossings[0].position - 3.5 / 5) < 1e-9);
});

test('all six themes compose without error at every furnish level', needsArt, () => {
  for (const id of ['crypt', 'cave', 'tavern', 'keep', 'forest-camp', 'sewer'] as const) {
    const theme = getTheme(id)!;
    for (const furnish of ['empty', 'sparse', 'full'] as const) {
      const r = dressRoom(theme, room, { seed: 11, furnish });
      assert.equal(r.floor.length, 100, `${id}/${furnish} floor`);
      if (furnish === 'empty') assert.equal(r.props.length, 0);
      else assert.ok(r.props.length > 0, `${id}/${furnish} produced no props`);
    }
  }
});

test('tavern centerpiece gets a rug underlay rendered beneath it', needsArt, () => {
  const tavern = getTheme('tavern')!;
  const { props } = dressRoom(tavern, room, { seed: 5, furnish: 'full' });
  const centerIdx = props.findIndex((p) => p.role === 'centerpiece' && p.category === 'furniture-table');
  const rugIdx = props.findIndex((p) => p.category === 'furniture-rug');
  assert.ok(centerIdx >= 0, 'no table centerpiece');
  assert.ok(rugIdx >= 0, 'no rug underlay');
  assert.ok(rugIdx < centerIdx, 'rug must come before (render beneath) the table');
  assert.equal(props[rugIdx].cx, props[centerIdx].cx);
  assert.equal(props[rugIdx].cy, props[centerIdx].cy);
  assert.ok(props[rugIdx].renderScale > 1, 'rug should spill past the table');
});

test('open-air themes get no wall ring; walled themes always do', () => {
  const forest = getTheme('forest-camp')!;
  assert.equal(dressRoom(forest, room, { seed: 3 }).wallRing.length, 0);
  const keep = getTheme('keep')!;
  assert.ok(dressRoom(keep, room, { seed: 3 }).wallRing.length > 0);
});
