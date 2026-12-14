import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * 0.8.348 — the builder crashed on open ("Cannot access 'L' before initialization", 7 prod reports, 4 users,
 * Oct 21 – Nov 3) because InlineChoices' `choices` computed read `existingKeywordCache` while that ref was
 * declared BELOW `watch(choices, …, { immediate: true })`: the immediate watcher evaluates the computed during
 * setup, before the `const` line runs — a temporal dead zone. Source-order pin: every ref the computed reads
 * must be declared above the computed, and the immediate watch must come after both.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const src = readFileSync(path.join(here, '../../packages/client/src/components/builder/InlineChoices.vue'), 'utf8');

test('InlineChoices declares the refs its choices computed reads above the computed', () => {
  const computedAt = src.indexOf('const choices = computed(');
  assert.ok(computedAt > 0, 'choices computed not found');
  const watchAt = src.indexOf('watch(choices,', computedAt);
  assert.ok(watchAt > computedAt, 'immediate watch on choices should follow the computed');
  const body = src.slice(computedAt, watchAt);
  // Every `<name>.value` the computed reads that is a top-level ref must be declared before the computed.
  const names = new Set([...body.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\.value\b/g)].map(m => m[1]));
  for (const name of names) {
    const decl = src.search(new RegExp(`^(?:const|let) ${name} = (?:ref|shallowRef|computed)\b`, 'm'));
    if (decl < 0) continue; // props / store / locals
    assert.ok(decl < computedAt, `${name} is declared at ${decl}, below the choices computed at ${computedAt}`);
  }
  // 0.8.354: the keyword cache this pin was written for is gone — the facts a "power you know" pick is filtered by now
  // come from a module (composables/existingPowerFacts.ts), which is initialized before any setup runs. (The old
  // assertion here compared indexOf() of the removed line, -1, with the computed's offset: it could not fail.)
  assert.ok(!src.includes('existingKeywordCache'), 'the local keyword cache is gone');
  assert.match(src, /import \{ existingPowerFacts, ensureExistingPowerFacts \} from '\.\.\/\.\.\/composables\/existingPowerFacts\.js';/);
  assert.ok(body.includes('existingPowerFacts.value'), 'the computed reads the shared facts');
});
