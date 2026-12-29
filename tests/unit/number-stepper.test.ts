/**
 * The themed number-input stepper (packages/client/src/utils/numberStepper.ts): which arrow a point is over, and the
 * by-hand step used where the browser's stepUp/stepDown can't step.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { zoneAt, manualStep } from '../../packages/client/src/utils/numberStepper.js';

// A 60×30 input at (100, 50) with 1px borders and a 14px column: the column spans x 145–159, the halves meet at y 65.
const rect = { left: 100, right: 160, top: 50, bottom: 80 };

test('zoneAt: the top half of the column is up, the bottom half down', () => {
  assert.strictEqual(zoneAt(152, 55, rect, 1, 1, 1, 14), 'up');
  assert.strictEqual(zoneAt(152, 75, rect, 1, 1, 1, 14), 'down');
});

test('zoneAt: the number area and the border are not arrows', () => {
  assert.strictEqual(zoneAt(120, 60, rect, 1, 1, 1, 14), null);
  assert.strictEqual(zoneAt(144, 60, rect, 1, 1, 1, 14), null);
  assert.strictEqual(zoneAt(159.5, 60, rect, 1, 1, 1, 14), null);
  assert.strictEqual(zoneAt(152, 50.5, rect, 1, 1, 1, 14), null);
});

test('zoneAt: the column follows the width it is given', () => {
  assert.strictEqual(zoneAt(140, 55, rect, 1, 1, 1, 14), null);
  assert.strictEqual(zoneAt(140, 55, rect, 1, 1, 1, 20), 'up');
});

test('manualStep: steps by one, from 0 when blank, within min and max', () => {
  assert.strictEqual(manualStep('2.5', 1, '', ''), '3.5');
  assert.strictEqual(manualStep('', -1, '', ''), '-1');
  assert.strictEqual(manualStep('10', 1, '0', '10'), '10');
  assert.strictEqual(manualStep('0', -1, '0', '10'), '0');
});
