/**
 * Rules battery — close-blast PLACEMENT legality (PHB p.272 / RC p.216).
 *
 * A close blast N fills an N×N square that must be adjacent to the
 * caster's space and must not overlap it; 4e adjacency includes
 * diagonals, so a square touching the caster only at a CORNER is legal.
 *
 * The engine has always read the rule this way (geometry.closeBlastCells:
 * "at least one of its cells is adjacent to the attacker's footprint and
 * none overlaps it"), but the ordinary VTT's mouse aiming could not reach
 * the corner placements — see rules-compiler/pass68-ordinary-vtt-blast.md.
 * The aiming fix states the same rule once more, as
 * closeBlastPlacementLegal in rules/rangeLine.ts, so the two can be
 * cross-checked. These tests pin the engine's own answer AND assert the
 * two implementations agree cell-for-cell, so neither can drift.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { closeBlastCells, type Terrain } from '../../src/combat/geometry.js';
import { closeBlastPlacementLegal, closeBlastPlacements } from '../../src/rules/rangeLine.js';

/** Open field, no walls/doors/blockers — placement legality only. */
function openField(width = 24, height = 24): Terrain {
  return {
    blocked: new Set(), difficult: new Set(), hazard: new Set(),
    cover: new Set(), superiorCover: new Set(),
    concealment: new Set(), totalConcealment: new Set(),
    closedDoors: new Set(), doorCells: new Map(), walls: new Set(),
    sightBlockingZones: new Set(), difficultZones: new Set(),
    width, height,
  };
}

describe('close blast — placement legality', () => {
  const t = openField();
  const caster = { x: 8, y: 8 };

  it('accepts the pure CORNER placement (diagonal adjacency counts)', () => {
    // Blast 3 NE from (8,8): {9,10,11}×{5,6,7}. It touches the caster's
    // square (8,8) only at the corner of cell (9,7) — neither the
    // caster's row 8 nor its column 8 is inside the square.
    const blast = closeBlastCells(t, caster, 1, { x: 9, y: 5 }, 3);
    assert.equal(blast.legal, true, blast.reason);
    assert.equal(blast.cells.length, 9);
    assert.ok(!blast.cells.some(c => c.y === 8), 'corner blast must not cover the caster row');
    assert.ok(!blast.cells.some(c => c.x === 8), 'corner blast must not cover the caster column');

    // Blast 5 NE: {9..13}×{3..7}.
    const big = closeBlastCells(t, caster, 1, { x: 9, y: 3 }, 5);
    assert.equal(big.legal, true, big.reason);
    assert.equal(big.cells.length, 25);
  });

  it('accepts the edge-centred cardinal placement', () => {
    const east = closeBlastCells(t, caster, 1, { x: 9, y: 7 }, 3);
    assert.equal(east.legal, true, east.reason);
    assert.equal(east.cells.length, 9);
  });

  it('refuses a placement that overlaps the caster', () => {
    const over = closeBlastCells(t, caster, 1, { x: 8, y: 8 }, 3);
    assert.equal(over.legal, false);
    assert.match(over.reason ?? '', /overlap/i);
    assert.equal(over.cells.length, 0);
  });

  it('refuses a placement that is not adjacent at all', () => {
    // One square too far out past the NE corner — touches nothing.
    const far = closeBlastCells(t, caster, 1, { x: 10, y: 5 }, 3);
    assert.equal(far.legal, false);
    assert.match(far.reason ?? '', /adjacent/i);
    assert.equal(far.cells.length, 0);
  });

  it('accepts the corner placement for a Large caster too', () => {
    // fp=2 at (8,8) occupies {8,9}²; its NE corner blast 3 is
    // {10,11,12}×{5,6,7}.
    const large = closeBlastCells(t, caster, 2, { x: 10, y: 5 }, 3);
    assert.equal(large.legal, true, large.reason);
    assert.equal(large.cells.length, 9);
    // …and the square that would have been the Medium corner now
    // overlaps nothing but is no longer adjacent to the bigger body.
    assert.equal(closeBlastCells(t, caster, 2, { x: 9, y: 4 }, 3).legal, false);
  });

  it('the aiming predicate and the engine agree on every placement', () => {
    // The one guard that keeps the VTT's aiming and the engine's
    // legality check from drifting apart again.
    for (const fp of [1, 2, 3]) {
      for (const n of [1, 3, 5]) {
        for (let y = caster.y - n - 2; y <= caster.y + fp + 2; y++) {
          for (let x = caster.x - n - 2; x <= caster.x + fp + 2; x++) {
            const engine = closeBlastCells(t, caster, fp, { x, y }, n).legal;
            const aiming = closeBlastPlacementLegal(caster.x, caster.y, fp, x, y, n);
            assert.equal(aiming, engine,
              `disagreement at anchor ${x},${y} (fp=${fp} n=${n}): aiming=${aiming} engine=${engine}`);
          }
        }
      }
    }
  });

  it('every placement the VTT can aim at is one the engine will accept', () => {
    for (const fp of [1, 2]) {
      for (const n of [3, 5]) {
        const list = closeBlastPlacements(caster.x, caster.y, fp, n);
        assert.ok(list.length > 0);
        for (const a of list) {
          const blast = closeBlastCells(t, caster, fp, a, n);
          assert.equal(blast.legal, true,
            `engine refused an aimable placement ${a.x},${a.y} (fp=${fp} n=${n}): ${blast.reason}`);
        }
      }
    }
  });
});
