/**
 * 0.8.353 (O-GRAMMAR-D): a Sustain line that moves the zone or conjuration ("Sustain Minor: The zone persists, and you can move
 * it 1 square") asks the seat where — an `areaAnchor` window with `relocate`. Its banner names the move, leads with "keep it
 * where it is" (the window's own answer: the engine never moves it for a seat), and lists the lit squares.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaAnchorBanner, relocateBanner } from '../../packages/client/src/components/proving/engineUi.js';
import type { Decision } from '@heroic4e/shared/combat/types.js';

type AnchorDecision = Extract<Decision, { kind: 'areaAnchor' }>;
const zoneMove: AnchorDecision = {
  id: 'dc1', kind: 'areaAnchor', forId: 'hero', actorId: 'hero', reason: 'Plague of Frogs: move Plague of Frogs (1 square) or keep it where it is',
  area: { kind: 'areaBurst', size: 2, within: 20 }, defaultChoice: 'engine',
  options: [{ cell: { x: 6, y: 10 }, enemies: 0 }, { cell: { x: 7, y: 10 }, enemies: 1 }, { cell: { x: 5, y: 10 }, enemies: 0 }],
  relocate: { effectId: 'z1', what: 'zone', label: 'Plague of Frogs', then: true },
};

test('a zone move: keep it where it is leads, the other squares follow with the enemies a zone there holds', () => {
  const b = areaAnchorBanner(zoneMove, { x: 6, y: 6 });
  assert.deepEqual(b, relocateBanner(zoneMove, { x: 6, y: 6 }), 'areaAnchorBanner hands a relocate window to relocateBanner');
  assert.equal(b.options[0].key, 'engine');
  assert.equal(b.options[0].label, 'Keep Plague of Frogs where it is');
  assert.deepEqual(b.options.slice(1).map(o => o.key), ['7,10', '5,10'], 'the current square is the keep button, not a square button');
  assert.equal(b.options[1].hint, '1 enemy inside');
  assert.match(b.title, /move Plague of Frogs \(1 square\)/);
  assert.match(b.sub, /keep it where it is/);
});

test('a conjuration move: no enemies hint (its square holds nobody)', () => {
  const b = relocateBanner({ ...zoneMove, relocate: { effectId: 'cj1', what: 'conjuration', label: 'Guardian Angel', then: true } }, null);
  assert.equal(b.options[0].label, 'Keep Guardian Angel where it is');
  assert.equal(b.options[1].hint, undefined);
  assert.doesNotMatch(b.sub, /centre/);
});

test('an ordinary anchor window keeps its own banner', () => {
  const { relocate: _r, ...plain } = zoneMove;
  const b = areaAnchorBanner({ ...plain, reason: 'Howl of Fury' } as AnchorDecision, { x: 6, y: 6 });
  assert.equal(b.options[b.options.length - 1].label, 'Let the engine pick');
});
