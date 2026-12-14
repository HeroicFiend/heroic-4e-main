/**
 * 0.8.367 (lane N, 85114FjK — "all three enemy tokens vanished" after Ethereal Sidestep): the run screen's Report
 * says how many foes the engine shows the seat and how many the map draws, and for each one it does not draw, which layer
 * lost it (no token, the token's hidden flag, a dark square); the Sight line names what started the last shading pass.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { foesDrawnText } from '../../packages/client/src/utils/fogWatchdog.ts';

test('foes drawn: the count, and each missing foe with its reason', () => {
  const foes = [{ id: 'a', name: 'Hamadryad' }, { id: 'b', name: 'Kuo-Toa Mad One' }, { id: 'c', name: 'Animated Corpse' }];
  const at: Record<string, 'drawn' | 'no token' | 'hidden' | 'dark'> = { a: 'dark', b: 'no token', c: 'drawn' };
  assert.equal(foesDrawnText(foes, id => at[id]), 'foes drawn 1/3 (Hamadryad: dark; Kuo-Toa Mad One: no token)');
  assert.equal(foesDrawnText(foes, () => 'drawn'), 'foes drawn 3/3');
  assert.equal(foesDrawnText([], () => 'drawn'), '');
  // Wired: the Report's Sight line carries the foes and the pass's reason; every shading call names its reason.
  const dog = readFileSync(new URL('../../packages/client/src/composables/useFogWatchdog.ts', import.meta.url), 'utf8');
  assert.match(dog, /pass\.reason \? ` \(\$\{pass\.reason\}\)`/);
  assert.match(dog, /foes \? ` · \$\{foes\}`/);
  const sync = readFileSync(new URL('../../packages/client/src/composables/useFogSync.ts', import.meta.url), 'utf8');
  assert.equal((sync.match(/recomputeLoS\(\);/g) ?? []).length, 0, 'every shading call names its reason');
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /foeDrawn: \(id\) =>/);
});
