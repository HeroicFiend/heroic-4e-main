import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

/**
 * 0.8.352 — the builder crashed again at setup ("can't access lexical declaration 'z' before initialization",
 * 16 prod reports on 0.8.351, three users, all with a Sources filter on; a user's z0tnNYhYH3n78ViuK9Dp
 * "some classes don't expand to show the features when filtered to core"). The 0.8.351 T-CORE lane declared
 * `showAllSources` BELOW `watch(choices, …, { immediate: true })`, and the computed reads it — not directly, but
 * through `applySourceFilter()`, which the 1103 pin did not follow. This pin walks one level into every helper
 * the computed calls and requires each ref those helpers read to be declared above the computed as well.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const src = readFileSync(path.join(here, '../../packages/client/src/components/builder/InlineChoices.vue'), 'utf8');

function functionBody(name: string): string | null {
  const m = src.match(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  if (!m || m.index === undefined) return null;
  let i = src.indexOf('{', m.index);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(i, j + 1); }
  }
  return null;
}

test('InlineChoices: refs read by the helpers the choices computed calls are declared above the computed', () => {
  const computedAt = src.indexOf('const choices = computed(');
  assert.ok(computedAt > 0, 'choices computed not found');
  const watchAt = src.indexOf('watch(choices,', computedAt);
  assert.ok(watchAt > computedAt, 'immediate watch on choices should follow the computed');
  const body = src.slice(computedAt, watchAt);
  const helpers = new Set([...body.matchAll(/\b([a-z][A-Za-z0-9_]*)\(/g)].map(m => m[1]));
  const reads = new Set<string>();
  for (const name of helpers) {
    const fb = functionBody(name);
    if (!fb) continue;
    for (const m of fb.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\.value\b/g)) reads.add(m[1]);
  }
  assert.ok(reads.has('showAllSources'), 'applySourceFilter should still read showAllSources (test anchor)');
  for (const name of reads) {
    const decl = src.search(new RegExp(`^(?:const|let) ${name} = (?:ref|shallowRef|computed)\\b`, 'm'));
    if (decl < 0) continue; // props / store / locals
    assert.ok(decl < computedAt, `${name} is declared at ${decl}, below the choices computed at ${computedAt} (temporal dead zone at setup)`);
  }
  assert.ok(src.indexOf('const showAllSources = ref') < computedAt, 'showAllSources must precede choices');
});
