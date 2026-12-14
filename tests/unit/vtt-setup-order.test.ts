/**
 * 0.8.272–0.8.276: every VTT page rendered blank. `watch(activeTurnTokenId, …)` (the follow-turn stat-block
 * panel, uTWmKxGH8ww95WEYWy7b) sat 450 lines ABOVE `const initiative = useInitiative(campaignId)`; Vue's
 * `watch(source, cb)` reads its source once at creation to seed the old value, `activeTurnTokenId` reads
 * `initiative`, and a `const` is in its temporal dead zone until its line runs — so setup threw
 * "Cannot access 'initiative' before initialization" and the route component never mounted.
 *
 * Neither the type-check nor the unit battery can see a TDZ inside a <script setup> block (it is only
 * observable when setup RUNS), so this pins the source order for the readers of `initiative` that are
 * evaluated eagerly at setup time: a top-level `watch(<computed that reads initiative>)` or any other
 * top-level eager read must come after the declaration.
 *
 * Run: node --import tsx --test tests/unit/vtt-setup-order.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(resolve(here, '../../packages/client/src/pages/VttPage.vue'), 'utf8');
const lines = SRC.split('\n');

function lineOf(re: RegExp): number {
  const i = lines.findIndex(l => re.test(l));
  assert.ok(i >= 0, `pattern not found in VttPage.vue: ${re}`);
  return i + 1;
}

/** Computeds declared at top level whose body reads `initiative` — reading THEIR `.value` at setup reads it too. */
function computedsReadingInitiative(): string[] {
  const out: string[] = [];
  const re = /^const (\w+) = computed\(\(\) => \{?/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(re);
    if (!m) continue;
    // Scan the computed's body up to its closing `});` / `);` at column 0 (one-liners close on the same line).
    let j = i;
    let body = lines[i];
    while (j < lines.length && !/^\}?\);\s*$/.test(lines[j]) && !(j === i && /\);\s*$/.test(lines[i]))) { j++; body += '\n' + (lines[j] ?? ''); }
    if (/[^\w.]initiative\./.test(body)) out.push(m[1]);
  }
  return out;
}

test('the initiative tracker is declared before any top-level watch on a computed that reads it', () => {
  const declLine = lineOf(/^const initiative = useInitiative\(/);
  const readers = computedsReadingInitiative();
  assert.ok(readers.includes('activeTurnTokenId'), `expected activeTurnTokenId among ${JSON.stringify(readers)}`);
  for (const name of readers) {
    const watchRe = new RegExp(`^watch\\(\\[?\\s*${name}\\b`);
    lines.forEach((l, idx) => {
      if (watchRe.test(l)) {
        assert.ok(idx + 1 > declLine,
          `watch(${name}) at line ${idx + 1} is evaluated at setup and reads initiative, declared at line ${declLine}`);
      }
    });
  }
});

test('the follow-turn watcher (uTWmKxGH8ww95WEYWy7b) sits below the initiative declaration', () => {
  const declLine = lineOf(/^const initiative = useInitiative\(/);
  const watchLine = lineOf(/^watch\(activeTurnTokenId,/);
  assert.ok(watchLine > declLine, `watch(activeTurnTokenId) at ${watchLine} must follow initiative at ${declLine}`);
});
