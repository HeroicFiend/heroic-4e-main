/**
 * Dungeon Forge layout invariants — seeded, so these pin real layouts.
 * Every generated plan must be PLAYABLE: connected, in-bounds, doors on
 * real thresholds, one entrance/lair, corridors disjoint from rooms.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateDungeon, type DungeonPlan } from '../../packages/client/src/engine/dungeonGen.js';

function invariants(plan: DungeonPlan): void {
  assert.ok(plan.rooms.length >= 4, `enough rooms (${plan.rooms.length})`);

  // All cells in bounds, corridors disjoint from rooms.
  const roomCells = new Set(plan.rooms.flatMap(r => r.cells));
  for (const key of [...roomCells, ...plan.corridorCells]) {
    const [x, y] = key.split(',').map(Number);
    assert.ok(x >= 0 && x < plan.width && y >= 0 && y < plan.height, `in bounds: ${key}`);
  }
  for (const c of plan.corridorCells) {
    assert.ok(!roomCells.has(c), `corridor cell not inside a room: ${c}`);
  }

  // Exactly one entrance and one lair; lair is deeper than the entrance.
  const entrances = plan.rooms.filter(r => r.kind === 'entrance');
  const lairs = plan.rooms.filter(r => r.kind === 'lair');
  assert.equal(entrances.length, 1);
  assert.equal(lairs.length, 1);
  assert.ok(lairs[0].depth >= entrances[0].depth, 'lair at least as deep as entrance');

  // Full walkability: flood fill from the entrance over room+corridor
  // cells reaches EVERY room (no orphaned chambers).
  const walkable = new Set([...roomCells, ...plan.corridorCells]);
  const start = entrances[0].cells[0];
  const seen = new Set<string>([start]);
  const queue = [start];
  while (queue.length) {
    const [x, y] = queue.shift()!.split(',').map(Number);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const k = `${x + dx},${y + dy}`;
      if (walkable.has(k) && !seen.has(k)) { seen.add(k); queue.push(k); }
    }
  }
  for (const r of plan.rooms) {
    assert.ok(r.cells.some(c => seen.has(c)), `room ${r.id} (${r.kind}) reachable`);
  }

  // Doors sit on corridor cells adjacent to their room.
  const corridorSet = new Set(plan.corridorCells);
  for (const d of plan.doors) {
    assert.ok(corridorSet.has(`${d.x},${d.y}`), 'door on corridor cell');
    const room = plan.rooms[d.roomId];
    const touches = [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .some(([dx, dy]) => room.cells.includes(`${d.x + dx},${d.y + dy}`));
    assert.ok(touches, 'door adjacent to its room');
  }
}

test('built style: 20 seeds all satisfy invariants', () => {
  for (let seed = 1; seed <= 20; seed++) {
    invariants(generateDungeon({ seed, size: 'medium', style: 'built' }));
  }
});

test('cavern style: 20 seeds all satisfy invariants', () => {
  for (let seed = 100; seed < 120; seed++) {
    invariants(generateDungeon({ seed, size: 'medium', style: 'cavern' }));
  }
});

test('sizes scale room counts', () => {
  const s = generateDungeon({ seed: 7, size: 'small' });
  const l = generateDungeon({ seed: 7, size: 'large' });
  assert.ok(l.rooms.length > s.rooms.length, `${l.rooms.length} > ${s.rooms.length}`);
  assert.ok(l.width > s.width);
});

test('same seed = identical plan (reroll determinism)', () => {
  const a = generateDungeon({ seed: 42, size: 'medium', style: 'built' });
  const b = generateDungeon({ seed: 42, size: 'medium', style: 'built' });
  assert.deepEqual(a, b);
});

test('treasury designated when the lair has a non-entrance neighbor', () => {
  let found = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const p = generateDungeon({ seed, size: 'large' });
    if (p.rooms.some(r => r.kind === 'treasury')) found++;
  }
  assert.ok(found >= 20, `treasury present in most layouts (${found}/30)`);
});
