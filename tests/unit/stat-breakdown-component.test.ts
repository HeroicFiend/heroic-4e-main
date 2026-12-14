import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ts from 'typescript';

/**
 * StatBreakdown.vue, rendered.
 *
 * The repo has no DOM test harness (no vitest, no @vue/test-utils, no
 * happy-dom) — but @vue/compiler-sfc and @vue/server-renderer are both
 * present, so the SFC can be compiled and server-rendered. That covers the
 * half that matters most for a trigger wrapping a live number: the component
 * compiles, the number passes through untouched, and the accessibility
 * contract is on the element. The popover BODY is closed on first render and
 * teleports to a document that does not exist here, so its rows are covered
 * by the formatter and adapter tests in stat-breakdown.test.ts instead.
 */

const require = createRequire(import.meta.url);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SFC = path.join(REPO, 'packages/client/src/components/common/StatBreakdown.vue');

function compileComponent(): Record<string, unknown> {
  const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc');
  const source = readFileSync(SFC, 'utf8');
  const { descriptor } = parse(source, { filename: 'StatBreakdown.vue' });
  const id = 'statbd';
  const script = compileScript(descriptor, { id, inlineTemplate: false });
  const template = compileTemplate({
    source: descriptor.template!.content,
    filename: 'StatBreakdown.vue',
    id,
    compilerOptions: { scopeId: `data-v-${id}`, bindingMetadata: script.bindings },
  });
  assert.equal(template.errors.length, 0, `template errors: ${template.errors.join('; ')}`);

  const js = (code: string) =>
    ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;

  const load = (code: string): Record<string, unknown> => {
    const mod = { exports: {} as Record<string, unknown> };
    // The component's own imports: vue, @vueuse/core, and the shared term
    // model. Everything else would be a mistake in the component.
    const req = (spec: string): unknown => {
      if (spec === 'vue') return require('vue');
      if (spec === '@vueuse/core') return require('@vueuse/core');
      if (spec.endsWith('statBreakdown.js')) {
        return require(path.join(REPO, 'packages/shared/dist/rules/statBreakdown.js'));
      }
      throw new Error(`unexpected import in StatBreakdown.vue: ${spec}`);
    };
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function('require', 'module', 'exports', js(code))(req, mod, mod.exports);
    return mod.exports;
  };

  const component = load(script.content).default as Record<string, unknown>;
  component.render = load(template.code).render;
  return component;
}

const component = compileComponent();

async function render(props: Record<string, unknown>, slot: string): Promise<string> {
  const { createSSRApp, h } = require('vue');
  const { renderToString } = require('@vue/server-renderer');
  const app = createSSRApp({
    render: () => h(component, props, { default: () => slot }),
  });
  return renderToString(app);
}

const AC_BREAKDOWN = {
  total: 18,
  terms: [
    { label: 'base', value: 10, type: 'base' },
    { label: '½ level', value: 2, type: 'halfLevel' },
    { label: 'Chainmail', value: 4, type: 'armor', source: 'Chainmail' },
    { label: 'Armor Specialization', value: 2, type: 'feat' },
  ],
  suppressed: [{ label: 'Leather Armor', value: 2, type: 'armor', note: 'does not stack with Chainmail' }],
};

test('the SFC compiles and server-renders', async () => {
  const html = await render({ data: AC_BREAKDOWN, label: 'AC' }, '18');
  assert.ok(html.length > 0);
});

test('the number passes through the trigger unchanged', async () => {
  const html = await render({ data: AC_BREAKDOWN, label: 'AC' }, '18');
  assert.match(html, />18</, 'the value the player was already reading is still the value shown');
});

test('the trigger is a real button carrying the a11y contract', async () => {
  const html = await render({ data: AC_BREAKDOWN, label: 'AC' }, '18');
  assert.match(html, /<button/);
  assert.match(html, /type="button"/, 'never a submit inside a form');
  assert.match(html, /aria-expanded="false"/, 'closed on first render');
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /aria-label="AC — show where this number comes from"/);
  // aria-controls, not aria-describedby: the panel is a thing the trigger
  // opens, not a description of it. Only present while it exists.
  assert.doesNotMatch(html, /aria-controls=/, 'nothing to control until it is open');
  assert.doesNotMatch(html, /aria-describedby=/);
});

test('the panel is focusable so a keyboard open has somewhere to land', () => {
  const src = readFileSync(SFC, 'utf8');
  assert.match(src, /tabindex="-1"/, 'the panel takes focus when it has no controls of its own');
  assert.match(src, /:aria-controls="open \? panelId : undefined"/);
  assert.match(src, /@focusout="onPanelFocusOut"/, 'tabbing out of the panel closes it');
  // A click synthesised by Enter/Space carries detail 0 — that is how the
  // component tells a keyboard open (focus moves in) from a pointer one.
  assert.match(src, /doOpen\(e\.detail === 0\)/);
});

test('the panel stays closed until asked — no popover in the initial markup', async () => {
  const html = await render({ data: AC_BREAKDOWN, label: 'AC' }, '18');
  assert.doesNotMatch(html, /sb-panel/, 'nothing renders until hover, tap or Enter');
  assert.doesNotMatch(html, /Chainmail/, 'the terms are not in the document until opened');
});

test('the wrapper contributes no layout box of its own', async () => {
  const html = await render({ data: AC_BREAKDOWN, label: 'AC' }, '18');
  // `.sb { display: contents }` — the grids and stat tiles these sit inside
  // were laid out before the component existed and must not shift.
  assert.match(html, /class="sb"/);
  assert.match(readFileSync(SFC, 'utf8'), /\.sb \{ display: contents; \}/);
});

test('block mode fills its tile; inline mode gets the dotted affordance', async () => {
  const block = await render({ data: AC_BREAKDOWN, label: 'AC', block: true }, '18');
  assert.match(block, /sb-trigger--block/);
  const inline = await render({ data: AC_BREAKDOWN, label: 'Acrobatics' }, '+9');
  assert.doesNotMatch(inline, /sb-trigger--block/);
});

test('both row lists render their labels through termLabel', () => {
  // The rule itself is unit-tested in stat-breakdown.test.ts; this pins the
  // template to it, so a revert to {{ t.label }} brings "d20 d20" back loudly.
  const src = readFileSync(SFC, 'utf8');
  const through = src.match(/\{\{ termLabel\(t\) \}\}/g) ?? [];
  assert.equal(through.length, 2, 'one label column for the active rows, one for the suppressed');
  assert.doesNotMatch(src, /\{\{ t\.label \}\}/, 'no row prints the raw label any more');
});

test('a lazy provider is not called just to render the number', async () => {
  // A sheet mounts four defence pools and twenty-five skill rows; resolving
  // them all on every recompute bought nothing, since a reader opens one.
  let calls = 0;
  const html = await render({ data: () => { calls++; return AC_BREAKDOWN; }, label: 'AC' }, '18');
  assert.equal(calls, 0, 'the producer is read when the panel opens, not before');
  assert.match(html, />18</, 'the number still renders');
  assert.doesNotMatch(html, /sb-trigger--empty/,
    'a lazy trigger keeps its affordance instead of flickering into the empty styling');
});

test('a number with no terms still renders, marked as having nothing to show', async () => {
  const html = await render({ data: { total: '', terms: [], caption: 'not published yet' }, label: 'Max HP' }, '42');
  assert.match(html, />42</, 'the number is never hidden because its sources are missing');
  assert.match(html, /sb-trigger--empty/);
});
