/**
 * Lane 1 probe — `chargeTargetsBeside` (engineUi.ts) against claim 5 of the lane brief: the exact
 * distances-1,1,2,3-reach-1 scenario, a Large footprint, and whether a hidden/invisible enemy is included
 * (the helper has no visibility awareness at all — this pins what it actually does).
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.314-lane1-charge-targets.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { chargeTargetsBeside, type ChargeCandidate } from '../../../client/src/components/proving/engineUi.js';

const foe = (id: string, x: number, y: number, sizeCells = 1): ChargeCandidate =>
  ({ id, name: id, pos: { x, y }, sizeCells });

describe('0.8.314 lane 1 probe 5 — the exact distances-1,1,2,3 / reach-1 scenario from the brief', () => {
  it('orders the two adjacent enemies first, by name, and excludes the 2-away and 3-away with reach 1', () => {
    // End square (5,5). Two enemies at distance 1 (adjacent), one at distance 2, one at distance 3.
    const foes = [
      foe('bravo', 6, 5),   // distance 1
      foe('alpha', 5, 6),   // distance 1
      foe('near2', 7, 5),   // distance 2
      foe('far3', 8, 5),    // distance 3
    ];
    const beside = chargeTargetsBeside({ x: 5, y: 5 }, foes, 1);
    assert.deepEqual(beside.map(f => f.id), ['alpha', 'bravo'], 'adjacent-first, alphabetical tie-break; 2-away and 3-away both excluded at reach 1');
  });

  it('with reach 2 the 2-away enemy is included (still after the adjacent ones); 3-away is still excluded', () => {
    const foes = [foe('bravo', 6, 5), foe('alpha', 5, 6), foe('near2', 7, 5), foe('far3', 8, 5)];
    const beside = chargeTargetsBeside({ x: 5, y: 5 }, foes, 2);
    assert.deepEqual(beside.map(f => f.id), ['alpha', 'bravo', 'near2']);
  });
});

describe('0.8.314 lane 1 probe 5 — Large enemy footprint adjacency', () => {
  it('a 2x2 Large enemy is adjacent from any of the 12 squares ringing its footprint, not just from its anchor corner', () => {
    // Ogre anchored at (8,5), filling (8,5)-(9,6).
    const ogre = foe('ogre', 8, 5, 2);
    const ringSquares: Array<[number, number]> = [
      [7, 5], [7, 6], [10, 5], [10, 6], [8, 4], [9, 4], [8, 7], [9, 7], [7, 4], [10, 4], [7, 7], [10, 7],
    ];
    for (const [x, y] of ringSquares) {
      const beside = chargeTargetsBeside({ x, y }, [ogre], 1);
      // Diagonal ring corners (7,4),(10,4),(7,7),(10,7) are farther than reach 1 from the 2x2 footprint's
      // nearest edge (a Chebyshev gap of 1 still, since footprint corners count) — pin what the helper actually
      // says rather than assume.
      const included = beside.some(f => f.id === 'ogre');
      const dx = Math.max(8 - x, x - 9, 0), dy = Math.max(5 - y, y - 6, 0);
      const expectedGap = Math.max(dx, dy);
      assert.equal(included, expectedGap <= 1, `(${x},${y}) gap=${expectedGap}: included=${included}`);
    }
  });
});

describe('0.8.314 lane 1 probe 5 — a hidden/invisible enemy: the helper has no visibility logic', () => {
  it('is included exactly like any other candidate — visibility is not this helper\'s job', () => {
    // ChargeCandidate carries no visibility flag at all; the helper filters purely on geometry (gap <= within).
    // A caller wanting to exclude an unseen enemy has to filter the `foes` list before calling this — nothing
    // here does it. Reported as a gap in COVERAGE, not a bug: the seat's caller (VttPage.vue) is responsible
    // for only passing foes the mover can currently target.
    const hidden = { ...foe('ghost', 6, 5), hidden: true } as ChargeCandidate & { hidden: boolean };
    const beside = chargeTargetsBeside({ x: 5, y: 5 }, [hidden], 1);
    assert.deepEqual(beside.map(f => f.id), ['ghost'],
      'a hidden/invisible enemy is offered exactly like a visible one — no visibility filter exists in this helper');
  });
});
