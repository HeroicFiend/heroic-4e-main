/**
 * 0.8.314 — delve generator v10 ("delve rooms are cramped for a ranged character").
 *
 * A v9 room was 3–8 by 3–6, about 22 squares: a controller with a 10-square attack stood inside its own burst
 * from anywhere in it. v10 lays 5–10 by 4–8 rooms on a 46x34 grid instead of 38x28, so the same 8–11 rooms
 * still fit with the same 2-cell wall band.
 *
 * ROOM FLOOR moves, which v7–v9 never did — `populationProvenance` re-derives every combat room's cells from
 * the seed at submit — so `delvePlan` takes the RUN's generator version and provenance passes the record's own.
 * This file pins both halves: the old shape is byte-identical for a pinned seed, and the new one is bigger.
 *
 * NOT in v10: two-square doors and two-wide corridors. A door is ONE wall segment with a half-cell aperture
 * everywhere it is read (the composer's seal ladder, wardRoomDoors, door reach, the door pill, measurePath's
 * aperture test), so widening one is a change to the door model rather than to the generator.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { delvePlan } from '../../packages/shared/src/proving/delveLayout.js';
import { DELVE_GEN_VERSION } from '../../packages/client/src/proving/delve.js';

const SEED = 3137880437; // the pinned seal-repair seed (tests/unit/delve-door-seal.test.ts)

const area = (plan: ReturnType<typeof delvePlan>) =>
  plan.rooms.reduce((n, r) => n + r.cells.length, 0) / plan.rooms.length;

test('new delves are stamped v10 or later (0.8.317 moved them to v11: delve-gen-v11.test.ts)', () => {
  assert.ok(DELVE_GEN_VERSION >= 10, `generator version ${DELVE_GEN_VERSION}`);
});

test('the old layout is untouched: v9 is the default and is the same plan it always was', () => {
  const dflt = delvePlan(SEED);
  const v9 = delvePlan(SEED, 9);
  assert.deepEqual(dflt, v9, 'the default is the pre-v10 shape, which is what the pinned tests read');
  assert.equal(v9.width, 38);
  assert.equal(v9.height, 28);
  for (const v of [7, 8, 9]) assert.deepEqual(delvePlan(SEED, v), v9, `v${v} lays the same floor`);
});

test('v10 lays bigger rooms on a bigger grid, and still lays enough of them', () => {
  const v9 = delvePlan(SEED, 9);
  const v10 = delvePlan(SEED, 10);
  assert.equal(v10.width, 46);
  assert.equal(v10.height, 34);
  assert.ok(v10.rooms.length >= 8, `${v10.rooms.length} rooms`);
  assert.ok(area(v10) > area(v9) * 1.4, `v10 ${area(v10).toFixed(1)} vs v9 ${area(v9).toFixed(1)} cells per room`);
  // Every room still fits inside the grid it was laid on.
  for (const r of v10.rooms) {
    for (const c of r.cells) {
      const [x, y] = c.split(',').map(Number);
      assert.ok(x > 0 && x < v10.width - 1 && y > 0 && y < v10.height - 1, `${c} is outside the grid`);
    }
  }
});

test('over a spread of seeds v10 keeps the room count and roughly doubles the room', () => {
  let v9Rooms = 0, v10Rooms = 0, v9Area = 0, v10Area = 0, worst = 99;
  for (let s = 1; s <= 40; s++) {
    const a = delvePlan(s, 9), b = delvePlan(s, 10);
    v9Rooms += a.rooms.length; v10Rooms += b.rooms.length;
    v9Area += area(a); v10Area += area(b);
    worst = Math.min(worst, b.rooms.length);
    // A delve needs an entrance, three combat rooms, a side chamber and a finale to place.
    assert.ok(b.rooms.length >= 6, `seed ${s} laid only ${b.rooms.length} rooms`);
  }
  assert.ok(worst >= 6, `the thinnest v10 layout has ${worst} rooms`);
  assert.ok(v10Rooms >= v9Rooms * 0.9, `v10 ${v10Rooms} rooms vs v9 ${v9Rooms} over 40 seeds`);
  assert.ok(v10Area > v9Area * 1.5, `v10 ${(v10Area / 40).toFixed(1)} vs v9 ${(v9Area / 40).toFixed(1)} cells per room`);
});

test('the door contract is unchanged: every door is still one cell in one wall', () => {
  const v10 = delvePlan(SEED, 10);
  assert.ok(v10.doors.length > 0);
  for (const d of v10.doors) {
    assert.equal(typeof d.x, 'number');
    assert.equal(typeof d.y, 'number');
    assert.ok(d.orient === 'h' || d.orient === 'v');
  }
  // One door per crossing cell: nothing here lays a two-square opening.
  const cells = v10.doors.map(d => `${d.x},${d.y},${d.orient}`);
  assert.equal(new Set(cells).size, cells.length);
});

// ── The submit-time check reads the RUN's version, not the current one ──

test('provenance judges a record against the layout its own generator laid', async () => {
  const { populationProvenance } = await import('../../packages/shared/src/proving/provenance.js');
  const roomsOf = (gen: number) => {
    const plan = delvePlan(SEED, gen);
    const combat = plan.rooms.filter(r => r.kind !== 'entrance')
      .sort((a, b) => a.depth - b.depth || a.id - b.id).slice(0, 3);
    return { plan, ids: combat.map(r => `room-${r.id}`) };
  };
  const setupFor = (gen: number) => {
    const { plan } = roomsOf(gen);
    return {
      seed: SEED,
      battlefield: {
        width: plan.width, height: plan.height, blocked: [], difficult: [], hazard: [], cover: [],
        superiorCover: [], doors: [],
        rooms: plan.rooms.map(r => ({ id: `room-${r.id}`, cells: [...r.cells], status: 'held' as const, members: [] })),
      },
      combatants: [], objects: [], options: { mode: 'delve', exploration: true },
    } as never;
  };
  const base = { seed: SEED, level: 5, partySize: 1, tier: 'adventurer' };
  // A v10 record against the v10 layout: the floors match (the garrison is empty here, which provenance
  // reports separately — only the layout lines matter to this test).
  const v10 = populationProvenance(setupFor(10), { ...base, delveGenVersion: 10, rooms: roomsOf(10).ids });
  assert.deepEqual(v10.problems.filter(p => /floor is not the seed's|not a room of the seed's layout/.test(p)), []);
  // The same map declared as a v9 run is judged against the v9 layout and does not match.
  const mismatched = populationProvenance(setupFor(10), { ...base, delveGenVersion: 9, rooms: roomsOf(10).ids });
  assert.ok(mismatched.problems.some(p => /floor is not the seed's|not a room of the seed's layout/.test(p)),
    `the version has to be consulted: ${mismatched.problems.join(' | ')}`);
  // And a v9 record still passes its own layout, which is what every already-submitted run is.
  const v9 = populationProvenance(setupFor(9), { ...base, delveGenVersion: 9, rooms: roomsOf(9).ids });
  assert.deepEqual(v9.problems.filter(p => /floor is not the seed's|not a room of the seed's layout/.test(p)), []);
});
