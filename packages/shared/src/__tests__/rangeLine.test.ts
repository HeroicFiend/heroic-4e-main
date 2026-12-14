/**
 * Range-line parser + template geometry tests (VTT table-complete,
 * phase 1). The parser is the single authority turning a power's
 * attack-type string into targetable geometry.
 *
 * Run with: npx tsx --test packages/shared/src/__tests__/rangeLine.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseRangeLine, burstCells, blastCells, squareDistance } from '../rules/rangeLine.js';

describe('parseRangeLine', () => {
  it('parses the core forms', () => {
    assert.deepEqual(parseRangeLine('Melee 1'), { form: 'melee', range: 1 });
    assert.deepEqual(parseRangeLine('Melee weapon'), { form: 'melee', range: undefined, qualifier: 'weapon' });
    assert.deepEqual(parseRangeLine('Melee touch'), { form: 'melee', range: undefined, qualifier: 'touch' });
    assert.deepEqual(parseRangeLine('Ranged 10'), { form: 'ranged', range: 10 });
    assert.deepEqual(parseRangeLine('Ranged sight'), { form: 'ranged', range: undefined, qualifier: 'sight' });
    assert.deepEqual(parseRangeLine('Close burst 2'), { form: 'closeBurst', size: 2 });
    assert.deepEqual(parseRangeLine('Close blast 5'), { form: 'closeBlast', size: 5 });
    assert.deepEqual(parseRangeLine('Area burst 1 within 10'), { form: 'areaBurst', size: 1, range: 10 });
    assert.deepEqual(parseRangeLine('Area wall 8 within 10'), { form: 'wall', size: 8, range: 10 });
    assert.deepEqual(parseRangeLine('Personal'), { form: 'personal' });
  });

  it('handles spirit and mixed qualifiers (Shaman)', () => {
    assert.deepEqual(parseRangeLine('Melee spirit 1'), { form: 'melee', range: 1, qualifier: 'spirit' });
    assert.deepEqual(parseRangeLine('Close burst spirit 2'), { form: 'closeBurst', size: 2, qualifier: 'spirit' });
  });

  it('fails open on junk', () => {
    assert.equal(parseRangeLine(''), null);
    assert.equal(parseRangeLine(null), null);
    assert.equal(parseRangeLine('Special'), null);
  });
});

describe('geometry', () => {
  it('burst 1 is a 3x3 including origin', () => {
    const cells = burstCells(5, 5, 1);
    assert.equal(cells.length, 9);
    assert.ok(cells.some(c => c.x === 5 && c.y === 5));
    assert.ok(cells.some(c => c.x === 4 && c.y === 4));
    assert.ok(cells.some(c => c.x === 6 && c.y === 6));
  });

  it('burst 0 is the single origin square', () => {
    assert.deepEqual(burstCells(2, 3, 0), [{ x: 2, y: 3 }]);
  });

  it('blast 3 is a 3x3 from its anchor', () => {
    const cells = blastCells(10, 10, 3);
    assert.equal(cells.length, 9);
    assert.ok(cells.some(c => c.x === 10 && c.y === 10));
    assert.ok(cells.some(c => c.x === 12 && c.y === 12));
    assert.ok(!cells.some(c => c.x === 13));
  });

  it('square distance is Chebyshev (4e diagonals)', () => {
    assert.equal(squareDistance(0, 0, 3, 1), 3);
    assert.equal(squareDistance(0, 0, 2, 2), 2);
    assert.equal(squareDistance(5, 5, 5, 5), 0);
  });
});
