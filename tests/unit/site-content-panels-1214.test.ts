/**
 * The pages that read site content (0.8.369), server-rendered from their .vue files: the monster builder's theme
 * and template panels and the sheet's ghost card show the plain "not installed" line when the server has no such
 * content (and the other lines for the other states), and show the content when it is there. The stores are
 * stand-ins; the content is made up. Same compile-and-render approach as stat-breakdown-component.test.ts.
 *
 * Run: node --import tsx --test tests/unit/site-content-panels-1214.test.ts
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ts from 'typescript';
import * as siteContent from '../../packages/client/src/data/siteContent.ts';
import * as themes from '../../packages/client/src/data/monsterThemes.ts';
import * as templates from '../../packages/client/src/data/monsterFunctionalTemplates.ts';
import * as ghost from '../../packages/client/src/data/characterTemplates.ts';

const require = createRequire(import.meta.url);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { createSSRApp, reactive } = require('vue');
const { renderToString } = require('vue/server-renderer');

const monster = reactive({
  id: 'm', name: 'Stand-in Brute', level: 5, role: 'brute', groupRole: 'standard', type: 'beast', origin: 'natural',
  keywords: [], tags: [], abilities: { str: 16, con: 14, dex: 10, int: 3, wis: 10, cha: 6 },
  powers: [], traits: [], resistances: [], immunities: [], vulnerabilities: [], senses: [], hp: 70,
});
const monsterStore = reactive({
  monster, pendingThemeId: null, pendingTemplateId: null,
  effectiveHP: 70, effectiveAC: 17, effectiveFort: 17, effectiveRef: 15, effectiveWill: 14,
});
const builderStore = reactive({ isGhost: true, level: 5, characterTemplate: { id: 'ghost', causeOfDeath: 'stand-in-cause' } });

function compile(rel: string): unknown {
  const file = path.join(REPO, rel);
  const { parse, compileScript } = require('vue/compiler-sfc');
  const { descriptor } = parse(readFileSync(file, 'utf8'), { filename: path.basename(file) });
  const script = compileScript(descriptor, { id: 'x', inlineTemplate: true, templateOptions: { ssr: false } });
  const js = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  const req = (spec: string): unknown => {
    if (spec === 'vue') return require('vue');
    if (spec.endsWith('stores/monsterBuilder.js')) return { useMonsterBuilderStore: () => monsterStore };
    if (spec.endsWith('stores/builder-v3.js')) return { useBuilderV3Store: () => builderStore };
    if (spec.endsWith('data/monsterThemes.js')) return themes;
    if (spec.endsWith('data/monsterFunctionalTemplates.js')) return templates;
    if (spec.endsWith('data/characterTemplates.js')) return ghost;
    if (spec.endsWith('data/siteContent.js')) return siteContent;
    throw new Error(`unexpected import in ${rel}: ${spec}`);
  };
  new Function('require', 'module', 'exports', js)(req, mod, mod.exports);
  return mod.exports.default;
}

const THEME_PANEL = compile('packages/client/src/components/monster/MonsterThemePanel.vue');
const TEMPLATE_PANEL = compile('packages/client/src/components/monster/MonsterTemplatePanel.vue');
const GHOST_CARD = compile('packages/client/src/components/sheet/GhostTemplateCard.vue');

async function render(component: unknown): Promise<string> {
  const app = createSSRApp(component);
  app.config.warnHandler = () => {}; // UiGlyph is a global component the real app registers
  return renderToString(app);
}

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer> = {};
beforeEach(() => {
  siteContent.resetSiteContentCache();
  answers = {};
  siteContent.setSiteContentFetch({
    retries: 0,
    fetchImpl: (async (url: string) => {
      const a = answers[url.split('/').pop()!] ?? { status: 404, body: { error: 'not installed' } };
      return new Response(JSON.stringify(a.body ?? {}), { status: a.status });
    }) as typeof fetch,
  });
});

const STAND_IN_THEMES = [{
  id: 'stand-in-theme', name: 'Stand-in Theme', source: 'Made-up Book p.1', summary: 's', lore: 'Made-up lore.',
  options: [{ id: 'jab', name: 'Made-up Jab', kind: 'attack', guidance: 'g', text: 'Jab at +{{ level + 3 }}.', ops: [] }],
}];
const STAND_IN_TEMPLATES = [{
  id: 'stand-in-template', name: 'Stand-in Template', summary: 'Made-up summary.', roleLine: 'Elite Brute',
  prerequisite: 'None', defenses: { ac: 2 }, hpPerLevel: 8, ops: [],
}];
const STAND_IN_GHOST = {
  meta: { id: 'ghost', name: 'Ghost', source: 'Made-up Magazine', summary: 's', note: 'n' },
  traits: [{ name: 'Made-up Trait', text: 'Made-up text.' }],
  powers: [{ level: 1, name: 'Made-up Touch', flavor: 'f', usage: 'At-Will', keywords: [], action: 'Standard Action', range: 'Melee 1', lines: ['Effect: Nothing much.'] }],
  causesOfDeath: [{ id: 'stand-in-cause', name: 'Made-up Cause', requirement: 'r', benefit: 'Made-up benefit.' }],
};

test('not installed: each panel and the ghost card say so in one plain line', async () => {
  await Promise.all([themes.loadMonsterThemes(), templates.loadFunctionalTemplates(), ghost.loadCharacterTemplates()]);
  const t = await render(THEME_PANEL);
  assert.match(t, /Monster themes are not installed on this site\./);
  assert.doesNotMatch(t, /Choose a theme/);
  const p = await render(TEMPLATE_PANEL);
  assert.match(p, /Monster templates are not installed on this site\./);
  assert.doesNotMatch(p, /Choose a template/);
  const g = await render(GHOST_CARD);
  assert.match(g, /The ghost template&#39;s traits and powers are not installed on this site\./);
  assert.doesNotMatch(g, /Ghost Traits/);
});

test('while loading, a loading line; on a server error, the retry line; unreadable content, its own line', async () => {
  assert.match(await render(THEME_PANEL), /Loading monster themes…/);
  answers['monster-functional-templates'] = { status: 503 };
  await templates.loadFunctionalTemplates();
  assert.match(await render(TEMPLATE_PANEL), /Monster templates could not be loaded\. Reload the page to try again\./);
  answers['character-templates'] = { status: 200, body: { format: 9, content: STAND_IN_GHOST } };
  const warn = console.warn;
  console.warn = () => {};
  await ghost.loadCharacterTemplates();
  console.warn = warn;
  assert.match(await render(GHOST_CARD), /in a form this version of the app cannot read/);
});

test('installed: the panels list the content and the ghost card shows its traits, powers and cause', async () => {
  answers['monster-themes'] = { status: 200, body: { format: 1, content: STAND_IN_THEMES } };
  answers['monster-functional-templates'] = { status: 200, body: { format: 1, content: STAND_IN_TEMPLATES } };
  answers['character-templates'] = { status: 200, body: { format: 1, content: STAND_IN_GHOST } };
  await Promise.all([themes.loadMonsterThemes(), templates.loadFunctionalTemplates(), ghost.loadCharacterTemplates()]);
  const t = await render(THEME_PANEL);
  assert.match(t, /Stand-in Theme \(Made-up Book p\.1\)/);
  assert.doesNotMatch(t, /not installed/);
  const p = await render(TEMPLATE_PANEL);
  assert.match(p, /Stand-in Template/);
  assert.doesNotMatch(p, /not installed/);
  const g = await render(GHOST_CARD);
  assert.match(g, /Ghost Traits \(1\)/);
  assert.match(g, /Made-up Touch/);
  assert.match(g, /Made-up Cause/);
  assert.match(g, /Made-up Magazine/);
});
