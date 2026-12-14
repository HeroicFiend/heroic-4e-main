/**
 * 0.8.348 (F-ALT) — the seat's altitude chip, the drag's flight height and the target card's height line
 * (packages/client/src/components/proving/engineUi.ts), and the VttPage wiring (source anchors).
 *
 * Run: node --import tsx --test tests/unit/f-alt-1103-altitude-chip.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { altitudeChipModel, withFlightAltitude, targetAltitudeLine } from '../../packages/client/src/components/proving/engineUi.js';

test('the chip shows only to a flier on its own turn', () => {
  assert.equal(altitudeChipModel({ altitude: 0, flySpeed: 6 }, null, true).show, true);
  assert.equal(altitudeChipModel({ altitude: 0, flySpeed: 6 }, null, false).show, false, 'not on another\'s turn');
  assert.equal(altitudeChipModel({ altitude: 2 }, null, true).show, false, 'no fly speed (a levitation comes down by its own card)');
  assert.equal(altitudeChipModel(null, null, true).show, false);
});

test('unpicked it reads the current height and is not armed; picked it reads from → to', () => {
  const idle = altitudeChipModel({ altitude: 2, flySpeed: 6 }, null, true);
  assert.equal(idle.label, 'Height ↑2');
  assert.equal(idle.armed, false);
  assert.equal(idle.target, 2);
  const up = altitudeChipModel({ altitude: 2, flySpeed: 6 }, 3, true);
  assert.equal(up.label, 'Height ↑2 → ↑3');
  assert.equal(up.armed, true);
  const land = altitudeChipModel({ altitude: 2, flySpeed: 6 }, 0, true);
  assert.equal(land.label, 'Height ↑2 → ground');
  assert.equal(land.canDown, false);
  assert.equal(land.canLand, false);
});

test('+1 stops at the fly speed; −1 and Land need height to lose', () => {
  const top = altitudeChipModel({ altitude: 0, flySpeed: 2 }, 2, true);
  assert.equal(top.canUp, false);
  const ground = altitudeChipModel({ altitude: 0, flySpeed: 6 }, null, true);
  assert.equal(ground.canDown, false);
  assert.equal(ground.canLand, false);
  assert.equal(ground.canUp, true);
});

test('an armed chip turns the drag into a flight to that height; an idle chip leaves it alone', () => {
  const walk = { type: 'Move', actorId: 'h', path: [{ x: 1, y: 1 }], mode: 'walk', autoRoute: true } as const;
  const armed = altitudeChipModel({ altitude: 0, flySpeed: 6 }, 2, true);
  assert.deepEqual(withFlightAltitude({ ...walk }, armed), { ...walk, mode: 'fly', altitude: 2 });
  assert.deepEqual(withFlightAltitude({ ...walk, mode: 'shift' }, armed), { ...walk, mode: 'shift', altitude: 2 }, 'a shift stays a shift (one square, up or down)');
  const idle = altitudeChipModel({ altitude: 0, flySpeed: 6 }, null, true);
  assert.deepEqual(withFlightAltitude({ ...walk }, idle), walk);
  const notMyTurn = altitudeChipModel({ altitude: 0, flySpeed: 6 }, 2, false);
  assert.deepEqual(withFlightAltitude({ ...walk }, notMyTurn), walk);
});

test('the target card says how high a creature is', () => {
  assert.equal(targetAltitudeLine(0), null);
  assert.equal(targetAltitudeLine(undefined), null);
  assert.match(targetAltitudeLine(2) ?? '', /^↑2 — 2 squares up/);
  assert.match(targetAltitudeLine(1) ?? '', /^↑1 — 1 square up/);
});

test('VttPage wires the chip into the drag, resets it each turn, and puts the height on the target card', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /withFlightAltitude\(\{ type: 'Move', actorId: me\.id, path: steps, mode, autoRoute: true \}, altitudeChip\.value\)/);
  assert.match(src, /watch\(\(\) => engineClient\.isMyTurn\.value, \(\) => \{ flightTarget\.value = null; \}\)/);
  assert.match(src, /altitude: targetAltitudeLine\(c\.altitude\)/);
  assert.match(src, /class="alt-chip"/);
  const panel = readFileSync(new URL('../../packages/client/src/components/proving/EngineTargetPanel.vue', import.meta.url), 'utf8');
  assert.match(panel, /v-if="t\.altitude"/);
});
