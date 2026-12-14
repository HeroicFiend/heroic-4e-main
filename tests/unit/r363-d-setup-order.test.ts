/**
 * 0.8.363 (lane D): a top-level watch reads its source at once, during setup — one that reads `isProving` above the line
 * that declares it throws "Cannot access 'isProving' before initialization" when the table mounts (Vue logs it and the
 * watch keeps only the dependencies read before the throw, so the names review and the DM log watch missed changes).
 * Found by the lane D two-seat probe; this pins that no top-level watch source above the declaration reads it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('no top-level watch reads isProving above its declaration', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const decl = page.indexOf('const isProving = computed(');
  assert.ok(decl > 0, 'isProving is declared');
  const above = page.slice(0, decl).split('\n');
  const offenders = above
    .map((line, i) => ({ line, i: i + 1 }))
    .filter(({ line }) => /^watch\(/.test(line) && /\bisProving\b/.test(line));
  assert.deepEqual(offenders, [], `watch sources reading isProving before it exists: ${offenders.map(o => o.i).join(', ')}`);
});
