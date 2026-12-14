/**
 * 0.8.351 (lane O-GRAMMAR-C, item 5) — the hero card's sustain buttons: a card with another Sustain line (Feylights' Sustain
 * Standard) gets a second button that names it, and the VTT sends the `Sustain` command's `as` with it.
 *
 * Run: node --import tsx --test tests/unit/o-grammar-c-1105-sustain-controls.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sustainControls } from '../../packages/client/src/components/proving/engineUi.ts';

test('a zone with a Sustain Standard line: two buttons, the second names its action and carries `as`', () => {
  const out = sustainControls([{ effectId: 'zn-1', label: 'Feylights', action: 'minor', sustained: false, alts: ['standard'] }]);
  assert.deepEqual(out.map(o => [o.label, o.action, o.as ?? null]), [['Sustain Feylights', 'minor', null], ['Sustain Feylights (standard)', 'standard', 'standard']]);
  assert.match(out[1].hint, /^Standard action: the card's Sustain Standard line/);
  assert.equal(sustainControls([{ effectId: 'zn-1', label: 'Feylights', action: 'minor', sustained: true, alts: ['standard'] }]).length, 0, 'sustained this round: none');
});

test('VttPage sends `as` on the button and on the command', () => {
  const vue = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vue, /\.\.\.\(s\.as \? \{ as: s\.as \} : \{\}\)/);
  assert.match(vue, /\.\.\.\(button\.sustainAs \? \{ as: button\.sustainAs \} : \{\}\)/);
});
