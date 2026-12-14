/**
 * Update 2 (W1-ADD): where creatures added to the map go (packages/client/src/utils/placementCells.ts) — around the
 * square the DM is looking at; before, an encounter was laid along the map's top row from the corner.
 *
 * Run: node --import tsx --test tests/unit/u2-placement-cells.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { placementCells } from '../../packages/client/src/utils/placementCells.js';

const GRID = { gridWidth: 30, gridHeight: 20 };
const keys = (cells: Array<{ x: number; y: number }>) => cells.map(c => `${c.x},${c.y}`);

describe('Update 2 — creatures land where the DM is looking', () => {
  it('one creature on an empty map: the square asked for', () => {
    assert.deepEqual(placementCells({ x: 12, y: 9 }, [1], GRID), [{ x: 12, y: 9 }]);
  });

  it('five kobolds: five different squares, all within one step of the view\'s middle — none in the corner', () => {
    const cells = placementCells({ x: 12, y: 9 }, [1, 1, 1, 1, 1], GRID);
    assert.equal(new Set(keys(cells)).size, 5);
    for (const c of cells) assert.ok(Math.max(Math.abs(c.x - 12), Math.abs(c.y - 9)) <= 1, JSON.stringify(c));
  });

  it('the same board gives the same squares', () => {
    const a = placementCells({ x: 12, y: 9 }, [1, 1, 1, 2, 1], GRID);
    const b = placementCells({ x: 12, y: 9 }, [1, 1, 1, 2, 1], GRID);
    assert.deepEqual(a, b);
  });

  it('squares already taken are left alone — a Large token there covers four', () => {
    const cells = placementCells({ x: 12, y: 9 }, [1, 1, 1], { ...GRID, occupied: [{ x: 12, y: 9, size: 2 }] });
    const big = new Set(['12,9', '13,9', '12,10', '13,10']);
    for (const k of keys(cells)) assert.ok(!big.has(k), k);
    assert.equal(new Set(keys(cells)).size, 3);
  });

  it('a Large creature takes a free 2x2, and the next creature does not stand in it', () => {
    const [ogre, goblin] = placementCells({ x: 12, y: 9 }, [2, 1], GRID);
    assert.deepEqual(ogre, { x: 12, y: 9 });
    const ogreSquares = new Set(['12,9', '13,9', '12,10', '13,10']);
    assert.ok(!ogreSquares.has(`${goblin.x},${goblin.y}`));
  });

  it('nothing is placed off the grid: an anchor at the edge, a Huge creature', () => {
    const [c] = placementCells({ x: 29, y: 19 }, [3], GRID);
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + 3 <= 30 && c.y + 3 <= 20, JSON.stringify(c));
  });

  it('an anchor off the map is brought onto it', () => {
    assert.deepEqual(placementCells({ x: -40, y: 900 }, [1], GRID), [{ x: 0, y: 19 }]);
  });

  it('a generated dungeon: only where there is floor — the anchor in solid rock moves to the nearest room square', () => {
    const floor = new Set<string>();
    for (let x = 15; x <= 18; x++) for (let y = 9; y <= 11; y++) floor.add(`${x},${y}`);
    const cells = placementCells({ x: 12, y: 9 }, [1, 1, 2], { ...GRID, allowed: (x, y) => floor.has(`${x},${y}`) });
    for (const c of cells.slice(0, 2)) assert.ok(floor.has(`${c.x},${c.y}`), JSON.stringify(c));
    const ogre = cells[2];
    for (let dx = 0; dx < 2; dx++) for (let dy = 0; dy < 2; dy++) assert.ok(floor.has(`${ogre.x + dx},${ogre.y + dy}`), JSON.stringify(ogre));
    assert.deepEqual(cells[0], { x: 15, y: 9 }, 'the nearest floor square to where the DM was looking');
  });

  it('a map with no room at all within reach: the creature still arrives, on the asked square', () => {
    assert.deepEqual(placementCells({ x: 5, y: 5 }, [1], { ...GRID, allowed: () => false, maxRing: 3 }), [{ x: 5, y: 5 }]);
  });

  it('twenty minions fill outward ring by ring without a gap or a double', () => {
    const cells = placementCells({ x: 15, y: 10 }, Array(20).fill(1), GRID);
    assert.equal(new Set(keys(cells)).size, 20);
    assert.ok(cells.every(c => Math.max(Math.abs(c.x - 15), Math.abs(c.y - 10)) <= 2), 'twenty fit inside the 5x5 around the anchor');
  });
});
