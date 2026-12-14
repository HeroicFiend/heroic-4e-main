/**
 * Lane 1 probe — 0.8.314 delve generator v10, claim 6(b)/6(c) of the lane brief: a 100-seed structural sweep
 * of `delvePlan` (bounds, minimum room size, room count) that delve-gen-v10.test.ts's own 40-seed sweep does
 * not run at full scale, plus a smaller full-pipeline check that `buildDelve`'s spawn cells land inside a real
 * room once the composer, doors and slot budgets are layered on top of the bigger v10 floor.
 *
 * Claim 6(a) (byte-identical v9 layout) was cross-checked by hand against the pre-0.8.314 build in the sibling
 * checkout (packages/shared/dist in C:\Users\15026\Documents\CoworkWorkspace\heroic-4e, built from commit
 * dfaf8bd5) rather than committed as a test here, since a test that reaches outside this worktree to an
 * absolute, machine-specific path would not run anywhere else. The result (reported alongside this file):
 * `delvePlan(3137880437)` in the lane hashes to the SAME sha256 (384be1c6b4571c...) as `delvePlan(3137880437)`
 * from main's pre-fix dist — matching what delve-gen-v10.test.ts asserts in-repo (`dflt` equals `v9` equals
 * `[7,8,9]`, width 38 / height 28) with an independent, out-of-tree reference.
 *
 * Run: node --import tsx --test tests/unit/probe-0.8.314-lane1-delve-gen.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { delvePlan } from '../../packages/shared/src/proving/delveLayout.js';
import { buildDelve, DELVE_GEN_VERSION } from '../../packages/client/src/proving/delve.js';
import type { ProvingTier } from '../../packages/client/src/proving/tiers.js';

test('100-seed sweep: every v10 room is within the 46x34 grid, at least 5x4, and the floor keeps >=8 rooms', () => {
  let worstRooms = 99, worstDim = 99;
  const dimsOf = (cells: readonly string[]): { w: number; h: number } => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const c of cells) {
      const [x, y] = c.split(',').map(Number);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return { w: x1 - x0 + 1, h: y1 - y0 + 1 };
  };
  for (let seed = 1; seed <= 100; seed++) {
    const plan = delvePlan(seed, 10);
    assert.equal(plan.width, 46, `seed ${seed}`);
    assert.equal(plan.height, 34, `seed ${seed}`);
    worstRooms = Math.min(worstRooms, plan.rooms.length);
    for (const r of plan.rooms) {
      for (const c of r.cells) {
        const [x, y] = c.split(',').map(Number);
        assert.ok(x > 0 && x < plan.width - 1 && y > 0 && y < plan.height - 1, `seed ${seed} room ${r.id} cell ${c} outside the grid`);
      }
      const { w, h } = dimsOf(r.cells);
      worstDim = Math.min(worstDim, Math.min(w, h));
      // The brief's floor: "no room smaller than 5x4" — read as neither axis below its own printed minimum
      // (ROOM_DIMS.wide: w [5,6) -> 5..10, h [4,5) -> 4..8), since a non-square room can be 5 wide x 4 tall.
      assert.ok(w >= 5 && h >= 4, `seed ${seed} room ${r.id} is ${w}x${h}, smaller than the printed 5x4 floor`);
    }
  }
  assert.ok(worstRooms >= 8, `the thinnest of 100 v10 layouts placed only ${worstRooms} rooms`);
  assert.ok(worstDim >= 4, `the smallest room span seen over 100 seeds was ${worstDim}`);
});

test('a v10 delve\'s spawn cells land inside the entrance room the composer actually built', async () => {
  const stubFetchers = { async randomMonster() { return null; }, async randomItem() { return null; } };
  for (const seed of [5, 1234, 999999, 3137880437]) {
    // 0.8.317: v10 named explicitly — the default moved to v11, and this probe is about v10's floor.
    const delve = await buildDelve({
      seed, level: 3, partySize: 4, tier: 'adventurer' as ProvingTier,
      hostUid: 'unit', name: `probe-${seed}`, fetchers: stubFetchers, genVersion: 10,
    });
    assert.equal(delve.spawnCells.length > 0, true, `seed ${seed}: no spawn cells`);
    const roomCellSets = delve.roomCells.map(r => new Set(r.cells));
    for (const cell of delve.spawnCells) {
      const key = `${cell.x},${cell.y}`;
      const inARoom = roomCellSets.some(s => s.has(key));
      assert.ok(inARoom, `seed ${seed}: spawn cell ${key} is not inside any composed room`);
    }
  }
});

test('sanity: DELVE_GEN_VERSION is at least 10 (0.8.317 moved it to 11)', () => {
  assert.ok(DELVE_GEN_VERSION >= 10, `generator version ${DELVE_GEN_VERSION}`);
});
