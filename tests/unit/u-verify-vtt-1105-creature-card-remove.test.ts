import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ts from 'typescript';

/**
 * 0.8.351 (lane U-VERIFY-VTT, item 7): CreatureNowCard's ✕ (drop this target) rendered nowhere. The prop was
 * `removable?: boolean` with `v-if="removable !== false"`, and Vue casts an absent Boolean prop to `false`, so every
 * parent that left it out — the delve Targets panel's cards and the DM's by-hand target cards (TokenEffectsPanel,
 * V-CTABLE's "✕ on the card deselects it") — drew no ✕. Found headless on the emulators: no `.cnc-x` on the DM's card.
 * The card is compiled and server-rendered (the stat-breakdown-component pattern: no DOM harness in the repo).
 */
const require = createRequire(import.meta.url);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SFC = path.join(REPO, 'packages/client/src/components/proving/CreatureNowCard.vue');
const NOW = path.join(REPO, 'packages/client/src/components/proving/creatureNow.ts');

const js = (code: string) => ts.transpileModule(code, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function load(code: string, req: (s: string) => unknown): Record<string, unknown> {
  const mod = { exports: {} as Record<string, unknown> };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  new Function('require', 'module', 'exports', js(code))(req, mod, mod.exports);
  return mod.exports;
}
function compileComponent(): Record<string, unknown> {
  const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc');
  const { descriptor } = parse(readFileSync(SFC, 'utf8'), { filename: 'CreatureNowCard.vue' });
  const id = 'cnc';
  const script = compileScript(descriptor, { id, inlineTemplate: false });
  const template = compileTemplate({ source: descriptor.template!.content, filename: 'CreatureNowCard.vue', id, compilerOptions: { scopeId: `data-v-${id}`, bindingMetadata: script.bindings } });
  assert.equal(template.errors.length, 0, `template errors: ${template.errors.join('; ')}`);
  const creatureNow = load(readFileSync(NOW, 'utf8'), () => { throw new Error('creatureNow.ts imports nothing'); });
  // 0.8.367 (lane C): the card's mark chip reads the one mark-penalty wording (utils/markWords, which imports nothing).
  const markWords = load(readFileSync(path.join(REPO, 'packages/client/src/utils/markWords.ts'), 'utf8'), () => { throw new Error('markWords.ts imports nothing'); });
  const req = (spec: string): unknown => {
    if (spec === 'vue') return require('vue');
    if (spec.endsWith('creatureNow.js')) return creatureNow;
    if (spec.endsWith('utils/markWords.js')) return markWords;
    throw new Error(`unexpected import in CreatureNowCard.vue: ${spec}`);
  };
  const component = load(script.content, req).default as Record<string, unknown>;
  component.render = load(template.code, req).render;
  return component;
}
const component = compileComponent();
const creature = { id: 'tok-kob', name: 'Kobold Skirmisher', side: 'enemy', wound: 'healthy', hp: 27, maxHp: 27, tempHp: 0, markedBy: null, designations: [], effects: [] };
async function render(props: Record<string, unknown>): Promise<string> {
  const { createSSRApp, h } = require('vue');
  const { renderToString } = require('@vue/server-renderer');
  return renderToString(createSSRApp({ render: () => h(component, props) }));
}

test('a target card a parent leaves `removable` off draws its ✕ (the DM\'s target card, the delve Targets panel)', async () => {
  const html = await render({ creature });
  assert.match(html, /class="cnc-x"/);
  assert.match(html, /aria-label="Remove Kobold Skirmisher from the target set"/);
});

test('`:removable="false"` (the creature look) still draws none', async () => {
  const html = await render({ creature, removable: false });
  assert.doesNotMatch(html, /class="cnc-x"/);
});
