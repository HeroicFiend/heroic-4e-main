/**
 * 0.8.363 (lane T1, item 5 — the gap lane D left): the DM's read-aloud banner sat on top of the DM's roll-request banner
 * (both top-centre; the read-aloud fixed at 110px over the viewport, the request at 12px in the map's frame). They now
 * stack in the map's frame, each below the one before, re-laid as one opens, closes or grows. The browser probe
 * (scripts/qa-tmp/r363/t1-table-probe.mjs) measures both boxes on a desktop and a phone.
 *
 * Run: node --import tsx --test tests/unit/r363-t1-banners.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const ast = ts.createSourceFile('VttPage.ts', script, ts.ScriptTarget.Latest, true);
function declaration(name: string): string {
  const node = ast.statements.find(s => (ts.isFunctionDeclaration(s) && s.name?.text === name)
    || (ts.isVariableStatement(s) && s.declarationList.declarations.some(d => d.name.getText(ast) === name)));
  assert(node, name);
  return node.getText(ast);
}
const code = ts.transpileModule(['TOP_STACK_START_PX', 'TOP_STACK_GAP_PX', 'topStackOffsets'].map(declaration).join('\n'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const topStackOffsets = new Function(`${code}; return topStackOffsets;`)() as (h: number[]) => number[];

test('each banner sits below the one before it, with a gap', () => {
  assert.deepEqual(topStackOffsets([]), []);
  assert.deepEqual(topStackOffsets([90]), [12]);
  assert.deepEqual(topStackOffsets([90, 120]), [12, 110]);
  assert.deepEqual(topStackOffsets([90, 120, 40]), [12, 110, 238]);
});

test('the read-aloud and every roll-request banner join the stack; the read-aloud is in the map\'s frame', () => {
  const tpl = text.slice(text.indexOf('<template>'));
  assert.match(tpl, /class="trap-banner"\s+role="alert"\s+data-top-stack/);
  assert.match(tpl, /v-if="activeFreeAttackGrant" class="roll-request" data-top-stack/);
  assert.match(tpl, /v-if="activeRollRequest" class="roll-request" data-top-stack/);
  assert.match(tpl, /v-if="dmRollRequest" class="roll-request" data-testid="dm-roll-request" data-top-stack/);
  assert.match(text, /\.trap-banner \{\s*\/\*[^*]*\*\/\s*position: absolute;\s*top: 12px;/);
});

test('the re-stack watch is declared after every banner it reads (a watch reads its sources as it is made)', () => {
  const at = (s: string) => script.indexOf(s);
  const w = at('void nextTick(layoutTopStack);');
  for (const dep of ['const trapBanner = ref', 'const activeFreeAttackGrant = computed', 'const activeRollRequest = computed', 'const dmRollRequest = computed']) {
    assert(at(dep) >= 0 && at(dep) < w, `${dep} is declared after the watch`);
  }
});
