/**
 * 0.8.342 — Practiced Study's free martial practice (migration 086; follow-up to 083, tracker KLfWOjlS).
 *
 * The feat — "You can master and perform martial practices. You learn one martial practice of your level or lower."
 * — unlocked the 32 practices on the Rituals step, but the practice it gives was picked there like any purchase. A
 * class's free rituals ride the class's own `Free Rituals` line (the step's budget, banner and level cap); the feat
 * now carries `Free Martial Practices` with its own benefit sentence, and the step gives it the same treatment.
 *
 * The sentence is read from migration 086 itself, so the parser is pinned to what the API serves. The Rituals step is
 * compiled and server-rendered (the repo has no DOM harness — see stat-breakdown-component.test.ts) against a stand-in
 * store carrying that line.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ts from 'typescript';
import * as ritualBudget from '../../packages/client/src/utils/ritualBudget.ts';
import { parseFreePracticeBuckets, parseFreeRitualBuckets, remainingFreePicks } from '../../packages/client/src/utils/ritualBudget.ts';

const require = createRequire(import.meta.url);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MIGRATION = readFileSync(path.join(REPO, 'packages/db/migrations/086_practiced_study_free_practice.sql'), 'utf8');
const LINE = JSON.parse(/'\[(\{"tag":"textstring".*?\})\]'::jsonb/.exec(MIGRATION)![1]) as { tag: string; attrs: { name: string; value: string } };
const SENTENCE = LINE.attrs.value;

test('migration 086 carries the feat\'s own sentence under the line the step reads', () => {
  assert.equal(LINE.attrs.name, 'Free Martial Practices');
  assert.equal(SENTENCE, 'You learn one martial practice of your level or lower.');
});

test('one practice of the character\'s level or lower', () => {
  assert.deepEqual(parseFreePracticeBuckets(SENTENCE, 6), [{ maxLevel: 6, count: 1 }]);
  assert.deepEqual(parseFreePracticeBuckets(SENTENCE, 1), [{ maxLevel: 1, count: 1 }]);
  assert.deepEqual(parseFreePracticeBuckets('', 6), []);
  // The ritual parser never reads a practice line as rituals, nor the other way round.
  assert.deepEqual(parseFreeRitualBuckets(SENTENCE, 6), []);
  assert.deepEqual(parseFreePracticeBuckets('As a cleric you possess a ritual book, and it contains two free 1st–level rituals to begin your career.', 6), []);
});

test('the free pick is spent by a practice of the eligible levels, not by one above them', () => {
  const buckets = parseFreePracticeBuckets(SENTENCE, 6);
  assert.deepEqual(remainingFreePicks(buckets, []), { totalLeft: 1, maxEligibleLevel: 6 });
  assert.deepEqual(remainingFreePicks(buckets, [4]), { totalLeft: 0, maxEligibleLevel: 0 });
  assert.equal(remainingFreePicks(buckets, [8]).totalLeft, 1, 'a level-8 practice at level 6 was not the free one');
});

// ── The Rituals step, rendered ────────────────────────────────────────────

const SFC = path.join(REPO, 'packages/client/src/components/builder/equipment/RitualsSection.vue');

function compileRitualsSection(store: Record<string, unknown>): Record<string, unknown> {
  const { parse, compileScript, compileTemplate } = require('vue/compiler-sfc');
  const { descriptor } = parse(readFileSync(SFC, 'utf8'), { filename: 'RitualsSection.vue' });
  const id = 'ritsec';
  const script = compileScript(descriptor, { id, inlineTemplate: false });
  const template = compileTemplate({
    source: descriptor.template!.content, filename: 'RitualsSection.vue', id,
    compilerOptions: { scopeId: `data-v-${id}`, bindingMetadata: script.bindings },
  });
  assert.equal(template.errors.length, 0, `template errors: ${template.errors.join('; ')}`);
  const js = (code: string) => ts.transpileModule(code.replaceAll('import.meta.env', '({})'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const vue = require('vue');
  const load = (code: string): Record<string, unknown> => {
    const mod = { exports: {} as Record<string, unknown> };
    const req = (spec: string): unknown => {
      if (spec === 'vue') return vue;
      if (spec.endsWith('stores/builder-v3.js')) return { useBuilderV3Store: () => store };
      if (spec.endsWith('rules/rituals.js')) return require(path.join(REPO, 'packages/shared/dist/rules/rituals.js'));
      if (spec.endsWith('composables/usePins.js')) return { usePins: () => ({ isPinned: () => false }), hoistPinnedEntries: (x: unknown) => x };
      if (spec.endsWith('utils/ritualBudget.js')) return ritualBudget;
      if (spec.endsWith('composables/useBuilderHomebrew.js')) {
        return { useBuilderHomebrew: () => ({ mergeHomebrew: (x: unknown) => x }), homebrewLoadVersion: vue.ref(0) };
      }
      throw new Error(`unexpected import in RitualsSection.vue: ${spec}`);
    };
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    new Function('require', 'module', 'exports', js(code))(req, mod, mod.exports);
    return mod.exports;
  };
  const component = load(script.content).default as Record<string, unknown>;
  component.render = load(template.code).render;
  return component;
}

function fighterWithPracticedStudy(acquired: Array<{ level: number; type: string; name: string }>): Record<string, unknown> {
  return {
    level: 6,
    textProperties: new Map([[LINE.attrs.name, SENTENCE]]),
    context: { appliedEntries: [{ entryId: 'ID_IWS_FEAT_MARTIALPOWER2-1', entryName: 'Practiced Study', effects: [{ type: 'text', key: LINE.attrs.name, value: SENTENCE }] }] },
    grantedNames: new Set(['Fighter', 'Practiced Study']),
    grantedIds: new Set<string>(),
    selectedFeatList: [{ id: 'f1', internalId: 'ID_IWS_FEAT_MARTIALPOWER2-1', name: 'Practiced Study' }],
    classBundle: [], selectedEquipmentList: [], nameMap: {},
    acquiredRituals: acquired.map((r, i) => ({ id: `r${i}`, internalId: `ID_R_${i}`, name: r.name, level: r.level, type: r.type })),
    addRitual() {}, removeRitual() {}, setRitualStorage() {}, setSelectedEquipment() {},
  };
}

async function render(store: Record<string, unknown>): Promise<string> {
  const { createSSRApp, h } = require('vue');
  const { renderToString } = require('@vue/server-renderer');
  const component = compileRitualsSection(store);
  return renderToString(createSSRApp({ render: () => h(component) }));
}

const text = (html: string) => html.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

test('the Rituals step hands the practice over: a banner, one free pick of level 6 or lower, a browse for it', async () => {
  const html = await render(fighterWithPracticedStudy([]));
  assert.match(html, /data-testid="free-practice-banner"/);
  const t = text(html);
  assert.match(t, /Practiced Study: You learn one martial practice of your level or lower\./);
  assert.match(t, /Free practices remaining: 1 \(level 6 or lower — pick below\)/);
  assert.match(t, /Browse martial practices/);
  // A fighter has no class Ritual Casting: no free-ritual banner beside it.
  assert.doesNotMatch(t, /Your class's Ritual Casting/);
});

test('once a practice of the eligible levels is taken, the banner says so', async () => {
  const t = text(await render(fighterWithPracticedStudy([{ level: 4, type: 'Martial Practice', name: 'Some Practice' }])));
  assert.match(t, /Free martial practice picked ✓/);
  assert.doesNotMatch(t, /Browse martial practices/);
  // A RITUAL never spends the practice, and a practice above the cap was bought, not the free one.
  const t2 = text(await render(fighterWithPracticedStudy([
    { level: 2, type: 'Ritual', name: 'Some Ritual' }, { level: 9, type: 'Martial Practice', name: 'Later Practice' },
  ])));
  assert.match(t2, /Free practices remaining: 1/);
});

test('without the feat\'s line there is no practice banner', async () => {
  const store = fighterWithPracticedStudy([]);
  store.textProperties = new Map();
  const html = await render(store);
  assert.doesNotMatch(html, /free-practice-banner/);
});
