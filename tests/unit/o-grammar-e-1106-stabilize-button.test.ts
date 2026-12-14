/**
 * 0.8.353 (lane O-GRAMMAR-E, item 8) — the delve bar's Stabilize button says (and asks for) the action the engine prices it at:
 * Combat Medic's minor action ("You can administer first aid to stabilize a dying creature as a minor action, instead of a standard
 * action" — ID_FMP_FEAT_511, read on prod Nov 6). O-GRAMMAR-B made the engine price it; the button had always said "Standard action".
 *
 * Run: node --import tsx --test tests/unit/o-grammar-e-1106-stabilize-button.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stabilizeButtonCopy } from '../../packages/client/src/proving/stabilizeButton1106.ts';

test('the button copy follows the engine\'s price: minor with Combat Medic, standard otherwise (and off the host)', () => {
  assert.deepEqual(stabilizeButtonCopy('minor'), { need: 'minor', hint: 'Minor action (Combat Medic): Heal DC 15 stops their death saves until they take damage.' });
  assert.equal(stabilizeButtonCopy('standard').need, 'standard');
  assert.equal(stabilizeButtonCopy(null).need, 'standard', 'a seat cannot ask the engine: the rule\'s default');
  assert.match(stabilizeButtonCopy(undefined).hint, /^Standard action: /);
});

test('VttPage asks the engine for the Stabilize command\'s price and hands it to the button (source pin)', () => {
  const vue = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vue, /const stab = stabilizeButtonCopy\(engineClient\.propose\(stabilizeCmd\)\?\.cost\.action\);/);
  assert.match(vue, /add\('stabilize', `Stabilize \$\{dying\.name\}`, stabilizeCmd, \{ targetId: dying\.id, hint: stab\.hint \}, stab\.need\);/);
  assert.doesNotMatch(vue, /hint: 'Standard action: Heal DC 15 stops their death saves/);
});
